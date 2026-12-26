import { HttpException, Inject, Injectable } from "@nestjs/common";
import type { Request } from "express";
import type { AppConfig } from "../config/app-config.js";
import { APP_CONFIG } from "../config/app-config.module.js";
import { boundedTransaction } from "../database/bounded-transaction.js";
import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import { Identity } from "../identity/identity.service.js";
import { AuthMail } from "../identity/mail.service.js";
import {
  day,
  digest,
  lockUser,
  normalizeEmail,
  randomProof,
  type Transaction,
} from "../identity/security.js";
import { Sessions } from "../identity/session.service.js";
import type {
  AddPeriodDto,
  BrandingEditDto,
  CreateInstitutionDto,
  InstitutionListQuery,
  RenameInstitutionDto,
  ReplaceCategoriesDto,
  UploadLogoDto,
} from "./institution.dto.js";
import { InstitutionLogos, logoView } from "./institution-logos.service.js";
import { normalizeLogo } from "./logo-image.js";
import {
  accountCollision,
  accountExists,
  audit,
  categoryUnavailable,
  duplicateInstitution,
  institutionNotFound,
  institutionSuspended,
  lockInstitution,
  overlaps,
  periodClosed,
  periodDates,
  periodOverlap,
  periodWindow,
  stateChanged,
  subscriptionAt,
  subscriptionView,
  windowView,
} from "./institution.support.js";

/** How long a password-setup invitation stays valid. */
export const INVITATION_LIFETIME_MS = 3 * day;
const PERIODS_SHOWN = 200;
const GRANTS_SHOWN = 500;

const detailSelect = {
  id: true,
  name: true,
  contactEmail: true,
  status: true,
  suspendedAt: true,
  suspensionReason: true,
  edit: true,
  logo: { select: { id: true, sha256: true, mimeType: true, width: true, height: true } },
  createdAt: true,
  user: { select: { status: true, createdAt: true, lastLoginAt: true } },
  invitations: {
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 1,
    select: { id: true, status: true, expiresAt: true, createdAt: true, acceptedAt: true },
  },
  periods: {
    orderBy: [{ startsAt: "desc" }, { id: "desc" }],
    take: PERIODS_SHOWN,
    select: {
      id: true,
      startsAt: true,
      endsAt: true,
      note: true,
      createdAt: true,
      cancelledAt: true,
      cancellationReason: true,
    },
  },
  grants: {
    orderBy: [{ grantedAt: "desc" }, { id: "desc" }],
    take: GRANTS_SHOWN,
    select: {
      id: true,
      grantedAt: true,
      revokedAt: true,
      category: { select: { id: true, name: true, isActive: true } },
    },
  },
} satisfies Prisma.InstitutionSelect;
type Detail = Prisma.InstitutionGetPayload<{ select: typeof detailSelect }>;

function detailView(row: Detail, now: Date) {
  const live = row.periods.filter((p) => !p.cancelledAt);
  const invitation = row.invitations[0] ?? null;
  const grant = (g: Detail["grants"][number]) => ({
    grantId: g.id,
    id: g.category.id,
    name: g.category.name,
    isActive: g.category.isActive,
    grantedAt: g.grantedAt,
    revokedAt: g.revokedAt,
  });
  return {
    id: row.id,
    name: row.name,
    contactEmail: row.contactEmail,
    status: row.status,
    suspendedAt: row.suspendedAt,
    suspensionReason: row.suspensionReason,
    edit: row.edit,
    logo: logoView(row.logo),
    createdAt: row.createdAt,
    account: row.user,
    invitation: invitation && {
      ...invitation,
      status:
        invitation.status === "PENDING" && invitation.expiresAt <= now
          ? "EXPIRED"
          : invitation.status,
    },
    subscription: subscriptionView(subscriptionAt(live, now)),
    periods: row.periods.map((p) => ({
      ...windowView(p),
      state: p.cancelledAt
        ? "cancelled"
        : p.endsAt <= now
          ? "ended"
          : p.startsAt > now
            ? "scheduled"
            : "active",
      note: p.note,
      createdAt: p.createdAt,
      cancelledAt: p.cancelledAt,
      cancellationReason: p.cancellationReason,
    })),
    categories: row.grants.filter((g) => !g.revokedAt).map(grant),
    categoryHistory: row.grants.filter((g) => g.revokedAt).map(grant),
  };
}

/**
 * Owner-only institution management. Every change re-checks the Owner's session inside
 * the transaction that writes, locks the institution row, and writes one audit entry
 * there, so either all of it commits or none does. Periods and grants are only ever
 * added, cancelled or revoked; earlier decisions stay on record.
 */
@Injectable()
export class InstitutionAdmin {
  constructor(
    @Inject(Sessions) private readonly sessions: Sessions,
    @Inject(Identity) private readonly identity: Identity,
    @Inject(AuthMail) private readonly mail: AuthMail,
    @Inject(InstitutionLogos) private readonly logos: InstitutionLogos,
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private transaction<T>(work: (tx: Transaction) => Promise<T>) {
    return boundedTransaction(this.db, this.config.database.transactions, work);
  }

  /** A change by the Owner; the session and Owner role are re-checked in this transaction. */
  private change<T>(req: Request, work: (tx: Transaction, ownerId: string) => Promise<T>) {
    return this.transaction(async (tx) => {
      const { user } = await this.sessions.current(tx, req, "owner", true);
      try {
        return await work(tx, user.id);
      } catch (error) {
        throw translate(error);
      }
    });
  }

  private async detail(tx: Transaction, id: string) {
    const row = await tx.institution.findUnique({ where: { id }, select: detailSelect });
    if (!row) throw institutionNotFound();
    return detailView(row, new Date());
  }

  list(req: Request, query: InstitutionListQuery) {
    const limit = query.limit ?? 50;
    const offset = query.offset ?? 0;
    const where: Prisma.InstitutionWhereInput = {
      ...(query.status && query.status !== "all"
        ? { status: query.status === "active" ? "ACTIVE" : "SUSPENDED" }
        : {}),
      ...(query.q
        ? {
            OR: [
              { name: { contains: query.q, mode: "insensitive" } },
              { contactEmail: { contains: query.q, mode: "insensitive" } },
            ],
          }
        : {}),
    };
    return this.transaction(async (tx) => {
      await this.sessions.current(tx, req, "owner");
      const total = await tx.institution.count({ where });
      const rows =
        total > offset
          ? await tx.institution.findMany({
              where,
              take: limit,
              skip: offset,
              orderBy: [{ name: "asc" }, { id: "asc" }],
              select: {
                id: true,
                name: true,
                contactEmail: true,
                status: true,
                userId: true,
                periods: {
                  where: { cancelledAt: null },
                  select: { id: true, startsAt: true, endsAt: true },
                  take: PERIODS_SHOWN,
                  orderBy: { startsAt: "desc" },
                },
                _count: { select: { grants: { where: { revokedAt: null } } } },
              },
            })
          : [];
      const now = new Date();
      return {
        items: rows.map((r) => ({
          id: r.id,
          name: r.name,
          contactEmail: r.contactEmail,
          status: r.status,
          hasAccount: !!r.userId,
          subscription: subscriptionView(subscriptionAt(r.periods, now)),
          categoryCount: r._count.grants,
        })),
        total,
        limit,
        offset,
      };
    });
  }

  get(req: Request, id: string) {
    return this.transaction(async (tx) => {
      await this.sessions.current(tx, req, "owner");
      return this.detail(tx, id);
    });
  }

  /**
   * A new institution with a unique contact email. Never attaches to, or converts, an
   * existing account: an email that already has an account or a pending Staff
   * invitation is refused.
   */
  create(req: Request, data: CreateInstitutionDto) {
    const email = normalizeEmail(data.contactEmail);
    return this.change(req, async (tx, ownerId) => {
      // The same lock as Staff invitations and Google sign-up for this address.
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${email}, 4321))`;
      if (
        await tx.institution.findUnique({
          where: { normalizedContactEmail: email },
          select: { id: true },
        })
      )
        throw duplicateInstitution();
      await this.assertEmailFree(tx, email);
      const created = await tx.institution.create({
        data: {
          name: data.name,
          contactEmail: data.contactEmail,
          normalizedContactEmail: email,
          createdById: ownerId,
        },
        select: { id: true },
      });
      await audit(tx, req, ownerId, "create", created.id, { name: data.name });
      return this.detail(tx, created.id);
    });
  }

  private async assertEmailFree(tx: Transaction, email: string) {
    // Sequential: an interactive transaction runs on one connection.
    const account = await tx.user.findUnique({
      where: { normalizedEmail: email },
      select: { id: true },
    });
    const staffInvitation = await tx.adminInvitation.findFirst({
      where: { normalizedEmail: email, status: "PENDING", expiresAt: { gt: new Date() } },
      select: { id: true },
    });
    if (account || staffInvitation) throw accountCollision();
  }

  /**
   * Sends a new single-use password-setup invitation. Any earlier live invitation is
   * revoked, so only the newest link works. Refused once the account exists, while
   * suspended, or when the email has since been taken by another account.
   */
  invite(req: Request, id: string) {
    return this.change(req, async (tx, ownerId) => {
      const row = await lockInstitution(tx, id);
      if (row.status !== "ACTIVE") throw institutionSuspended();
      if (row.user_id) throw accountExists();
      const institution = await tx.institution.findUniqueOrThrow({
        where: { id },
        select: { normalizedContactEmail: true },
      });
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${institution.normalizedContactEmail}, 4321))`;
      await this.assertEmailFree(tx, institution.normalizedContactEmail);
      const now = new Date();
      await tx.institutionInvitation.updateMany({
        where: { institutionId: id, status: "PENDING", expiresAt: { lte: now } },
        data: { status: "EXPIRED" },
      });
      const replaced = await tx.institutionInvitation.updateMany({
        where: { institutionId: id, status: "PENDING" },
        data: { status: "REVOKED", revokedAt: now },
      });
      const invitation = await tx.institutionInvitation.create({
        data: {
          institutionId: id,
          invitedById: ownerId,
          // Replaced by the outbox when the email is sent; never sent or logged itself.
          tokenHash: digest(randomProof()),
          expiresAt: new Date(now.getTime() + INVITATION_LIFETIME_MS),
        },
        select: { id: true },
      });
      await this.mail.enqueue(tx, "INSTITUTION_INVITATION", invitation.id);
      await audit(tx, req, ownerId, "invitation.send", id, {
        invitationId: invitation.id,
        replaced: replaced.count,
      });
      return this.detail(tx, id);
    });
  }

  /**
   * Suspension blocks all institutional access at once: the account is suspended, its
   * sessions, reset links and pending mail are revoked, and any live invitation is
   * revoked. Reactivation restores sign-in; access again follows periods and grants.
   */
  setStatus(req: Request, id: string, suspend: boolean, reason: string) {
    return this.change(req, async (tx, ownerId) => {
      // Lock order: the account before the institution, as institutional writes do.
      const before = await tx.institution.findUnique({ where: { id }, select: { userId: true } });
      if (!before) throw institutionNotFound();
      if (before.userId) await lockUser(tx, before.userId);
      const row = await lockInstitution(tx, id);
      if (row.user_id !== before.userId) throw stateChanged();
      if (row.status !== (suspend ? "ACTIVE" : "SUSPENDED")) throw stateChanged();
      const now = new Date();
      await tx.institution.update({
        where: { id },
        data: suspend
          ? {
              status: "SUSPENDED",
              suspendedAt: now,
              suspensionReason: reason,
              edit: { increment: 1 },
            }
          : { status: "ACTIVE", suspendedAt: null, suspensionReason: null, edit: { increment: 1 } },
      });
      if (suspend) {
        await tx.institutionInvitation.updateMany({
          where: { institutionId: id, status: "PENDING" },
          data: { status: "REVOKED", revokedAt: now },
        });
      }
      if (row.user_id) {
        await tx.user.update({
          where: { id: row.user_id },
          data: { status: suspend ? "SUSPENDED" : "ACTIVE" },
        });
        if (suspend) await this.identity.invalidate(tx, row.user_id);
        else
          await tx.authEvent.create({ data: { type: "ACCOUNT_REACTIVATED", userId: row.user_id } });
      }
      await audit(tx, req, ownerId, suspend ? "suspend" : "reactivate", id, { reason });
      return this.detail(tx, id);
    });
  }

  /**
   * The name shown to the institution and printed on its papers from now on. Finalized
   * papers keep the name they were finalized with.
   */
  rename(req: Request, id: string, { name, expectedEdit }: RenameInstitutionDto) {
    return this.change(req, async (tx, ownerId) => {
      const row = await lockInstitution(tx, id);
      if (row.edit !== expectedEdit) throw stateChanged();
      const before = await tx.institution.findUniqueOrThrow({
        where: { id },
        select: { name: true },
      });
      if (before.name !== name) {
        await tx.institution.update({ where: { id }, data: { name, edit: { increment: 1 } } });
        await audit(tx, req, ownerId, "rename", id, { before: before.name, after: name });
      }
      return this.detail(tx, id);
    });
  }

  /** A new current logo. The Owner is checked before the image is decoded, and again to write. */
  async uploadLogo(req: Request, id: string, data: UploadLogoDto) {
    await this.get(req, id);
    const image = await normalizeLogo(data.data, data.mimeType);
    return this.logos.storing((store) =>
      this.change(req, async (tx, ownerId) => {
        await lockInstitution(tx, id);
        const logoId = await store(tx, id, ownerId, image);
        await this.logos.choose(tx, req, ownerId, id, logoId, data.expectedEdit);
        return this.detail(tx, id);
      }),
    );
  }

  removeLogo(req: Request, id: string, { expectedEdit }: BrandingEditDto) {
    return this.change(req, async (tx, ownerId) => {
      await lockInstitution(tx, id);
      await this.logos.choose(tx, req, ownerId, id, null, expectedEdit);
      return this.detail(tx, id);
    });
  }

  logo(req: Request, id: string, logoId: string) {
    return this.transaction(async (tx) => {
      await this.sessions.current(tx, req, "owner");
      return this.logos.bytes(tx, id, logoId);
    });
  }

  /** A dated period from whole local dates; it may not overlap a live period. */
  addPeriod(req: Request, id: string, data: AddPeriodDto) {
    const window = periodWindow(data.startDate, data.endDate);
    return this.change(req, async (tx, ownerId) => {
      await lockInstitution(tx, id);
      const live = await tx.institutionSubscription.findMany({
        where: {
          institutionId: id,
          cancelledAt: null,
          endsAt: { gt: window.startsAt },
          startsAt: { lt: window.endsAt },
        },
        select: { startsAt: true, endsAt: true },
      });
      if (live.some((p) => overlaps(p, window))) throw periodOverlap();
      const period = await tx.institutionSubscription.create({
        data: { institutionId: id, ...window, note: data.note ?? null, createdById: ownerId },
        select: { id: true },
      });
      await audit(tx, req, ownerId, "period.add", id, {
        periodId: period.id,
        startsAt: window.startsAt.toISOString(),
        endsAt: window.endsAt.toISOString(),
        ...periodDates(window),
      });
      return this.detail(tx, id);
    });
  }

  /** Cancels a period (a recording mistake or a withdrawn subscription). Kept on record. */
  cancelPeriod(req: Request, id: string, periodId: string, reason: string) {
    return this.change(req, async (tx, ownerId) => {
      await lockInstitution(tx, id);
      const period = await tx.institutionSubscription.findFirst({
        where: { id: periodId, institutionId: id },
        select: { cancelledAt: true },
      });
      if (!period) throw institutionNotFound();
      if (period.cancelledAt) throw periodClosed();
      await tx.institutionSubscription.update({
        where: { id: periodId },
        data: { cancelledAt: new Date(), cancelledById: ownerId, cancellationReason: reason },
      });
      await audit(tx, req, ownerId, "period.cancel", id, { periodId, reason });
      return this.detail(tx, id);
    });
  }

  /**
   * Replaces the set of licensed categories. Removed categories are revoked (kept as
   * history); added ones must be active. Guarded by the institution's edit counter.
   */
  replaceCategories(req: Request, id: string, data: ReplaceCategoriesDto) {
    return this.change(req, async (tx, ownerId) => {
      const row = await lockInstitution(tx, id);
      if (row.edit !== data.expectedEdit) throw stateChanged();
      const active = await tx.institutionCategoryGrant.findMany({
        where: { institutionId: id, revokedAt: null },
        select: { id: true, categoryId: true },
      });
      const before = active.map((g) => g.categoryId).toSorted();
      const after = [...data.categoryIds].toSorted();
      const added = after.filter((c) => !before.includes(c));
      const removed = active.filter((g) => !after.includes(g.categoryId));
      if (added.length) {
        // Hold the categories so they cannot be archived until this grant commits.
        const usable = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM exam_categories WHERE id = ANY(${added}::uuid[]) AND is_active FOR SHARE`;
        if (usable.length !== added.length) throw categoryUnavailable();
      }
      const now = new Date();
      if (removed.length)
        await tx.institutionCategoryGrant.updateMany({
          where: { id: { in: removed.map((g) => g.id) }, revokedAt: null },
          data: { revokedAt: now, revokedById: ownerId },
        });
      if (added.length)
        await tx.institutionCategoryGrant.createMany({
          data: added.map((categoryId) => ({
            institutionId: id,
            categoryId,
            grantedById: ownerId,
            grantedAt: now,
          })),
        });
      await tx.institution.update({ where: { id }, data: { edit: { increment: 1 } } });
      await audit(tx, req, ownerId, "categories.replace", id, {
        before,
        after,
        added,
        removed: removed.map((g) => g.categoryId).toSorted(),
        edit: row.edit + 1,
      });
      return this.detail(tx, id);
    });
  }
}

const field = (value: unknown, key: string): unknown =>
  value && typeof value === "object" ? Reflect.get(value, key) : undefined;

/** A unique rule a concurrent writer won becomes the matching stable problem. */
function translate(error: unknown): unknown {
  if (error instanceof HttpException) return error;
  const code = field(error, "code");
  const cause = field(field(field(error, "meta"), "driverAdapterError"), "cause");
  const state = field(cause, "originalCode") ?? field(cause, "code");
  if (code === "P2002" || state === "23505") {
    const raw = field(cause, "originalMessage") ?? field(error, "message");
    const text = typeof raw === "string" ? raw : "";
    if (/normalized_contact_email/.test(text)) return duplicateInstitution();
    return stateChanged();
  }
  return error;
}
