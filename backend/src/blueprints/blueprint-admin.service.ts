import {
  BadRequestException,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
} from "@nestjs/common";
import type { Request } from "express";
import type { AppConfig } from "../config/app-config.js";
import { APP_CONFIG } from "../config/app-config.module.js";
import { boundedTransaction } from "../database/bounded-transaction.js";
import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import {
  Authorization,
  type AuthorizedActor,
  type PermissionRequirement,
} from "../identity/authorization.js";
import type { Transaction } from "../identity/security.js";
import { checkRules, checkSupply } from "../papers/paper-generation.service.js";
import { normalRule } from "../papers/paper-pool.js";
import { editionOutline, pyqFacetsOf } from "../questions/question-bank.service.js";
import { audit, jsonInput } from "../questions/question.support.js";
import { TaxonomySelectors } from "../taxonomy/selectors.service.js";
import { databaseProblem, duplicate, lockList } from "../taxonomy/taxonomy.support.js";
import {
  digestOf,
  limitProblem,
  publicationIssues,
  summary,
  type SectionConfig,
  type Unresolved,
} from "./blueprint-rules.js";
import {
  PAGE,
  type BlueprintDraftDto,
  type BlueprintQuery,
  type CreateBlueprintDto,
  type NewVersionDto,
  type RenameDto,
  type WithdrawDto,
} from "./blueprint.dto.js";
import {
  blueprintNotFound,
  configOf,
  editionOut,
  editionSelect,
  placedRules,
  placesOf,
  scopeOf,
  sectionSelect,
  sectionsOf,
  unresolvedOf,
  versionNotFound,
} from "./blueprint.views.js";

/** Reading: whoever writes blueprints and whoever publishes them. */
export const BLUEPRINT_READ = { mode: "any", keys: ["blueprint.manage", "expert.manage"] } as const;
export const BLUEPRINT_MANAGE = { mode: "all", keys: ["blueprint.manage"] } as const;
/** Offering a version to institutions, or withdrawing it. The routes need a recent sign-in. */
export const EXPERT_PUBLISH = { mode: "all", keys: ["paper.read", "expert.manage"] } as const;
/** Checking against the bank reveals how many questions it has of a kind. */
export const BANK_CHECK = { mode: "all", keys: ["question.read"] } as const;

const person = { select: { id: true, displayName: true } } as const;
const summarySelect = {
  id: true,
  number: true,
  state: true,
  edit: true,
  minutes: true,
  presented: true,
  toAnswer: true,
  total: true,
  version: editionSelect,
  createdBy: person,
  editedBy: person,
  publishedBy: person,
  retiredBy: person,
  createdAt: true,
  updatedAt: true,
  publishedAt: true,
  retiredAt: true,
  retireReason: true,
} as const satisfies Prisma.BlueprintVersionSelect;
type Summary = Prisma.BlueprintVersionGetPayload<{ select: typeof summarySelect }>;
const summaryOut = ({ version, ...v }: Summary) => ({ ...v, edition: editionOut(version) });
const category = { select: { id: true, name: true, isActive: true } } as const;

const stale = () =>
  new ConflictException({
    message: "This blueprint changed since you loaded it. Reload and try again.",
    code: "edit_conflict",
  });
const invalidTransition = (message: string) =>
  new ConflictException({ message, code: "invalid_transition" });

type Locked = { id: string; category_id: string; name: string; is_active: boolean; edit: number };
type LockedVersion = { id: string; number: number; state: string; edit: number };

/**
 * Photon Expert blueprints (Phase 6C), for the Owner and Staff holding the permissions.
 * One change at a time to a blueprint: every write locks its row first, then its
 * version. Published and retired versions never change; the database enforces it too.
 */
@Injectable()
export class BlueprintAdmin {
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
    requirement: PermissionRequirement,
    work: (tx: Transaction, actor: AuthorizedActor) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.auth.mutate(req, requirement, work);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      return databaseProblem(error, "This blueprint");
    }
  }

  // ----- Reading ---------------------------------------------------------------------

  list(query: BlueprintQuery) {
    const offset = query.offset ?? 0;
    const status = query.status ?? "ALL";
    const where: Prisma.ExamBlueprintWhereInput = {
      isActive: status !== "ARCHIVED",
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.q ? { name: { contains: query.q, mode: "insensitive" } } : {}),
      ...(status === "DRAFT" || status === "PUBLISHED"
        ? { versions: { some: { state: status } } }
        : {}),
    };
    return this.read(async (tx) => {
      const total = await tx.examBlueprint.count({ where });
      const rows = await tx.examBlueprint.findMany({
        where,
        orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
        take: PAGE,
        skip: offset,
        select: {
          id: true,
          name: true,
          isActive: true,
          updatedAt: true,
          category,
          // At most one draft and one published version; the newest retired one otherwise.
          versions: { orderBy: { number: "desc" }, take: 2, select: summarySelect },
        },
      });
      return {
        items: rows.map(({ versions, ...b }) => {
          const open = versions.filter((v) => v.state !== "RETIRED");
          return { ...b, versions: (open.length ? open : versions.slice(0, 1)).map(summaryOut) };
        }),
        total,
        limit: PAGE,
        offset,
      };
    });
  }

  detail(id: string) {
    return this.read((tx) => this.blueprint(tx, id));
  }

  private async blueprint(tx: Transaction, id: string) {
    const row = await tx.examBlueprint.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        isActive: true,
        edit: true,
        createdBy: person,
        createdAt: true,
        updatedAt: true,
        category,
        versions: { orderBy: { number: "desc" }, take: 200, select: summarySelect },
      },
    });
    if (!row) throw blueprintNotFound();
    return { ...row, versions: row.versions.map(summaryOut) };
  }

  version(id: string) {
    return this.read((tx) => this.content(tx, id));
  }

  private async content(tx: Transaction, id: string) {
    const row = await tx.blueprintVersion.findUnique({
      where: { id },
      select: {
        ...summarySelect,
        categoryId: true,
        versionId: true,
        description: true,
        source: true,
        subjects: true,
        instructions: true,
        maximum: true,
        digest: true,
        unresolved: true,
        sections: sectionSelect,
        blueprint: { select: { id: true, name: true, isActive: true, category } },
      },
    });
    if (!row) throw versionNotFound();
    const { blueprint, sections, categoryId: _category, versionId: _version, ...rest } = row;
    const config = configOf(row);
    const unresolved = unresolvedOf(row.unresolved);
    const { places, labels } = await placesOf(tx, config);
    return {
      ...summaryOut(rest),
      description: row.description,
      source: row.source,
      subjects: row.subjects,
      instructions: row.instructions,
      maximum: row.maximum,
      digest: row.digest,
      blueprint: { id: blueprint.id, name: blueprint.name },
      category: blueprint.category,
      sections: sectionsOf(sections),
      labels,
      issues:
        row.state === "DRAFT"
          ? publicationIssues({ ...config, source: row.source }, places, unresolved)
          : [],
      offered:
        row.state === "PUBLISHED" &&
        blueprint.isActive &&
        blueprint.category.isActive &&
        row.version.state === "ACTIVE",
      unresolved,
    };
  }

  /** Who did what, from the audit log. Content is never recorded there. */
  history(id: string) {
    return this.read(async (tx) => {
      if (!(await tx.examBlueprint.count({ where: { id } }))) throw blueprintNotFound();
      const rows = await tx.auditLog.findMany({
        where: { targetType: "ExamBlueprint", targetId: id },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 100,
        select: { action: true, metadata: true, createdAt: true, actor: person },
      });
      return {
        items: rows.map(({ metadata, ...r }) => {
          const field = (key: string): unknown =>
            metadata && typeof metadata === "object" ? Reflect.get(metadata, key) : undefined;
          const number = field("number");
          const reason = field("reason");
          return {
            ...r,
            number: typeof number === "number" ? number : null,
            reason: typeof reason === "string" ? reason : null,
          };
        }),
      };
    });
  }

  outline(versionId: string) {
    return this.read((tx) => editionOutline(tx, versionId));
  }
  facets(categoryId: string) {
    return this.read((tx) => pyqFacetsOf(tx, [categoryId]));
  }

  /** Whether the questions published now could fill the whole version. Advisory. */
  async supply(id: string) {
    const version = await this.read(async (tx) => {
      const row = await tx.blueprintVersion.findUnique({
        where: { id },
        select: {
          categoryId: true,
          versionId: true,
          subjects: true,
          unresolved: true,
          sections: sectionSelect,
        },
      });
      if (!row) throw versionNotFound();
      // Counting would answer for wider rules than the author asked for.
      if (unresolvedOf(row.unresolved).length)
        throw new ConflictException({
          message:
            "Decide on the subjects, chapters and topics that are not in this edition first. Until then the rules are not what they were.",
          code: "unresolved",
        });
      return { ...row, sections: sectionsOf(row.sections) };
    });
    const rules = placedRules(version.sections);
    if (!rules.length) throw new BadRequestException("Add a selection rule first.");
    return checkSupply(
      (work) =>
        boundedTransaction(this.db, this.config.database.transactions, work, "RepeatableRead"),
      scopeOf(version),
      rules,
    );
  }

  // ----- Writing ---------------------------------------------------------------------

  create(req: Request, dto: CreateBlueprintDto) {
    return this.write(req, BLUEPRINT_MANAGE, async (tx, actor) => {
      const name = tidy(dto.name);
      await this.taxonomy.assertPlaceable(tx, dto);
      await uniqueName(tx, dto.categoryId, name);
      const { id } = await tx.examBlueprint.create({
        data: { categoryId: dto.categoryId, name, createdById: actor.userId },
        select: { id: true },
      });
      const version = await tx.blueprintVersion.create({
        data: {
          blueprintId: id,
          categoryId: dto.categoryId,
          versionId: dto.versionId,
          number: 1,
          subjects: [],
          createdById: actor.userId,
          editedById: actor.userId,
        },
        select: { id: true },
      });
      await log(tx, req, actor, "create", id, { versionId: version.id, number: 1, name });
      return this.content(tx, version.id);
    });
  }

  rename(req: Request, id: string, dto: RenameDto) {
    return this.write(req, BLUEPRINT_MANAGE, async (tx, actor) => {
      const row = await lockBlueprint(tx, id, dto.expectedEdit);
      const name = tidy(dto.name);
      await uniqueName(tx, row.category_id, name, id);
      await tx.examBlueprint.update({ where: { id }, data: { name, edit: { increment: 1 } } });
      await log(tx, req, actor, "rename", id, { from: row.name, name });
      return this.blueprint(tx, id);
    });
  }

  setActive(req: Request, id: string, active: boolean, expectedEdit: number) {
    return this.write(req, BLUEPRINT_MANAGE, async (tx, actor) => {
      const row = await lockBlueprint(tx, id, expectedEdit);
      if (row.is_active === active)
        throw invalidTransition(`This blueprint is already ${active ? "active" : "archived"}.`);
      if (
        !active &&
        (await tx.blueprintVersion.count({ where: { blueprintId: id, state: "PUBLISHED" } }))
      )
        throw invalidTransition("Withdraw the published version before archiving this blueprint.");
      await tx.examBlueprint.update({
        where: { id },
        data: { isActive: active, edit: { increment: 1 } },
      });
      await log(tx, req, actor, active ? "restore" : "archive", id);
      return this.blueprint(tx, id);
    });
  }

  saveDraft(req: Request, versionId: string, dto: BlueprintDraftDto) {
    return this.write(req, BLUEPRINT_MANAGE, async (tx, actor) => {
      const { blueprint, version } = await this.lockDraft(tx, versionId, dto.expectedEdit);
      const sections: SectionConfig[] = dto.sections.map((s) => ({
        title: s.title.trim(),
        instructions: s.instructions,
        offeringId: s.offeringId ?? null,
        format: s.format ?? null,
        marks: s.marks,
        negative: s.negative,
        answerCount: s.answerCount ?? null,
        rules: (s.rules ?? []).map(normalRule),
      }));
      const limit = limitProblem({ sections });
      if (limit) throw new BadRequestException(limit);
      const { versionId: editionId, unresolved: open } =
        await tx.blueprintVersion.findUniqueOrThrow({
          where: { id: versionId },
          select: { versionId: true, unresolved: true },
        });
      const was = unresolvedOf(open);
      const unresolved = stillOpen(was, dto, sections);
      await checkContent(tx, editionId, dto.subjects, sections);
      await tx.blueprintVersion.update({
        where: { id: versionId },
        data: {
          description: dto.description.trim(),
          source: dto.source.trim(),
          subjects: dto.subjects,
          minutes: dto.minutes ?? null,
          instructions: dto.instructions,
          maximum: dto.maximum ?? null,
          unresolved,
          ...summary({ sections }),
          editedById: actor.userId,
          edit: { increment: 1 },
        },
      });
      await writeSections(tx, versionId, sections);
      await touch(tx, blueprint.id);
      await log(tx, req, actor, "edit", blueprint.id, {
        versionId,
        number: version.number,
        edit: version.edit + 1,
        ...(was.length
          ? { resolved: was.length - unresolved.length, unresolved: unresolved.length }
          : {}),
      });
      return this.content(tx, versionId);
    });
  }

  /** A draft copied from any version, published or retired, for the same or a newer edition. */
  startVersion(req: Request, id: string, dto: NewVersionDto) {
    return this.write(req, BLUEPRINT_MANAGE, async (tx, actor) => {
      const row = await lockBlueprint(tx, id, dto.expectedEdit);
      if (!row.is_active) throw invalidTransition("Restore this blueprint first.");
      const versions = await tx.blueprintVersion.findMany({
        where: { blueprintId: id },
        select: { id: true, number: true, state: true },
      });
      if (versions.some((v) => v.state === "DRAFT"))
        throw new ConflictException({
          message: "This blueprint already has a draft. Finish or discard it first.",
          code: "open_draft",
        });
      const from = await tx.blueprintVersion.findFirst({
        where: { id: dto.fromId, blueprintId: id },
        select: {
          number: true,
          versionId: true,
          description: true,
          source: true,
          subjects: true,
          minutes: true,
          instructions: true,
          maximum: true,
          sections: sectionSelect,
        },
      });
      if (!from) throw versionNotFound();
      const versionId = dto.versionId ?? from.versionId;
      await this.taxonomy.assertPlaceable(tx, { categoryId: row.category_id, versionId });
      const { sections: stored, versionId: fromEdition, number: copiedFrom, ...details } = from;
      const same = versionId === fromEdition;
      const { subjects, sections, unresolved } = same
        ? { subjects: from.subjects, sections: sectionsOf(stored), unresolved: [] }
        : await carryOver(tx, from.subjects, sectionsOf(stored), versionId);
      const number = Math.max(...versions.map((v) => v.number)) + 1;
      const created = await tx.blueprintVersion.create({
        data: {
          ...details,
          subjects,
          unresolved,
          ...summary({ sections }),
          blueprintId: id,
          categoryId: row.category_id,
          versionId,
          number,
          createdById: actor.userId,
          editedById: actor.userId,
        },
        select: { id: true },
      });
      await writeSections(tx, created.id, sections);
      await touch(tx, id, true);
      await log(tx, req, actor, "start_version", id, {
        versionId: created.id,
        number,
        copiedFrom,
        ...(same ? {} : { editionId: versionId, unresolved: unresolved.length }),
      });
      return this.content(tx, created.id);
    });
  }

  /** Removes a draft. A blueprint that never had another version goes with it. */
  discard(req: Request, versionId: string, expectedEdit: number) {
    return this.write(req, BLUEPRINT_MANAGE, async (tx, actor) => {
      const { blueprint, version } = await this.lockDraft(tx, versionId, expectedEdit);
      await tx.blueprintVersion.delete({ where: { id: versionId } });
      const removed = !(await tx.blueprintVersion.count({ where: { blueprintId: blueprint.id } }));
      if (removed) await tx.examBlueprint.delete({ where: { id: blueprint.id } });
      else await touch(tx, blueprint.id, true);
      await log(tx, req, actor, "discard_draft", blueprint.id, {
        versionId,
        number: version.number,
        ...(removed ? { removed, name: blueprint.name } : {}),
      });
      return { id: blueprint.id, removed };
    });
  }

  /**
   * Offers a draft to institutions, checked again under lock, and retires the version it
   * replaces in the same transaction. Papers already copied from that one are unaffected.
   */
  publish(req: Request, versionId: string, expectedEdit: number) {
    return this.write(req, EXPERT_PUBLISH, async (tx, actor) => {
      const { blueprint, version } = await this.lockDraft(tx, versionId, expectedEdit);
      if (!blueprint.is_active) throw invalidTransition("Restore this blueprint first.");
      const row = await tx.blueprintVersion.findUniqueOrThrow({
        where: { id: versionId },
        select: {
          versionId: true,
          source: true,
          subjects: true,
          minutes: true,
          instructions: true,
          maximum: true,
          unresolved: true,
          sections: sectionSelect,
        },
      });
      await this.taxonomy.assertPlaceable(tx, {
        categoryId: blueprint.category_id,
        versionId: row.versionId,
      });
      const config = configOf(row);
      const limit = limitProblem(config);
      if (limit) throw new BadRequestException(limit);
      await checkContent(tx, row.versionId, row.subjects, config.sections);
      const { places } = await placesOf(tx, config);
      const issues = publicationIssues(
        { ...config, source: row.source },
        places,
        unresolvedOf(row.unresolved),
      );
      if (issues.length)
        throw new ConflictException({
          message: "This blueprint is not ready to publish. Correct the points listed.",
          code: "incomplete",
          errors: issues.map(({ field, message }) => ({ field, messages: [message] })),
        });
      const now = new Date();
      const current = await tx.blueprintVersion.findFirst({
        where: { blueprintId: blueprint.id, state: "PUBLISHED" },
        select: { id: true, number: true },
      });
      if (current)
        await tx.blueprintVersion.update({
          where: { id: current.id },
          data: {
            state: "RETIRED",
            retiredAt: now,
            retiredById: actor.userId,
            retireReason: `Replaced by version ${version.number}.`,
          },
        });
      const digest = digestOf({ ...config, versionId: row.versionId });
      await tx.blueprintVersion.update({
        where: { id: versionId },
        data: {
          state: "PUBLISHED",
          ...summary(config),
          digest,
          publishedAt: now,
          publishedById: actor.userId,
        },
      });
      await touch(tx, blueprint.id, true);
      await log(tx, req, actor, "publish", blueprint.id, {
        versionId,
        number: version.number,
        digest,
        ...(current ? { replaced: current.number } : {}),
      });
      return this.content(tx, versionId);
    });
  }

  /** Stops offering the published version. It stays readable, and so do its papers. */
  withdraw(req: Request, versionId: string, dto: WithdrawDto) {
    return this.write(req, EXPERT_PUBLISH, async (tx, actor) => {
      const { blueprint, version } = await this.lockVersion(tx, versionId);
      if (version.state !== "PUBLISHED")
        throw invalidTransition("Only a published version can be withdrawn.");
      if (version.edit !== dto.expectedEdit) throw stale();
      const reason = dto.reason.trim();
      await tx.blueprintVersion.update({
        where: { id: versionId },
        data: {
          state: "RETIRED",
          retiredAt: new Date(),
          retiredById: actor.userId,
          retireReason: reason,
        },
      });
      await touch(tx, blueprint.id, true);
      await log(tx, req, actor, "withdraw", blueprint.id, {
        versionId,
        number: version.number,
        reason,
      });
      return this.content(tx, versionId);
    });
  }

  // ----- Locks -----------------------------------------------------------------------

  private async lockVersion(tx: Transaction, versionId: string) {
    const found = await tx.blueprintVersion.findUnique({
      where: { id: versionId },
      select: { blueprintId: true },
    });
    if (!found) throw versionNotFound();
    const blueprint = await lockBlueprint(tx, found.blueprintId);
    const [version] = await tx.$queryRaw<LockedVersion[]>`
      SELECT id, number, state, edit FROM blueprint_versions WHERE id = ${versionId}::uuid FOR UPDATE`;
    if (!version) throw versionNotFound();
    return { blueprint, version };
  }

  private async lockDraft(tx: Transaction, versionId: string, expectedEdit: number) {
    const locked = await this.lockVersion(tx, versionId);
    if (locked.version.state !== "DRAFT")
      throw new ConflictException({
        message: "A published version cannot change. Start a new version instead.",
        code: "version_sealed",
      });
    if (locked.version.edit !== expectedEdit) throw stale();
    return locked;
  }
}

async function lockBlueprint(tx: Transaction, id: string, expectedEdit?: number) {
  const [row] = await tx.$queryRaw<Locked[]>`
    SELECT id, category_id, name, is_active, edit FROM exam_blueprints
     WHERE id = ${id}::uuid FOR UPDATE`;
  if (!row) throw blueprintNotFound();
  if (expectedEdit !== undefined && row.edit !== expectedEdit) throw stale();
  return row;
}

/** Lists show the latest change first; `structure` also outdates screens that loaded it. */
const touch = (tx: Transaction, id: string, structure = false) =>
  tx.examBlueprint.update({
    where: { id },
    data: { updatedAt: new Date(), ...(structure ? { edit: { increment: 1 } } : {}) },
  });

const tidy = (name: string) => name.trim().replace(/\s+/g, " ");

/** Names are unique in a category whatever their capitals, archived blueprints included. */
async function uniqueName(tx: Transaction, categoryId: string, name: string, except?: string) {
  await lockList(tx, `blueprints:${categoryId}`);
  const taken = await tx.examBlueprint.count({
    where: {
      categoryId,
      name: { equals: name, mode: "insensitive" },
      ...(except ? { id: { not: except } } : {}),
    },
  });
  if (taken) throw duplicate("A blueprint with this name");
}

/** Every subject, chapter and topic belongs to the edition, and difficulties add up. */
async function checkContent(
  tx: Transaction,
  editionId: string,
  subjects: readonly string[],
  sections: readonly SectionConfig[],
) {
  const offerings = [...new Set([...subjects, ...sections.flatMap((s) => s.offeringId ?? [])])];
  const known = await tx.offering.count({
    where: { id: { in: offerings }, syllabusVersionId: editionId },
  });
  if (known !== offerings.length)
    throw new BadRequestException("Choose subjects of the blueprint's syllabus edition.");
  await checkRules(
    tx,
    editionId,
    sections.flatMap((s) => s.rules),
  );
}

/**
 * The unresolved choices a saved draft keeps, where its sections and rules are now. Each
 * one stored must be accounted for: a client that does not know them, or dropped one,
 * is refused rather than leaving a wider rule behind.
 */
function stillOpen(
  stored: readonly Unresolved[],
  dto: BlueprintDraftDto,
  sections: readonly SectionConfig[],
): Unresolved[] {
  const kept = new Map((dto.unresolved ?? []).map((k) => [k.id, k]));
  const decided = new Set(dto.resolved);
  const named = (dto.unresolved?.length ?? 0) + (dto.resolved?.length ?? 0);
  if (named !== stored.length || stored.some((u) => kept.has(u.id) === decided.has(u.id)))
    throw new ConflictException({
      message:
        "This draft has choices that are not in its syllabus edition. Say for each one whether it is decided or still open.",
      code: "unresolved",
    });
  return stored.flatMap((u) => {
    const now = kept.get(u.id);
    if (!now) return [];
    const section = now.section ?? null;
    const rule = now.rule ?? null;
    if (
      (section === null) !== (u.section === null) ||
      (rule === null) !== (u.rule === null) ||
      (section !== null && !sections[section]) ||
      (section !== null && rule !== null && !sections[section].rules[rule])
    )
      throw new BadRequestException("An unresolved choice names a place that does not exist.");
    return [{ ...u, section, rule }];
  });
}

async function writeSections(tx: Transaction, id: string, sections: readonly SectionConfig[]) {
  await tx.blueprintSection.deleteMany({ where: { blueprintVersionId: id } });
  if (sections.length)
    await tx.blueprintSection.createMany({
      data: sections.map(({ rules, ...s }, position) => ({
        ...s,
        rules: jsonInput(rules),
        blueprintVersionId: id,
        position,
      })),
    });
}

const one = (id: string | null) => (id ? [id] : []);
const key = (...parts: string[]) => parts.map((p) => p.trim().toLowerCase()).join("\n");

/**
 * The same choices in another edition: subjects by the catalogue subject they stand
 * for, chapters and topics by name. Whatever has no counterpart is kept with the draft
 * as unresolved: without it the rule would ask for more than the original did.
 */
async function carryOver(
  tx: Transaction,
  subjects: readonly string[],
  sections: readonly SectionConfig[],
  editionId: string,
) {
  const rules = sections.flatMap((s) => s.rules);
  const from = await tx.offering.findMany({
    where: {
      id: {
        in: [
          ...subjects,
          ...sections.flatMap((s) => s.offeringId ?? []),
          ...rules.flatMap((r) => r.offeringId ?? []),
        ],
      },
    },
    select: { id: true, label: true, subjectId: true },
  });
  const chapters = await tx.chapter.findMany({
    where: { id: { in: rules.flatMap((r) => r.chapterIds) } },
    select: { id: true, name: true, offering: { select: { subjectId: true } } },
  });
  const topics = await tx.topic.findMany({
    where: { id: { in: rules.flatMap((r) => r.topicIds) } },
    select: {
      id: true,
      name: true,
      chapter: { select: { name: true, offering: { select: { subjectId: true } } } },
    },
  });
  const target = await tx.offering.findMany({
    where: { syllabusVersionId: editionId },
    select: {
      id: true,
      subjectId: true,
      chapters: { select: { id: true, name: true, topics: { select: { id: true, name: true } } } },
    },
  });
  const there = new Map<string, string>();
  for (const o of target) {
    there.set(o.subjectId, o.id);
    for (const c of o.chapters) {
      there.set(key(o.subjectId, c.name), c.id);
      for (const t of c.topics) there.set(key(o.subjectId, c.name, t.name), t.id);
    }
  }
  const known = new Map<string, { name: string; to: string | undefined }>();
  for (const o of from) known.set(o.id, { name: o.label, to: there.get(o.subjectId) });
  for (const c of chapters)
    known.set(c.id, { name: c.name, to: there.get(key(c.offering.subjectId, c.name)) });
  for (const t of topics)
    known.set(t.id, {
      name: t.name,
      to: there.get(key(t.chapter.offering.subjectId, t.chapter.name, t.name)),
    });
  const unresolved: Unresolved[] = [];
  const nameOf = (id: string) => known.get(id)?.name ?? "Unknown";
  const carry = (
    kind: Unresolved["kind"],
    ids: readonly string[],
    section: number | null = null,
    rule: number | null = null,
  ) =>
    [...ids]
      .toSorted((a, b) => nameOf(a).localeCompare(nameOf(b), "en", { numeric: true }))
      .flatMap((id) => {
        const to = known.get(id)?.to;
        if (to) return [to];
        unresolved.push({ id: unresolved.length + 1, kind, name: nameOf(id), section, rule });
        return [];
      });
  return {
    subjects: carry("SUBJECT", subjects),
    sections: sections.map((s, i) => ({
      ...s,
      offeringId: carry("SUBJECT", one(s.offeringId), i).at(0) ?? null,
      rules: s.rules.map((r, n) => ({
        ...r,
        offeringId: carry("SUBJECT", one(r.offeringId), i, n).at(0) ?? null,
        chapterIds: carry("CHAPTER", r.chapterIds, i, n).toSorted(),
        topicIds: carry("TOPIC", r.topicIds, i, n).toSorted(),
      })),
    })),
    unresolved,
  };
}

const log = (
  tx: Transaction,
  req: Request,
  actor: AuthorizedActor,
  action: string,
  id: string,
  metadata?: Prisma.InputJsonObject,
) => audit(tx, req, actor.userId, `blueprint.${action}`, "ExamBlueprint", id, metadata);
