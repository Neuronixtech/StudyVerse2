import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import type { Request } from "express";
import type { Prisma } from "../generated/prisma/client.js";
import type { Transaction } from "../identity/security.js";

/** Staff (and the Owner) need this registered permission for every management route. */
export const TAXONOMY_MANAGE = { mode: "all", keys: ["taxonomy.manage"] } as const;
/**
 * Read-only selectors for later workflows (question bank, blueprints). Question readers
 * and blueprint authors can use them without being able to change the taxonomy.
 */
export const TAXONOMY_SELECT = {
  mode: "any",
  keys: ["taxonomy.manage", "question.read", "blueprint.manage"],
} as const;

/** Size limits that keep every hierarchy response and clone bounded. */
export const LIMITS = {
  pageSize: 50,
  maxPageSize: 100,
  maxOffset: 10_000,
  levels: 200,
  editionsPerSyllabus: 100,
  offeringsPerVersion: 30,
  chaptersPerOffering: 100,
  topicsPerChapter: 100,
  chaptersPerVersion: 600,
  topicsPerVersion: 3000,
  searchResults: 50,
} as const;

// Stable problem codes the management screen acts on.
export const editConflict = () =>
  new ConflictException({
    message: "This record changed since you loaded it. Reload and try again.",
    code: "edit_conflict",
  });
export const duplicate = (what: string) =>
  new ConflictException({ message: `${what} already exists.`, code: "duplicate" });
export const archivedReference = (what: string) =>
  new ConflictException({ message: `${what} is archived.`, code: "archived_reference" });
export const sealed = () =>
  new ConflictException({
    message:
      "This syllabus version is no longer a draft, so its subjects, chapters and topics cannot change.",
    code: "syllabus_sealed",
  });
export const invalidTransition = (message: string) =>
  new ConflictException({ message, code: "invalid_transition" });
export const limitReached = (message: string) =>
  new ConflictException({ message, code: "limit_reached" });
export const invalidPeriod = (message: string) =>
  new BadRequestException({ message, code: "invalid_period" });
export const invalidOrder = () =>
  new ConflictException({
    message: "The list changed since you loaded it. Reload and arrange it again.",
    code: "invalid_order",
  });
export const inUse = (message: string) => new ConflictException({ message, code: "in_use" });
export const activationRequirements = (message: string) =>
  new ConflictException({ message, code: "activation_requirements" });
export const crossCategory = (message: string) =>
  new BadRequestException({ message, code: "cross_category" });
export const incompatibleSource = (message: string) =>
  new BadRequestException({ message, code: "incompatible_source" });
export const notPlaceable = () =>
  new ConflictException({
    message:
      "New placements need an active edition of an active syllabus, programme and exam category.",
    code: "not_placeable",
  });
export const crossModuleImpact = (message: string) =>
  new ConflictException({ message, code: "cross_module_impact" });
export const notFound = (what: string) => new NotFoundException(`${what} was not found.`);

/** Tables whose rows the service locks. A fixed list: names never come from input. */
const LOCKABLE = [
  "exam_categories",
  "subjects",
  "boards",
  "academic_levels",
  "academic_programmes",
  "syllabi",
  "syllabus_versions",
  "offerings",
  "chapters",
  "topics",
] as const;
export type Lockable = (typeof LOCKABLE)[number];

/**
 * Locks one row for the rest of the transaction and returns its edit counter. Lock
 * order for one request is always parent before child: syllabus, version, offering,
 * chapter, topic. Catalogue rows that are only referenced are locked FOR SHARE so they
 * cannot be archived until the referencing write commits.
 */
export type LockedRow = {
  id: string;
  edit: number;
  is_active?: boolean;
  state?: string;
  category_id?: string;
  board_id?: string | null;
  level_id?: string | null;
  programme_id?: string;
  syllabus_id?: string;
  syllabus_version_id?: string;
  offering_id?: string;
  chapter_id?: string;
  subject_id?: string;
  activated_at?: Date | null;
};

export async function lockRow(
  tx: Transaction,
  table: Lockable,
  id: string,
  what: string,
  mode: "update" | "share" = "update",
): Promise<LockedRow> {
  if (!LOCKABLE.includes(table)) throw new Error("Unsupported table.");
  const rows = await tx.$queryRawUnsafe<LockedRow[]>(
    `SELECT * FROM "${table}" WHERE "id" = $1::uuid FOR ${mode === "update" ? "UPDATE" : "SHARE"}`,
    id,
  );
  const row = rows[0];
  if (!row) throw notFound(what);
  return row;
}

export function checkEdit(row: { edit: number }, expected: number) {
  if (row.edit !== expected) throw editConflict();
}

/** Serializes name checks within one catalogue list (case-insensitive names). */
export async function lockList(tx: Transaction, list: string) {
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${"taxonomy:" + list}, 0))`;
}

export type AuditTarget =
  | "ExamCategory"
  | "Subject"
  | "Board"
  | "AcademicLevel"
  | "AcademicProgramme"
  | "Syllabus"
  | "SyllabusVersion"
  | "Offering"
  | "Chapter"
  | "Topic";

/** Same transaction as the change it records, so both commit or neither does. */
export function audit(
  tx: Transaction,
  req: Request,
  actorUserId: string,
  action: string,
  targetType: AuditTarget,
  targetId: string,
  metadata?: Prisma.InputJsonValue,
) {
  const id: unknown = Reflect.get(req, "id");
  return tx.auditLog.create({
    data: {
      actorUserId,
      action: "taxonomy." + action,
      targetType,
      targetId,
      ...(metadata === undefined ? {} : { metadata }),
      ...(typeof id === "string" ? { requestId: id.slice(0, 100) } : {}),
    },
  });
}

const field = (value: unknown, key: string): unknown =>
  value && typeof value === "object" ? Reflect.get(value, key) : undefined;

/**
 * Turns a database rule the service did not catch first (a concurrent writer won) into
 * a stable problem. Anything else is rethrown unchanged.
 */
export function databaseProblem(error: unknown, what = "This record"): never {
  const code = field(error, "code");
  const cause = field(field(field(error, "meta"), "driverAdapterError"), "cause");
  const state = field(cause, "originalCode") ?? field(cause, "code");
  if (code === "P2002" || state === "23505") throw duplicate(what);
  if (code === "P2003" || state === "23503")
    throw new ConflictException({
      message: "A referenced record is missing or still in use.",
      code: "invalid_reference",
    });
  if (state === "23000" || state === "23514") {
    const text = field(cause, "originalMessage") ?? field(error, "message");
    const message = typeof text === "string" ? text : "";
    if (/cannot change: the version is/.test(message)) throw sealed();
    throw new ConflictException({
      message: "The change breaks an academic taxonomy rule.",
      code: "taxonomy_rule",
    });
  }
  throw error;
}

export type Page = { limit?: number; offset?: number };
export function page({ limit, offset }: Page) {
  return { limit: limit ?? LIMITS.pageSize, offset: offset ?? 0 };
}

export const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && new Set([...a, ...b]).size === a.length;
