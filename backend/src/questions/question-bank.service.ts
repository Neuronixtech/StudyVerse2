import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Request } from "express";
import { Prisma } from "../generated/prisma/client.js";
import { InstitutionAccess } from "../institutions/institution-access.service.js";
import { notLicensed } from "../institutions/institution.support.js";
import type { Transaction } from "../identity/security.js";
import { searchQuery } from "./question-admin.service.js";
import { QuestionLibrary } from "./question-library.service.js";
import type { BankFilterQuery } from "./question.dto.js";
import { LIST_LIMITS } from "./question.support.js";
import { normalReuse, requireHistory, usageOf, usedBefore } from "./question-usage.js";
import {
  contentOut,
  excerpt,
  placementLabels,
  placementOut,
  safeContent,
} from "./question.views.js";

const notFound = () => new NotFoundException("Question was not found.");
const imageNotFound = () => new NotFoundException("Image was not found.");

/** What an institution sees of a question: the prompt only. No answer, solution or author. */
const browseSelect = {
  id: true,
  itemId: true,
  number: true,
  publishedAt: true,
  ...safeContent,
  ...placementLabels,
  sources: {
    where: { kind: "PYQ" },
    orderBy: { position: "asc" },
    select: { examName: true, examYear: true, examSession: true },
  },
} as const satisfies Prisma.QuestionRevisionSelect;
type Browse = Prisma.QuestionRevisionGetPayload<{ select: typeof browseSelect }>;
const browseOut = (r: Browse) => ({
  id: r.itemId,
  revisionId: r.id,
  publishedAt: r.publishedAt,
  ...contentOut(r),
  placement: placementOut(r),
  pyq: r.sources,
});

/**
 * The institution question browser (Phase 5E). Every query runs in one transaction
 * that first derives the institution from the session and requires an active
 * subscription; results come only from the published-question projection and only for
 * the institution's active licensed categories. An empty licence list returns nothing,
 * and a question, category or image outside it is "not found".
 */
@Injectable()
export class InstitutionQuestionBank {
  constructor(
    @Inject(InstitutionAccess) private readonly access: InstitutionAccess,
    @Inject(QuestionLibrary) private readonly library: QuestionLibrary,
  ) {}

  /** The institution and its licensed category ids, narrowed to one if it is given. */
  private async scope(tx: Transaction, req: Request, categoryId?: string) {
    const { institution, now, categories } = await this.access.entitled(tx, req);
    const ids = categories.map((c) => c.id);
    if (categoryId && !ids.includes(categoryId)) throw notLicensed();
    return { institution, now, categories: categoryId ? [categoryId] : ids };
  }

  list(req: Request, query: BankFilterQuery) {
    const limit = query.limit ?? LIST_LIMITS.pageSize;
    const offset = query.offset ?? 0;
    return this.access.read(async (tx) => {
      const { institution, now, categories } = await this.scope(tx, req, query.categoryId);
      const history = await requireHistory(
        tx,
        institution.id,
        query,
        normalReuse({ policy: query.reusePolicy ?? "ALL", paperIds: query.reusePaperIds }),
        now,
      );
      const empty = {
        items: [],
        total: 0,
        limit,
        offset,
        counts: { difficulty: {}, format: {} },
        excluded: 0,
        unprintable: 0,
        since: history?.since ?? null,
      };
      if (!categories.length) return empty;
      const matching = browseFilters(categories, query);
      const [{ excluded }] = history
        ? await tx.$queryRaw<{ excluded: number }[]>`
            SELECT count(*)::int AS excluded FROM question_search s
             WHERE ${matching} AND ${usedBefore(history)}`
        : [empty];
      const where =
        history && !query.showUsed
          ? Prisma.sql`${matching} AND NOT ${usedBefore(history)}`
          : matching;
      const [{ total, unprintable }] = await tx.$queryRaw<{ total: number; unprintable: number }[]>`
        SELECT count(*)::int AS total, count(*) FILTER (WHERE NOT s.printable)::int AS unprintable
          FROM question_search s WHERE ${where}`;
      const groups = await tx.$queryRaw<{ difficulty: string; format: string; n: number }[]>`
        SELECT s.difficulty, s.format, count(*)::int AS n FROM question_search s
         WHERE ${where} GROUP BY s.difficulty, s.format`;
      const counts = {
        difficulty: {} as Record<string, number>,
        format: {} as Record<string, number>,
      };
      for (const g of groups) {
        counts.difficulty[g.difficulty] = (counts.difficulty[g.difficulty] ?? 0) + g.n;
        counts.format[g.format] = (counts.format[g.format] ?? 0) + g.n;
      }
      if (total <= offset) return { ...empty, total, unprintable, counts, excluded };
      const order =
        query.sort === "oldest"
          ? Prisma.sql`s.published_at ASC, s.item_id ASC`
          : Prisma.sql`s.published_at DESC, s.item_id DESC`;
      const page = await tx.$queryRaw<
        { revision_id: string; search_text: string; printable: boolean }[]
      >`
        SELECT s.revision_id, s.search_text, s.printable FROM question_search s
         WHERE ${where} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`;
      const rows = await tx.questionRevision.findMany({
        where: { id: { in: page.map((p) => p.revision_id) }, state: "PUBLISHED" },
        select: browseSelect,
      });
      const byId = new Map(rows.map((r) => [r.id, r]));
      const usage = await usageOf(
        tx,
        institution.id,
        categories,
        rows.map((r) => r.itemId),
        history,
      );
      const items = page.flatMap((p) => {
        const row = byId.get(p.revision_id);
        return row
          ? [
              {
                ...browseOut(row),
                excerpt: excerpt(p.search_text),
                usage: usage.get(row.itemId) ?? null,
                printable: p.printable,
              },
            ]
          : [];
      });
      return { ...empty, items, total, unprintable, counts, excluded };
    });
  }

  /** One published question of a licensed category; anything else is "not found". */
  question(req: Request, itemId: string) {
    return this.access.read(async (tx) => {
      const { categories } = await this.scope(tx, req);
      const entry = await tx.questionSearch.findFirst({
        where: { itemId, categoryId: { in: categories } },
        select: { revisionId: true },
      });
      if (!entry) throw notFound();
      const row = await tx.questionRevision.findFirst({
        where: { id: entry.revisionId, state: "PUBLISHED", categoryId: { in: categories } },
        select: browseSelect,
      });
      if (!row) throw notFound();
      return browseOut(row);
    });
  }

  /**
   * An image shown by a published, licensed question (prompt, option or passage), or by
   * a question in one of the institution's own finalized papers, whatever became of that
   * question since. Images used only in answers or solutions are never served to
   * institutions.
   */
  async image(req: Request, assetId: string) {
    const asset = await this.access.read(async (tx) => {
      const { institution, categories: licensed } = await this.access.entitled(tx, req);
      const categories = licensed.map((c) => c.id);
      if (!categories.length) throw imageNotFound();
      const [found] = await tx.$queryRaw<{ storage_key: string; mime_type: string }[]>`
        SELECT a.storage_key, a.mime_type FROM media_assets a
         WHERE a.id = ${assetId}::uuid
           AND a.category_id = ANY(${categories}::uuid[])
           AND (EXISTS (
             SELECT 1 FROM question_search s
              WHERE s.category_id = a.category_id
                AND (EXISTS (SELECT 1 FROM question_revision_assets u
                              WHERE u.revision_id = s.revision_id AND u.asset_id = a.id AND u.usage = 'PROMPT')
                     OR EXISTS (SELECT 1 FROM question_revisions r
                                  JOIN question_passage_assets p ON p.passage_id = r.passage_id
                                 WHERE r.id = s.revision_id AND p.asset_id = a.id)))
             OR EXISTS (
             SELECT 1 FROM question_revision_assets u
               JOIN question_usages x ON x.revision_id = u.revision_id
              WHERE u.asset_id = a.id AND u.usage = 'PROMPT' AND x.institution_id = ${institution.id}::uuid)
             OR EXISTS (
             SELECT 1 FROM question_passage_assets p
               JOIN question_revisions r ON r.passage_id = p.passage_id
               JOIN question_usages x ON x.revision_id = r.id
              WHERE p.asset_id = a.id AND x.institution_id = ${institution.id}::uuid))`;
      if (!found) throw imageNotFound();
      return { storageKey: found.storage_key, mimeType: found.mime_type };
    });
    return this.library.bytes(asset);
  }

  /** Syllabus editions of a licensed category that have published questions. */
  editions(req: Request, categoryId: string) {
    return this.access.read(async (tx) => {
      await this.scope(tx, req, categoryId);
      const rows = await tx.syllabusVersion.findMany({
        where: {
          categoryId,
          state: { in: ["ACTIVE", "RETIRED"] },
          id: {
            in: (
              await tx.questionSearch.groupBy({ by: ["syllabusVersionId"], where: { categoryId } })
            ).map((g) => g.syllabusVersionId),
          },
        },
        orderBy: [
          { syllabus: { academicYear: "desc" } },
          { syllabus: { name: "asc" } },
          { edition: "desc" },
        ],
        take: 100,
        select: {
          id: true,
          edition: true,
          state: true,
          syllabus: {
            select: {
              name: true,
              academicYear: true,
              programme: {
                select: { board: { select: { name: true } }, level: { select: { name: true } } },
              },
            },
          },
        },
      });
      return {
        items: rows.map((v) => ({
          versionId: v.id,
          edition: v.edition,
          state: v.state,
          name: v.syllabus.name,
          academicYear: v.syllabus.academicYear,
          board: v.syllabus.programme.board?.name ?? null,
          level: v.syllabus.programme.level?.name ?? null,
        })),
      };
    });
  }

  /** Subjects, chapters and topics of an edition in a licensed category. */
  outline(req: Request, versionId: string) {
    return this.access.read(async (tx) => {
      const { categories } = await this.scope(tx, req);
      return editionOutline(tx, versionId, categories);
    });
  }

  /** Previous-year examinations and years present in the licensed categories. */
  pyqFacets(req: Request, categoryId?: string) {
    return this.access.read(async (tx) => {
      const { categories } = await this.scope(tx, req, categoryId);
      if (!categories.length) return { exams: [], years: [] };
      return pyqFacetsOf(tx, categories);
    });
  }
}

/** Subjects, chapters and topics of a published edition, in one of these categories if given. */
export async function editionOutline(tx: Transaction, versionId: string, categories?: string[]) {
  const version = await tx.syllabusVersion.findFirst({
    where: {
      id: versionId,
      ...(categories ? { categoryId: { in: categories } } : {}),
      state: { in: ["ACTIVE", "RETIRED"] },
    },
    select: {
      id: true,
      offerings: {
        orderBy: { position: "asc" },
        select: {
          id: true,
          label: true,
          chapters: {
            orderBy: { position: "asc" },
            select: {
              id: true,
              code: true,
              name: true,
              topics: {
                orderBy: { position: "asc" },
                select: { id: true, code: true, name: true },
              },
            },
          },
        },
      },
    },
  });
  if (!version) throw new NotFoundException("Syllabus edition was not found.");
  return {
    versionId: version.id,
    subjects: version.offerings.map((o) => ({ id: o.id, name: o.label, chapters: o.chapters })),
  };
}

export async function pyqFacetsOf(tx: Transaction, categories: string[]) {
  const rows = await tx.$queryRaw<{ key: string }[]>`
    SELECT DISTINCT k AS key FROM question_search s, unnest(s.pyq_keys) AS k
     WHERE s.category_id = ANY(${categories}::uuid[]) AND (k LIKE 'exam:%' OR k LIKE 'year:%')
     ORDER BY 1 LIMIT 400`;
  return {
    exams: rows.filter((r) => r.key.startsWith("exam:")).map((r) => r.key.slice(5)),
    years: rows
      .filter((r) => r.key.startsWith("year:"))
      .map((r) => Number(r.key.slice(5)))
      .toSorted((a, b) => b - a),
  };
}

/**
 * WHERE clause over the published projection. The licence list is always applied
 * first and is never empty here; every value is a bound parameter.
 */
export function browseFilters(categories: string[], q: BankFilterQuery): Prisma.Sql {
  if (!categories.length) throw new Error("A licence list is required.");
  const parts: Prisma.Sql[] = [Prisma.sql`s.category_id = ANY(${categories}::uuid[])`];
  if (q.versionId) parts.push(Prisma.sql`s.syllabus_version_id = ${q.versionId}::uuid`);
  if (q.offeringIds?.length) parts.push(Prisma.sql`s.offering_id = ANY(${q.offeringIds}::uuid[])`);
  if (q.offeringId) parts.push(Prisma.sql`s.offering_id = ${q.offeringId}::uuid`);
  if (q.chapterId) parts.push(Prisma.sql`s.chapter_id = ${q.chapterId}::uuid`);
  if (q.topicId) parts.push(Prisma.sql`s.topic_id = ${q.topicId}::uuid`);
  if (q.difficulty?.length) parts.push(Prisma.sql`s.difficulty = ANY(${q.difficulty}::text[])`);
  if (q.format?.length) parts.push(Prisma.sql`s.format = ANY(${q.format}::text[])`);
  if (q.structure?.length) parts.push(Prisma.sql`s.structures @> ${q.structure}::text[]`);
  const exam = q.pyqExam?.trim().replace(/\s+/g, " ");
  const key =
    exam && q.pyqYear
      ? `pair:${exam}|${q.pyqYear}`
      : exam
        ? `exam:${exam}`
        : q.pyqYear
          ? `year:${q.pyqYear}`
          : null;
  if (key) parts.push(Prisma.sql`s.pyq_keys @> ARRAY[${key}]::text[]`);
  else if (q.pyq === true) parts.push(Prisma.sql`cardinality(s.pyq_keys) > 0`);
  if (q.pyq === false) parts.push(Prisma.sql`cardinality(s.pyq_keys) = 0`);
  const words = searchQuery(q.q);
  if (words)
    parts.push(Prisma.sql`to_tsvector('simple', s.search_text) @@ to_tsquery('simple', ${words})`);
  return Prisma.join(parts, " AND ");
}
