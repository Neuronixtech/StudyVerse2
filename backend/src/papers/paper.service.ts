import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { Request } from "express";
import { InstitutionAccess } from "../institutions/institution-access.service.js";
import { notLicensed } from "../institutions/institution.support.js";
import type { Transaction } from "../identity/security.js";
import { audit } from "../questions/question.support.js";
import { contentOut, safeContent } from "../questions/question.views.js";
import { Prisma } from "../generated/prisma/client.js";
import { changesFrom, quantity } from "../blueprints/blueprint-rules.js";
import { configOf, sectionSelect, templateWithdrawn } from "../blueprints/blueprint.views.js";
import type { PaperDto } from "./paper.dto.js";
import { checkRules } from "./paper-generation.service.js";
import { demandsOf, normalRule, placedIn, type Rule } from "./paper-pool.js";
import { scorePaper } from "./paper-rules.js";
import { settled } from "./paper-selection.js";

const templateSelect = {
  id: true,
  number: true,
  state: true,
  blueprint: { select: { name: true } },
} as const satisfies Prisma.BlueprintVersionSelect;
type Template = Prisma.BlueprintVersionGetPayload<{ select: typeof templateSelect }>;
const templateOut = (version: Template | null) =>
  version && {
    versionId: version.id,
    name: version.blueprint.name,
    number: version.number,
    offered: version.state === "PUBLISHED",
  };

type Access = Awaited<ReturnType<InstitutionAccess["entitled"]>>;
const scope = (access: Access) => ({
  institutionId: access.institution.id,
  categoryId: { in: access.categories.map((c) => c.id) },
});
const missing = () => new NotFoundException("Paper was not found.");
const stale = () =>
  new ConflictException({
    code: "edit_conflict",
    message: "This draft changed elsewhere. Reload before editing.",
  });

@Injectable()
export class Papers {
  constructor(@Inject(InstitutionAccess) private readonly access: InstitutionAccess) {}

  list(req: Request, offset: number) {
    return this.access.read(async (tx) => {
      const access = await this.access.entitled(tx, req);
      const where = scope(access);
      const rows = await tx.examPaper.findMany({
        where,
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
        take: 20,
        skip: offset,
        select: {
          id: true,
          title: true,
          subjects: true,
          categoryId: true,
          method: true,
          presented: true,
          total: true,
          updatedAt: true,
          edit: true,
          changes: true,
          blueprintVersion: { select: templateSelect },
        },
      });
      const offerings = await tx.offering.findMany({
        where: { id: { in: rows.flatMap((p) => p.subjects) } },
        select: { id: true, label: true },
      });
      const labels = new Map(offerings.map((o) => [o.id, o.label]));
      return {
        items: rows.map(({ blueprintVersion, ...p }) => ({
          ...p,
          template: templateOut(blueprintVersion),
          category: access.categories.find((c) => c.id === p.categoryId)?.name,
          subjects: p.subjects.map((id) => labels.get(id)),
          status: "DRAFT",
        })),
        total: await tx.examPaper.count({ where }),
        limit: 20,
        offset,
      };
    });
  }

  get(req: Request, id: string) {
    return this.access.read(async (tx) => {
      const access = await this.access.entitled(tx, req);
      // Keep the parent and its ordered children at the same edit during batched reads.
      const locked = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM exam_papers WHERE id=${id}::uuid AND institution_id=${access.institution.id}::uuid AND category_id=ANY(${access.categories.map((c) => c.id)}::uuid[]) FOR SHARE`;
      if (!locked.length) throw missing();
      const paper = await tx.examPaper.findFirst({
        where: { id, ...scope(access) },
        include: {
          blueprintVersion: { select: templateSelect },
          version: {
            select: {
              edition: true,
              state: true,
              syllabus: {
                select: {
                  name: true,
                  academicYear: true,
                  programme: {
                    select: {
                      board: { select: { name: true } },
                      level: { select: { name: true } },
                    },
                  },
                },
              },
              offerings: { select: { id: true, label: true } },
            },
          },
          sections: {
            orderBy: { position: "asc" },
            include: {
              placements: {
                orderBy: { position: "asc" },
                select: {
                  revisionId: true,
                  itemId: true,
                  marks: true,
                  generationId: true,
                  revision: {
                    select: { format: true, offeringId: true, difficulty: true, passageId: true },
                  },
                },
              },
            },
          },
        },
      });
      if (!paper) throw missing();
      const refs = paper.sections.flatMap((s) => s.placements.map((q) => q.revisionId));
      const rows = await tx.questionRevision.findMany({
        where: {
          id: { in: refs },
          categoryId: paper.categoryId,
          state: "PUBLISHED",
          searchEntry: { isNot: null },
        },
        select: { id: true, searchText: true, ...safeContent },
      });
      const visible = new Map(rows.map((q) => [q.id, q]));
      const passages = new Map(
        rows.flatMap((q) => (q.passage ? [[q.passage.id, q.passage] as const] : [])),
      );
      const { blueprintVersion, blueprintVersionId: _template, ...details } = paper;
      return {
        ...details,
        template: templateOut(blueprintVersion),
        institutionName: access.institution.name,
        passages: Object.fromEntries(passages),
        sections: paper.sections.map(({ placements, ...s }) => ({
          ...s,
          questions: placements.map(({ revision, ...q }) => {
            const row = visible.get(q.revisionId);
            return {
              ...q,
              ...revision,
              excerpt: row?.searchText.slice(0, 180) ?? "Question no longer eligible",
              content: row ? { ...contentOut(row), passage: null } : null,
            };
          }),
        })),
      };
    });
  }

  save(req: Request, id: string | null, draft: PaperDto) {
    const refs = draft.sections.flatMap((s) => s.questions.map((q) => q.revisionId));
    if (refs.length > 300)
      throw new BadRequestException("A paper can present at most 300 questions.");
    return this.access.write(req, async (tx, access) => {
      if (!access.categories.some((c) => c.id === draft.categoryId)) throw notLicensed();
      const previous = id
        ? await tx.examPaper.findFirst({
            where: { id, ...scope(access) },
            select: { categoryId: true, versionId: true, edit: true, blueprintVersionId: true },
          })
        : null;
      if (id && !previous) throw missing();
      if (draft.expectedEdit !== (previous?.edit ?? 0)) throw stale();
      if (
        previous &&
        (draft.versionId !== previous.versionId || draft.categoryId !== previous.categoryId)
      )
        throw new BadRequestException("A saved paper keeps its category and syllabus.");
      const template = await this.template(tx, draft, previous);
      const [version] = await tx.$queryRaw<
        { state: string }[]
      >`SELECT state FROM syllabus_versions WHERE id=${draft.versionId}::uuid AND category_id=${draft.categoryId}::uuid FOR SHARE`;
      if (!version || (!previous && version.state !== "ACTIVE"))
        throw new BadRequestException("Choose an active syllabus edition.");
      const subjects = [
        ...new Set([
          ...draft.subjects,
          ...draft.sections.flatMap((s) => (s.offeringId ? [s.offeringId] : [])),
        ]),
      ];
      if (
        subjects.length !==
        (await tx.offering.count({
          where: { id: { in: subjects }, syllabusVersionId: draft.versionId },
        }))
      )
        throw new BadRequestException("Choose subjects in the paper syllabus.");
      const rules = draft.sections.map((s) => (s.rules ?? []).map(normalRule));
      await checkRules(tx, draft.versionId, rules.flat());
      // Publication and archival lock the same item rows before updating the searchable revision.
      if (refs.length)
        await tx.$queryRaw`SELECT i.id FROM question_bank_items i JOIN question_revisions r ON r.item_id=i.id WHERE r.id=ANY(${refs}::uuid[]) AND r.category_id=${draft.categoryId}::uuid ORDER BY i.id FOR SHARE OF i`;
      const rows = await tx.questionRevision.findMany({
        where: {
          id: { in: refs },
          categoryId: draft.categoryId,
          syllabusVersionId: draft.versionId,
        },
        select: {
          id: true,
          itemId: true,
          format: true,
          offeringId: true,
          passageId: true,
          searchEntry: { select: { revisionId: true } },
        },
      });
      const kept = id
        ? await tx.paperPlacement.findMany({ where: { paperId: id }, select: { revisionId: true } })
        : [];
      const pinned = new Set(kept.map((p) => p.revisionId));
      const unavailable = rows.filter((r) => !r.searchEntry || version.state !== "ACTIVE");
      if (unavailable.some((r) => !pinned.has(r.id)))
        throw new BadRequestException("A selected question is no longer eligible.");
      const byId = new Map(rows.map((r) => [r.id, r]));
      const drawn = await this.drawn(tx, access.institution.id, draft);
      const { total, presented, issues } = scorePaper(
        draft,
        byId,
        template ? rules.map((r) => quantity({ rules: r })) : undefined,
      );
      const changes = template ? await this.changes(tx, template, draft, rules) : [];
      if (unavailable.length) issues.push("Review the questions that are no longer eligible.");
      const { sections, expectedEdit, blueprintVersionId: _template, ...details } = draft;
      const method = template
        ? "EXPERT"
        : !drawn
          ? "MANUAL"
          : drawn === presented
            ? "RANDOM"
            : "MIXED";
      const data = {
        ...details,
        title: details.title.trim(),
        total,
        presented,
        method,
        changes,
      };
      let paperId = id;
      if (paperId) {
        const changed = await tx.examPaper.updateMany({
          where: { id: paperId, ...scope(access), edit: expectedEdit },
          data: { ...data, edit: { increment: 1 } },
        });
        if (!changed.count) throw stale();
        await tx.paperSection.deleteMany({ where: { paperId } });
      } else {
        const created = await tx.examPaper.create({
          data: {
            ...data,
            institutionId: access.institution.id,
            blueprintVersionId: template?.id,
          },
          select: { id: true },
        });
        paperId = created.id;
      }
      const savedId = paperId;
      if (sections.length)
        await tx.paperSection.createMany({
          data: sections.map(({ questions: _questions, rules: _rules, ...s }, position) => ({
            ...s,
            rules: rules[position].length ? rules[position] : Prisma.DbNull,
            paperId: savedId,
            position,
          })),
        });
      let position = 0;
      if (refs.length)
        await tx.paperPlacement.createMany({
          data: sections.flatMap((s, sectionPosition) =>
            s.questions.map((q) => ({
              revisionId: q.revisionId,
              marks: q.marks,
              generationId: q.generationId,
              itemId: byId.get(q.revisionId)!.itemId,
              paperId: savedId,
              sectionPosition,
              position: position++,
            })),
          ),
        });
      await audit(
        tx,
        req,
        access.user.id,
        id ? "paper.update" : "paper.create",
        "ExamPaper",
        savedId,
        {
          edit: expectedEdit + 1,
          presented,
          drawn,
          ...(template ? { blueprintVersionId: template.id, changes } : {}),
        },
      );
      return { id: savedId, edit: expectedEdit + 1, presented, total, issues, changes };
    });
  }

  /**
   * The template version this paper is copied from. A new paper needs one that is
   * offered now, locked so that it cannot be withdrawn before the paper is saved. A
   * saved paper keeps its own, whatever became of the template since.
   */
  private async template(
    tx: Transaction,
    draft: PaperDto,
    previous: { blueprintVersionId: string | null } | null,
  ) {
    const id = previous ? previous.blueprintVersionId : (draft.blueprintVersionId ?? null);
    if (previous && draft.blueprintVersionId && draft.blueprintVersionId !== id)
      throw new BadRequestException("A saved paper keeps the template it started from.");
    if (!id) return null;
    if (!previous) {
      // The blueprint before its version, as publishing and withdrawing lock them.
      await tx.$queryRaw`SELECT b.id FROM exam_blueprints b WHERE b.id=(SELECT v.blueprint_id FROM blueprint_versions v WHERE v.id=${id}::uuid) FOR SHARE`;
      const [offered] = await tx.$queryRaw<
        { category_id: string; version_id: string }[]
      >`SELECT v.category_id, v.version_id FROM blueprint_versions v JOIN exam_blueprints b ON b.id=v.blueprint_id WHERE v.id=${id}::uuid AND v.state='PUBLISHED' AND b.is_active FOR SHARE OF v`;
      if (!offered) throw templateWithdrawn();
      if (offered.category_id !== draft.categoryId || offered.version_id !== draft.versionId)
        throw new BadRequestException("The template belongs to another category or syllabus.");
    }
    return tx.blueprintVersion.findUniqueOrThrow({
      where: { id },
      select: {
        id: true,
        subjects: true,
        minutes: true,
        instructions: true,
        maximum: true,
        sections: sectionSelect,
      },
    });
  }

  /** What the draft changed from its template, decided here and never by the client. */
  private async changes(
    tx: Transaction,
    template: NonNullable<Awaited<ReturnType<Papers["template"]>>>,
    draft: PaperDto,
    rules: Rule[][],
  ) {
    const placedRules = rules.flatMap((list, section) =>
      list.map((r, rule) => ({ ...r, section, rule })),
    );
    const demands = demandsOf(placedRules);
    const scoped = {
      categoryId: draft.categoryId,
      versionId: draft.versionId,
      subjects: draft.subjects,
      sections: draft.sections.map((s) => ({
        offeringId: s.offeringId ?? null,
        format: s.format ?? null,
      })),
    };
    const inPlace = await placedIn(
      tx,
      scoped,
      demands,
      draft.sections.map((s) => s.questions.map((q) => q.revisionId)),
    );
    const counted = settled(
      demands.map((d) => d.count),
      inPlace,
    );
    return changesFrom(
      configOf(template),
      {
        subjects: draft.subjects,
        minutes: draft.minutes ?? null,
        instructions: draft.instructions,
        maximum: draft.maximum ?? null,
        sections: draft.sections.map((s, i) => ({
          title: s.title,
          instructions: s.instructions,
          marks: s.marks,
          negative: s.negative,
          offeringId: s.offeringId ?? null,
          format: s.format ?? null,
          answerCount: s.answerCount ?? null,
          rules: rules[i],
        })),
      },
      draft.sections.map((s, i) => ({
        marks: s.questions.flatMap((q) => q.marks ?? []),
        questions: s.questions.length,
        extra: inPlace.filter((e) => e.section === i && !counted.has(e)).length,
      })),
    );
  }

  /**
   * How many questions were drawn at random. Each must be one that this institution's
   * named selection really chose; the database checks the same.
   */
  private async drawn(tx: Transaction, institutionId: string, draft: PaperDto) {
    const placements = draft.sections.flatMap((s) => s.questions).filter((q) => q.generationId);
    if (!placements.length) return 0;
    const generations = await tx.paperGeneration.findMany({
      where: {
        id: { in: placements.map((q) => q.generationId!) },
        institutionId,
        categoryId: draft.categoryId,
        versionId: draft.versionId,
      },
      select: { id: true, revisionIds: true },
    });
    const chosen = new Map(generations.map((g) => [g.id, new Set(g.revisionIds)]));
    if (placements.some((q) => !chosen.get(q.generationId!)?.has(q.revisionId)))
      throw new BadRequestException(
        "A question does not match the random selection it names. Draw it again.",
      );
    return placements.length;
  }

  discard(req: Request, id: string, expectedEdit: number) {
    return this.access.write(req, async (tx, access) => {
      const where = { id, ...scope(access) };
      if (!(await tx.examPaper.count({ where }))) throw missing();
      if (!(await tx.examPaper.deleteMany({ where: { ...where, edit: expectedEdit } })).count)
        throw stale();
      await audit(tx, req, access.user.id, "paper.discard", "ExamPaper", id, {
        edit: expectedEdit,
      });
      return { id };
    });
  }
}
