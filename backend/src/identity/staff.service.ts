import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { effectiveGrants } from "./session.service.js";
import { boundedTransaction } from "../database/bounded-transaction.js";
import {
  deniedPermission,
  MAX_PERMISSION_KEYS,
  revisionConflict,
  unknownPermission,
} from "./staff-permissions.js";
import type { Request } from "express";
import { Identity } from "./identity.service.js";
import { AuthMail } from "./mail.service.js";
import {
  day,
  digest,
  invalidLink,
  lockUser,
  normalizeEmail,
  Passwords,
  randomProof,
  type Transaction,
} from "./security.js";
import type { AcceptDto, GrantDto, InviteDto } from "./auth.dto.js";
const inviteView = {
  id: true,
  email: true,
  status: true,
  expiresAt: true,
  permissions: { select: { permission: { select: { key: true } } } },
} as const;
@Injectable()
export class Staff {
  constructor(
    @Inject(Identity) private readonly identity: Identity,
    @Inject(AuthMail) private readonly mail: AuthMail,
    @Inject(Passwords) private readonly passwords: Passwords,
  ) {}
  private get sessions() {
    return this.identity.sessions;
  }
  private get limits() {
    return this.sessions.config.database.transactions;
  }
  private async keys(tx: Transaction, keys: string[]) {
    const found = await tx.permission.findMany({
      where: { key: { in: keys } },
      select: { id: true, key: true },
    });
    if (found.length !== keys.length) throw unknownPermission();
    return found;
  }
  private audit(
    tx: Transaction,
    actorUserId: string,
    action: string,
    targetId: string,
    targetType = "User",
  ) {
    return tx.auditLog.create({ data: { actorUserId, action, targetType, targetId } });
  }
  async list(req: Request, invitations: boolean, after?: string) {
    return boundedTransaction(this.identity.db, this.limits, async (tx) => {
      await this.sessions.current(tx, req, "owner", true);
      const page = {
        take: 50,
        orderBy: { id: "asc" as const },
        ...(after ? { where: { id: { gt: after } } } : {}),
      };
      if (invitations) return tx.adminInvitation.findMany({ ...page, select: inviteView });
      const members = await tx.user.findMany({
        ...page,
        where: { ...page.where, roles: { some: { role: { key: "STAFF" } } } },
        select: {
          id: true,
          email: true,
          displayName: true,
          status: true,
          permissionRevision: true,
          permissionOverrides: { select: { effect: true, permission: { select: { key: true } } } },
          roles: {
            select: {
              role: {
                select: { permissions: { select: { permission: { select: { key: true } } } } },
              },
            },
          },
        },
      });
      // Effective access as the server evaluates it, so the screen never infers it.
      return members.map(({ roles, ...member }) => ({
        ...member,
        effectivePermissions: effectiveGrants(roles, member.permissionOverrides),
      }));
    });
  }
  // The registered catalogue is the authoritative list the Staff screen offers.
  async catalogue(req: Request) {
    return boundedTransaction(this.identity.db, this.limits, async (tx) => {
      await this.sessions.current(tx, req, "owner", true);
      const permissions = await tx.permission.findMany({
        select: { key: true, description: true },
        orderBy: { key: "asc" },
      });
      return { maxPermissionKeys: MAX_PERMISSION_KEYS, permissions };
    });
  }
  async invite(req: Request, data: InviteDto) {
    return boundedTransaction(this.identity.db, this.limits, async (tx) => {
      const { user } = await this.sessions.current(tx, req, "recentOwner", true);
      const email = normalizeEmail(data.email);
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${email}, 4321))`;
      await tx.adminInvitation.updateMany({
        where: { normalizedEmail: email, status: "PENDING", expiresAt: { lte: new Date() } },
        data: { status: "EXPIRED" },
      });
      if (
        await tx.adminInvitation.findFirst({ where: { normalizedEmail: email, status: "PENDING" } })
      )
        throw new ConflictException("Invitation already pending.");
      const target = await tx.user.findUnique({
        where: { normalizedEmail: email },
        include: { roles: { include: { role: true } } },
      });
      if (
        (target &&
          (target.status !== "ACTIVE" || target.roles.some((r) => r.role.key !== "LEARNER"))) ||
        (await tx.institution.findUnique({
          where: { normalizedContactEmail: email },
          select: { id: true },
        }))
      )
        throw new ConflictException("Account is ineligible.");
      const perms = await this.keys(tx, data.permissionKeys);
      const invitation = await tx.adminInvitation.create({
        data: {
          email,
          normalizedEmail: email,
          invitedById: user.id,
          expiresAt: new Date(Date.now() + day),
          tokenHash: digest(randomProof()),
          permissions: { create: perms.map((p) => ({ permissionId: p.id })) },
        },
        select: inviteView,
      });
      await this.mail.enqueue(tx, "STAFF_INVITATION", invitation.id);
      await this.audit(tx, user.id, "staff.invite", invitation.id, "AdminInvitation");
      return invitation;
    });
  }
  async updateInvite(req: Request, id: string, revoke: boolean) {
    await boundedTransaction(this.identity.db, this.limits, async (tx) => {
      const { user } = await this.sessions.current(tx, req, "recentOwner", true);
      const changed = await tx.adminInvitation.updateMany({
        where: { id, status: "PENDING", expiresAt: { gt: new Date() } },
        data: revoke
          ? { status: "REVOKED", revokedAt: new Date() }
          : { tokenHash: digest(randomProof()), expiresAt: new Date(Date.now() + day) },
      });
      if (!changed.count) throw new ConflictException("Invitation is unavailable.");
      if (!revoke) await this.mail.enqueue(tx, "STAFF_INVITATION", id);
      await this.audit(
        tx,
        user.id,
        revoke ? "staff.invitation.revoke" : "staff.invitation.resend",
        id,
        "AdminInvitation",
      );
    });
  }
  async accept(req: Request, input: AcceptDto) {
    const where = { tokenHash: digest(input.token) };
    const candidate = await this.identity.db.adminInvitation.findUnique({ where });
    if (!candidate || candidate.status !== "PENDING" || candidate.expiresAt <= new Date())
      throw invalidLink();
    const hash = input.newPassword ? await this.passwords.hash(input.newPassword) : undefined;
    const setupCode = randomProof();
    await boundedTransaction(this.identity.db, this.limits, async (tx) => {
      await lockUser(tx, candidate.invitedById);
      const issuer = await tx.user.findFirst({
        where: {
          id: candidate.invitedById,
          status: "ACTIVE",
          roles: { some: { role: { key: "OWNER" } } },
        },
      });
      if (!issuer) throw invalidLink();
      const changed = await tx.adminInvitation.updateMany({
        where: { ...where, status: "PENDING", expiresAt: { gt: new Date() } },
        data: { status: "ACCEPTED", acceptedAt: new Date() },
      });
      if (!changed.count) throw invalidLink();
      const invite = await tx.adminInvitation.findUniqueOrThrow({
        where,
        include: { permissions: true },
      });
      let target = await tx.user.findUnique({ where: { normalizedEmail: invite.normalizedEmail } });
      if (target?.emailVerifiedAt) {
        const principal = await this.sessions.current(tx, req, "recent", true);
        if (principal.user.id !== target.id || principal.rights.roles.some((r) => r !== "LEARNER"))
          throw new ForbiddenException();
        if (!principal.user.credential) {
          if (!hash) throw new BadRequestException("Choose a password for administrative sign-in.");
          await tx.userCredential.create({ data: { userId: target.id, passwordHash: hash } });
        } else if (hash) throw new BadRequestException("Use the existing account password.");
      } else {
        if (!hash || !input.displayName?.trim())
          throw new BadRequestException("A name and password are required.");
        if (target) await lockUser(tx, target.id);
        if (
          target &&
          !(await tx.user.findFirst({
            where: {
              id: target.id,
              status: "ACTIVE",
              emailVerifiedAt: null,
              credential: null,
              roles: { none: {} },
            },
          }))
        )
          throw invalidLink();
        const data = {
          displayName: input.displayName.trim(),
          emailVerifiedAt: new Date(),
          credential: { create: { passwordHash: hash } },
        };
        target = target
          ? await tx.user.update({ where: { id: target.id }, data })
          : await tx.user.create({
              data: { ...data, email: invite.email, normalizedEmail: invite.normalizedEmail },
            });
      }
      await tx.user.update({
        where: { id: target.id },
        data: { passkeyRecoveryHash: digest(setupCode) },
      });
      await tx.userRole.create({
        data: {
          user: { connect: { id: target.id } },
          role: { connect: { key: "STAFF" } },
          assigner: { connect: { id: issuer.id } },
        },
      });
      // An existing explicit override for an invited key, including DENY, is kept.
      await tx.userPermission.createMany({
        data: invite.permissions.map((p) => ({
          userId: target.id,
          permissionId: p.permissionId,
          grantedById: issuer.id,
        })),
        skipDuplicates: true,
      });
      await tx.adminInvitation.update({ where, data: { acceptedById: target.id } });
      await this.sessions.revokeAll(tx, target.id);
      await this.audit(tx, target.id, "staff.invitation.accept", invite.id, "AdminInvitation");
    });
    return { setupCode };
  }
  private async target(tx: Transaction, req: Request, id: string) {
    const { user } = await this.sessions.current(tx, req, "recentOwner", { staffId: id });
    const target = await tx.user.findUnique({
      where: { id },
      include: { roles: { include: { role: true } } },
    });
    if (!target) throw new NotFoundException();
    if (
      !target.roles.some((r) => r.role.key === "STAFF") ||
      target.roles.some((r) => r.role.key === "OWNER")
    )
      throw new ForbiddenException();
    return { actor: user.id, target };
  }
  // Replaces the member's explicit ALLOW grants. Explicit DENY overrides are kept and
  // cannot be lifted here: a request that would ALLOW a denied key is refused whole.
  async grants(req: Request, id: string, data: GrantDto) {
    return boundedTransaction(this.identity.db, this.limits, async (tx) => {
      const { actor, target } = await this.target(tx, req, id);
      if (target.permissionRevision !== data.expectedRevision) throw revisionConflict();
      const requested = await this.keys(tx, data.permissionKeys);
      const overrides = await tx.userPermission.findMany({
        where: { userId: id },
        select: { effect: true, permissionId: true, permission: { select: { key: true } } },
      });
      const keysOf = (effect: "ALLOW" | "DENY") =>
        overrides
          .filter((o) => o.effect === effect)
          .map((o) => o.permission.key)
          .toSorted();
      const denied = keysOf("DENY");
      const blocked = requested.filter((p) => denied.includes(p.key)).map((p) => p.key);
      if (blocked.length) throw deniedPermission(blocked.toSorted());
      const before = keysOf("ALLOW");
      const after = requested.map((p) => p.key).toSorted();
      await tx.userPermission.deleteMany({ where: { userId: id, effect: "ALLOW" } });
      await tx.userPermission.createMany({
        data: requested.map((p) => ({
          userId: id,
          permissionId: p.id,
          grantedById: actor,
          effect: "ALLOW" as const,
        })),
      });
      await tx.user.update({ where: { id }, data: { permissionRevision: { increment: 1 } } });
      await this.sessions.revokeAll(tx, id);
      await tx.auditLog.create({
        data: {
          action: "staff.permissions.replace",
          actorUserId: actor,
          targetType: "User",
          targetId: id,
          // Version 2: before and after hold ALLOW keys only. Version 1 records (no
          // version field) listed every override key, DENY included, under before.
          metadata: {
            version: 2,
            before,
            after,
            added: after.filter((key) => !before.includes(key)),
            removed: before.filter((key) => !after.includes(key)),
            denied,
            revision: target.permissionRevision + 1,
          },
        },
      });
      return {
        permissionKeys: data.permissionKeys,
        permissionRevision: target.permissionRevision + 1,
      };
    });
  }
  async status(req: Request, id: string, suspend: boolean, reason: string) {
    await boundedTransaction(this.identity.db, this.limits, async (tx) => {
      const { actor, target } = await this.target(tx, req, id);
      if (target.status !== (suspend ? "ACTIVE" : "SUSPENDED"))
        throw new ConflictException("Account state changed.");
      await tx.user.update({ where: { id }, data: { status: suspend ? "SUSPENDED" : "ACTIVE" } });
      if (suspend) await this.identity.invalidate(tx, id);
      else await tx.authEvent.create({ data: { type: "ACCOUNT_REACTIVATED", userId: id } });
      await tx.auditLog.create({
        data: {
          action: suspend ? "staff.suspend" : "staff.reactivate",
          actorUserId: actor,
          targetType: "User",
          targetId: id,
          metadata: { reason },
        },
      });
    });
  }
}
