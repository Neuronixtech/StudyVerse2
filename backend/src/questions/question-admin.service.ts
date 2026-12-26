import { randomInt } from "node:crypto";
import { HttpException, Inject, Injectable } from "@nestjs/common";
import type { Request } from "express";
import type { AppConfig } from "../config/app-config.js";
import { APP_CONFIG } from "../config/app-config.module.js";
import { boundedTransaction } from "../database/bounded-transaction.js";
import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";
import { Authorization, type AuthorizedActor } from "../identity/authorization.js";
import type { Transaction } from "../identity/security.js";
import { TaxonomySelectors } from "../taxonomy/selectors.service.js";
import type { FieldError } from "../common/errors/problem-details.js";
import {
  assetUses,
  completeness,
  digestOf,
  readDraft,
  readSecret,
  searchTextOf,
  type ContentInput,
  type Draft,
  type Secret,
} from "./question-rules.js";
import type {
  AdminQuestionQuery,
  ApproveDto,
  CreateQuestionDto,
  OptionalReasonDto,
  ReasonDto,
  SaveDraftDto,
} from "./question.dto.js";
import {
  LIST_LIMITS,
  QUESTION_ANSWERS,
  QUESTION_PUBLISH,
  QUESTION_REVIEW,
  QUESTION_WRITE,
  QUESTION_WRITE_SECRET,
  archivedQuestion,
  databaseProblem,
  editConflict,
  incomplete,
  invalidContent,
  invalidTransition,
  itemOfRevision,
  jsonInput,
  lockItem,
  openRevisionExists,
  questionNotFound,
  record,
  revisionNotFound,
  ownerOnly,
  selfReview,
  selfReviewAcknowledgement,
  type LockedItem,
} from "./question.support.js";
import {
  eventOut,
  eventSelect,
  excerpt,
  placementLabels,
  placementOut,
  revisionOut,
  revisionSelect,
  revisionSummarySelect,
} from "./question.views.js";

type Placement = {
  versionId: string;
  offeringId: string;
  chapterId: string | null;
  topicId: string | null;
};
type StoredRevision = Prisma.QuestionRevisionGetPayload<{ select: typeof storedSelect }>;
const storedSelect = {
  id: true,
  itemId: true,
  categoryId: true,
  number: true,
  state: true,
  edit: true,
  digest: true,
  syllabusVersionId: true,
  offeringId: true,
  chapterId: true,
  topicId: true,
  format: true,
  structures: true,
  difficulty: true,
  language: true,
  body: true,
  marks: true,
  negativeMarks: true,
  passageId: true,
  passageOrder: true,
  authorId: true,
  editorId: true,
  options: {
    orderBy: [{ side: "asc" }, { position: "asc" }],
    select: { id: true, side: true, body: true },
  },
  sources: {
    orderBy: { position: "asc" },
    select: {
      kind: true,
      examName: true,
      examYear: true,
      examSession: true,
      reference: true,
      originalId: true,
    },
  },
  secret: { select: { answer: true, solution: true } },
  passage: { select: { id: true, assets: { select: { assetId: true } } } },
} as const satisfies Prisma.QuestionRevisionSelect;

/** Words of a search, as a prefix query; letters, combining marks and digits only. */
export function searchQuery(q: string | undefined): string | undefined {
  const words = q
    ?.normalize("NFC")
    .toLowerCase()
    .match(/[\p{L}\p{M}\p{N}]+/gu)
    ?.slice(0, 8);
  return words?.length ? words.map((w) => w + ":*").join(" & ") : undefined;
}

const PYQ_KEY = (name: string) => name.trim().replace(/\s+/g, " ");
export function pyqKeys(
  sources: { kind: string; examName: string | null; examYear: number | null }[],
) {
  const keys = new Set<string>();
  for (const s of sources) {
    if (s.kind !== "PYQ" || !s.examName || s.examYear === null) continue;
    const name = PYQ_KEY(s.examName);
    keys.add("exam:" + name);
    keys.add("year:" + s.examYear);
    keys.add(`pair:${name}|${s.examYear}`);
  }
  return [...keys].toSorted();
}

/**
 * Question bank administration for the Owner and Photon Staff. Content is edited only
 * as a DRAFT revision; review, approval and publication move it forward; a published
 * revision is immutable and a correction starts a new revision. Every change runs in
 * one bounded transaction that re-checks the session and the permissions, locks the
 * question, writes, and records history and audit.
 */
@Injectable()
export class QuestionAdmin {
  constructor(
    @Inject(Authorization) private readonly auth: Authorization,
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(TaxonomySelectors) private readonly taxonomy: TaxonomySelectors,
  ) {}

  private read<T>(work: (tx: Transaction) => Promise<T>) {
    return boundedTransaction(this.db, this.config.database.transactions, work);
  }

  private async write<T>(
    req: Request,
    requirement: { mode: "all"; keys: readonly string[] },
    work: (tx: Transaction, actor: AuthorizedActor) => Promise<T>,
    policy?: "recent" | "recentOwner",
  ): Promise<T> {
    try {
      return await this.auth.mutate(req, requirement, work, policy ? { policy } : {});
    } catch (error) {
      if (error instanceof HttpException) throw error;
      return databaseProblem(error);
    }
  }

  // ----- Reads -----------------------------------------------------------------------

  async list(query: AdminQuestionQuery) {
    const limit = query.limit ?? LIST_LIMITS.pageSize;
    const offset = query.offset ?? 0;
    const where = adminFilters(query);
    const order =
      query.order === "created"
        ? Prisma.sql`i.created_at DESC, i.id DESC`
        : Prisma.sql`i.updated_at DESC, i.id DESC`;
    return this.read(async (tx) => {
      const [{ total }] = await tx.$queryRaw<{ total: number }[]>`
        SELECT count(*)::int AS total
          FROM question_bank_items i JOIN question_revisions h ON h.id = i.head_revision_id
         WHERE ${where}`;
      if (total <= offset) return { items: [], total, limit, offset };
      const ids = await tx.$queryRaw<{ id: string }[]>`
        SELECT i.id
          FROM question_bank_items i JOIN question_revisions h ON h.id = i.head_revision_id
         WHERE ${where}
         ORDER BY ${order}
         LIMIT ${limit} OFFSET ${offset}`;
      const rows = await tx.questionBankItem.findMany({
        where: { id: { in: ids.map((r) => r.id) } },
        select: {
          id: true,
          edit: true,
          isArchived: true,
          createdAt: true,
          updatedAt: true,
          currentRevision: { select: { number: true } },
          headRevision: {
            select: {
              id: true,
              number: true,
              state: true,
              format: true,
              structures: true,
              difficulty: true,
              language: true,
              searchText: true,
              ...placementLabels,
            },
          },
        },
      });
      const byId = new Map(rows.map((r) => [r.id, r]));
      const items = ids.flatMap(({ id }) => {
        const row = byId.get(id);
        if (!row?.headRevision) return [];
        const { searchText, ...head } = row.headRevision;
        return [
          {
            id: row.id,
            edit: row.edit,
            isArchived: row.isArchived,
            publishedNumber: row.currentRevision?.number ?? null,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
            head: {
              id: head.id,
              number: head.number,
              state: head.state,
              format: head.format,
              structures: head.structures,
              difficulty: head.difficulty,
              language: head.language,
              excerpt: excerpt(searchText),
            },
            placement: placementOut(head),
          },
        ];
      });
      return { items, total, limit, offset };
    });
  }

  detail(itemId: string) {
    return this.read(async (tx) => {
      const item = await tx.questionBankItem.findFirst({
        where: { id: itemId, cohort: "PHOTON" },
        select: {
          id: true,
          edit: true,
          isArchived: true,
          archivedAt: true,
          createdAt: true,
          updatedAt: true,
          currentRevisionId: true,
          headRevisionId: true,
          category: { select: { id: true, name: true } },
          createdBy: { select: { id: true, displayName: true } },
          revisions: { orderBy: { number: "desc" }, select: revisionSummarySelect, take: 100 },
          events: {
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: 100,
            select: eventSelect,
          },
        },
      });
      if (!item?.headRevisionId) throw questionNotFound();
      const load = (id: string) =>
        tx.questionRevision
          .findUniqueOrThrow({ where: { id }, select: revisionSelect })
          .then(revisionOut);
      const head = await load(item.headRevisionId);
      const current =
        item.currentRevisionId && item.currentRevisionId !== item.headRevisionId
          ? await load(item.currentRevisionId)
          : null;
      const { revisions, events, headRevisionId: _head, ...rest } = item;
      return { ...rest, head, current, revisions, events: events.map(eventOut) };
    });
  }

  revision(revisionId: string) {
    return this.read(async (tx) => {
      const found = await tx.questionRevision.findUnique({
        where: { id: revisionId },
        select: revisionSelect,
      });
      if (!found) throw revisionNotFound();
      return revisionOut(found);
    });
  }

  /** The restricted answer and solution. Audited: every read is recorded. */
  secret(req: Request, revisionId: string) {
    return this.write(req, QUESTION_ANSWERS, async (tx, actor) => {
      const found = await tx.questionRevision.findUnique({
        where: { id: revisionId },
        select: {
          id: true,
          itemId: true,
          edit: true,
          secret: { select: { answer: true, solution: true } },
        },
      });
      if (!found) throw revisionNotFound();
      await tx.auditLog.create({
        data: {
          actorUserId: actor.userId,
          action: "question.answers.read",
          targetType: "QuestionRevision",
          targetId: found.id,
          ...requestIdOf(req),
        },
      });
      return {
        revisionId: found.id,
        edit: found.edit,
        answer: found.secret?.answer ?? null,
        solution: found.secret?.solution ?? null,
      };
    });
  }

  // ----- Authoring -------------------------------------------------------------------

  create(req: Request, data: CreateQuestionDto) {
    const secretGiven = data.answer !== undefined || data.solution !== undefined;
    return this.write(
      req,
      secretGiven ? QUESTION_WRITE_SECRET : QUESTION_WRITE,
      async (tx, actor) => {
        const placement = placementOf(data);
        await this.assertPlacement(tx, data.categoryId, placement);
        const { draft, secret } = this.readInput(
          data,
          secretGiven ? { answer: data.answer, solution: data.solution } : undefined,
        );
        await this.assertReferences(tx, data.categoryId, draft, secret, data.passageId ?? null);
        const item = await tx.questionBankItem.create({
          data: { cohort: "PHOTON", categoryId: data.categoryId, createdById: actor.userId },
          select: { id: true },
        });
        const revision = await this.insertRevision(tx, {
          itemId: item.id,
          categoryId: data.categoryId,
          number: 1,
          placement,
          draft,
          secret: secret ?? { answer: null, solution: null },
          passageId: data.passageId ?? null,
          authorId: actor.userId,
          basedOnId: null,
        });
        await tx.questionBankItem.update({
          where: { id: item.id },
          data: { headRevisionId: revision },
        });
        await record(tx, req, actor.userId, {
          itemId: item.id,
          revisionId: revision,
          action: "CREATED",
        });
        return { id: item.id, revisionId: revision };
      },
    ).then(({ id }) => this.detail(id));
  }

  saveDraft(req: Request, revisionId: string, data: SaveDraftDto) {
    const secretGiven = data.answer !== undefined || data.solution !== undefined;
    return this.write(
      req,
      secretGiven ? QUESTION_WRITE_SECRET : QUESTION_WRITE,
      async (tx, actor) => {
        const { item, revision } = await this.lockRevision(tx, revisionId);
        if (item.is_archived) throw archivedQuestion();
        if (revision.state !== "DRAFT") throw invalidTransition("Only a draft can be edited.");
        if (revision.edit !== data.expectedEdit) throw editConflict();
        const placement = placementOf(data);
        await this.assertPlacement(tx, item.category_id, placement);
        const stored = revision.secret;
        const secretInput = {
          answer: data.answer === undefined ? (stored?.answer ?? null) : data.answer,
          solution: data.solution === undefined ? (stored?.solution ?? null) : data.solution,
        };
        // A kept answer is re-validated against the new options only at submission.
        const { draft, secret } = this.readInput(data, secretGiven ? secretInput : undefined);
        await this.assertReferences(tx, item.category_id, draft, secret, data.passageId ?? null);
        await tx.questionRevision.update({
          where: { id: revisionId },
          data: {
            ...placementColumns(placement),
            ...draftColumns(draft),
            passageId: data.passageId ?? null,
            editorId: actor.userId,
            edit: { increment: 1 },
          },
        });
        await this.replaceChildren(
          tx,
          revisionId,
          item.category_id,
          draft,
          secretGiven ? secret : undefined,
          {
            prompt: assetUses(draft, { answer: null, solution: null }).prompt,
            keepSolutionAssets: !secretGiven,
          },
        );
        await this.touch(tx, item.id);
        await record(tx, req, actor.userId, { itemId: item.id, revisionId, action: "EDITED" });
        return item.id;
      },
    ).then((id) => this.detail(id));
  }

  // ----- Review and publication ------------------------------------------------------

  submit(req: Request, revisionId: string, expectedEdit: number) {
    return this.write(req, QUESTION_WRITE, async (tx, actor) => {
      const { item, revision } = await this.lockRevision(tx, revisionId);
      if (item.is_archived) throw archivedQuestion();
      if (revision.state !== "DRAFT")
        throw invalidTransition("Only a draft can be submitted for review.");
      if (revision.edit !== expectedEdit) throw editConflict();
      await this.assertPlacement(tx, item.category_id, storedPlacement(revision));
      const digest = this.reviewable(revision);
      await tx.questionRevision.update({
        where: { id: revisionId },
        data: { state: "IN_REVIEW", digest, submittedAt: new Date(), edit: { increment: 1 } },
      });
      await this.touch(tx, item.id);
      await record(tx, req, actor.userId, {
        itemId: item.id,
        revisionId,
        action: "SUBMITTED",
        digest,
      });
      return item.id;
    }).then((id) => this.detail(id));
  }

  approve(req: Request, revisionId: string, data: ApproveDto) {
    return this.write(req, QUESTION_REVIEW, async (tx, actor) => {
      const { item, revision } = await this.lockRevision(tx, revisionId);
      if (revision.state !== "IN_REVIEW")
        throw invalidTransition("Only a question in review can be approved.");
      if (revision.edit !== data.expectedEdit) throw editConflict();
      const digest = this.reviewable(revision);
      if (digest !== revision.digest)
        throw invalidTransition("The question changed after submission.");
      const own = await this.contributed(tx, revision, actor.userId);
      if (own && !actor.owner) throw selfReview();
      if (own && data.acknowledgeSelfReview !== true) throw selfReviewAcknowledgement();
      await tx.questionRevision.update({
        where: { id: revisionId },
        data: {
          state: "APPROVED",
          approvedById: actor.userId,
          approvedAt: new Date(),
          edit: { increment: 1 },
        },
      });
      await this.touch(tx, item.id);
      await record(tx, req, actor.userId, {
        itemId: item.id,
        revisionId,
        action: "APPROVED",
        digest,
        metadata: { selfReview: own },
      });
      return item.id;
    }).then((id) => this.detail(id));
  }

  reject(req: Request, revisionId: string, data: ReasonDto) {
    return this.write(req, QUESTION_REVIEW, async (tx, actor) => {
      const { item, revision } = await this.lockRevision(tx, revisionId);
      if (revision.state !== "IN_REVIEW" && revision.state !== "APPROVED")
        throw invalidTransition("Only a question in review or approved can be returned.");
      if (revision.edit !== data.expectedEdit) throw editConflict();
      await tx.questionRevision.update({
        where: { id: revisionId },
        data: {
          state: "DRAFT",
          digest: null,
          submittedAt: null,
          approvedById: null,
          approvedAt: null,
          edit: { increment: 1 },
        },
      });
      await this.touch(tx, item.id);
      await record(tx, req, actor.userId, {
        itemId: item.id,
        revisionId,
        action: "REJECTED",
        reason: data.reason.trim(),
      });
      return item.id;
    }).then((id) => this.detail(id));
  }

  /**
   * Publication needs a recent sign-in. The previous published revision is superseded
   * (kept for papers that pinned it), the question points at the new one, and the
   * search projection is replaced, all in one transaction.
   */
  publish(req: Request, revisionId: string, expectedEdit: number) {
    return this.write(
      req,
      QUESTION_PUBLISH,
      async (tx, actor) => {
        const { item, revision } = await this.lockRevision(tx, revisionId);
        if (item.is_archived) throw archivedQuestion();
        if (revision.state !== "APPROVED")
          throw invalidTransition("Only an approved question can be published.");
        if (revision.edit !== expectedEdit) throw editConflict();
        await this.assertPlacement(tx, item.category_id, storedPlacement(revision));
        const digest = this.reviewable(revision);
        if (digest !== revision.digest)
          throw invalidTransition("The question changed after approval.");
        const now = new Date();
        if (item.current_revision_id) {
          await tx.questionRevision.update({
            where: { id: item.current_revision_id },
            data: { state: "SUPERSEDED" },
          });
          await record(tx, req, actor.userId, {
            itemId: item.id,
            revisionId: item.current_revision_id,
            action: "SUPERSEDED",
          });
        }
        await tx.questionRevision.update({
          where: { id: revisionId },
          data: {
            state: "PUBLISHED",
            publishedById: actor.userId,
            publishedAt: now,
            edit: { increment: 1 },
          },
        });
        await tx.questionBankItem.update({
          where: { id: item.id },
          data: {
            currentRevisionId: revisionId,
            headRevisionId: revisionId,
            edit: { increment: 1 },
          },
        });
        await this.project(tx, item.id);
        await record(tx, req, actor.userId, {
          itemId: item.id,
          revisionId,
          action: "PUBLISHED",
          digest,
        });
        return item.id;
      },
      "recent",
    ).then((id) => this.detail(id));
  }

  /** Abandons a pending change to a published question. */
  discard(req: Request, revisionId: string, expectedEdit: number) {
    return this.write(req, QUESTION_WRITE, async (tx, actor) => {
      const { item, revision } = await this.lockRevision(tx, revisionId);
      if (revision.state !== "DRAFT") throw invalidTransition("Only a draft can be discarded.");
      if (revision.edit !== expectedEdit) throw editConflict();
      if (!item.current_revision_id)
        throw invalidTransition("A question that was never published is archived, not discarded.");
      await tx.questionRevision.update({ where: { id: revisionId }, data: { state: "DISCARDED" } });
      await tx.questionBankItem.update({
        where: { id: item.id },
        data: { headRevisionId: item.current_revision_id, edit: { increment: 1 } },
      });
      await record(tx, req, actor.userId, { itemId: item.id, revisionId, action: "DISCARDED" });
      return item.id;
    }).then((id) => this.detail(id));
  }

  /** Editing a published question: a new draft copied from the published revision. */
  startRevision(req: Request, itemId: string, expectedEdit: number) {
    return this.write(req, QUESTION_WRITE, async (tx, actor) => {
      const item = await lockItem(tx, itemId);
      if (item.edit !== expectedEdit) throw editConflict();
      if (item.is_archived) throw archivedQuestion();
      if (!item.current_revision_id || item.head_revision_id !== item.current_revision_id)
        throw openRevisionExists();
      const source = await this.stored(tx, item.current_revision_id);
      const [{ next }] = await tx.$queryRaw<{ next: number }[]>`
        SELECT coalesce(max(number), 0) + 1 AS next FROM question_revisions WHERE item_id = ${item.id}::uuid`;
      const revision = await this.copyRevision(tx, source, {
        itemId: item.id,
        number: next,
        authorId: actor.userId,
      });
      await tx.questionBankItem.update({
        where: { id: item.id },
        data: { headRevisionId: revision, edit: { increment: 1 } },
      });
      await record(tx, req, actor.userId, {
        itemId: item.id,
        revisionId: revision,
        action: "REVISION_STARTED",
        metadata: { from: source.id },
      });
      return item.id;
    }).then((id) => this.detail(id));
  }

  /** A new, independent question in the same category, starting as a copy. */
  duplicate(req: Request, revisionId: string) {
    return this.write(req, QUESTION_WRITE, async (tx, actor) => {
      const source = await this.stored(tx, revisionId);
      const created = await tx.questionBankItem.create({
        data: { cohort: "PHOTON", categoryId: source.categoryId, createdById: actor.userId },
        select: { id: true },
      });
      const revision = await this.copyRevision(tx, source, {
        itemId: created.id,
        number: 1,
        authorId: actor.userId,
      });
      await tx.questionBankItem.update({
        where: { id: created.id },
        data: { headRevisionId: revision },
      });
      await record(tx, req, actor.userId, {
        itemId: created.id,
        revisionId: revision,
        action: "DUPLICATED",
        metadata: { fromQuestion: source.itemId, fromRevision: source.id },
      });
      return created.id;
    }).then((id) => this.detail(id));
  }

  /**
   * Archived questions leave institution browsing and future selection. History stays.
   * Archiving and restoring are Owner-only for the MVP (a recent Owner sign-in); Staff
   * with question.publish may publish but not archive or restore.
   */
  archive(req: Request, itemId: string, data: OptionalReasonDto) {
    return this.write(
      req,
      QUESTION_PUBLISH,
      async (tx, actor) => {
        if (!actor.owner) throw ownerOnly();
        const item = await lockItem(tx, itemId);
        if (item.edit !== data.expectedEdit) throw editConflict();
        if (item.is_archived) throw archivedQuestion();
        await tx.questionBankItem.update({
          where: { id: itemId },
          data: { isArchived: true, archivedAt: new Date(), edit: { increment: 1 } },
        });
        await tx.questionSearch.deleteMany({ where: { itemId } });
        await record(tx, req, actor.userId, {
          itemId,
          action: "ARCHIVED",
          reason: data.reason?.trim() || null,
        });
        return itemId;
      },
      "recentOwner",
    ).then((id) => this.detail(id));
  }

  restore(req: Request, itemId: string, expectedEdit: number) {
    return this.write(
      req,
      QUESTION_PUBLISH,
      async (tx, actor) => {
        if (!actor.owner) throw ownerOnly();
        const item = await lockItem(tx, itemId);
        if (item.edit !== expectedEdit) throw editConflict();
        if (!item.is_archived) throw invalidTransition("This question is not archived.");
        await tx.questionBankItem.update({
          where: { id: itemId },
          data: { isArchived: false, archivedAt: null, edit: { increment: 1 } },
        });
        if (item.current_revision_id) await this.project(tx, itemId);
        await record(tx, req, actor.userId, { itemId, action: "RESTORED" });
        return itemId;
      },
      "recentOwner",
    ).then((id) => this.detail(id));
  }

  /** Rebuilds the search projection of every published question (maintenance). */
  async rebuildProjection(tx: Transaction) {
    await tx.questionSearch.deleteMany({});
    const items = await tx.questionBankItem.findMany({
      where: { cohort: "PHOTON", isArchived: false, currentRevisionId: { not: null } },
      select: { id: true },
    });
    for (const { id } of items) await this.project(tx, id);
    return items.length;
  }

  // ----- Helpers ---------------------------------------------------------------------

  private readInput(input: ContentInput, secretInput?: { answer: unknown; solution: unknown }) {
    const { draft, errors } = readDraft(input);
    if (!draft) throw invalidContent(errors);
    if (!secretInput) return { draft, secret: undefined };
    const read = readSecret(draft, secretInput);
    if (!read.secret) throw invalidContent(read.errors);
    return { draft, secret: read.secret };
  }

  private async assertPlacement(tx: Transaction, categoryId: string, placement: Placement) {
    await this.taxonomy.assertPlaceable(tx, {
      categoryId,
      ...placement,
      chapterId: placement.chapterId ?? undefined,
      topicId: placement.topicId ?? undefined,
    });
  }

  /** Images and the passage must exist in the question's own category. */
  private async assertReferences(
    tx: Transaction,
    categoryId: string,
    draft: Draft,
    secret: Secret | undefined,
    passageId: string | null,
  ) {
    const errors: FieldError[] = [];
    const uses = assetUses(draft, secret ?? { answer: null, solution: null });
    const ids = [...new Set([...uses.prompt, ...uses.solution])];
    if (ids.length) {
      const found = await tx.mediaAsset.count({ where: { id: { in: ids }, categoryId } });
      if (found !== ids.length)
        errors.push({
          field: "images",
          messages: ["An image was not found in this exam category."],
        });
    }
    if (passageId) {
      const passage = await tx.questionPassage.count({ where: { id: passageId, categoryId } });
      if (!passage)
        errors.push({
          field: "passageId",
          messages: ["The passage was not found in this exam category."],
        });
    }
    if (errors.length) throw invalidContent(errors);
  }

  private async insertRevision(
    tx: Transaction,
    r: {
      itemId: string;
      categoryId: string;
      number: number;
      placement: Placement;
      draft: Draft;
      secret: Secret;
      passageId: string | null;
      authorId: string;
      basedOnId: string | null;
    },
  ) {
    const created = await tx.questionRevision.create({
      data: {
        itemId: r.itemId,
        categoryId: r.categoryId,
        number: r.number,
        ...placementColumns(r.placement),
        ...draftColumns(r.draft),
        passageId: r.passageId,
        authorId: r.authorId,
        editorId: r.authorId,
        basedOnId: r.basedOnId,
      },
      select: { id: true },
    });
    const uses = assetUses(r.draft, r.secret);
    await this.replaceChildren(tx, created.id, r.categoryId, r.draft, r.secret, {
      prompt: uses.prompt,
      keepSolutionAssets: false,
    });
    return created.id;
  }

  /**
   * Replaces a draft's options, sources, media references and (when given) its secret.
   * Child rows can only change while the revision is a DRAFT (database trigger).
   */
  private async replaceChildren(
    tx: Transaction,
    revisionId: string,
    categoryId: string,
    draft: Draft,
    secret: Secret | undefined,
    assets: { prompt: string[]; keepSolutionAssets: boolean },
  ) {
    await tx.questionOption.deleteMany({ where: { revisionId } });
    if (draft.options.length)
      await tx.questionOption.createMany({
        data: draft.options.map((o) => ({
          revisionId,
          id: o.id,
          side: o.side,
          position: o.position,
          body: jsonInput(o.body),
        })),
      });
    await tx.questionSource.deleteMany({ where: { revisionId } });
    if (draft.sources.length)
      await tx.questionSource.createMany({
        data: draft.sources.map((s, position) => ({ revisionId, position, ...s })),
      });
    await tx.questionRevisionAsset.deleteMany({
      where: { revisionId, ...(assets.keepSolutionAssets ? { usage: "PROMPT" } : {}) },
    });
    const rows = assets.prompt.map((assetId) => ({
      revisionId,
      assetId,
      usage: "PROMPT",
      categoryId,
    }));
    if (secret) {
      const uses = assetUses(draft, secret);
      rows.push(
        ...uses.solution.map((assetId) => ({ revisionId, assetId, usage: "SOLUTION", categoryId })),
      );
      await tx.questionSecret.deleteMany({ where: { revisionId } });
      if (secret.answer || secret.solution)
        await tx.questionSecret.create({
          data: {
            revisionId,
            answer: secret.answer == null ? Prisma.DbNull : jsonInput(secret.answer),
            solution: secret.solution == null ? Prisma.DbNull : jsonInput(secret.solution),
          },
        });
    }
    if (rows.length) await tx.questionRevisionAsset.createMany({ data: rows });
  }

  private touch(tx: Transaction, itemId: string) {
    return tx.questionBankItem.update({ where: { id: itemId }, data: { edit: { increment: 1 } } });
  }

  private async lockRevision(tx: Transaction, revisionId: string) {
    const itemId = await itemOfRevision(tx, revisionId);
    const item: LockedItem = await lockItem(tx, itemId);
    await tx.$queryRaw`SELECT id FROM question_revisions WHERE id = ${revisionId}::uuid FOR UPDATE`;
    const revision = await this.stored(tx, revisionId);
    return { item, revision };
  }

  private async stored(tx: Transaction, revisionId: string): Promise<StoredRevision> {
    const found = await tx.questionRevision.findUnique({
      where: { id: revisionId },
      select: storedSelect,
    });
    if (!found) throw revisionNotFound();
    return found;
  }

  /**
   * Re-reads the stored revision through the same validators, checks it is complete,
   * and returns its review digest. Anything missing is listed for the author.
   */
  private reviewable(revision: StoredRevision) {
    const { draft, errors } = readDraft(storedInput(revision));
    if (!draft) throw incomplete(errors);
    const read = readSecret(draft, {
      answer: revision.secret?.answer ?? null,
      solution: revision.secret?.solution ?? null,
    });
    if (!read.secret)
      throw incomplete(
        read.errors.map((e) => ({
          field: e.field,
          messages: ["The answer no longer matches the question. Update it.", ...e.messages],
        })),
      );
    const problems = completeness(draft, read.secret, {
      chapterId: revision.chapterId,
      passage: revision.passage ? { hasImage: revision.passage.assets.length > 0 } : null,
    });
    if (problems.length) throw incomplete(problems);
    return digestOf({
      placement: {
        categoryId: revision.categoryId,
        versionId: revision.syllabusVersionId,
        offeringId: revision.offeringId,
        chapterId: revision.chapterId,
        topicId: revision.topicId,
      },
      draft,
      secret: read.secret,
      passageId: revision.passageId,
    });
  }

  /** Whether the actor wrote or edited this revision. */
  private async contributed(tx: Transaction, revision: StoredRevision, userId: string) {
    if (revision.authorId === userId || revision.editorId === userId) return true;
    const edits = await tx.questionEvent.count({
      where: {
        revisionId: revision.id,
        actorId: userId,
        action: { in: ["CREATED", "EDITED", "REVISION_STARTED", "DUPLICATED"] },
      },
    });
    return edits > 0;
  }

  private async copyRevision(
    tx: Transaction,
    source: StoredRevision,
    target: { itemId: string; number: number; authorId: string },
  ) {
    const created = await tx.questionRevision.create({
      data: {
        itemId: target.itemId,
        categoryId: source.categoryId,
        number: target.number,
        syllabusVersionId: source.syllabusVersionId,
        offeringId: source.offeringId,
        chapterId: source.chapterId,
        topicId: source.topicId,
        format: source.format,
        structures: source.structures,
        difficulty: source.difficulty,
        language: source.language,
        body: jsonInput(source.body),
        marks: source.marks,
        negativeMarks: source.negativeMarks,
        passageId: source.passageId,
        passageOrder: source.passageOrder,
        searchText: await this.searchTextFor(tx, source.id),
        authorId: target.authorId,
        editorId: target.authorId,
        basedOnId: source.id,
      },
      select: { id: true },
    });
    const id = created.id;
    const options = await tx.questionOption.findMany({ where: { revisionId: source.id } });
    if (options.length)
      await tx.questionOption.createMany({
        data: options.map((o) => ({ ...o, revisionId: id, body: jsonInput(o.body) })),
      });
    const sources = await tx.questionSource.findMany({ where: { revisionId: source.id } });
    if (sources.length)
      await tx.questionSource.createMany({
        data: sources.map(({ id: _id, ...s }) => ({ ...s, revisionId: id })),
      });
    if (source.secret)
      await tx.questionSecret.create({
        data: {
          revisionId: id,
          answer: source.secret.answer == null ? Prisma.DbNull : jsonInput(source.secret.answer),
          solution:
            source.secret.solution == null ? Prisma.DbNull : jsonInput(source.secret.solution),
        },
      });
    const assets = await tx.questionRevisionAsset.findMany({ where: { revisionId: source.id } });
    if (assets.length)
      await tx.questionRevisionAsset.createMany({
        data: assets.map((a) => ({ ...a, revisionId: id })),
      });
    return id;
  }

  private async searchTextFor(tx: Transaction, revisionId: string) {
    const row = await tx.questionRevision.findUniqueOrThrow({
      where: { id: revisionId },
      select: { searchText: true },
    });
    return row.searchText;
  }

  /** Writes the safe search row of a question's published revision. */
  private async project(tx: Transaction, itemId: string) {
    const item = await tx.questionBankItem.findUniqueOrThrow({
      where: { id: itemId },
      select: {
        isArchived: true,
        currentRevision: {
          select: {
            id: true,
            categoryId: true,
            syllabusVersionId: true,
            offeringId: true,
            chapterId: true,
            topicId: true,
            format: true,
            structures: true,
            difficulty: true,
            language: true,
            searchText: true,
            publishedAt: true,
            passageId: true,
            sources: { select: { kind: true, examName: true, examYear: true } },
            passage: { select: { title: true, searchText: true } },
          },
        },
      },
    });
    await tx.questionSearch.deleteMany({ where: { itemId } });
    const r = item.currentRevision;
    if (item.isArchived || !r?.difficulty || !r.publishedAt) return;
    const text = [r.searchText, r.passage?.title, r.passage?.searchText].filter(Boolean).join(" ");
    await tx.questionSearch.create({
      data: {
        itemId,
        revisionId: r.id,
        categoryId: r.categoryId,
        syllabusVersionId: r.syllabusVersionId,
        offeringId: r.offeringId,
        chapterId: r.chapterId,
        topicId: r.topicId,
        format: r.format,
        structures: r.structures,
        difficulty: r.difficulty,
        language: r.language,
        pyqKeys: pyqKeys(r.sources),
        sourceKinds: [...new Set(r.sources.map((s) => s.kind))].toSorted(),
        passageId: r.passageId,
        searchText: text.slice(0, 40_000),
        sampleKey: randomInt(0, 2_147_483_647),
        publishedAt: r.publishedAt,
      },
    });
  }
}

const requestIdOf = (req: Request) => {
  const id: unknown = Reflect.get(req, "id");
  return typeof id === "string" ? { requestId: id.slice(0, 100) } : {};
};

const placementOf = (d: {
  versionId: string;
  offeringId: string;
  chapterId?: string | null;
  topicId?: string | null;
}): Placement => ({
  versionId: d.versionId,
  offeringId: d.offeringId,
  chapterId: d.chapterId ?? null,
  topicId: d.topicId ?? null,
});

const storedPlacement = (r: StoredRevision): Placement => ({
  versionId: r.syllabusVersionId,
  offeringId: r.offeringId,
  chapterId: r.chapterId,
  topicId: r.topicId,
});

const placementColumns = (p: Placement) => ({
  syllabusVersionId: p.versionId,
  offeringId: p.offeringId,
  chapterId: p.chapterId,
  topicId: p.topicId,
});

const draftColumns = (draft: Draft) => ({
  format: draft.format,
  structures: draft.structures,
  difficulty: draft.difficulty,
  language: draft.language,
  body: jsonInput(draft.body),
  marks: draft.marks,
  negativeMarks: draft.negativeMarks,
  passageOrder: draft.passageOrder,
  searchText: searchTextOf(draft),
});

/** A stored revision in the shape the validators read. */
function storedInput(r: StoredRevision): ContentInput {
  const side = (s: string) =>
    r.options.filter((o) => o.side === s).map(({ id, body }) => ({ id, body }));
  return {
    format: r.format,
    structures: r.structures,
    difficulty: r.difficulty,
    language: r.language,
    body: r.body,
    options: side("CHOICE"),
    left: side("LEFT"),
    right: side("RIGHT"),
    marks: r.marks === null ? null : r.marks.toFixed(2).replace(/\.?0+$/, ""),
    negativeMarks:
      r.negativeMarks === null ? null : r.negativeMarks.toFixed(2).replace(/\.?0+$/, "") || "0",
    sources: r.sources,
    passageOrder: r.passageOrder,
  };
}

/** WHERE clause of the administrative list. Every value is a bound parameter. */
function adminFilters(q: AdminQuestionQuery): Prisma.Sql {
  const parts: Prisma.Sql[] = [Prisma.sql`i.cohort = 'PHOTON'`];
  const status = q.status ?? "ALL";
  parts.push(status === "ARCHIVED" ? Prisma.sql`i.is_archived` : Prisma.sql`NOT i.is_archived`);
  if (status !== "ARCHIVED" && status !== "ALL") parts.push(Prisma.sql`h.state = ${status}`);
  if (q.categoryId) parts.push(Prisma.sql`i.category_id = ${q.categoryId}::uuid`);
  if (q.versionId) parts.push(Prisma.sql`h.syllabus_version_id = ${q.versionId}::uuid`);
  if (q.offeringId) parts.push(Prisma.sql`h.offering_id = ${q.offeringId}::uuid`);
  if (q.chapterId) parts.push(Prisma.sql`h.chapter_id = ${q.chapterId}::uuid`);
  if (q.topicId) parts.push(Prisma.sql`h.topic_id = ${q.topicId}::uuid`);
  if (q.difficulty?.length) parts.push(Prisma.sql`h.difficulty = ANY(${q.difficulty}::text[])`);
  if (q.format?.length) parts.push(Prisma.sql`h.format = ANY(${q.format}::text[])`);
  if (q.structure?.length) parts.push(Prisma.sql`h.structures @> ${q.structure}::text[]`);
  if (q.pyq === false)
    parts.push(
      Prisma.sql`NOT EXISTS (SELECT 1 FROM question_sources s WHERE s.revision_id = h.id AND s.kind = 'PYQ')`,
    );
  if (q.pyq === true || q.pyqExam || q.pyqYear) {
    const exam = q.pyqExam ? Prisma.sql`AND s.exam_name = ${q.pyqExam}` : Prisma.empty;
    const year = q.pyqYear ? Prisma.sql`AND s.exam_year = ${q.pyqYear}` : Prisma.empty;
    parts.push(
      Prisma.sql`EXISTS (SELECT 1 FROM question_sources s WHERE s.revision_id = h.id AND s.kind = 'PYQ' ${exam} ${year})`,
    );
  }
  const words = searchQuery(q.q);
  if (words)
    parts.push(Prisma.sql`to_tsvector('simple', h.search_text) @@ to_tsquery('simple', ${words})`);
  return Prisma.join(parts, " AND ");
}
