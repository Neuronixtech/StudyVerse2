import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import type { Request } from "express";
import type { Prisma } from "../generated/prisma/client.js";
import type { Transaction } from "../identity/security.js";

// -----------------------------------------------------------------------------
// Dates. Instants are stored and compared in UTC. Owners enter and read whole dates
// in India Standard Time (Asia/Kolkata), which has a fixed +05:30 offset and no
// daylight saving time, so a local midnight is always 18:30 UTC the previous day.
// -----------------------------------------------------------------------------

export const LOCAL_TIME_ZONE = "Asia/Kolkata";
const OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The instant a local calendar date (YYYY-MM-DD) begins, or null if it is not a real date. */
export function localMidnight(date: string): Date | null {
  const match = DATE.exec(date);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const utc = Date.UTC(year, month - 1, day);
  const check = new Date(utc);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  )
    return null;
  return new Date(utc - OFFSET_MS);
}

/** The local calendar date (YYYY-MM-DD) containing an instant. */
export function localDate(instant: Date): string {
  return new Date(instant.getTime() + OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * A period from whole local dates. The end date is inclusive in the UI, so access ends
 * at the next local midnight: 1 to 31 March is [1 March 00:00 IST, 1 April 00:00 IST).
 */
export function periodWindow(startDate: string, endDate: string) {
  const startsAt = localMidnight(startDate);
  const lastDay = localMidnight(endDate);
  if (!startsAt || !lastDay)
    throw new BadRequestException({ message: "Enter real calendar dates.", code: "invalid_date" });
  const endsAt = new Date(lastDay.getTime() + DAY_MS);
  if (endsAt <= startsAt)
    throw new BadRequestException({
      message: "The last day cannot be before the first day.",
      code: "invalid_period",
    });
  return { startsAt, endsAt };
}

/** The inclusive local dates a period covers, for display. */
export function periodDates(period: { startsAt: Date; endsAt: Date }) {
  return {
    startDate: localDate(period.startsAt),
    endDate: localDate(new Date(period.endsAt.getTime() - 1)),
  };
}

// -----------------------------------------------------------------------------
// Subscription state from the non-cancelled periods, at one server instant.
// -----------------------------------------------------------------------------

export type Window = { id: string; startsAt: Date; endsAt: Date };
export type SubscriptionState = "active" | "scheduled" | "expired" | "none";
export type Subscription<P extends Window = Window> = {
  state: SubscriptionState;
  /** The period containing the instant: startsAt <= at < endsAt. */
  current: P | null;
  /** When access actually stops: the end of the current period and any back-to-back renewals. */
  accessEndsAt: Date | null;
  /** The next period that has not started. */
  next: P | null;
  /** The most recent period that has ended. */
  last: P | null;
};

export function subscriptionAt<P extends Window>(periods: readonly P[], at: Date): Subscription<P> {
  const t = at.getTime();
  const byStart = periods.toSorted((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const current = byStart.find((p) => p.startsAt.getTime() <= t && t < p.endsAt.getTime()) ?? null;
  const next = byStart.find((p) => p.startsAt.getTime() > t) ?? null;
  const ended = byStart.filter((p) => p.endsAt.getTime() <= t);
  const last = ended.length ? ended.reduce((a, b) => (b.endsAt > a.endsAt ? b : a)) : null;
  let accessEndsAt: Date | null = null;
  if (current) {
    let end = current.endsAt.getTime();
    // Follow periods that start no later than the access end, so a renewal entered
    // in advance shows as one continuous expiry date.
    for (let extended = true; extended;) {
      extended = false;
      for (const p of byStart) {
        if (p.startsAt.getTime() <= end && p.endsAt.getTime() > end) {
          end = p.endsAt.getTime();
          extended = true;
        }
      }
    }
    accessEndsAt = new Date(end);
  }
  const state: SubscriptionState = current
    ? "active"
    : next
      ? "scheduled"
      : last
        ? "expired"
        : "none";
  return { state, current, accessEndsAt, next, last };
}

/** A period as the API shows it: exact instants plus the inclusive local dates. */
export const windowView = (p: Window) => ({
  id: p.id,
  startsAt: p.startsAt,
  endsAt: p.endsAt,
  ...periodDates(p),
});

export function subscriptionView(s: Subscription) {
  return {
    state: s.state,
    current: s.current && windowView(s.current),
    accessEndsAt: s.accessEndsAt,
    accessEndDate:
      s.accessEndsAt && periodDates({ startsAt: s.accessEndsAt, endsAt: s.accessEndsAt }).endDate,
    next: s.next && windowView(s.next),
    last: s.last && windowView(s.last),
  };
}

/** Do two half-open windows share an instant? */
export const overlaps = (
  a: { startsAt: Date; endsAt: Date },
  b: { startsAt: Date; endsAt: Date },
) => a.startsAt < b.endsAt && b.startsAt < a.endsAt;

// -----------------------------------------------------------------------------
// Scope. A licence list filters content by category; an empty list matches nothing.
// -----------------------------------------------------------------------------

/**
 * Prisma filter on a category id column. Always an explicit `in` list, so an
 * institution without licences gets zero rows, never "all categories".
 */
export function licensed(categoryIds: readonly string[]): { in: string[] } {
  if (!Array.isArray(categoryIds)) throw new Error("A licence list is required.");
  return { in: [...categoryIds] };
}

// -----------------------------------------------------------------------------
// Stable problems the screens act on.
// -----------------------------------------------------------------------------

export const institutionOnly = () =>
  new ForbiddenException({
    message: "This page is for institution accounts.",
    code: "institution_only",
  });
export const subscriptionInactive = () =>
  new ForbiddenException({
    message: "Your subscription is not active. Contact Photon Educare to renew.",
    code: "subscription_inactive",
  });
export const notLicensed = () =>
  new NotFoundException("This category is not part of your subscription.");
export const institutionNotFound = () => new NotFoundException("Institution was not found.");
export const duplicateInstitution = () =>
  new ConflictException({
    message: "An institution with this contact email already exists.",
    code: "duplicate",
  });
export const accountCollision = () =>
  new ConflictException({
    message:
      "This email already belongs to an account or a pending Staff invitation. Use a different contact email.",
    code: "account_collision",
  });
export const accountExists = () =>
  new ConflictException({
    message: "This institution has already set up its account.",
    code: "account_exists",
  });
export const institutionSuspended = () =>
  new ConflictException({
    message: "Reactivate the institution first.",
    code: "institution_suspended",
  });
export const stateChanged = () =>
  new ConflictException({
    message: "The institution changed since you loaded it. Reload and try again.",
    code: "edit_conflict",
  });
export const periodOverlap = () =>
  new ConflictException({
    message: "This period overlaps another period. Cancel that one first or choose other dates.",
    code: "period_overlap",
  });
export const periodClosed = () =>
  new ConflictException({ message: "This period is already cancelled.", code: "period_cancelled" });
export const categoryUnavailable = () =>
  new ConflictException({
    message: "Only active exam categories can be assigned.",
    code: "archived_reference",
  });

// -----------------------------------------------------------------------------
// Locks and audit, in the transaction that changes the records.
// -----------------------------------------------------------------------------

/** Locks the institution row for the rest of the transaction, or 404. */
export async function lockInstitution(tx: Transaction, id: string) {
  const rows = await tx.$queryRaw<
    { id: string; user_id: string | null; status: string; edit: number }[]
  >`
    SELECT id, user_id, status, edit FROM institutions WHERE id = ${id}::uuid FOR UPDATE`;
  const row = rows[0];
  if (!row) throw institutionNotFound();
  return row;
}

export function audit(
  tx: Transaction,
  req: Request,
  actorUserId: string,
  action: string,
  institutionId: string,
  metadata?: Prisma.InputJsonValue,
) {
  const id: unknown = Reflect.get(req, "id");
  return tx.auditLog.create({
    data: {
      actorUserId,
      action: "institution." + action,
      targetType: "Institution",
      targetId: institutionId,
      ...(metadata === undefined ? {} : { metadata }),
      ...(typeof id === "string" ? { requestId: id.slice(0, 100) } : {}),
    },
  });
}
