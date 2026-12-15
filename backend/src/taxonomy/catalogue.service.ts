import { Injectable } from "@nestjs/common";
import type { Request } from "express";
import type { Prisma } from "../generated/prisma/client.js";
import type { Transaction } from "../identity/security.js";
import type {
  CatalogueQuery,
  CreateCategoryDto,
  CreateCodedEntryDto,
  CreateProgrammeDto,
  CreateSubjectDto,
  ProgrammeQuery,
  TaxonomyRenameDto,
  SubjectRenameDto,
  UpdateCategoryDto,
} from "./taxonomy.dto.js";
import { TaxonomyBase, statusWhere } from "./taxonomy.base.js";
import {
  LIMITS,
  archivedReference,
  audit,
  checkEdit,
  crossModuleImpact,
  duplicate,
  notFound,
  inUse,
  invalidOrder,
  invalidTransition,
  limitReached,
  lockList,
  lockRow,
  sameSet,
  type Lockable,
} from "./taxonomy.support.js";

const insensitive = (value: string) => ({ equals: value, mode: "insensitive" as const });
const search = (q: string | undefined, fields: string[]) =>
  q ? { OR: fields.map((field) => ({ [field]: { contains: q, mode: "insensitive" } })) } : {};

const named = { select: { id: true, name: true, isActive: true } } as const;
export const programmeView = {
  id: true,
  isActive: true,
  edit: true,
  createdAt: true,
  updatedAt: true,
  category: named,
  board: named,
  level: named,
} as const;

/** Lists that can be archived and restored with the same rules. */
type Archivable = "categories" | "subjects" | "boards" | "levels" | "programmes";
/**
 * The shared catalogue: courses, tests and bookstore products use the same rows, and
 * their is_active flag hides an entry everywhere. Every change to these is a global
 * operation for the Owner, never for taxonomy.manage alone.
 */
export type Shared = "categories" | "subjects";
const isShared = (kind: Archivable): kind is Shared => kind === "categories" || kind === "subjects";
const scopeOf = (kind: Archivable) => (isShared(kind) ? "global" : "taxonomy");

/** Where a shared entry is used, across modules. Counts include records in any status. */
export type Impact = {
  courses: number;
  tests: number;
  products: number;
  programmes: number;
  syllabusEditions: number;
};
const TABLE: Record<Archivable, Lockable> = {
  categories: "exam_categories",
  subjects: "subjects",
  boards: "boards",
  levels: "academic_levels",
  programmes: "academic_programmes",
};
const NOUN: Record<Archivable, string> = {
  categories: "Category",
  subjects: "Subject",
  boards: "Board",
  levels: "Academic level",
  programmes: "Academic programme",
};

/**
 * Catalogue identities. Exam categories and subjects are the existing catalogue rows
 * (courses, tests and products use the same ones), so only the Owner changes them;
 * boards and levels are new and belong to the taxonomy. Nothing here is ever deleted:
 * an entry is archived, which stops new references to it.
 */
@Injectable()
export class TaxonomyCatalogue extends TaxonomyBase {
  // ----- Exam categories -----------------------------------------------------------

  listCategories(query: CatalogueQuery) {
    const where: Prisma.ExamCategoryWhereInput = {
      ...statusWhere(query.status),
      ...search(query.q, ["name", "slug"]),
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
          select: categoryView,
        }),
    );
  }

  createCategory(req: Request, data: CreateCategoryDto) {
    return this.write(
      req,
      "A category with this name or slug",
      async (tx, actor) => {
        await lockList(tx, "categories");
        const clash = await tx.examCategory.findFirst({
          where: { OR: [{ name: insensitive(data.name) }, { slug: data.slug }] },
          select: { id: true },
        });
        if (clash) throw duplicate("A category with this name or slug");
        const created = await tx.examCategory.create({
          data: { name: data.name, slug: data.slug, description: data.description || null },
          select: categoryView,
        });
        await audit(tx, req, actor.userId, "category.create", "ExamCategory", created.id, {
          name: created.name,
          slug: created.slug,
        });
        return created;
      },
      "global",
    );
  }

  updateCategory(req: Request, id: string, data: UpdateCategoryDto) {
    return this.write(
      req,
      "A category with this name",
      async (tx, actor) => {
        await lockList(tx, "categories");
        const row = await lockRow(tx, "exam_categories", id, "Category");
        checkEdit(row, data.expectedEdit);
        if (data.name !== undefined) await this.uniqueName(tx, "categories", data.name, id);
        const updated = await tx.examCategory.update({
          where: { id },
          data: {
            ...(data.name === undefined ? {} : { name: data.name }),
            ...(data.description === undefined ? {} : { description: data.description || null }),
            edit: { increment: 1 },
          },
          select: categoryView,
        });
        await audit(tx, req, actor.userId, "category.update", "ExamCategory", id, {
          changed: Object.keys(data).filter((key) => key !== "expectedEdit"),
        });
        return updated;
      },
      "global",
    );
  }

  // ----- Subjects --------------------------------------------------------------------

  listSubjects(query: CatalogueQuery) {
    const where: Prisma.SubjectWhereInput = {
      ...statusWhere(query.status),
      ...search(query.q, ["name", "slug"]),
    };
    return this.paged(
      query,
      (tx) => tx.subject.count({ where }),
      (tx, take, skip) =>
        tx.subject.findMany({
          where,
          take,
          skip,
          orderBy: [{ name: "asc" }, { id: "asc" }],
          select: subjectView,
        }),
    );
  }

  createSubject(req: Request, data: CreateSubjectDto) {
    return this.write(
      req,
      "A subject with this name or slug",
      async (tx, actor) => {
        await lockList(tx, "subjects");
        const clash = await tx.subject.findFirst({
          where: { OR: [{ name: insensitive(data.name) }, { slug: data.slug }] },
          select: { id: true },
        });
        if (clash) throw duplicate("A subject with this name or slug");
        const created = await tx.subject.create({
          data: { name: data.name, slug: data.slug },
          select: subjectView,
        });
        await audit(tx, req, actor.userId, "subject.create", "Subject", created.id, {
          name: created.name,
          slug: created.slug,
        });
        return created;
      },
      "global",
    );
  }

  renameSubject(req: Request, id: string, data: SubjectRenameDto) {
    return this.write(
      req,
      "A subject with this name",
      async (tx, actor) => {
        await lockList(tx, "subjects");
        checkEdit(await lockRow(tx, "subjects", id, "Subject"), data.expectedEdit);
        await this.uniqueName(tx, "subjects", data.name, id);
        const updated = await tx.subject.update({
          where: { id },
          data: { name: data.name, edit: { increment: 1 } },
          select: subjectView,
        });
        await audit(tx, req, actor.userId, "subject.rename", "Subject", id, { name: data.name });
        return updated;
      },
      "global",
    );
  }

  // ----- Boards ----------------------------------------------------------------------

  listBoards(query: CatalogueQuery) {
    const where: Prisma.BoardWhereInput = {
      ...statusWhere(query.status),
      ...search(query.q, ["name", "code"]),
    };
    return this.paged(
      query,
      (tx) => tx.board.count({ where }),
      (tx, take, skip) =>
        tx.board.findMany({
          where,
          take,
          skip,
          orderBy: [{ name: "asc" }, { id: "asc" }],
          select: boardView,
        }),
    );
  }

  createBoard(req: Request, data: CreateCodedEntryDto) {
    return this.write(req, "A board with this code or name", async (tx, actor) => {
      await lockList(tx, "boards");
      const clash = await tx.board.findFirst({
        where: { OR: [{ code: data.code }, { name: insensitive(data.name) }] },
        select: { id: true },
      });
      if (clash) throw duplicate("A board with this code or name");
      const created = await tx.board.create({
        data: { code: data.code, name: data.name },
        select: boardView,
      });
      await audit(tx, req, actor.userId, "board.create", "Board", created.id, {
        code: data.code,
        name: data.name,
      });
      return created;
    });
  }

  renameBoard(req: Request, id: string, data: TaxonomyRenameDto) {
    return this.write(req, "A board with this name", async (tx, actor) => {
      await lockList(tx, "boards");
      checkEdit(await lockRow(tx, "boards", id, "Board"), data.expectedEdit);
      await this.uniqueName(tx, "boards", data.name, id);
      const updated = await tx.board.update({
        where: { id },
        data: { name: data.name, edit: { increment: 1 } },
        select: boardView,
      });
      await audit(tx, req, actor.userId, "board.rename", "Board", id, { name: data.name });
      return updated;
    });
  }

  // ----- Academic levels -------------------------------------------------------------

  listLevels(query: CatalogueQuery) {
    const where: Prisma.AcademicLevelWhereInput = {
      ...statusWhere(query.status),
      ...search(query.q, ["name", "code"]),
    };
    return this.paged(
      query,
      (tx) => tx.academicLevel.count({ where }),
      (tx, take, skip) =>
        tx.academicLevel.findMany({
          where,
          take,
          skip,
          orderBy: [{ position: "asc" }, { id: "asc" }],
          select: levelView,
        }),
    );
  }

  createLevel(req: Request, data: CreateCodedEntryDto) {
    return this.write(req, "A level with this code or name", async (tx, actor) => {
      await lockList(tx, "levels");
      const clash = await tx.academicLevel.findFirst({
        where: { OR: [{ code: data.code }, { name: insensitive(data.name) }] },
        select: { id: true },
      });
      if (clash) throw duplicate("A level with this code or name");
      const count = await tx.academicLevel.count();
      if (count >= LIMITS.levels) throw limitReached(`Up to ${LIMITS.levels} levels are allowed.`);
      const last = await tx.academicLevel.aggregate({ _max: { position: true } });
      const created = await tx.academicLevel.create({
        data: { code: data.code, name: data.name, position: (last._max.position ?? -1) + 1 },
        select: levelView,
      });
      await audit(tx, req, actor.userId, "level.create", "AcademicLevel", created.id, {
        code: data.code,
        name: data.name,
      });
      return created;
    });
  }

  renameLevel(req: Request, id: string, data: TaxonomyRenameDto) {
    return this.write(req, "A level with this name", async (tx, actor) => {
      await lockList(tx, "levels");
      checkEdit(await lockRow(tx, "academic_levels", id, "Academic level"), data.expectedEdit);
      await this.uniqueName(tx, "levels", data.name, id);
      const updated = await tx.academicLevel.update({
        where: { id },
        data: { name: data.name, edit: { increment: 1 } },
        select: levelView,
      });
      await audit(tx, req, actor.userId, "level.rename", "AcademicLevel", id, {
        name: data.name,
      });
      return updated;
    });
  }

  /** The full list of levels in the new order; a partial or stale list is refused. */
  orderLevels(req: Request, ids: string[]) {
    return this.write(req, "This order", async (tx, actor) => {
      await lockList(tx, "levels");
      const current = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "academic_levels" ORDER BY "position", "id" FOR UPDATE`;
      if (
        !sameSet(
          current.map((row) => row.id),
          ids,
        )
      )
        throw invalidOrder();
      await reorder(tx, "academic_levels", ids);
      await audit(tx, req, actor.userId, "level.order", "AcademicLevel", "*", { ids });
      return tx.academicLevel.findMany({
        orderBy: [{ position: "asc" }, { id: "asc" }],
        select: levelView,
      });
    });
  }

  // ----- Programmes: valid category / board / level combinations ---------------------

  listProgrammes(query: ProgrammeQuery) {
    const where: Prisma.AcademicProgrammeWhereInput = {
      ...statusWhere(query.status),
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.boardId ? { boardId: query.boardId } : {}),
      ...(query.levelId ? { levelId: query.levelId } : {}),
      ...(query.q
        ? {
            OR: [
              { category: { name: { contains: query.q, mode: "insensitive" } } },
              { board: { name: { contains: query.q, mode: "insensitive" } } },
              { level: { name: { contains: query.q, mode: "insensitive" } } },
            ],
          }
        : {}),
    };
    return this.paged(
      query,
      (tx) => tx.academicProgramme.count({ where }),
      (tx, take, skip) =>
        tx.academicProgramme.findMany({
          where,
          take,
          skip,
          orderBy: [
            { category: { name: "asc" } },
            { board: { name: "asc" } },
            { level: { position: "asc" } },
            { id: "asc" },
          ],
          select: programmeView,
        }),
    );
  }

  createProgramme(req: Request, data: CreateProgrammeDto) {
    return this.write(req, "This programme", async (tx, actor) => {
      // FOR SHARE: none of these can be archived until this programme commits.
      await this.activeReference(tx, "exam_categories", data.categoryId, "Category");
      if (data.boardId) await this.activeReference(tx, "boards", data.boardId, "Board");
      if (data.levelId)
        await this.activeReference(tx, "academic_levels", data.levelId, "Academic level");
      const where = {
        categoryId: data.categoryId,
        boardId: data.boardId ?? null,
        levelId: data.levelId ?? null,
      };
      if (await tx.academicProgramme.findFirst({ where, select: { id: true } }))
        throw duplicate("This programme");
      const created = await tx.academicProgramme.create({ data: where, select: programmeView });
      await audit(
        tx,
        req,
        actor.userId,
        "programme.create",
        "AcademicProgramme",
        created.id,
        where,
      );
      return created;
    });
  }

  // ----- Archive and restore -----------------------------------------------------------

  /**
   * Archiving stops new references. It is refused while an active entry still depends
   * on this one, so an archived entry never has active children. A shared entry is a
   * global operation (Owner only): its references in courses, tests and products are
   * counted in this transaction, and a change that affects any of them needs the
   * caller's explicit acknowledgement of that impact.
   */
  archive(
    req: Request,
    kind: Archivable,
    id: string,
    expectedEdit: number,
    acknowledgeImpact = false,
  ) {
    return this.write(
      req,
      NOUN[kind],
      async (tx, actor) => {
        const row = await lockRow(tx, TABLE[kind], id, NOUN[kind]);
        checkEdit(row, expectedEdit);
        if (!row.is_active) throw invalidTransition(`${NOUN[kind]} is already archived.`);
        const users = await this.dependants(tx, kind, id);
        if (users)
          throw inUse(`${NOUN[kind]} is still used by ${users}. Archive or retire those first.`);
        const impact = isShared(kind)
          ? await this.confirmImpact(tx, kind, id, "hides it from", acknowledgeImpact)
          : undefined;
        await this.setActive(tx, kind, id, false);
        await audit(
          tx,
          req,
          actor.userId,
          `${singular(kind)}.archive`,
          target(kind),
          id,
          impact ? { impact } : undefined,
        );
        return this.view(tx, kind, id);
      },
      scopeOf(kind),
    );
  }

  restore(
    req: Request,
    kind: Archivable,
    id: string,
    expectedEdit: number,
    acknowledgeImpact = false,
  ) {
    return this.write(
      req,
      NOUN[kind],
      async (tx, actor) => {
        const row = await lockRow(tx, TABLE[kind], id, NOUN[kind]);
        checkEdit(row, expectedEdit);
        if (row.is_active) throw invalidTransition(`${NOUN[kind]} is not archived.`);
        if (kind === "programmes") {
          await this.activeReference(tx, "exam_categories", row.category_id ?? "", "Category");
          if (row.board_id) await this.activeReference(tx, "boards", row.board_id, "Board");
          if (row.level_id)
            await this.activeReference(tx, "academic_levels", row.level_id, "Academic level");
        }
        const impact = isShared(kind)
          ? await this.confirmImpact(tx, kind, id, "shows it again in", acknowledgeImpact)
          : undefined;
        await this.setActive(tx, kind, id, true);
        await audit(
          tx,
          req,
          actor.userId,
          `${singular(kind)}.restore`,
          target(kind),
          id,
          impact ? { impact } : undefined,
        );
        return this.view(tx, kind, id);
      },
      scopeOf(kind),
    );
  }

  /** Where a shared category or subject is used, for the Owner's impact warning. */
  impact(kind: Shared, id: string) {
    return this.read(async (tx) => {
      const found =
        kind === "categories"
          ? await tx.examCategory.findUnique({ where: { id }, select: { id: true } })
          : await tx.subject.findUnique({ where: { id }, select: { id: true } });
      if (!found) throw notFound(NOUN[kind]);
      return this.references(tx, kind, id);
    });
  }

  private async references(tx: Transaction, kind: Shared, id: string): Promise<Impact> {
    if (kind === "categories") {
      const [courses, tests, products, programmes, syllabusEditions] = await Promise.all([
        tx.course.count({ where: { examCategories: { some: { examCategoryId: id } } } }),
        tx.test.count({ where: { examCategories: { some: { examCategoryId: id } } } }),
        tx.product.count({ where: { examCategoryId: id } }),
        tx.academicProgramme.count({ where: { categoryId: id } }),
        tx.syllabusVersion.count({ where: { categoryId: id } }),
      ]);
      return { courses, tests, products, programmes, syllabusEditions };
    }
    const [courses, tests, products, syllabusEditions] = await Promise.all([
      tx.course.count({ where: { subjects: { some: { subjectId: id } } } }),
      tx.test.count({
        where: {
          OR: [
            { subjects: { some: { subjectId: id } } },
            { versions: { some: { sections: { some: { subjectId: id } } } } },
          ],
        },
      }),
      tx.product.count({ where: { subjectId: id } }),
      tx.syllabusVersion.count({ where: { offerings: { some: { subjectId: id } } } }),
    ]);
    return { courses, tests, products, programmes: 0, syllabusEditions };
  }

  /**
   * Counts the shared entry's references with the row locked FOR UPDATE, so no new
   * course, test or product can reference it until this change commits, and refuses
   * a change that affects other modules unless the caller acknowledged that impact.
   */
  private async confirmImpact(
    tx: Transaction,
    kind: Shared,
    id: string,
    effect: string,
    acknowledged: boolean,
  ) {
    const impact = await this.references(tx, kind, id);
    const parts = [
      plural(impact.courses, "course"),
      plural(impact.tests, "test"),
      plural(impact.products, "bookstore product"),
    ].filter(Boolean);
    if (parts.length && !acknowledged)
      throw crossModuleImpact(
        `This change ${effect} ${parts.join(", ")}. Review the impact and confirm it to continue.`,
      );
    return impact;
  }

  // ----- Helpers -------------------------------------------------------------------

  /** Locks a referenced row FOR SHARE and refuses an archived one. */
  async activeReference(tx: Transaction, table: Lockable, id: string, what: string) {
    const row = await lockRow(tx, table, id, what, "share");
    if (!row.is_active) throw archivedReference(what);
    return row;
  }

  private async uniqueName(
    tx: Transaction,
    kind: Exclude<Archivable, "programmes">,
    name: string,
    except: string,
  ) {
    const where = { name: insensitive(name), id: { not: except } };
    const select = { id: true } as const;
    const clash =
      kind === "categories"
        ? await tx.examCategory.findFirst({ where, select })
        : kind === "subjects"
          ? await tx.subject.findFirst({ where, select })
          : kind === "boards"
            ? await tx.board.findFirst({ where, select })
            : await tx.academicLevel.findFirst({ where, select });
    if (clash) throw duplicate(`${NOUN[kind]} with this name`);
  }

  private async dependants(tx: Transaction, kind: Archivable, id: string) {
    const live = { in: ["DRAFT", "ACTIVE"] };
    switch (kind) {
      case "categories":
      case "boards":
      case "levels": {
        const field =
          kind === "categories" ? "categoryId" : kind === "boards" ? "boardId" : "levelId";
        const count = await tx.academicProgramme.count({ where: { [field]: id, isActive: true } });
        return count ? `${count} active programme${count === 1 ? "" : "s"}` : "";
      }
      case "subjects": {
        const count = await tx.offering.count({
          where: { subjectId: id, version: { state: live } },
        });
        return count ? `${count} draft or active syllabus edition${count === 1 ? "" : "s"}` : "";
      }
      default: {
        const count = await tx.syllabus.count({ where: { programmeId: id, isActive: true } });
        return count ? `${count} active syllabus${count === 1 ? "" : "es"}` : "";
      }
    }
  }

  private async setActive(tx: Transaction, kind: Archivable, id: string, isActive: boolean) {
    const data = { isActive, edit: { increment: 1 } };
    if (kind === "categories") await tx.examCategory.update({ where: { id }, data });
    else if (kind === "subjects") await tx.subject.update({ where: { id }, data });
    else if (kind === "boards") await tx.board.update({ where: { id }, data });
    else if (kind === "levels") await tx.academicLevel.update({ where: { id }, data });
    else await tx.academicProgramme.update({ where: { id }, data });
  }

  private view(tx: Transaction, kind: Archivable, id: string) {
    if (kind === "categories")
      return tx.examCategory.findUniqueOrThrow({ where: { id }, select: categoryView });
    if (kind === "subjects")
      return tx.subject.findUniqueOrThrow({ where: { id }, select: subjectView });
    if (kind === "boards") return tx.board.findUniqueOrThrow({ where: { id }, select: boardView });
    if (kind === "levels")
      return tx.academicLevel.findUniqueOrThrow({ where: { id }, select: levelView });
    return tx.academicProgramme.findUniqueOrThrow({ where: { id }, select: programmeView });
  }
}

const plural = (count: number, noun: string) =>
  count ? `${count} ${noun}${count === 1 ? "" : "s"}` : "";
const singular = (kind: Archivable) =>
  ({
    categories: "category",
    subjects: "subject",
    boards: "board",
    levels: "level",
    programmes: "programme",
  })[kind];
const target = (kind: Archivable) =>
  (
    ({
      categories: "ExamCategory",
      subjects: "Subject",
      boards: "Board",
      levels: "AcademicLevel",
      programmes: "AcademicProgramme",
    }) as const
  )[kind];

export const categoryView = {
  id: true,
  name: true,
  slug: true,
  description: true,
  isActive: true,
  edit: true,
  createdAt: true,
  updatedAt: true,
} as const;
export const subjectView = {
  id: true,
  name: true,
  slug: true,
  isActive: true,
  edit: true,
  createdAt: true,
  updatedAt: true,
} as const;
export const boardView = {
  id: true,
  code: true,
  name: true,
  isActive: true,
  edit: true,
  createdAt: true,
  updatedAt: true,
} as const;
export const levelView = { ...boardView, position: true } as const;

/**
 * Applies a complete new order in two steps: move every sibling out of the way, then
 * write the final positions, so the (parent, position) unique index never sees a
 * transient duplicate. The caller has locked every sibling and checked the set.
 */
export async function reorder(
  tx: Transaction,
  table: "academic_levels" | "offerings" | "chapters" | "topics",
  ids: string[],
) {
  await tx.$executeRawUnsafe(
    `UPDATE "${table}" SET "position" = "position" + 100000 WHERE "id" = ANY($1::uuid[])`,
    ids,
  );
  await tx.$executeRawUnsafe(
    `UPDATE "${table}" AS t SET "position" = v.ord - 1, "edit" = t."edit" + 1, "updated_at" = now()
       FROM unnest($1::uuid[]) WITH ORDINALITY AS v(id, ord) WHERE t."id" = v.id`,
    ids,
  );
}
