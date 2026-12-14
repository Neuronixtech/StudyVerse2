import { invalidPolicy, isSessionPolicy } from "./access-policy.js";
import { claimGuestWork } from "./guest-continuation.js";
import { ForbiddenException, Inject, Injectable } from "@nestjs/common";
import type { Request } from "express";
import { PrismaService } from "../database/prisma.service.js";
import { APP_CONFIG } from "../config/app-config.module.js";
import type { AppConfig } from "../config/app-config.js";
import {
  cookieName,
  day,
  denied,
  digest,
  lockUser,
  minute,
  randomProof,
  readCookie,
  requireAuthConfig,
  type Transaction,
} from "./security.js";
import type { Prisma } from "../generated/prisma/client.js";

const identity = {
  credential: { select: { userId: true } },
  oauthAccounts: { select: { provider: true } },
  roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } },
  permissionOverrides: { include: { permission: true } },
} satisfies Prisma.UserInclude;

export type SessionPolicy = "session" | "recent" | "owner" | "recentOwner";
// Role grants, plus explicit ALLOW overrides, minus explicit DENY overrides.
export function effectiveGrants(
  roles: readonly { role: { permissions: readonly { permission: { key: string } }[] } }[],
  overrides: readonly { effect: string; permission: { key: string } }[],
) {
  const grants = new Set(roles.flatMap((r) => r.role.permissions.map((p) => p.permission.key)));
  for (const override of overrides) {
    if (override.effect === "DENY") grants.delete(override.permission.key);
    else grants.add(override.permission.key);
  }
  return [...grants].toSorted();
}
export function capabilities(user: Prisma.UserGetPayload<{ include: typeof identity }>) {
  const roles = user.roles.map((r) => r.role.key);
  const permissions = effectiveGrants(user.roles, user.permissionOverrides);
  return { roles, permissions: roles.includes("STAFF") ? permissions : [] };
}
@Injectable()
export class Sessions {
  constructor(
    @Inject(PrismaService) readonly db: PrismaService,
    @Inject(APP_CONFIG) readonly config: AppConfig,
  ) {}
  get settings() {
    return requireAuthConfig(this.config.auth);
  }
  proof(req: Request) {
    return readCookie(req, cookieName(this.settings));
  }

  async current(
    tx: Transaction,
    req: Request,
    policy: SessionPolicy = "session",
    lock: boolean | { staffId: string } = false,
  ) {
    if (!isSessionPolicy(policy)) return invalidPolicy("Invalid session policy.");
    const raw = this.proof(req);
    if (!raw) throw denied();
    const where = { tokenHash: digest(raw) };
    if (lock) {
      const owner = await tx.userSession.findUnique({ where, select: { userId: true } });
      if (!owner) throw denied();
      await lockUser(tx, owner.userId);
      // Acquire both principals before the session. A Staff sign-in may rotate
      // an old Owner session while it holds that Staff user row.
      if (typeof lock === "object") await lockUser(tx, lock.staffId);
      // Session rotation can revoke a previous browser session for a different user.
      // Lock it after the actor and before reading the final authorization snapshot.
      const rows = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM user_sessions
          WHERE token_hash = ${where.tokenHash} AND user_id = ${owner.userId}::uuid FOR UPDATE`;
      if (!rows.length) throw denied();
    }
    const session = await tx.userSession.findUnique({
      where,
      include: { user: { include: identity } },
    });
    const now = Date.now();
    if (
      !session ||
      session.revokedAt ||
      session.user.status !== "ACTIVE" ||
      !session.user.emailVerifiedAt ||
      session.expiresAt.getTime() <= now ||
      session.lastSeenAt.getTime() + (session.administrative ? 30 * minute : day) <= now
    )
      throw denied();
    const rights = capabilities(session.user);
    if (session.administrative && !rights.roles.some((r) => r === "OWNER" || r === "STAFF"))
      throw denied();
    if (
      (policy === "owner" || policy === "recentOwner") &&
      !(session.administrative && rights.roles.includes("OWNER"))
    )
      throw new ForbiddenException();
    if (
      (policy === "recent" || policy === "recentOwner") &&
      session.authenticatedAt.getTime() + 10 * minute <= now
    )
      throw denied();
    if (lock && session.lastSeenAt.getTime() + minute <= now) {
      session.lastSeenAt = new Date(now);
      await tx.userSession.update({ where, data: { lastSeenAt: session.lastSeenAt } });
    }
    return { session, user: session.user, rights };
  }

  async issue(
    tx: Transaction,
    userId: string,
    administrative: boolean,
    req: Request,
    maxExpiry?: Date,
    adminVerifiedAt?: Date,
  ) {
    if (administrative && !adminVerifiedAt)
      throw new ForbiddenException("Administrative login requires production MFA enrollment.");
    const current = this.proof(req);
    if (current)
      await tx.userSession.updateMany({
        where: { tokenHash: digest(current), revokedAt: null },
        data: { revokedAt: new Date() },
      });
    const guest = readCookie(req, cookieName(this.settings, "guest"));
    if (guest && !administrative && !maxExpiry) await claimGuestWork(tx, userId, digest(guest));
    const raw = randomProof();
    const expiresAt =
      maxExpiry ?? new Date(Date.now() + (administrative ? 8 * 60 * minute : 14 * day));
    const session = await tx.userSession.create({
      data: {
        userId,
        administrative,
        authenticatedAt: adminVerifiedAt,
        tokenHash: digest(raw),
        expiresAt,
      },
      include: { user: { include: identity } },
    });
    return { raw, expiresAt, body: this.view(session, capabilities(session.user)) };
  }
  view(
    session: {
      expiresAt: Date;
      lastSeenAt: Date;
      administrative: boolean;
      user: {
        id: string;
        displayName: string;
        email: string;
        emailVerifiedAt: Date | null;
        createdAt: Date;
        phone: string | null;
        city: string | null;
        targetExam: string | null;
        targetYear: number | null;
        credential: { userId: string } | null;
        oauthAccounts: { provider: string }[];
      };
    },
    rights: { roles: string[]; permissions: string[] },
  ) {
    return {
      id: session.user.id,
      displayName: session.user.displayName,
      email: session.user.email,
      emailVerified: !!session.user.emailVerifiedAt,
      joinedAt: session.user.createdAt,
      phone: session.user.phone,
      city: session.user.city,
      targetExam: session.user.targetExam,
      targetYear: session.user.targetYear,
      administrative: session.administrative,
      hasPassword: !!session.user.credential,
      googleEnabled: !!this.settings.google,
      googleLinked: session.user.oauthAccounts.some((account) => account.provider === "GOOGLE"),
      ...rights,
      expiresAt: new Date(
        Math.min(
          session.expiresAt.getTime(),
          session.lastSeenAt.getTime() + (session.administrative ? 30 * minute : day),
        ),
      ),
    };
  }
  async revokeAll(tx: Transaction, userId: string) {
    await tx.adminPasskeyChallenge.deleteMany({ where: { userId } });
    await tx.userSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await tx.authEvent.create({ data: { userId, type: "ALL_SESSIONS_REVOKED" } });
  }
}
