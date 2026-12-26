"use client";

import { IdentityError, identityApi, type FieldError } from "./identity-client";

/** Server-evaluated grant that opens academic taxonomy management. */
export const TAXONOMY_MANAGE = "taxonomy.manage";
/** Read-only selectors also accept question readers. */
export const TAXONOMY_SELECT = [TAXONOMY_MANAGE, "question.read", "blueprint.manage"] as const;

export type Status = "active" | "archived" | "all";
export type Page<T> = { items: T[]; total: number; limit: number; offset: number };
export type Ref = { id: string; name: string; isActive: boolean };
type Stamped = { id: string; edit: number; createdAt: string; updatedAt: string };

export type Category = Stamped & { name: string; slug: string; description: string | null; isActive: boolean };
export type Subject = Stamped & { name: string; slug: string; isActive: boolean };
export type Board = Stamped & { code: string; name: string; isActive: boolean };
export type Level = Board & { position: number };
export type Programme = Stamped & { isActive: boolean; category: Ref; board: Ref | null; level: Ref | null };
export type VersionState = "DRAFT" | "ACTIVE" | "RETIRED";
export type VersionSummary = {
  id: string;
  edition: number;
  state: VersionState;
  edit: number;
  activatedAt: string | null;
  retiredAt: string | null;
  createdAt: string;
};
export type Syllabus = Stamped & {
  name: string;
  academicYear: string;
  /** First and last day of that year in India, once entered. */
  startsOn: string | null;
  endsOn: string | null;
  isActive: boolean;
  programme: Programme;
  versions: VersionSummary[];
};
export type Offering = Stamped & {
  syllabusVersionId: string;
  label: string;
  position: number;
  subject: Ref;
  chapterCount: number;
};
export type Version = VersionSummary & {
  syllabusId: string;
  syllabus: Omit<Syllabus, "versions">;
  labels: unknown;
  offerings: Offering[];
};
export type Topic = Stamped & { code: string; name: string; position: number; chapterId: string };
export type Chapter = Stamped & {
  code: string;
  name: string;
  position: number;
  offeringId: string;
  topicCount: number;
  topics?: Topic[];
};
export type Outline = Offering & { chapters: (Chapter & { topics: Topic[] })[] };
export type SearchHit = {
  kind: "chapter" | "topic";
  id: string;
  code: string;
  name: string;
  offeringId: string;
  chapterId: string;
  path: string;
};
export type PathOption = {
  versionId: string;
  edition: number;
  syllabusId: string;
  syllabus: string;
  academicYear: string;
  category: Ref;
  board: Ref | null;
  level: Ref | null;
};
export type Option = { id: string; name: string; code?: string };

/** A problem the API reported, with its stable code when there is one. */
export type Problem = { status: number; message: string; code?: string; errors?: FieldError[] };
export const problemOf = (error: unknown): Problem =>
  error instanceof IdentityError
    ? { status: error.status, message: error.message, code: error.code, ...(error.errors?.length ? { errors: error.errors } : {}) }
    : { status: 0, message: error instanceof Error ? error.message : "The request failed. Try again." };

/** True when the server refused because access changed (revoked, denied or signed out). */
export const accessLost = (problem: Problem) => problem.status === 401 || problem.status === 403;

type Query = Record<string, string | number | undefined>;
export function query(params: Query) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params))
    if (value !== undefined && value !== "") search.set(key, String(value));
  const text = search.toString();
  return text ? "?" + text : "";
}

const admin = <T>(path: string, method = "GET", body?: object) =>
  identityApi<T>("admin/taxonomy/" + path, method, body);
const select = <T>(path: string) => identityApi<T>("taxonomy/" + path);

export type CatalogueKind = "categories" | "subjects" | "boards" | "levels";
/**
 * Exam categories and subjects are shared with courses, tests and bookstore products.
 * Only the Owner changes them; the server enforces this for every change.
 */
export type SharedKind = "categories" | "subjects";
export const isShared = (kind: CatalogueKind): kind is SharedKind => kind === "categories" || kind === "subjects";
/** Where a shared entry is used, counted by the server across modules in any status. */
export type Impact = { courses: number; tests: number; products: number; programmes: number; syllabusEditions: number };
export type CatalogueEntry = Category | Subject | Board | Level;

export const taxonomyApi = {
  list: <T extends CatalogueEntry>(kind: CatalogueKind, params: Query) => admin<Page<T>>(kind + query(params)),
  create: <T>(kind: CatalogueKind | "programmes" | "syllabi", body: object) => admin<T>(kind, "POST", body),
  update: <T>(kind: CatalogueKind | "syllabi", id: string, body: object) => admin<T>(`${kind}/${id}`, "PATCH", body),
  archive: <T>(
    kind: CatalogueKind | "programmes" | "syllabi",
    id: string,
    expectedEdit: number,
    restore = false,
    acknowledgeImpact = false,
  ) =>
    admin<T>(
      `${kind}/${id}/${restore ? "restore" : "archive"}`,
      "POST",
      acknowledgeImpact ? { expectedEdit, acknowledgeImpact } : { expectedEdit },
    ),
  impact: (kind: SharedKind, id: string) => admin<Impact>(`${kind}/${id}/impact`),
  orderLevels: (ids: string[]) => admin<Level[]>("levels/order", "PUT", { ids }),

  programmes: (params: Query) => admin<Page<Programme>>("programmes" + query(params)),
  syllabi: (params: Query) => admin<Page<Syllabus>>("syllabi" + query(params)),
  syllabus: (id: string) => admin<Syllabus>("syllabi/" + id),
  createVersion: (syllabusId: string, cloneFromVersionId?: string) =>
    admin<Version>(`syllabi/${syllabusId}/versions`, "POST", cloneFromVersionId ? { cloneFromVersionId } : {}),
  version: (id: string) => admin<Version>("versions/" + id),
  activate: (id: string, expectedEdit: number) => admin<Version>(`versions/${id}/activate`, "POST", { expectedEdit }),
  retire: (id: string, expectedEdit: number) => admin<Version>(`versions/${id}/retire`, "POST", { expectedEdit }),
  search: (id: string, q: string) => admin<SearchHit[]>(`versions/${id}/search` + query({ q })),

  addOffering: (versionId: string, subjectId: string, label?: string) =>
    admin<Offering>(`versions/${versionId}/offerings`, "POST", label ? { subjectId, label } : { subjectId }),
  relabelOffering: (id: string, label: string, expectedEdit: number) =>
    admin<Offering>("offerings/" + id, "PATCH", { label, expectedEdit }),
  removeOffering: (id: string, expectedEdit: number) => admin<void>("offerings/" + id, "DELETE", { expectedEdit }),
  orderOfferings: (versionId: string, ids: string[]) =>
    admin<Offering[]>(`versions/${versionId}/offerings/order`, "PUT", { ids }),
  outline: (offeringId: string) => admin<Outline>(`offerings/${offeringId}/outline`),

  addChapter: (offeringId: string, code: string, name: string) =>
    admin<Chapter>(`offerings/${offeringId}/chapters`, "POST", { code, name }),
  updateChapter: (id: string, change: { code?: string; name?: string }, expectedEdit: number) =>
    admin<Chapter>("chapters/" + id, "PATCH", { ...change, expectedEdit }),
  removeChapter: (id: string, expectedEdit: number) => admin<void>("chapters/" + id, "DELETE", { expectedEdit }),
  orderChapters: (offeringId: string, ids: string[]) =>
    admin<Chapter[]>(`offerings/${offeringId}/chapters/order`, "PUT", { ids }),

  addTopic: (chapterId: string, code: string, name: string) =>
    admin<Topic>(`chapters/${chapterId}/topics`, "POST", { code, name }),
  updateTopic: (id: string, change: { code?: string; name?: string }, expectedEdit: number) =>
    admin<Topic>("topics/" + id, "PATCH", { ...change, expectedEdit }),
  removeTopic: (id: string, expectedEdit: number) => admin<void>("topics/" + id, "DELETE", { expectedEdit }),
  orderTopics: (chapterId: string, ids: string[]) => admin<Topic[]>(`chapters/${chapterId}/topics/order`, "PUT", { ids }),
};

/** Read-only selectors for later workflows; published editions only. */
export const taxonomySelectors = {
  categories: (params: { q?: string; limit?: number; offset?: number } = {}) =>
    select<Page<{ id: string; name: string; slug: string }>>("categories" + query({ limit: 50, ...params })),
  paths: (params: { categoryId?: string; boardId?: string; levelId?: string; q?: string; limit?: number; offset?: number }) =>
    select<Page<PathOption>>("paths" + query({ limit: 50, ...params })),
  offerings: (versionId: string) => select<Option[]>(`versions/${versionId}/offerings`),
  chapters: (offeringId: string) => select<Option[]>(`offerings/${offeringId}/chapters`),
  topics: (chapterId: string) => select<Option[]>(`chapters/${chapterId}/topics`),
};

/** Moves one item of a list up or down, returning the new id order (or null at an end). */
export function moved<T extends { id: string }>(items: T[], index: number, delta: -1 | 1): string[] | null {
  const target = index + delta;
  if (target < 0 || target >= items.length) return null;
  const ids = items.map((item) => item.id);
  [ids[index], ids[target]] = [ids[target], ids[index]];
  return ids;
}

/** Lower-case hyphenated slug from a display name, as the API accepts it. */
export const slugify = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 140);

export const programmeLabel = (p: Pick<Programme, "category" | "board" | "level">) =>
  [p.category.name, p.board?.name ?? "Any board", p.level?.name ?? "All levels"].join(" · ");
