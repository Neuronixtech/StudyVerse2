import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import type { Request } from "express";
import type { Prisma } from "../generated/prisma/client.js";
import type { Transaction } from "../identity/security.js";
import { TaxonomyCatalogue, programmeView, reorder } from "./catalogue.service.js";
import type {
  CreateTaxonomyEntryDto,
  CreateOfferingDto,
  CreateSyllabusDto,
  RelabelOfferingDto,
  SyllabusQuery,
  UpdateSyllabusDto,
  UpdateTaxonomyEntryDto,
} from "./taxonomy.dto.js";
import { TaxonomyBase, statusWhere } from "./taxonomy.base.js";
import {
  LIMITS,
  activationRequirements,
  archivedReference,
  audit,
  checkEdit,
  crossCategory,
  incompatibleSource,
  duplicate,
  inUse,
  invalidOrder,
  invalidTransition,
  limitReached,
  invalidPeriod,
  lockList,
  lockRow,
  notFound,
  sameSet,
  sealed,
} from "./taxonomy.support.js";

const versionSummary = {
  id: true,
  edition: true,
  state: true,
  edit: true,
  activatedAt: true,
  retiredAt: true,
  createdAt: true,
} as const;
const syllabusCore = {
  id: true,
  name: true,
  academicYear: true,
  startsOn: true,
  endsOn: true,
  isActive: true,
  edit: true,
  createdAt: true,
  updatedAt: true,
  programme: { select: programmeView },
} as const;
const entryView = {
  id: true,
  code: true,
  name: true,
  position: true,
  edit: true,
  createdAt: true,
  updatedAt: true,
} as const;
const chapterView = {
  ...entryView,
  offeringId: true,
  _count: { select: { topics: true } },
} as const;
const topicView = { ...entryView, chapterId: true } as const;
const offeringView = {
  id: true,
  syllabusVersionId: true,
  label: true,
  position: true,
  edit: true,
  createdAt: true,
  updatedAt: true,
  subject: { select: { id: true, name: true, isActive: true } },
  _count: { select: { chapters: true } },
} as const;

/** A whole day as the database keeps it, and as everybody reads it: YYYY-MM-DD. */
const day = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;
const syllabusOut = <T extends { startsOn: Date | null; endsOn: Date | null }>(row: T) => ({
  ...row,
  startsOn: day(row.startsOn),
  endsOn: day(row.endsOn),
});

type Period = { startsOn?: string | null; endsOn?: string | null };
const LONGEST_YEAR = 731;
/**
 * The dates of an academic year to store, or nothing when none are given. Two syllabi of
 * a programme never claim the same day, so "the current academic year" is one answer.
 */
async function periodData(
  tx: Transaction,
  { startsOn, endsOn }: Period,
  programmeId: string,
  self?: string,
): Promise<{ startsOn?: Date | null; endsOn?: Date | null }> {
  if (startsOn === undefined && endsOn === undefined) return {};
  if (!startsOn && !endsOn) return { startsOn: null, endsOn: null };
  if (!startsOn || !endsOn)
    throw invalidPeriod("Enter both the first and the last day of the academic year, or neither.");
  const [from, to] = [new Date(startsOn), new Date(endsOn)];
  if (to <= from) throw invalidPeriod("The academic year must end after it starts.");
  if (to.getTime() - from.getTime() > LONGEST_YEAR * 86_400_000)
    throw invalidPeriod("An academic year can last at most two years. Check the dates.");
  await lockList(tx, `periods:${programmeId}`);
  const other = await tx.syllabus.findFirst({
    where: {
      programmeId,
      ...(self ? { id: { not: self } } : {}),
      startsOn: { lte: to },
      endsOn: { gte: from },
    },
    select: { name: true, academicYear: true },
  });
  if (other)
    throw invalidPeriod(
      `These dates overlap the academic year ${other.academicYear} of “${other.name}”.`,
    );
  return { startsOn: from, endsOn: to };
}
/** The dates that a change set, for its audit entry. */
const datesOf = ({ startsOn, endsOn }: { startsOn?: Date | null; endsOn?: Date | null }) =>
  startsOn === undefined ? {} : { startsOn: day(startsOn), endsOn: day(endsOn ?? null) };

type Counted<T> = T & { _count: Record<string, number> };
const withCount = <T extends object>(
  { _count, ...rest }: Counted<T>,
  key: "chapterCount" | "topicCount",
) => ({ ...rest, [key]: Object.values(_count)[0] ?? 0 });
const chapterOut = (row: Counted<object>) => withCount(row, "topicCount");
const offeringOut = (row: Counted<object>) => withCount(row, "chapterCount");

/**
 * Syllabi, their editions, and the subjects, chapters and topics of each edition.
 * Content changes only while its edition is a draft: activation seals it, and a later
 * edition is a new draft (optionally cloned with new IDs).
 */
@Injectable()
export class TaxonomySyllabi extends TaxonomyBase {
  @Inject(TaxonomyCatalogue) private readonly catalogue!: TaxonomyCatalogue;

  // ----- Syllabi -------------------------------------------------------------------

  listSyllabi(query: SyllabusQuery) {
    const programme: Prisma.AcademicProgrammeWhereInput = {
      ...(query.boardId ? { boardId: query.boardId } : {}),
      ...(query.levelId ? { levelId: query.levelId } : {}),
    };
    const where: Prisma.SyllabusWhereInput = {
      ...statusWhere(query.status),
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.programmeId ? { programmeId: query.programmeId } : {}),
      ...(Object.keys(programme).length ? { programme } : {}),
      ...(query.q
        ? {
            OR: [
              { name: { contains: query.q, mode: "insensitive" } },
              { academicYear: { contains: query.q } },
            ],
          }
        : {}),
    };
    return this.paged(
      query,
      (tx) => tx.syllabus.count({ where }),
      async (tx, take, skip) => {
        const rows = await tx.syllabus.findMany({
          where,
          take,
          skip,
          orderBy: [{ academicYear: "desc" }, { name: "asc" }, { id: "asc" }],
          select: {
            ...syllabusCore,
            // The current draft and active editions come first; the list shows at most 5.
            versions: { select: versionSummary, orderBy: { edition: "desc" }, take: 5 },
          },
        });
        return rows.map(syllabusOut);
      },
    );
  }

  getSyllabus(id: string) {
    return this.read(async (tx) => {
      const found = await tx.syllabus.findUnique({
        where: { id },
        select: {
          ...syllabusCore,
          versions: {
            select: versionSummary,
            orderBy: { edition: "desc" },
            take: LIMITS.editionsPerSyllabus,
          },
        },
      });
      if (!found) throw notFound("Syllabus");
      return syllabusOut(found);
    });
  }

  createSyllabus(req: Request, data: CreateSyllabusDto) {
    return this.write(req, "A syllabus for this programme and year", async (tx, actor) => {
      const programme = await this.catalogue.activeReference(
        tx,
        "academic_programmes",
        data.programmeId,
        "Academic programme",
      );
      const where = { programmeId: data.programmeId, academicYear: data.academicYear };
      if (await tx.syllabus.findFirst({ where, select: { id: true } }))
        throw duplicate("A syllabus for this programme and year");
      const period = await periodData(tx, data, data.programmeId);
      const created = await tx.syllabus.create({
        data: {
          ...where,
          ...period,
          categoryId: programme.category_id ?? "",
          name: data.name,
        },
        select: { ...syllabusCore, versions: { select: versionSummary } },
      });
      await audit(tx, req, actor.userId, "syllabus.create", "Syllabus", created.id, {
        programmeId: data.programmeId,
        academicYear: data.academicYear,
        name: data.name,
        ...datesOf(period),
      });
      return syllabusOut(created);
    });
  }

  /** Its name and the dates of its academic year: settings, not its content. */
  updateSyllabus(req: Request, id: string, data: UpdateSyllabusDto) {
    return this.write(req, "This syllabus", async (tx, actor) => {
      const row = await lockRow(tx, "syllabi", id, "Syllabus");
      checkEdit(row, data.expectedEdit);
      const period = await periodData(tx, data, row.programme_id ?? "", id);
      const updated = await tx.syllabus.update({
        where: { id },
        data: { name: data.name, ...period, edit: { increment: 1 } },
        select: {
          ...syllabusCore,
          versions: { select: versionSummary, orderBy: { edition: "desc" }, take: 5 },
        },
      });
      await audit(tx, req, actor.userId, "syllabus.rename", "Syllabus", id, {
        name: data.name,
        ...datesOf(period),
      });
      return syllabusOut(updated);
    });
  }

  setSyllabusActive(req: Request, id: string, expectedEdit: number, active: boolean) {
    return this.write(req, "This syllabus", async (tx, actor) => {
      const row = await lockRow(tx, "syllabi", id, "Syllabus");
      checkEdit(row, expectedEdit);
      if (row.is_active === active)
        throw invalidTransition(
          active ? "Syllabus is not archived." : "Syllabus is already archived.",
        );
      if (active) {
        await this.catalogue.activeReference(
          tx,
          "academic_programmes",
          row.programme_id ?? "",
          "Academic programme",
        );
      } else {
        const live = await tx.syllabusVersion.count({
          where: { syllabusId: id, state: { in: ["DRAFT", "ACTIVE"] } },
        });
        if (live)
          throw inUse("Retire this syllabus's draft and active editions before archiving it.");
      }
      const updated = await tx.syllabus.update({
        where: { id },
        data: { isActive: active, edit: { increment: 1 } },
        select: {
          ...syllabusCore,
          versions: { select: versionSummary, orderBy: { edition: "desc" }, take: 5 },
        },
      });
      await audit(
        tx,
        req,
        actor.userId,
        `syllabus.${active ? "restore" : "archive"}`,
        "Syllabus",
        id,
      );
      return syllabusOut(updated);
    });
  }

  // ----- Editions ------------------------------------------------------------------

  /**
   * A new draft edition, empty or cloned (new IDs throughout) from any edition of the
   * same exam category, for example last year's active syllabus.
   */
  createVersion(req: Request, syllabusId: string, cloneFromVersionId?: string) {
    return this.write(req, "A draft edition of this syllabus", async (tx, actor) => {
      const syllabus = await lockRow(tx, "syllabi", syllabusId, "Syllabus");
      if (!syllabus.is_active) throw archivedReference("Syllabus");
      // FOR SHARE: the programme cannot be archived until this edition commits.
      await this.catalogue.activeReference(
        tx,
        "academic_programmes",
        syllabus.programme_id ?? "",
        "Academic programme",
      );
      const editions = await tx.syllabusVersion.aggregate({
        where: { syllabusId },
        _max: { edition: true },
        _count: true,
      });
      if (editions._count >= LIMITS.editionsPerSyllabus)
        throw limitReached(`A syllabus can have up to ${LIMITS.editionsPerSyllabus} editions.`);
      if (
        await tx.syllabusVersion.findFirst({
          where: { syllabusId, state: "DRAFT" },
          select: { id: true },
        })
      )
        throw duplicate("A draft edition of this syllabus");
      const id = randomUUID();
      await tx.syllabusVersion.create({
        data: {
          id,
          syllabusId,
          categoryId: syllabus.category_id ?? "",
          edition: (editions._max.edition ?? 0) + 1,
          editorId: actor.userId,
        },
      });
      let copied = { offerings: 0, chapters: 0, topics: 0 };
      if (cloneFromVersionId) {
        const source = await lockRow(
          tx,
          "syllabus_versions",
          cloneFromVersionId,
          "Source edition",
          "share",
        );
        if (source.category_id !== syllabus.category_id)
          throw crossCategory("An edition can only be cloned from the same exam category.");
        // Same category is not enough: the source must be a published edition of a
        // syllabus for this same programme (category, board and level), such as this
        // syllabus or the previous academic year's, so its structure fits.
        const origin = await tx.syllabus.findUniqueOrThrow({
          where: { id: source.syllabus_id ?? "" },
          select: { programmeId: true },
        });
        if (origin.programmeId !== syllabus.programme_id)
          throw incompatibleSource(
            "An edition can only be cloned from a syllabus of the same programme (category, board and level).",
          );
        if (source.state === "DRAFT")
          throw incompatibleSource("Only an active or retired edition can be cloned.");
        copied = await this.copyContent(tx, cloneFromVersionId, id, syllabus.category_id ?? "");
      }
      await audit(tx, req, actor.userId, "version.create", "SyllabusVersion", id, {
        syllabusId,
        ...(cloneFromVersionId ? { clonedFrom: cloneFromVersionId, copied } : {}),
      });
      return this.versionView(tx, id);
    });
  }

  private async copyContent(tx: Transaction, from: string, to: string, categoryId: string) {
    const offerings = await tx.offering.findMany({
      where: { syllabusVersionId: from },
      orderBy: { position: "asc" },
      select: {
        id: true,
        subjectId: true,
        label: true,
        position: true,
        chapters: {
          orderBy: { position: "asc" },
          select: {
            id: true,
            code: true,
            name: true,
            position: true,
            topics: {
              orderBy: { position: "asc" },
              select: { code: true, name: true, position: true },
            },
          },
        },
      },
    });
    for (const subjectId of new Set(offerings.map((offering) => offering.subjectId)))
      await this.catalogue.activeReference(
        tx,
        "subjects",
        subjectId,
        "A subject of the source edition",
      );
    const offeringRows: Prisma.OfferingCreateManyInput[] = [];
    const chapterRows: Prisma.ChapterCreateManyInput[] = [];
    const topicRows: Prisma.TopicCreateManyInput[] = [];
    for (const offering of offerings) {
      const offeringId = randomUUID();
      offeringRows.push({
        id: offeringId,
        syllabusVersionId: to,
        categoryId,
        subjectId: offering.subjectId,
        label: offering.label,
        position: offering.position,
      });
      for (const chapter of offering.chapters) {
        const chapterId = randomUUID();
        chapterRows.push({
          id: chapterId,
          offeringId,
          syllabusVersionId: to,
          code: chapter.code,
          name: chapter.name,
          position: chapter.position,
        });
        for (const topic of chapter.topics)
          topicRows.push({ ...topic, chapterId, syllabusVersionId: to });
      }
    }
    if (offeringRows.length) await tx.offering.createMany({ data: offeringRows });
    if (chapterRows.length) await tx.chapter.createMany({ data: chapterRows });
    if (topicRows.length) await tx.topic.createMany({ data: topicRows });
    return {
      offerings: offeringRows.length,
      chapters: chapterRows.length,
      topics: topicRows.length,
    };
  }

  getVersion(id: string) {
    return this.read((tx) => this.versionView(tx, id));
  }

  private async versionView(tx: Transaction, id: string) {
    const found = await tx.syllabusVersion.findUnique({
      where: { id },
      select: {
        ...versionSummary,
        syllabusId: true,
        labels: true,
        syllabus: { select: syllabusCore },
        offerings: { select: offeringView, orderBy: [{ position: "asc" }, { id: "asc" }] },
      },
    });
    if (!found) throw notFound("Syllabus edition");
    return {
      ...found,
      syllabus: syllabusOut(found.syllabus),
      offerings: found.offerings.map(offeringOut),
    };
  }

  /**
   * DRAFT -> ACTIVE. The syllabus's current active edition is retired in the same
   * transaction. Every name the edition shows is captured in labels, so renaming a
   * category, board, level or subject later never rewrites what was published.
   */
  activate(req: Request, id: string, expectedEdit: number) {
    return this.write(req, "This edition", async (tx, actor) => {
      const { syllabusId } = await this.versionHeader(tx, id);
      // Lock order: syllabus, then edition, then (shared) everything it references.
      const syllabus = await lockRow(tx, "syllabi", syllabusId, "Syllabus");
      const version = await lockRow(tx, "syllabus_versions", id, "Syllabus edition");
      checkEdit(version, expectedEdit);
      if (version.state !== "DRAFT")
        throw invalidTransition("Only a draft edition can be activated.");
      if (!syllabus.is_active) throw archivedReference("Syllabus");
      const programme = await this.catalogue.activeReference(
        tx,
        "academic_programmes",
        syllabus.programme_id ?? "",
        "Academic programme",
      );
      await this.catalogue.activeReference(
        tx,
        "exam_categories",
        programme.category_id ?? "",
        "Category",
      );
      if (programme.board_id)
        await this.catalogue.activeReference(tx, "boards", programme.board_id, "Board");
      if (programme.level_id)
        await this.catalogue.activeReference(
          tx,
          "academic_levels",
          programme.level_id,
          "Academic level",
        );

      const offerings = await tx.offering.findMany({
        where: { syllabusVersionId: id },
        orderBy: { position: "asc" },
        select: { id: true, label: true, subjectId: true, _count: { select: { chapters: true } } },
      });
      if (!offerings.length)
        throw activationRequirements("Add at least one subject before activating.");
      const empty = offerings.filter((offering) => offering._count.chapters === 0);
      if (empty.length)
        throw activationRequirements(
          `Add at least one chapter to: ${empty.map((offering) => offering.label).join(", ")}.`,
        );
      for (const offering of offerings)
        await this.catalogue.activeReference(
          tx,
          "subjects",
          offering.subjectId,
          `Subject of ${offering.label}`,
        );

      const context = await tx.syllabus.findUniqueOrThrow({
        where: { id: syllabusId },
        select: {
          id: true,
          name: true,
          academicYear: true,
          programme: {
            select: {
              category: { select: { id: true, name: true, slug: true } },
              board: { select: { id: true, code: true, name: true } },
              level: { select: { id: true, code: true, name: true } },
            },
          },
        },
      });
      const subjects = await tx.subject.findMany({
        where: { id: { in: offerings.map((offering) => offering.subjectId) } },
        select: { id: true, name: true },
      });
      const subjectName = new Map(subjects.map((subject) => [subject.id, subject.name]));
      const labels = {
        category: context.programme.category,
        board: context.programme.board,
        level: context.programme.level,
        syllabus: { id: context.id, name: context.name, academicYear: context.academicYear },
        offerings: offerings.map((offering) => ({
          id: offering.id,
          label: offering.label,
          subject: { id: offering.subjectId, name: subjectName.get(offering.subjectId) ?? "" },
        })),
      };

      const now = new Date();
      const current = await tx.syllabusVersion.findFirst({
        where: { syllabusId, state: "ACTIVE" },
        select: { id: true },
      });
      if (current) {
        const previous = await lockRow(tx, "syllabus_versions", current.id, "Syllabus edition");
        const activatedAt = previous.activated_at ? new Date(previous.activated_at) : now;
        await tx.syllabusVersion.update({
          where: { id: current.id },
          data: {
            state: "RETIRED",
            retiredAt: activatedAt > now ? activatedAt : now,
            editorId: actor.userId,
            edit: { increment: 1 },
          },
        });
        await audit(tx, req, actor.userId, "version.retire", "SyllabusVersion", current.id, {
          supersededBy: id,
        });
      }
      await tx.syllabusVersion.update({
        where: { id },
        data: {
          state: "ACTIVE",
          activatedAt: now,
          labels,
          editorId: actor.userId,
          edit: { increment: 1 },
        },
      });
      await audit(tx, req, actor.userId, "version.activate", "SyllabusVersion", id, {
        syllabusId,
        ...(current ? { retired: current.id } : {}),
      });
      return this.versionView(tx, id);
    });
  }

  /** DRAFT or ACTIVE -> RETIRED. Retiring a draft discards it but keeps the record. */
  retire(req: Request, id: string, expectedEdit: number) {
    return this.write(req, "This edition", async (tx, actor) => {
      const { syllabusId } = await this.versionHeader(tx, id);
      await lockRow(tx, "syllabi", syllabusId, "Syllabus");
      const version = await lockRow(tx, "syllabus_versions", id, "Syllabus edition");
      checkEdit(version, expectedEdit);
      if (version.state === "RETIRED") throw invalidTransition("This edition is already retired.");
      const now = new Date();
      const activatedAt = version.activated_at ? new Date(version.activated_at) : null;
      await tx.syllabusVersion.update({
        where: { id },
        data: {
          state: "RETIRED",
          retiredAt: activatedAt && activatedAt > now ? activatedAt : now,
          editorId: actor.userId,
          edit: { increment: 1 },
        },
      });
      await audit(tx, req, actor.userId, "version.retire", "SyllabusVersion", id, {
        from: version.state ?? "",
      });
      return this.versionView(tx, id);
    });
  }

  private async versionHeader(tx: Transaction, id: string) {
    const found = await tx.syllabusVersion.findUnique({
      where: { id },
      select: { syllabusId: true, categoryId: true },
    });
    if (!found) throw notFound("Syllabus edition");
    return found;
  }

  /** Chapters and topics of one edition whose code or name contains q. */
  search(versionId: string, q: string) {
    return this.read(async (tx) => {
      await this.versionHeader(tx, versionId);
      const match = {
        syllabusVersionId: versionId,
        OR: [
          { name: { contains: q, mode: "insensitive" as const } },
          { code: { contains: q.toUpperCase() } },
        ],
      };
      const half = LIMITS.searchResults / 2;
      const chapters = await tx.chapter.findMany({
        where: match,
        take: half,
        orderBy: [{ offering: { position: "asc" } }, { position: "asc" }],
        select: {
          id: true,
          code: true,
          name: true,
          offeringId: true,
          offering: { select: { label: true } },
        },
      });
      const topics = await tx.topic.findMany({
        where: match,
        take: half,
        orderBy: [
          { chapter: { offering: { position: "asc" } } },
          { chapter: { position: "asc" } },
          { position: "asc" },
        ],
        select: {
          id: true,
          code: true,
          name: true,
          chapterId: true,
          chapter: {
            select: { name: true, offeringId: true, offering: { select: { label: true } } },
          },
        },
      });
      return [
        ...chapters.map((chapter) => ({
          kind: "chapter",
          id: chapter.id,
          code: chapter.code,
          name: chapter.name,
          offeringId: chapter.offeringId,
          chapterId: chapter.id,
          path: chapter.offering.label,
        })),
        ...topics.map((topic) => ({
          kind: "topic",
          id: topic.id,
          code: topic.code,
          name: topic.name,
          offeringId: topic.chapter.offeringId,
          chapterId: topic.chapterId,
          path: `${topic.chapter.offering.label} › ${topic.chapter.name}`,
        })),
      ];
    });
  }

  /** One subject of an edition with all its chapters and topics (at most 100 × 100). */
  outline(offeringId: string) {
    return this.read(async (tx) => {
      const offering = await tx.offering.findUnique({
        where: { id: offeringId },
        select: offeringView,
      });
      if (!offering) throw notFound("Subject placement");
      const chapters = await tx.chapter.findMany({
        where: { offeringId },
        orderBy: [{ position: "asc" }, { id: "asc" }],
        select: {
          ...chapterView,
          topics: { select: topicView, orderBy: [{ position: "asc" }, { id: "asc" }] },
        },
      });
      return { ...offeringOut(offering), chapters: chapters.map(chapterOut) };
    });
  }

  // ----- Draft content: subjects (offerings), chapters, topics ----------------------

  /**
   * Locks the edition (FOR UPDATE: content changes of one edition run one at a time, so
   * the size limits hold) and refuses unless it is a draft. The database trigger
   * enforces the same rule.
   */
  private async draft(tx: Transaction, versionId: string) {
    const version = await lockRow(tx, "syllabus_versions", versionId, "Syllabus edition");
    if (version.state !== "DRAFT") throw sealed();
    return version;
  }

  private async parentOf(tx: Transaction, kind: "offering" | "chapter" | "topic", id: string) {
    const select = { syllabusVersionId: true } as const;
    const found =
      kind === "offering"
        ? await tx.offering.findUnique({ where: { id }, select })
        : kind === "chapter"
          ? await tx.chapter.findUnique({ where: { id }, select })
          : await tx.topic.findUnique({ where: { id }, select });
    if (!found)
      throw notFound(
        kind === "offering" ? "Subject placement" : kind === "chapter" ? "Chapter" : "Topic",
      );
    return found.syllabusVersionId;
  }

  createOffering(req: Request, versionId: string, data: CreateOfferingDto) {
    return this.write(req, "This subject in the edition", async (tx, actor) => {
      const version = await this.draft(tx, versionId);
      await this.catalogue.activeReference(tx, "subjects", data.subjectId, "Subject");
      const count = await tx.offering.count({ where: { syllabusVersionId: versionId } });
      if (count >= LIMITS.offeringsPerVersion)
        throw limitReached(`An edition can have up to ${LIMITS.offeringsPerVersion} subjects.`);
      if (
        await tx.offering.findFirst({
          where: { syllabusVersionId: versionId, subjectId: data.subjectId },
          select: { id: true },
        })
      )
        throw duplicate("This subject in the edition");
      const subject = await tx.subject.findUniqueOrThrow({
        where: { id: data.subjectId },
        select: { name: true },
      });
      const last = await tx.offering.aggregate({
        where: { syllabusVersionId: versionId },
        _max: { position: true },
      });
      const created = await tx.offering.create({
        data: {
          syllabusVersionId: versionId,
          categoryId: version.category_id ?? "",
          subjectId: data.subjectId,
          label: data.label ?? subject.name.slice(0, 160),
          position: (last._max.position ?? -1) + 1,
        },
        select: offeringView,
      });
      await audit(tx, req, actor.userId, "offering.create", "Offering", created.id, {
        syllabusVersionId: versionId,
        subjectId: data.subjectId,
      });
      return offeringOut(created);
    });
  }

  relabelOffering(req: Request, id: string, data: RelabelOfferingDto) {
    return this.write(req, "This subject placement", async (tx, actor) => {
      await this.draft(tx, await this.parentOf(tx, "offering", id));
      checkEdit(await lockRow(tx, "offerings", id, "Subject placement"), data.expectedEdit);
      const updated = await tx.offering.update({
        where: { id },
        data: { label: data.label, edit: { increment: 1 } },
        select: offeringView,
      });
      await audit(tx, req, actor.userId, "offering.relabel", "Offering", id, { label: data.label });
      return offeringOut(updated);
    });
  }

  /** Removes a subject from a draft edition with its chapters and topics. */
  deleteOffering(req: Request, id: string, expectedEdit: number) {
    return this.write(req, "This subject placement", async (tx, actor) => {
      const versionId = await this.parentOf(tx, "offering", id);
      await this.draft(tx, versionId);
      checkEdit(await lockRow(tx, "offerings", id, "Subject placement"), expectedEdit);
      const topics = await tx.topic.deleteMany({ where: { chapter: { offeringId: id } } });
      const chapters = await tx.chapter.deleteMany({ where: { offeringId: id } });
      await tx.offering.delete({ where: { id } });
      await audit(tx, req, actor.userId, "offering.delete", "Offering", id, {
        syllabusVersionId: versionId,
        chapters: chapters.count,
        topics: topics.count,
      });
    });
  }

  orderOfferings(req: Request, versionId: string, ids: string[]) {
    return this.write(req, "This order", async (tx, actor) => {
      await this.draft(tx, versionId);
      const current = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "offerings" WHERE "syllabus_version_id" = ${versionId}::uuid FOR UPDATE`;
      if (
        !sameSet(
          current.map((row) => row.id),
          ids,
        )
      )
        throw invalidOrder();
      await reorder(tx, "offerings", ids);
      await audit(tx, req, actor.userId, "offering.order", "SyllabusVersion", versionId, { ids });
      return (
        await tx.offering.findMany({
          where: { syllabusVersionId: versionId },
          orderBy: { position: "asc" },
          select: offeringView,
        })
      ).map(offeringOut);
    });
  }

  createChapter(req: Request, offeringId: string, data: CreateTaxonomyEntryDto) {
    return this.write(req, "A chapter with this code", async (tx, actor) => {
      const versionId = await this.parentOf(tx, "offering", offeringId);
      await this.draft(tx, versionId);
      await lockRow(tx, "offerings", offeringId, "Subject placement");
      if ((await tx.chapter.count({ where: { offeringId } })) >= LIMITS.chaptersPerOffering)
        throw limitReached(`A subject can have up to ${LIMITS.chaptersPerOffering} chapters.`);
      if (
        (await tx.chapter.count({ where: { syllabusVersionId: versionId } })) >=
        LIMITS.chaptersPerVersion
      )
        throw limitReached(`An edition can have up to ${LIMITS.chaptersPerVersion} chapters.`);
      if (
        await tx.chapter.findFirst({ where: { offeringId, code: data.code }, select: { id: true } })
      )
        throw duplicate("A chapter with this code");
      const last = await tx.chapter.aggregate({ where: { offeringId }, _max: { position: true } });
      const created = await tx.chapter.create({
        data: {
          code: data.code,
          name: data.name,
          offeringId,
          syllabusVersionId: versionId,
          position: (last._max.position ?? -1) + 1,
        },
        select: chapterView,
      });
      await audit(tx, req, actor.userId, "chapter.create", "Chapter", created.id, {
        offeringId,
        code: data.code,
        name: data.name,
      });
      return chapterOut(created);
    });
  }

  updateChapter(req: Request, id: string, data: UpdateTaxonomyEntryDto) {
    return this.write(req, "A chapter with this code", async (tx, actor) => {
      await this.draft(tx, await this.parentOf(tx, "chapter", id));
      const row = await lockRow(tx, "chapters", id, "Chapter");
      checkEdit(row, data.expectedEdit);
      if (
        data.code !== undefined &&
        (await tx.chapter.findFirst({
          where: { offeringId: row.offering_id ?? "", code: data.code, id: { not: id } },
          select: { id: true },
        }))
      )
        throw duplicate("A chapter with this code");
      const updated = await tx.chapter.update({
        where: { id },
        data: { ...entryChange(data), edit: { increment: 1 } },
        select: chapterView,
      });
      await audit(tx, req, actor.userId, "chapter.update", "Chapter", id, entryChange(data));
      return chapterOut(updated);
    });
  }

  deleteChapter(req: Request, id: string, expectedEdit: number) {
    return this.write(req, "This chapter", async (tx, actor) => {
      await this.draft(tx, await this.parentOf(tx, "chapter", id));
      const row = await lockRow(tx, "chapters", id, "Chapter");
      checkEdit(row, expectedEdit);
      const topics = await tx.topic.deleteMany({ where: { chapterId: id } });
      await tx.chapter.delete({ where: { id } });
      await audit(tx, req, actor.userId, "chapter.delete", "Chapter", id, {
        offeringId: row.offering_id ?? "",
        topics: topics.count,
      });
    });
  }

  orderChapters(req: Request, offeringId: string, ids: string[]) {
    return this.write(req, "This order", async (tx, actor) => {
      await this.draft(tx, await this.parentOf(tx, "offering", offeringId));
      await lockRow(tx, "offerings", offeringId, "Subject placement");
      const current = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "chapters" WHERE "offering_id" = ${offeringId}::uuid FOR UPDATE`;
      if (
        !sameSet(
          current.map((row) => row.id),
          ids,
        )
      )
        throw invalidOrder();
      await reorder(tx, "chapters", ids);
      await audit(tx, req, actor.userId, "chapter.order", "Offering", offeringId, { ids });
      return (
        await tx.chapter.findMany({
          where: { offeringId },
          orderBy: { position: "asc" },
          select: chapterView,
        })
      ).map(chapterOut);
    });
  }

  createTopic(req: Request, chapterId: string, data: CreateTaxonomyEntryDto) {
    return this.write(req, "A topic with this code", async (tx, actor) => {
      const versionId = await this.parentOf(tx, "chapter", chapterId);
      await this.draft(tx, versionId);
      await lockRow(tx, "chapters", chapterId, "Chapter");
      if ((await tx.topic.count({ where: { chapterId } })) >= LIMITS.topicsPerChapter)
        throw limitReached(`A chapter can have up to ${LIMITS.topicsPerChapter} topics.`);
      if (
        (await tx.topic.count({ where: { syllabusVersionId: versionId } })) >=
        LIMITS.topicsPerVersion
      )
        throw limitReached(`An edition can have up to ${LIMITS.topicsPerVersion} topics.`);
      if (await tx.topic.findFirst({ where: { chapterId, code: data.code }, select: { id: true } }))
        throw duplicate("A topic with this code");
      const last = await tx.topic.aggregate({ where: { chapterId }, _max: { position: true } });
      const created = await tx.topic.create({
        data: {
          code: data.code,
          name: data.name,
          chapterId,
          syllabusVersionId: versionId,
          position: (last._max.position ?? -1) + 1,
        },
        select: topicView,
      });
      await audit(tx, req, actor.userId, "topic.create", "Topic", created.id, {
        chapterId,
        code: data.code,
        name: data.name,
      });
      return created;
    });
  }

  updateTopic(req: Request, id: string, data: UpdateTaxonomyEntryDto) {
    return this.write(req, "A topic with this code", async (tx, actor) => {
      await this.draft(tx, await this.parentOf(tx, "topic", id));
      const row = await lockRow(tx, "topics", id, "Topic");
      checkEdit(row, data.expectedEdit);
      if (
        data.code !== undefined &&
        (await tx.topic.findFirst({
          where: { chapterId: row.chapter_id ?? "", code: data.code, id: { not: id } },
          select: { id: true },
        }))
      )
        throw duplicate("A topic with this code");
      const updated = await tx.topic.update({
        where: { id },
        data: { ...entryChange(data), edit: { increment: 1 } },
        select: topicView,
      });
      await audit(tx, req, actor.userId, "topic.update", "Topic", id, entryChange(data));
      return updated;
    });
  }

  deleteTopic(req: Request, id: string, expectedEdit: number) {
    return this.write(req, "This topic", async (tx, actor) => {
      await this.draft(tx, await this.parentOf(tx, "topic", id));
      const row = await lockRow(tx, "topics", id, "Topic");
      checkEdit(row, expectedEdit);
      await tx.topic.delete({ where: { id } });
      await audit(tx, req, actor.userId, "topic.delete", "Topic", id, {
        chapterId: row.chapter_id ?? "",
      });
    });
  }

  orderTopics(req: Request, chapterId: string, ids: string[]) {
    return this.write(req, "This order", async (tx, actor) => {
      await this.draft(tx, await this.parentOf(tx, "chapter", chapterId));
      await lockRow(tx, "chapters", chapterId, "Chapter");
      const current = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "topics" WHERE "chapter_id" = ${chapterId}::uuid FOR UPDATE`;
      if (
        !sameSet(
          current.map((row) => row.id),
          ids,
        )
      )
        throw invalidOrder();
      await reorder(tx, "topics", ids);
      await audit(tx, req, actor.userId, "topic.order", "Chapter", chapterId, { ids });
      return tx.topic.findMany({
        where: { chapterId },
        orderBy: { position: "asc" },
        select: topicView,
      });
    });
  }
}

const entryChange = (data: UpdateTaxonomyEntryDto) => ({
  ...(data.code === undefined ? {} : { code: data.code }),
  ...(data.name === undefined ? {} : { name: data.name }),
});
