import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { Request } from "express";
import { InstitutionAccess } from "../institutions/institution-access.service.js";
import {
  brandingOf,
  InstitutionLogos,
  logoView,
} from "../institutions/institution-logos.service.js";
import { notLicensed } from "../institutions/institution.support.js";
import type { Transaction } from "../identity/security.js";
import { audit } from "../questions/question.support.js";
import {
  conflictText,
  historyFor,
  NO_LIMIT,
  normalReuse,
  ruledOut,
  usageOf,
  type Reuse,
} from "../questions/question-usage.js";
import { Prisma } from "../generated/prisma/client.js";
import { changesFrom, marksText, quantity } from "../blueprints/blueprint-rules.js";
import { configOf, sectionSelect, templateWithdrawn } from "../blueprints/blueprint.views.js";
import type { FinalizeDto, LibraryQuery, PaperDto, UsageDto } from "./paper.dto.js";
import { checkRules } from "./paper-generation.service.js";
import { demandsOf, normalRule, placedIn, type Rule } from "./paper-pool.js";
import { scorePaper } from "./paper-rules.js";
import { languageProblems, numbersOf, revisionsOf, unprintableSecrets } from "./paper-language.js";
import { settled } from "./paper-selection.js";
import { planSets, setsOf, setsProblem } from "./paper-sets.js";
import {
  digestOf,
  readDraft,
  snapshotOf,
  type Draft,
  type StoredSnapshot,
} from "./paper-snapshot.js";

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

const finalized = () =>
  new ConflictException({
    code: "paper_finalized",
    message: "This paper is finalized and cannot be changed. Duplicate it to make a new draft.",
  });

const ORDER = {
  recent: [{ updatedAt: "desc" }, { id: "desc" }],
  oldest: [{ updatedAt: "asc" }, { id: "asc" }],
  title: [{ title: "asc" }, { id: "asc" }],
} as const satisfies Record<string, Prisma.ExamPaperOrderByWithRelationInput[]>;

const lifecycle = {
  id: true,
  edit: true,
  status: true,
  finalizedAt: true,
  archivedAt: true,
} as const satisfies Prisma.ExamPaperSelect;
const lifecycleOut = ({
  id,
  edit,
  status,
  finalizedAt,
  archivedAt,
}: Prisma.ExamPaperGetPayload<{ select: typeof lifecycle }>) => ({
  id,
  edit,
  status,
  finalizedAt,
  archivedAt,
});

/** The institution's own paper in a licensed category, with its row locked. */
async function lockPaper(
  tx: Transaction,
  access: Access,
  id: string,
  lock = Prisma.sql`FOR UPDATE`,
) {
  const [paper] = await tx.$queryRaw<
    { status: string; edit: number; version_id: string }[]
  >`SELECT status, edit, version_id FROM exam_papers WHERE id=${id}::uuid AND institution_id=${access.institution.id}::uuid AND category_id=ANY(${access.categories.map((c) => c.id)}::uuid[]) ${lock}`;
  return paper;
}
// Written by finalize below and immutable since, so its shape is known.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion
const stored = (content: unknown) => content as StoredSnapshot;
/** What a paper leaves out, as its row says it. The database allows nothing else there. */
const reuseOf = (paper: { reusePolicy: string; reusePaperIds: string[] }) =>
  normalReuse({ policy: paper.reusePolicy, paperIds: paper.reusePaperIds });
/** The history a paper leaves out now, or why that cannot be decided. */
const historyOf = (
  tx: Transaction,
  access: Access,
  paper: { categoryId: string; versionId: string },
  reuse: Reuse,
) => historyFor(tx, access.institution.id, paper, reuse, access.now);
/** What to correct about questions, in the order of set A, that this history rules out. */
async function conflicts(
  tx: Transaction,
  { history, problem }: Awaited<ReturnType<typeof historyFor>>,
  items: readonly string[],
): Promise<string[]> {
  if (problem) return [problem];
  if (!history) return [];
  const out = await ruledOut(tx, items, history);
  return conflictText(
    items.flatMap((item, i) => (out.has(item) ? [i + 1] : [])),
    history.policy,
  );
}
const methodOf = (drawn: number, presented: number) =>
  !drawn ? "MANUAL" : drawn === presented ? "RANDOM" : "MIXED";
/** "Unit test (copy)", also for a copy of a copy, within the 200 characters allowed. */
const copyTitle = (title: string) =>
  (title.replace(/ \(copy\)$/, "").trim() || "Untitled paper").slice(0, 193) + " (copy)";

@Injectable()
export class Papers {
  constructor(
    @Inject(InstitutionAccess) private readonly access: InstitutionAccess,
    @Inject(InstitutionLogos) private readonly logos: InstitutionLogos,
  ) {}

  /** Drafts and finalized papers; archived ones only when asked for. */
  list(req: Request, query: LibraryQuery) {
    const offset = query.offset ?? 0;
    return this.access.read(async (tx) => {
      const access = await this.access.entitled(tx, req);
      const filters: Prisma.ExamPaperWhereInput[] = [
        scope(access),
        {
          status:
            query.status === "USED" ? { not: "DRAFT" } : (query.status ?? { not: "ARCHIVED" }),
        },
      ];
      if (query.categoryId) filters.push({ categoryId: query.categoryId });
      if (query.method) filters.push({ method: query.method });
      // Each word on its own, so that word order and spacing do not matter.
      for (const word of (query.q ?? "").split(/\s+/).filter(Boolean))
        filters.push({
          title: { contains: word.replaceAll(/[\\%_]/g, "\\$&"), mode: "insensitive" },
        });
      const where = { AND: filters };
      const rows = await tx.examPaper.findMany({
        where,
        orderBy: ORDER[query.sort ?? "recent"],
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
          setCount: true,
          updatedAt: true,
          edit: true,
          changes: true,
          status: true,
          examDate: true,
          finalizedAt: true,
          archivedAt: true,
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
        })),
        total: await tx.examPaper.count({ where }),
        limit: 20,
        offset,
      };
    });
  }

  /**
   * A draft as it stands now, with the digest that finalizing it must quote; or a
   * finalized paper as it was confirmed, whatever has changed since.
   */
  get(req: Request, id: string) {
    return this.access.read(async (tx) => {
      const access = await this.access.entitled(tx, req);
      // Keep the parent and its ordered children at the same edit during batched reads.
      if (!(await lockPaper(tx, access, id, Prisma.sql`FOR SHARE`))) throw missing();
      const draft = await readDraft(tx, id);
      if (!draft) throw missing();
      const { paper, eligible } = draft;
      const live = {
        id: paper.id,
        edit: paper.edit,
        status: paper.status,
        finalizedAt: paper.finalizedAt,
        archivedAt: paper.archivedAt,
        updatedAt: paper.updatedAt,
      };
      const offered = paper.blueprintVersion?.state === "PUBLISHED";
      const state = paper.version.state;
      if (paper.status !== "DRAFT") {
        const { digest, content } = await tx.paperSnapshot.findUniqueOrThrow({
          where: { paperId: id },
        });
        const { v: _v, ...frozen } = stored(content);
        const sets = setsOf(frozen);
        return {
          ...frozen,
          ...live,
          digest,
          logo: logoView(frozen.logo ?? null),
          sets,
          setCount: sets.length,
          unprintableQuestions: [],
          reuse: frozen.reuse ?? NO_LIMIT,
          template: frozen.template && { ...frozen.template, offered },
          version: { ...frozen.version, state },
          sections: frozen.sections.map((s) => ({
            ...s,
            questions: s.questions.map((q) => ({ ...q, excerpt: "" })),
          })),
        };
      }
      const snapshot = snapshotOf(draft, await brandingOf(tx, access.institution.id));
      const { v: _v, ...content } = snapshot;
      return {
        ...content,
        ...live,
        digest: digestOf(snapshot),
        logo: logoView(snapshot.logo),
        setCount: paper.setCount,
        // By reason of what the page is never given: numbers only. It checks the rest itself.
        unprintableQuestions: numbersOf(
          snapshot,
          await unprintableSecrets(tx, revisionsOf(snapshot)),
        ),
        template: content.template && { ...content.template, offered },
        // The editor offers every subject of the edition, not only those in use.
        version: { ...content.version, state, offerings: paper.version.offerings },
        sections: content.sections.map((s) => ({
          ...s,
          questions: s.questions.map((q) => ({
            ...q,
            excerpt:
              eligible.get(q.revisionId)?.searchText.slice(0, 180) ?? "Question no longer eligible",
          })),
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
            select: {
              categoryId: true,
              versionId: true,
              edit: true,
              blueprintVersionId: true,
              status: true,
              setCount: true,
              setSeed: true,
              reusePolicy: true,
              reusePaperIds: true,
            },
          })
        : null;
      if (id && !previous) throw missing();
      if (previous && previous.status !== "DRAFT") throw finalized();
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
      if (draft.maximum != null && draft.maximum !== total)
        throw new BadRequestException({
          code: "maximum_mismatch",
          message: `The maximum marks are calculated from the sections, which add up to ${marksText(total)}. ${marksText(draft.maximum)} cannot be saved instead.`,
        });
      const changes = template ? await this.changes(tx, template, draft, rules) : [];
      if (unavailable.length) issues.push("Review the questions that are no longer eligible.");
      const setCount = draft.setCount ?? previous?.setCount ?? 1;
      const setSeed = previous?.setSeed ?? randomUUID();
      const sets = planSets(
        draft.sections.map((s) => s.questions.map((q) => byId.get(q.revisionId)!.passageId)),
        setCount,
        setSeed,
      );
      if (presented) issues.push(...setsProblem(sets.length, setCount));
      const reuse = normalReuse(draft.reuse ?? (previous && reuseOf(previous)));
      issues.push(
        ...(await conflicts(
          tx,
          await historyOf(tx, access, draft, reuse),
          refs.map((r) => byId.get(r)!.itemId),
        )),
      );
      const {
        sections,
        expectedEdit,
        blueprintVersionId: _template,
        reuse: _reuse,
        ...details
      } = draft;
      const method = template ? "EXPERT" : methodOf(drawn, presented);
      const data = {
        ...details,
        title: details.title.trim(),
        // The total says it. Older drafts may still hold a number that was typed in.
        maximum: null,
        total,
        presented,
        method,
        changes,
        setCount,
        setSeed,
        reusePolicy: reuse.policy,
        reusePaperIds: reuse.paperIds,
      };
      let paperId = id;
      if (paperId) {
        const changed = await tx.examPaper.updateMany({
          where: { id: paperId, ...scope(access), edit: expectedEdit, status: "DRAFT" },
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
          sets: setCount,
          ...(reuse.policy === "ALL" ? {} : { reuse }),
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
      const offered = await this.offered(tx, id);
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

  /**
   * How the questions of a draft, saved or not, have been used, and which of them its
   * policy rules out. `problem` says why the policy cannot be applied now.
   */
  usage(req: Request, dto: UsageDto) {
    return this.access.read(async (tx) => {
      const access = await this.access.entitled(tx, req);
      if (!access.categories.some((c) => c.id === dto.categoryId)) throw notLicensed();
      const { history, problem } = await historyOf(tx, access, dto, normalReuse(dto.reuse));
      const rows = await tx.questionRevision.findMany({
        where: {
          id: { in: dto.questions },
          categoryId: dto.categoryId,
          syllabusVersionId: dto.versionId,
        },
        select: { id: true, itemId: true },
      });
      const usage = await usageOf(
        tx,
        access.institution.id,
        access.categories.map((c) => c.id),
        rows.map((r) => r.itemId),
        history,
      );
      return {
        since: history?.since ?? null,
        problem,
        items: rows.flatMap(({ id: revisionId, itemId }) => {
          const known = usage.get(itemId);
          return known ? [{ revisionId, itemId, ...known }] : [];
        }),
      };
    });
  }

  /** New orders for sets B to D, because somebody asked. Set A never changes. */
  shuffle(req: Request, id: string, expectedEdit: number) {
    return this.access.write(req, async (tx, access) => {
      const paper = await lockPaper(tx, access, id);
      if (!paper) throw missing();
      if (paper.status !== "DRAFT") throw finalized();
      if (paper.edit !== expectedEdit) throw stale();
      const { edit } = await tx.examPaper.update({
        where: { id },
        data: { setSeed: randomUUID(), edit: { increment: 1 } },
        select: { edit: true },
      });
      await audit(tx, req, access.user.id, "paper.shuffle", "ExamPaper", id, { edit });
      return { id, edit };
    });
  }

  discard(req: Request, id: string, expectedEdit: number) {
    return this.access.write(req, async (tx, access) => {
      const paper = await lockPaper(tx, access, id);
      if (!paper) throw missing();
      if (paper.status !== "DRAFT") throw finalized();
      if (paper.edit !== expectedEdit) throw stale();
      await tx.examPaper.delete({ where: { id } });
      await audit(tx, req, access.user.id, "paper.discard", "ExamPaper", id, {
        edit: expectedEdit,
      });
      return { id };
    });
  }

  /**
   * Freezes the paper the institution confirmed. Everything is read and checked again
   * here, with the paper, its edition and its questions locked: `digest` names the exact
   * content that was previewed, so a change to a question, the institution's name or
   * anything else printed since then is refused rather than frozen unseen. Asking again
   * for the same content returns the paper already finalized.
   */
  finalize(req: Request, id: string, { expectedEdit, digest }: FinalizeDto) {
    return this.access.write(req, async (tx, access) => {
      const locked = await lockPaper(tx, access, id);
      if (!locked) throw missing();
      if (locked.status !== "DRAFT") {
        const done = await tx.examPaper.findUniqueOrThrow({
          where: { id },
          select: { ...lifecycle, snapshot: { select: { digest: true } } },
        });
        if (locked.edit !== expectedEdit || done.snapshot?.digest !== digest) throw finalized();
        return { ...lifecycleOut(done), digest };
      }
      if (locked.edit !== expectedEdit) throw stale();
      // The order in which saving locks them. Publication, archival and a new edition
      // wait for these rows, so what is checked below is still true when it is frozen.
      await tx.$queryRaw`SELECT id FROM syllabus_versions WHERE id=${locked.version_id}::uuid FOR SHARE`;
      await tx.$queryRaw`SELECT i.id FROM question_bank_items i JOIN paper_placements p ON p.item_id=i.id WHERE p.paper_id=${id}::uuid ORDER BY i.id FOR SHARE OF i`;
      const draft = await readDraft(tx, id);
      if (!draft) throw missing();
      const reuse = reuseOf(draft.paper);
      const past = await historyOf(tx, access, draft.paper, reuse);
      const issues = this.obstacles(draft);
      // Read under the lock that every other finalization of this institution waits for,
      // so a question that another paper used a moment ago is found here.
      const items = draft.paper.sections.flatMap((s) => s.placements.map((q) => q.itemId));
      issues.push(...(await conflicts(tx, past, items)));
      // The institution's row is locked, so its branding cannot change until this commits.
      const snapshot = snapshotOf(draft, await brandingOf(tx, access.institution.id));
      // Answers and solutions as well, which nobody could correct once the paper is final.
      const secrets = await unprintableSecrets(tx, revisionsOf(snapshot));
      issues.push(...languageProblems(snapshot, secrets));
      if (issues.length)
        throw new ConflictException({
          code: "incomplete",
          message: "This paper is not ready to finalize. Correct the points listed.",
          errors: issues.slice(0, 50).map((text) => ({ field: "paper", messages: [text] })),
        });
      if (digestOf(snapshot) !== digest)
        throw new ConflictException({
          code: "stale_preview",
          message: "The paper changed since it was previewed. Read it again before finalizing.",
        });
      // Never freeze a logo that could not be printed again.
      if (snapshot.logo) await this.logos.bytes(tx, access.institution.id, snapshot.logo.id);
      const now = new Date();
      const done = await tx.examPaper.update({
        where: { id },
        data: { status: "FINAL", finalizedAt: now, finalizedById: access.user.id },
        select: lifecycle,
      });
      await tx.paperSnapshot.create({
        data: { paperId: id, digest, content: snapshot, logoId: snapshot.logo?.id ?? null },
      });
      await tx.questionUsage.createMany({
        data: draft.paper.sections.flatMap((s) =>
          s.placements.map(({ itemId, revisionId }) => ({
            paperId: id,
            itemId,
            revisionId,
            institutionId: access.institution.id,
            usedAt: now,
          })),
        ),
      });
      await audit(tx, req, access.user.id, "paper.finalize", "ExamPaper", id, {
        edit: expectedEdit,
        digest,
        presented: draft.paper.presented,
        sets: snapshot.sets.length,
        logoId: snapshot.logo?.id ?? null,
        ...(past.history && { reuse: { ...reuse, since: past.history.since } }),
        ...(draft.paper.blueprintVersion && {
          blueprintVersionId: draft.paper.blueprintVersion.id,
          changes: draft.paper.changes,
        }),
      });
      return { ...lifecycleOut(done), digest };
    });
  }

  /** What still prevents finalizing, judged from the stored paper alone. */
  private obstacles({ paper, eligible }: Draft) {
    const placements = paper.sections.flatMap((s) => s.placements);
    const pins = new Map(
      placements.map((q) => [q.revisionId, { id: q.revisionId, itemId: q.itemId, ...q.revision }]),
    );
    // Stored rules were normalized and checked when they were saved.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const planned = paper.sections.map((s) => quantity({ rules: (s.rules ?? []) as Rule[] }));
    const issues: string[] = [];
    try {
      const score = scorePaper(
        {
          ...paper,
          sections: paper.sections.map(({ rules: _rules, ...s }) => ({
            ...s,
            questions: s.placements,
          })),
        },
        pins,
        paper.blueprintVersion ? planned : undefined,
      );
      issues.push(...score.issues);
      if (score.total !== paper.total || score.presented !== paper.presented)
        issues.push("Save the paper again: its totals are out of date.");
    } catch (error) {
      if (!(error instanceof BadRequestException)) throw error;
      issues.push(error.message);
    }
    if (paper.version.state !== "ACTIVE")
      issues.push("The syllabus edition of this paper is no longer active.");
    const gone = placements.flatMap((q, i) => (eligible.has(q.revisionId) ? [] : [i + 1]));
    if (gone.length)
      issues.push(
        `Replace the questions that are no longer eligible: ${gone.slice(0, 20).join(", ")}${gone.length > 20 ? " and more" : ""}.`,
      );
    // A subject could only leave an edition that is not active, but a paper must never
    // be frozen with one it cannot name.
    const known = new Set(paper.version.offerings.map((o) => o.id));
    if (paper.subjects.some((s) => !known.has(s)))
      issues.push("Choose subjects in the paper syllabus.");
    const { length } = planSets(
      paper.sections.map((s) => s.placements.map((q) => q.revision.passageId)),
      paper.setCount,
      paper.setSeed,
    );
    if (placements.length) issues.push(...setsProblem(length, paper.setCount));
    return issues;
  }

  archive(req: Request, id: string) {
    return this.move(req, id, "ARCHIVED");
  }

  restore(req: Request, id: string) {
    return this.move(req, id, "FINAL");
  }

  /** Between finalized and archived. Asking for the status it already has changes nothing. */
  private move(req: Request, id: string, to: "FINAL" | "ARCHIVED") {
    return this.access.write(req, async (tx, access) => {
      const paper = await lockPaper(tx, access, id);
      if (!paper) throw missing();
      if (paper.status === "DRAFT")
        throw new ConflictException({
          code: "invalid_transition",
          message: "Only a finalized paper can be archived. Discard a draft instead.",
        });
      if (paper.status !== to) {
        // Not through the client, which would also set updated_at: the paper did not change.
        await tx.$executeRaw`UPDATE exam_papers SET status=${to}, archived_at=${to === "ARCHIVED" ? new Date() : null} WHERE id=${id}::uuid`;
        await audit(
          tx,
          req,
          access.user.id,
          to === "ARCHIVED" ? "paper.archive" : "paper.restore",
          "ExamPaper",
          id,
        );
      }
      const now = await tx.examPaper.findUniqueOrThrow({ where: { id }, select: lifecycle });
      return lifecycleOut(now);
    });
  }

  /**
   * A new draft with the same details, sections, rules and questions, from a paper of
   * any status. It keeps the template only while that is offered, as every new paper
   * must. Questions no longer eligible come along, marked for replacement. The key makes
   * a repeated request, whose first answer was lost, find the copy already made; the
   * account row is locked, so requests at the same moment follow one another.
   */
  duplicate(req: Request, id: string, requestKey: string) {
    return this.access.write(req, async (tx, access) => {
      const institutionId = access.institution.id;
      const earlier = await tx.paperCopy.findUnique({
        where: { institutionId_requestKey: { institutionId, requestKey } },
      });
      if (earlier) {
        if (earlier.sourceId !== id)
          throw new ConflictException({
            code: "request_reused",
            message: "This request was already used to copy another paper.",
          });
        const copy = await tx.examPaper.findFirst({
          where: { id: earlier.copyId, institutionId },
          select: { id: true, edit: true, categoryId: true },
        });
        if (!copy)
          throw new ConflictException({
            code: "copy_discarded",
            message: "The copy made by this request has been discarded. Duplicate the paper again.",
          });
        if (!access.categories.some((c) => c.id === copy.categoryId)) throw missing();
        return this.copied(tx, access, copy, earlier.templateDropped);
      }
      const locked = await lockPaper(tx, access, id);
      if (!locked) throw missing();
      const source = await tx.examPaper.findUniqueOrThrow({
        where: { id },
        include: { sections: true },
      });
      const template =
        source.blueprintVersionId && (await this.offered(tx, source.blueprintVersionId))
          ? source.blueprintVersionId
          : null;
      const [version] = await tx.$queryRaw<
        { state: string }[]
      >`SELECT state FROM syllabus_versions WHERE id=${source.versionId}::uuid FOR SHARE`;
      if (version?.state !== "ACTIVE")
        throw new ConflictException({
          code: "syllabus_inactive",
          message:
            "The syllabus edition of this paper is no longer active, so none of its questions can be used in a new paper.",
        });
      const placements = await tx.paperPlacement.findMany({
        where: { paperId: id },
        orderBy: { position: "asc" },
      });
      const {
        id: _id,
        sections,
        status: _status,
        finalizedAt: _finalizedAt,
        finalizedById: _finalizedById,
        archivedAt: _archivedAt,
        createdAt: _createdAt,
        updatedAt: _updatedAt,
        maximum: _maximum,
        // A copy gets its own orders for sets B to D.
        setSeed: _setSeed,
        ...details
      } = source;
      const drawn = placements.filter((p) => p.generationId).length;
      const copy = await tx.examPaper.create({
        data: {
          ...details,
          title: copyTitle(source.title),
          edit: 1,
          blueprintVersionId: template,
          method: template ? "EXPERT" : methodOf(drawn, placements.length),
          changes: template ? source.changes : [],
        },
        select: { id: true, edit: true },
      });
      if (sections.length)
        await tx.paperSection.createMany({
          data: sections.map((s) => ({
            ...s,
            rules: s.rules ?? Prisma.DbNull,
            paperId: copy.id,
          })),
        });
      if (placements.length)
        await tx.paperPlacement.createMany({
          data: placements.map((p) => ({ ...p, paperId: copy.id })),
        });
      const templateDropped = !!source.blueprintVersionId && !template;
      await tx.paperCopy.create({
        data: { institutionId, requestKey, sourceId: id, copyId: copy.id, templateDropped },
      });
      await audit(tx, req, access.user.id, "paper.duplicate", "ExamPaper", copy.id, {
        from: id,
        presented: placements.length,
      });
      return this.copied(tx, access, copy, templateDropped);
    });
  }

  /** What the institution is told about a copy: what to replace in it, and what it lost. */
  private async copied(
    tx: Transaction,
    access: Access,
    { id, edit }: { id: string; edit: number },
    templateDropped: boolean,
  ) {
    const paper = await tx.examPaper.findUniqueOrThrow({ where: { id } });
    const placements = await tx.paperPlacement.findMany({
      where: { paperId: id },
      select: { revisionId: true, itemId: true },
    });
    const eligible = await tx.questionSearch.count({
      where: { revisionId: { in: placements.map((p) => p.revisionId) } },
    });
    const { history } = await historyOf(tx, access, paper, reuseOf(paper));
    const items = placements.map((p) => p.itemId);
    return {
      id,
      edit,
      unavailable: placements.length - eligible,
      templateDropped,
      usedBefore: history ? (await ruledOut(tx, items, history)).size : 0,
    };
  }

  /** Whether new papers may still start from a template version, which is then locked. */
  private async offered(tx: Transaction, id: string) {
    // The blueprint before its version, as publishing and withdrawing lock them.
    await tx.$queryRaw`SELECT b.id FROM exam_blueprints b WHERE b.id=(SELECT v.blueprint_id FROM blueprint_versions v WHERE v.id=${id}::uuid) FOR SHARE`;
    const [version] = await tx.$queryRaw<
      { category_id: string; version_id: string }[]
    >`SELECT v.category_id, v.version_id FROM blueprint_versions v JOIN exam_blueprints b ON b.id=v.blueprint_id WHERE v.id=${id}::uuid AND v.state='PUBLISHED' AND b.is_active FOR SHARE OF v`;
    return version ?? null;
  }
}
