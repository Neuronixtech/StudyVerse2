import { Injectable } from "@nestjs/common";
import type { Prisma } from "../generated/prisma/client.js";
import type { Transaction } from "../identity/security.js";
import type { PathQuery, SelectorQuery } from "./taxonomy.dto.js";
import { TaxonomyBase } from "./taxonomy.base.js";
import { crossCategory, notFound, notPlaceable } from "./taxonomy.support.js";

const named = { select: { id: true, name: true, isActive: true } } as const;

/** A new placement in the taxonomy. Deeper levels are optional. */
export type Placement = {
  categoryId?: string;
  versionId: string;
  offeringId?: string;
  chapterId?: string;
  topicId?: string;
};
// Selectors never show drafts: a placement can only point at a published edition.
const published = { in: ["ACTIVE", "RETIRED"] };

/**
 * Read-only lookups for later workflows (question bank, blueprints). They need
 * taxonomy.manage, question.read or blueprint.manage, so question readers and blueprint
 * authors never need management rights.
 */
@Injectable()
export class TaxonomySelectors extends TaxonomyBase {
  categories(query: SelectorQuery) {
    const where: Prisma.ExamCategoryWhereInput = {
      isActive: true,
      ...(query.q ? { name: { contains: query.q, mode: "insensitive" } } : {}),
    };
    return this.paged(
      query,
      (tx) => tx.examCategory.count({ where }),
      (tx, take, skip) =>
        tx.examCategory.findMany({
          where,
          take,
          skip,
          orderBy: [{ name: "asc" }, { id: "asc" }],
          select: { id: true, name: true, slug: true },
        }),
    );
  }

  /** Active editions of active syllabi: the academic paths a question can be placed in. */
  paths(query: PathQuery) {
    const where: Prisma.SyllabusVersionWhereInput = {
      state: "ACTIVE",
      syllabus: {
        isActive: true,
        programme: {
          isActive: true,
          ...(query.boardId ? { boardId: query.boardId } : {}),
          ...(query.levelId ? { levelId: query.levelId } : {}),
        },
      },
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.q
        ? {
            OR: [
              { syllabus: { name: { contains: query.q, mode: "insensitive" } } },
              { syllabus: { academicYear: { contains: query.q } } },
              {
                syllabus: {
                  programme: { board: { name: { contains: query.q, mode: "insensitive" } } },
                },
              },
              {
                syllabus: {
                  programme: { level: { name: { contains: query.q, mode: "insensitive" } } },
                },
              },
            ],
          }
        : {}),
    };
    return this.paged(
      query,
      (tx) => tx.syllabusVersion.count({ where }),
      async (tx, take, skip) => {
        const rows = await tx.syllabusVersion.findMany({
          where,
          take,
          skip,
          orderBy: [
            { category: { name: "asc" } },
            { syllabus: { academicYear: "desc" } },
            { syllabus: { name: "asc" } },
            { id: "asc" },
          ],
          select: {
            id: true,
            edition: true,
            syllabus: {
              select: {
                id: true,
                name: true,
                academicYear: true,
                programme: { select: { category: named, board: named, level: named } },
              },
            },
          },
        });
        return rows.map(({ id, edition, syllabus }) => ({
          versionId: id,
          edition,
          syllabusId: syllabus.id,
          syllabus: syllabus.name,
          academicYear: syllabus.academicYear,
          ...syllabus.programme,
        }));
      },
    );
  }

  offerings(versionId: string) {
    return this.read(async (tx) => {
      await this.publishedVersion(tx, { id: versionId });
      const rows = await tx.offering.findMany({
        where: { syllabusVersionId: versionId },
        orderBy: [{ position: "asc" }, { id: "asc" }],
        select: { id: true, label: true },
      });
      return rows.map(({ id, label }) => ({ id, name: label }));
    });
  }

  chapters(offeringId: string) {
    return this.read(async (tx) => {
      await this.publishedVersion(tx, { offerings: { some: { id: offeringId } } }, "Subject");
      return tx.chapter.findMany({
        where: { offeringId },
        orderBy: [{ position: "asc" }, { id: "asc" }],
        select: { id: true, code: true, name: true },
      });
    });
  }

  topics(chapterId: string) {
    return this.read(async (tx) => {
      await this.publishedVersion(
        tx,
        { offerings: { some: { chapters: { some: { id: chapterId } } } } },
        "Chapter",
      );
      return tx.topic.findMany({
        where: { chapterId },
        orderBy: [{ position: "asc" }, { id: "asc" }],
        select: { id: true, code: true, name: true },
      });
    });
  }

  /**
   * The contract for new placements (Phase 5 question bank, blueprints): call inside the
   * write transaction. The edition must be ACTIVE, and its syllabus, programme and
   * category active; retired editions and archived entries stay readable through the
   * selectors above but take no new placements. Each given level must belong to the
   * one above it in the same edition. The edition and its parents are locked FOR SHARE
   * so they cannot be retired or archived until the placement commits.
   */
  async assertPlaceable(tx: Transaction, placement: Placement) {
    const [edition] = await tx.$queryRaw<{ state: string; live: boolean; category_id: string }[]>`
      SELECT v.state, (s.is_active AND p.is_active AND c.is_active) AS live, v.category_id
        FROM syllabus_versions v
        JOIN syllabi s ON s.id = v.syllabus_id
        JOIN academic_programmes p ON p.id = s.programme_id
        JOIN exam_categories c ON c.id = v.category_id
       WHERE v.id = ${placement.versionId}::uuid
         FOR SHARE OF v, s, p, c`;
    if (!edition) throw notFound("Syllabus edition");
    if (placement.categoryId && placement.categoryId !== edition.category_id)
      throw crossCategory("The syllabus edition belongs to another exam category.");
    if (edition.state !== "ACTIVE" || !edition.live) throw notPlaceable();
    const inside = (found: { syllabusVersionId: string } | null, what: string) => {
      if (!found || found.syllabusVersionId !== placement.versionId) throw notFound(what);
    };
    if (placement.offeringId)
      inside(
        await tx.offering.findUnique({
          where: { id: placement.offeringId },
          select: { syllabusVersionId: true },
        }),
        "Subject",
      );
    if (placement.chapterId) {
      const chapter = await tx.chapter.findUnique({
        where: { id: placement.chapterId },
        select: { syllabusVersionId: true, offeringId: true },
      });
      inside(chapter, "Chapter");
      if (placement.offeringId && chapter?.offeringId !== placement.offeringId)
        throw notFound("Chapter");
    }
    if (placement.topicId) {
      const topic = await tx.topic.findUnique({
        where: { id: placement.topicId },
        select: { syllabusVersionId: true, chapterId: true },
      });
      inside(topic, "Topic");
      if (placement.chapterId && topic?.chapterId !== placement.chapterId) throw notFound("Topic");
    }
  }

  private async publishedVersion(
    tx: Transaction,
    where: Prisma.SyllabusVersionWhereInput,
    what = "Syllabus edition",
  ) {
    const found = await tx.syllabusVersion.findFirst({
      where: { ...where, state: published },
      select: { id: true },
    });
    if (!found) throw notFound(what);
  }
}
