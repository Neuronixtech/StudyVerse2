import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { Request } from "express";
import type { FieldError } from "../common/errors/problem-details.js";
import type { Prisma } from "../generated/prisma/client.js";
import type { Transaction } from "../identity/security.js";

/**
 * Staff permission conjunctions (AUTHORIZATION_SPEC.md). The Owner satisfies each, an
 * explicit DENY removes a key, and every change re-checks inside its transaction.
 */
export const QUESTION_READ = { mode: "all", keys: ["question.read"] } as const;
export const QUESTION_WRITE = { mode: "all", keys: ["question.read", "question.write"] } as const;
/** Writing an answer key or solution also needs the restricted read grant. */
export const QUESTION_WRITE_SECRET = {
  mode: "all",
  keys: ["question.read", "question.write", "question.answers.read"],
} as const;
export const QUESTION_ANSWERS = {
  mode: "all",
  keys: ["question.read", "question.answers.read"],
} as const;
export const QUESTION_REVIEW = {
  mode: "all",
  keys: ["question.read", "question.answers.read", "question.review"],
} as const;
export const QUESTION_PUBLISH = {
  mode: "all",
  keys: ["question.read", "question.publish"],
} as const;

export const LIST_LIMITS = { pageSize: 20, maxPageSize: 50, maxOffset: 10_000 } as const;

// ----- Stable problems the screens act on ------------------------------------------

export const questionNotFound = () => new NotFoundException("Question was not found.");
export const revisionNotFound = () => new NotFoundException("Question revision was not found.");
export const editConflict = () =>
  new ConflictException({
    message: "This question changed since you loaded it. Reload and try again.",
    code: "edit_conflict",
  });
export const invalidTransition = (message: string) =>
  new ConflictException({ message, code: "invalid_transition" });
export const incomplete = (errors: FieldError[]) =>
  new ConflictException({
    message: "The question is not ready for review. Complete the fields listed.",
    code: "incomplete",
    errors,
  });
export const invalidContent = (errors: FieldError[]) =>
  new BadRequestException({
    message: "The question content is invalid.",
    code: "invalid_content",
    errors,
  });
export const ownerOnly = () =>
  new ForbiddenException({
    message: "Only the Owner can archive or restore questions.",
    code: "owner_only",
  });
export const selfReview = () =>
  new ForbiddenException({
    message: "Questions you wrote or edited must be reviewed by someone else.",
    code: "self_review",
  });
export const selfReviewAcknowledgement = () =>
  new ConflictException({
    message:
      "You wrote or edited this question. Confirm that you have reviewed it yourself to approve it.",
    code: "self_review_unconfirmed",
  });
export const archivedQuestion = () =>
  new ConflictException({ message: "This question is archived.", code: "archived" });
export const openRevisionExists = () =>
  new ConflictException({
    message: "This question already has a revision in progress.",
    code: "open_revision",
  });
export const crossCategory = (message: string) =>
  new BadRequestException({ message, code: "cross_category" });
export const mediaUnavailable = () =>
  new ServiceUnavailableException({
    message: "Image storage is not configured on this server.",
    code: "media_unavailable",
  });
export const invalidImage = (message: string) =>
  new BadRequestException({ message, code: "invalid_image" });

// ----- Locks and history -----------------------------------------------------------

export type LockedItem = {
  id: string;
  category_id: string;
  edit: number;
  is_archived: boolean;
  current_revision_id: string | null;
  head_revision_id: string | null;
};

/**
 * Locks one Photon question for the rest of the transaction. Lock order for a request
 * is always the question before its revisions, so two writers cannot deadlock.
 */
export async function lockItem(tx: Transaction, itemId: string): Promise<LockedItem> {
  const [row] = await tx.$queryRaw<LockedItem[]>`
    SELECT id, category_id, edit, is_archived, current_revision_id, head_revision_id
      FROM question_bank_items
     WHERE id = ${itemId}::uuid AND cohort = 'PHOTON'
       FOR UPDATE`;
  if (!row) throw questionNotFound();
  return row;
}

/** The item a revision belongs to, without a lock (the caller then locks the item). */
export async function itemOfRevision(tx: Transaction, revisionId: string) {
  const found = await tx.questionRevision.findUnique({
    where: { id: revisionId },
    select: { itemId: true },
  });
  if (!found) throw revisionNotFound();
  return found.itemId;
}

export type QuestionAction =
  | "CREATED"
  | "EDITED"
  | "SUBMITTED"
  | "APPROVED"
  | "REJECTED"
  | "PUBLISHED"
  | "SUPERSEDED"
  | "REVISION_STARTED"
  | "DUPLICATED"
  | "DISCARDED"
  | "ARCHIVED"
  | "RESTORED";

/**
 * The question's own history and the platform audit log, in the same transaction as
 * the change, so all three commit or none does. Metadata names ids and states only:
 * never content, answers or solutions.
 */
export async function record(
  tx: Transaction,
  req: Request,
  actorId: string,
  event: {
    itemId: string;
    revisionId?: string | null;
    action: QuestionAction;
    reason?: string | null;
    digest?: string | null;
    metadata?: Prisma.InputJsonObject;
  },
) {
  await tx.questionEvent.create({
    data: {
      itemId: event.itemId,
      revisionId: event.revisionId ?? null,
      action: event.action,
      actorId,
      reason: event.reason ?? null,
      digest: event.digest ?? null,
    },
  });
  await audit(
    tx,
    req,
    actorId,
    "question." + event.action.toLowerCase(),
    "QuestionBankItem",
    event.itemId,
    {
      ...(event.revisionId ? { revisionId: event.revisionId } : {}),
      ...event.metadata,
    },
  );
}

export function audit(
  tx: Transaction,
  req: Request,
  actorUserId: string,
  action: string,
  targetType:
    | "QuestionBankItem"
    | "QuestionRevision"
    | "QuestionPassage"
    | "MediaAsset"
    | "ExamPaper"
    | "ExamBlueprint",
  targetId: string,
  metadata?: Prisma.InputJsonValue,
) {
  const id: unknown = Reflect.get(req, "id");
  return tx.auditLog.create({
    data: {
      actorUserId,
      action,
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
export function databaseProblem(error: unknown): never {
  const code = field(error, "code");
  const cause = field(field(field(error, "meta"), "driverAdapterError"), "cause");
  const state = field(cause, "originalCode") ?? field(cause, "code");
  if (code === "P2002" || state === "23505") throw openRevisionExists();
  if (code === "P2003" || state === "23503")
    throw new ConflictException({
      message: "A referenced record is missing or belongs to another exam category.",
      code: "invalid_reference",
    });
  if (state === "23000" || state === "23514")
    throw new ConflictException({
      message: "The change breaks a question bank rule.",
      code: "question_rule",
    });
  throw error;
}

/** A JSON value for Prisma, checked rather than asserted: documents are small and bounded. */
export function jsonInput(value: unknown): Prisma.InputJsonValue {
  if (!isJsonInput(value)) throw new Error("Not a JSON value.");
  return value;
}
function isJsonInput(value: unknown): value is Prisma.InputJsonValue {
  if (typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every((v: unknown) => v === null || isJsonInput(v));
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype)
    return Object.values(value).every(
      (v: unknown) => v === null || v === undefined || isJsonInput(v),
    );
  return false;
}
