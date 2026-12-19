import { Passkeys } from "./passkeys.service.js";
import {
  BadRequestException,
  ForbiddenException,
  ConflictException,
  Inject,
  Injectable,
} from "@nestjs/common";
import type { Request } from "express";
import { AuthMail } from "./mail.service.js";
import { Sessions } from "./session.service.js";
import {
  denied,
  digest,
  institutionManaged,
  invalidLink,
  keyed,
  lockUser,
  normalizeEmail,
  Passwords,
  signupClosed,
  type Transaction,
} from "./security.js";
import type { LoginDto, RegisterDto, ResetDto, VerifyDto } from "./auth.dto.js";

@Injectable()
export class Identity {
  constructor(
    @Inject(Sessions) readonly sessions: Sessions,
    @Inject(Passwords) private readonly passwords: Passwords,
    @Inject(Passkeys) private readonly passkeys: Passkeys,
    @Inject(AuthMail) private readonly mail: AuthMail,
  ) {}
  get db() {
    return this.sessions.db;
  }
  /** Learner self-registration: refused whole when the release closes it. */
  private requireSignup() {
    if (!this.sessions.settings.learnerSignup) throw signupClosed();
  }
  async register(input: RegisterDto) {
    this.requireSignup();
    const email = normalizeEmail(input.email);
    await this.db.$transaction(async (tx) => {
      await tx.user.createMany({
        data: { email: input.email, normalizedEmail: email, displayName: input.displayName.trim() },
        skipDuplicates: true,
      });
      await this.requestMail(tx, email, "EMAIL_VERIFICATION");
    });
  }
  async requestMail(
    tx: Transaction,
    email: string,
    purpose: "EMAIL_VERIFICATION" | "PASSWORD_RESET",
  ) {
    if (purpose === "EMAIL_VERIFICATION") this.requireSignup();
    const owner = await tx.user.findUnique({
      where: { normalizedEmail: normalizeEmail(email) },
      select: { id: true },
    });
    if (!owner) return;
    await lockUser(tx, owner.id);
    const user = await tx.user.findUniqueOrThrow({ where: owner, include: { credential: true } });
    if (user.status !== "ACTIVE") return;
    if (
      purpose === "EMAIL_VERIFICATION"
        ? !!user.emailVerifiedAt || !!user.credential
        : !user.emailVerifiedAt || !user.credential
    )
      return;
    if (purpose === "PASSWORD_RESET")
      await tx.authEvent.create({ data: { userId: user.id, type: "PASSWORD_RESET_REQUESTED" } });
    await this.mail.enqueue(tx, purpose, user.id);
  }
  async redeem(input: VerifyDto | ResetDto, purpose: "EMAIL_VERIFICATION" | "PASSWORD_RESET") {
    if (purpose === "EMAIL_VERIFICATION") this.requireSignup();
    const where = { tokenHash: digest(input.token) };
    const candidate = await this.db.authToken.findUnique({ where });
    if (
      !candidate ||
      candidate.consumedAt ||
      candidate.expiresAt <= new Date() ||
      candidate.purpose !== purpose
    )
      throw invalidLink();
    const passwordHash = await this.passwords.hash(input.newPassword);
    await this.db.$transaction(async (tx) => {
      await lockUser(tx, candidate.userId);
      const user = await tx.user.findUniqueOrThrow({
        where: { id: candidate.userId },
        include: { credential: true },
      });
      if (user.status !== "ACTIVE") throw invalidLink();
      const used = await tx.authToken.updateMany({
        where: { ...where, purpose, consumedAt: null, expiresAt: { gt: new Date() } },
        data: { consumedAt: new Date() },
      });
      if (!used.count) throw invalidLink();
      if ("termsVersion" in input) {
        if (
          user.emailVerifiedAt ||
          user.credential ||
          (await tx.userRole.count({ where: { userId: user.id } }))
        )
          throw invalidLink();
        if (input.termsVersion !== this.sessions.settings.termsVersion)
          throw new BadRequestException("Review the current terms.");
        await tx.user.update({
          where: { id: user.id },
          data: {
            emailVerifiedAt: new Date(),
            displayName: input.displayName.trim(),
            termsVersion: input.termsVersion,
            termsAcceptedAt: new Date(),
            credential: { create: { passwordHash } },
            roles: { create: { role: { connect: { key: "LEARNER" } } } },
          },
        });
        await tx.authEvent.createMany({
          data: [
            { userId: user.id, type: "ACCOUNT_REGISTERED" },
            { userId: user.id, type: "EMAIL_VERIFIED" },
          ],
        });
      } else {
        if (!user.emailVerifiedAt || !user.credential) throw invalidLink();
        await tx.userCredential.update({
          where: { userId: user.id },
          data: { passwordHash, passwordChangedAt: new Date() },
        });
        await this.sessions.revokeAll(tx, user.id);
        await tx.authEvent.create({ data: { userId: user.id, type: "PASSWORD_RESET_COMPLETED" } });
      }
      await tx.authToken.updateMany({
        where: { userId: user.id, purpose, consumedAt: null },
        data: { consumedAt: new Date() },
      });
    });
  }
  async login(input: LoginDto, req: Request) {
    const email = normalizeEmail(input.email);
    const user = await this.db.user.findUnique({
      where: { normalizedEmail: email },
      include: { credential: true },
    });
    const observed = user?.credential?.passwordHash;
    const valid = await this.passwords.verify(observed, input.password);
    const issued =
      valid && user
        ? await this.db.$transaction(async (tx) => {
            await lockUser(tx, user.id);
            const current = await tx.user.findUniqueOrThrow({
              where: { id: user.id },
              include: {
                credential: true,
                roles: { include: { role: true } },
                institution: { select: { status: true } },
              },
            });
            const roles = current.roles.map((r) => r.role.key);
            // Each audience accepts only its own kind of account: an institution account
            // never signs in as a learner or an administrator, nor the reverse.
            const eligible =
              input.audience === "admin"
                ? roles.some((r) => ["STAFF", "OWNER"].includes(r))
                : input.audience === "institution"
                  ? roles.includes("INSTITUTION") && current.institution?.status === "ACTIVE"
                  : roles.includes("LEARNER");
            if (
              !eligible ||
              current.status !== "ACTIVE" ||
              !current.emailVerifiedAt ||
              observed !== current.credential?.passwordHash
            )
              return null;
            if (input.audience === "admin")
              return this.passkeys.begin(tx, current, input.recoveryCode);
            const session = await this.sessions.issue(tx, user.id, false, req);
            await tx.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
            await tx.authEvent.create({
              data: {
                userId: user.id,
                type: "LOGIN_SUCCEEDED",
                method: "PASSWORD",
                userSessionId: (
                  await tx.userSession.findUniqueOrThrow({
                    where: { tokenHash: digest(session.raw) },
                  })
                ).id,
              },
            });
            return session;
          })
        : null;
    if (!issued) {
      await this.db.authEvent.create({
        data: {
          userId: user?.id,
          type: "LOGIN_FAILED",
          method: "PASSWORD",
          emailHash: keyed(this.sessions.settings, "email", email),
          ipHash: keyed(this.sessions.settings, "ip", req.ip ?? ""),
          failureReason: "INVALID_CREDENTIALS",
        },
      });
      throw denied();
    }
    return issued;
  }
  async passwordAction(req: Request, currentPassword: string, newPassword?: string) {
    const before = await this.sessions.current(this.db, req);
    const observed = await this.db.userCredential.findUnique({ where: { userId: before.user.id } });
    if (!(await this.passwords.verify(observed?.passwordHash, currentPassword))) throw denied();
    const hash = newPassword === undefined ? null : await this.passwords.hash(newPassword);
    return this.db.$transaction(async (tx) => {
      const { user, session } = await this.sessions.current(
        tx,
        req,
        before.session.administrative ? "recent" : "session",
        true,
      );
      const credential = await tx.userCredential.findUnique({ where: { userId: user.id } });
      if (!credential || credential.passwordHash !== observed?.passwordHash) throw denied();
      if (hash) {
        await tx.userCredential.update({
          where: { userId: user.id },
          data: { passwordHash: hash, passwordChangedAt: new Date() },
        });
        await tx.authToken.updateMany({
          where: { userId: user.id, purpose: "PASSWORD_RESET", consumedAt: null },
          data: { consumedAt: new Date() },
        });
        await this.sessions.revokeAll(tx, user.id);
        await tx.authEvent.create({ data: { userId: user.id, type: "PASSWORD_CHANGED" } });
      }
      return this.sessions.issue(
        tx,
        user.id,
        session.administrative,
        req,
        session.expiresAt,
        session.administrative ? session.authenticatedAt : undefined,
      );
    });
  }
  async logout(req: Request) {
    const raw = this.sessions.proof(req);
    if (!raw) return;
    await this.db.$transaction(async (tx) => {
      const session = await tx.userSession.findUnique({ where: { tokenHash: digest(raw) } });
      if (!session) return;
      await lockUser(tx, session.userId);
      const changed = await tx.userSession.updateMany({
        where: { id: session.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (changed.count)
        await tx.authEvent.create({
          data: { userId: session.userId, userSessionId: session.id, type: "LOGOUT" },
        });
    });
  }
  async deactivate(req: Request) {
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(6812345)`;
      const { user, rights } = await this.sessions.current(tx, req, "recent", true);
      if (rights.roles.includes("INSTITUTION")) throw institutionManaged();
      if (
        rights.roles.some((r) => r === "OWNER" || r === "STAFF") &&
        !(await this.sessions.current(tx, req)).session.administrative
      )
        throw new ForbiddenException();
      if (rights.roles.includes("OWNER")) {
        const owners = await tx.user.count({
          where: { status: "ACTIVE", roles: { some: { role: { key: "OWNER" } } } },
        });
        if (owners <= 1) throw new ConflictException("The last active Owner must be retained.");
      }
      await tx.user.update({
        where: { id: user.id },
        data: { status: "DEACTIVATED", deactivatedAt: new Date() },
      });
      await this.invalidate(tx, user.id);
      await tx.auditLog.create({
        data: {
          actorUserId: user.id,
          action: "account.deactivate",
          targetType: "User",
          targetId: user.id,
        },
      });
    });
  }
  async invalidate(tx: Transaction, id: string) {
    await this.sessions.revokeAll(tx, id);
    await tx.authToken.updateMany({
      where: { userId: id, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    await tx.adminInvitation.updateMany({
      where: { invitedById: id, status: "PENDING" },
      data: { status: "REVOKED", revokedAt: new Date() },
    });
    await tx.outboxEvent.updateMany({
      where: { aggregateType: "identity", aggregateId: id, status: "PENDING" },
      data: { status: "FAILED", lastError: "account_inactive" },
    });
    await tx.authEvent.create({ data: { userId: id, type: "ACCOUNT_SUSPENDED" } });
  }
}
