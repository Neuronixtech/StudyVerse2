import { Inject, Injectable } from "@nestjs/common";
import type { Request } from "express";
import type { AppConfig } from "../config/app-config.js";
import { APP_CONFIG } from "../config/app-config.module.js";
import { boundedTransaction } from "../database/bounded-transaction.js";
import { PrismaService } from "../database/prisma.service.js";
import type { Transaction } from "../identity/security.js";
import { Sessions } from "../identity/session.service.js";
import { institutionOnly, subscriptionAt, subscriptionInactive } from "./institution.support.js";

const window = { id: true, startsAt: true, endsAt: true } as const;

/**
 * Institutional access, evaluated from current rows on every call. The institution is
 * derived from the authenticated session alone: no request field can name another
 * institution, category or owner. Access needs:
 *  - a non-administrative session of an ACTIVE account holding the INSTITUTION role,
 *    bound to an ACTIVE institution (suspension also suspends the account and revokes
 *    its sessions);
 *  - for content, a non-cancelled period with startsAt <= now < endsAt (server time);
 *  - and content limited to active grants of active categories (none means nothing).
 * Nothing is cached or carried in the session, so a change by the Owner applies to the
 * next request of an existing session.
 */
@Injectable()
export class InstitutionAccess {
  constructor(
    @Inject(Sessions) private readonly sessions: Sessions,
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** One bounded transaction, so a response is a consistent snapshot. */
  read<T>(work: (tx: Transaction) => Promise<T>) {
    return boundedTransaction(this.db, this.config.database.transactions, work);
  }

  /** As read, for work whose separate queries must all see the same instant. */
  snapshot<T>(work: (tx: Transaction) => Promise<T>) {
    return boundedTransaction(this.db, this.config.database.transactions, work, "RepeatableRead");
  }

  /**
   * The signed-in institution and its subscription state. Allowed while the
   * subscription is inactive: subscription information and renewal stay reachable.
   * With lock, the account row is locked FOR UPDATE and the institution FOR SHARE
   * (account before institution, the order the Owner's changes also use).
   */
  async principal(tx: Transaction, req: Request, lock = false) {
    const { user, session, rights } = await this.sessions.current(tx, req, "session", lock);
    if (session.administrative || !rights.roles.includes("INSTITUTION")) throw institutionOnly();
    if (lock)
      await tx.$queryRaw`SELECT id FROM institutions WHERE user_id = ${user.id}::uuid FOR SHARE`;
    const institution = await tx.institution.findUnique({
      where: { userId: user.id },
      select: { id: true, name: true, contactEmail: true, status: true },
    });
    if (!institution || institution.status !== "ACTIVE") throw institutionOnly();
    const now = new Date();
    const periods = await tx.institutionSubscription.findMany({
      where: { institutionId: institution.id, cancelledAt: null },
      select: window,
      orderBy: { startsAt: "asc" },
    });
    return { user, institution, now, subscription: subscriptionAt(periods, now) };
  }

  /** Active licences: grants not revoked, of categories that are not archived. */
  licences(tx: Transaction, institutionId: string) {
    return tx.institutionCategoryGrant.findMany({
      where: { institutionId, revokedAt: null, category: { isActive: true } },
      select: { category: { select: { id: true, name: true, slug: true } } },
      orderBy: [{ category: { name: "asc" } }, { categoryId: "asc" }],
    });
  }

  /**
   * Content access: the principal with a subscription period running now, and the ids
   * of its active licensed categories (possibly empty). Refused while expired, not
   * started or cancelled.
   */
  async entitled(tx: Transaction, req: Request, lock = false) {
    const principal = await this.principal(tx, req, lock);
    if (principal.subscription.state !== "active") throw subscriptionInactive();
    const licences = await this.licences(tx, principal.institution.id);
    return { ...principal, categories: licences.map((l) => l.category) };
  }

  /**
   * Whether an institution may have content of a category at this moment, for work done
   * later on its behalf, without a session: the same conditions as `entitled`.
   */
  async stillEntitled(tx: Transaction, institutionId: string, categoryId: string) {
    const now = new Date();
    const allowed = await tx.institution.count({
      where: {
        id: institutionId,
        status: "ACTIVE",
        user: { status: "ACTIVE" },
        periods: { some: { cancelledAt: null, startsAt: { lte: now }, endsAt: { gt: now } } },
        grants: { some: { categoryId, revokedAt: null, category: { isActive: true } } },
      },
    });
    return allowed > 0;
  }

  /**
   * Every institutional write runs here: entitlement is checked again inside the same
   * transaction that writes, with the account and institution locked, so a suspension,
   * cancellation, expiry or grant removal that commits first stops the write.
   */
  write<T>(
    req: Request,
    work: (
      tx: Transaction,
      access: Awaited<ReturnType<InstitutionAccess["entitled"]>>,
    ) => Promise<T>,
  ) {
    return this.read(async (tx) => work(tx, await this.entitled(tx, req, true)));
  }
}
