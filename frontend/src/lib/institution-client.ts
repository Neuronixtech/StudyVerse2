"use client";

import { identityApi, identityUpload } from "./identity-client";

/**
 * Institutional access (Photon Exam Phase 4.1). Everything here is decided by the server:
 * which institution is signed in comes from the session, never from these calls, and every
 * response reflects access at the moment of the request.
 */

/** A period: exact instants plus the inclusive local (India) dates the Owner entered. */
export type PeriodWindow = { id: string; startsAt: string; endsAt: string; startDate: string; endDate: string };
export type SubscriptionState = "active" | "scheduled" | "expired" | "none";
export type SubscriptionStatus = {
  state: SubscriptionState;
  current: PeriodWindow | null;
  /** Last local day of continuous access, counting back-to-back renewals. */
  accessEndDate: string | null;
  accessEndsAt: string | null;
  next: PeriodWindow | null;
  last: PeriodWindow | null;
};
export type CategoryRef = { id: string; name: string; slug: string };

export type InstitutionOverview = {
  institution: { id: string; name: string; contactEmail: string };
  subscription: SubscriptionStatus;
  licensedCategories: CategoryRef[];
};
export type CategoryDetail = {
  category: CategoryRef;
  syllabi: {
    versionId: string;
    name: string;
    academicYear: string;
    edition: number;
    board: string | null;
    level: string | null;
    /** First day of the academic year that runs now; null while its dates are not entered. */
    yearStartsOn: string | null;
    subjects: { id: string; label: string; chapterCount: number }[];
  }[];
};

/** One version of a logo. The bytes are private and read through `logoUrl`. */
export type Logo = { id: string; width: number; height: number };
/** What is printed on papers that are not finalized yet. */
export type Branding = { name: string; logo: Logo | null; edit: number };
export const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"];
export const LOGO_BYTES = 2 * 1024 * 1024;
type NewLogo = { mimeType: string; data: string; expectedEdit: number };
type Progress = (sent: number) => void;

export const institutionPortal = {
  overview: () => identityApi<InstitutionOverview>("institution/account"),
  categories: () => identityApi<{ items: CategoryRef[] }>("institution/categories"),
  category: (id: string) => identityApi<CategoryDetail>("institution/categories/" + encodeURIComponent(id)),
  branding: () => identityApi<Branding>("institution/branding"),
  uploadLogo: (logo: NewLogo, onProgress: Progress) => identityUpload<Branding>("institution/branding/logo", logo, onProgress),
  removeLogo: (expectedEdit: number) => identityApi<Branding>("institution/branding/logo/remove", "POST", { expectedEdit }),
  logoUrl: (logoId: string) => "/api/v1/institution/branding/logos/" + encodeURIComponent(logoId),
};

// ----------------------------------------------------------------------------
// Owner management
// ----------------------------------------------------------------------------

export type InstitutionStatus = "ACTIVE" | "SUSPENDED";
export type InstitutionSummary = {
  id: string;
  name: string;
  contactEmail: string;
  status: InstitutionStatus;
  hasAccount: boolean;
  subscription: SubscriptionStatus;
  categoryCount: number;
};
export type PeriodState = "active" | "scheduled" | "ended" | "cancelled";
export type InstitutionDetail = {
  id: string;
  name: string;
  contactEmail: string;
  status: InstitutionStatus;
  suspendedAt: string | null;
  suspensionReason: string | null;
  edit: number;
  logo: Logo | null;
  createdAt: string;
  account: { status: string; createdAt: string; lastLoginAt: string | null } | null;
  invitation: {
    id: string;
    status: "PENDING" | "ACCEPTED" | "REVOKED" | "EXPIRED";
    expiresAt: string;
    createdAt: string;
    acceptedAt: string | null;
  } | null;
  subscription: SubscriptionStatus;
  periods: (PeriodWindow & {
    state: PeriodState;
    note: string | null;
    createdAt: string;
    cancelledAt: string | null;
    cancellationReason: string | null;
  })[];
  categories: InstitutionGrant[];
  categoryHistory: InstitutionGrant[];
};
export type InstitutionGrant = {
  grantId: string;
  id: string;
  name: string;
  isActive: boolean;
  grantedAt: string;
  revokedAt: string | null;
};

const admin = <T>(path: string, method = "GET", body?: object) =>
  identityApi<T>("admin/institutions" + (path ? "/" + path : ""), method, body);

export const institutionAdmin = {
  list: (params: { q?: string; status?: "active" | "suspended" | "all"; offset?: number } = {}) => {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== "") search.set(key, String(value));
    const text = search.toString();
    return identityApi<{ items: InstitutionSummary[]; total: number; limit: number; offset: number }>(
      "admin/institutions" + (text ? "?" + text : ""),
    );
  },
  get: (id: string) => admin<InstitutionDetail>(id),
  create: (name: string, contactEmail: string) => admin<InstitutionDetail>("", "POST", { name, contactEmail }),
  invite: (id: string) => admin<InstitutionDetail>(`${id}/invitation`, "POST", {}),
  suspend: (id: string, reason: string) => admin<InstitutionDetail>(`${id}/suspend`, "POST", { reason }),
  reactivate: (id: string, reason: string) => admin<InstitutionDetail>(`${id}/reactivate`, "POST", { reason }),
  addPeriod: (id: string, period: { startDate: string; endDate: string; note?: string }) =>
    admin<InstitutionDetail>(`${id}/periods`, "POST", period),
  cancelPeriod: (id: string, periodId: string, reason: string) =>
    admin<InstitutionDetail>(`${id}/periods/${periodId}/cancel`, "POST", { reason }),
  replaceCategories: (id: string, categoryIds: string[], expectedEdit: number) =>
    admin<InstitutionDetail>(`${id}/categories`, "PUT", { categoryIds, expectedEdit }),
  rename: (id: string, name: string, expectedEdit: number) => admin<InstitutionDetail>(`${id}/name`, "PUT", { name, expectedEdit }),
  uploadLogo: (id: string, logo: NewLogo, onProgress: Progress) =>
    identityUpload<InstitutionDetail>(`admin/institutions/${id}/logo`, logo, onProgress),
  removeLogo: (id: string, expectedEdit: number) => admin<InstitutionDetail>(`${id}/logo/remove`, "POST", { expectedEdit }),
  logoUrl: (id: string, logoId: string) => `/api/v1/admin/institutions/${id}/logos/${encodeURIComponent(logoId)}`,
};

// ----------------------------------------------------------------------------
// Display: dates are local India dates (YYYY-MM-DD) chosen by the server.
// ----------------------------------------------------------------------------

const dateFormat = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const instantFormat = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "Asia/Kolkata",
});

/** "2027-03-31" → "31 Mar 2027" (a calendar date, shown as entered). */
export const formatLocalDate = (date: string) => dateFormat.format(new Date(date + "T00:00:00Z"));
/** An instant in India time, e.g. for invitation expiry. */
export const formatInstant = (instant: string) => instantFormat.format(new Date(instant)) + " IST";

const dayFormat = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
/** The day of an instant in India: "12 Dec 2026". */
export const formatDay = (instant: string) => dayFormat.format(new Date(instant));

/** One line describing a subscription, for lists and the institution's own page. */
export function subscriptionSummary(s: SubscriptionStatus) {
  switch (s.state) {
    case "active":
      return `Active until ${formatLocalDate(s.accessEndDate ?? s.current?.endDate ?? "")}`;
    case "scheduled":
      return s.next ? `Starts ${formatLocalDate(s.next.startDate)}` : "Scheduled";
    case "expired":
      return s.last ? `Ended ${formatLocalDate(s.last.endDate)}` : "Ended";
    default:
      return "Not active";
  }
}
export const subscriptionTone = (state: SubscriptionState) =>
  state === "active" ? "green" : state === "scheduled" ? "sky" : state === "expired" ? "amber" : "slate";

/** Today's date in India, as YYYY-MM-DD, to prefill date inputs. */
export function todayInIndia(now = new Date()) {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}
