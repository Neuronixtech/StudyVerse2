import { randomBytes, randomUUID } from "node:crypto";
import { BadRequestException, ConflictException, Inject, Injectable } from "@nestjs/common";
import type { Request } from "express";
import { Prisma } from "../generated/prisma/client.js";
import type { Transaction } from "../identity/security.js";
import { InstitutionAccess } from "../institutions/institution-access.service.js";
import { notLicensed } from "../institutions/institution.support.js";
import { canonicalJson, sha256 } from "../questions/question-content.js";
import { DIFFICULTIES, type Difficulty } from "../questions/question-rules.js";
import {
  normalReuse,
  requireHistory,
  usedBefore,
  type Reuse,
} from "../questions/question-usage.js";
import { jsonInput } from "../questions/question.support.js";
import { contentOut, excerpt, safeContent } from "../questions/question.views.js";
import { MAX_QUESTIONS, RULE_LIMITS, type DrawDto, type DrawScopeDto } from "./paper.dto.js";
import {
  countMatches,
  countLeftOut,
  countTaken,
  demandsOf,
  loadPool,
  normalRule,
  placedIn,
  type PlacedRule,
  type PoolDemand,
  type Rule,
  type Scope,
  type Taken,
} from "./paper-pool.js";
import {
  ALGORITHM,
  settled,
  solve,
  type Element,
  type Problem,
  type Shortage,
  type Solution,
} from "./paper-selection.js";

/** Unsaved selections are kept this long, so a draft left open can still be saved. */
const KEEP_DAYS = 30;
const ATTEMPTS = 3;

type Settled = Exclude<Solution, { state: "PARTIAL" }>;
type Plan = {
  scope: Scope;
  rules: PlacedRule[];
  demands: PoolDemand[];
  taken: Taken;
  kept: string[];
  /** Of the kept questions, those that fill a place of the rules. */
  counted: Element[];
};
type Pool = Awaited<ReturnType<typeof loadPool>>;
type StoredPick = {
  revisionId: string;
  itemId: string;
  rule: number;
  difficulty: Difficulty | null;
};
type Place = { section: number; rule: number; difficulty: Difficulty | null; count: number };
type StoredShortage = Omit<Shortage, "demands"> & {
  places: Place[];
  inPaper: number;
  usedBefore: number;
  unprintable: number;
};
type Stored = { picks?: StoredPick[]; repeated?: number; shortages?: StoredShortage[] };
type Criteria = {
  subjects: readonly string[];
  sections: Scope["sections"];
  rules: PlacedRule[];
  kept: string[];
  replaced: string[];
  /** Kept questions that fill places of the rules, when the request asked for that. */
  counted?: string[];
  /** Which earlier uses ruled a question out, and from which day, when any did. */
  reuse?: Reuse & { since: string | null };
};

const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value));
const invalid = (message: string) => new BadRequestException(message);

/**
 * Random selection for a paper being edited (Phase 6B). A draw reads a consistent
 * snapshot, decides outside any lock, then locks the access rows and the chosen
 * questions, checks both again and records what was asked and chosen. The paper itself
 * changes only when the editor saves it, which repeats those checks.
 */
@Injectable()
export class PaperGeneration {
  constructor(@Inject(InstitutionAccess) private readonly access: InstitutionAccess) {}

  /** Advisory counts for each section's rules. Nothing is reserved. */
  availability(req: Request, dto: DrawScopeDto) {
    const rules = placed(dto);
    return this.access.snapshot(async (tx) => {
      const access = await this.access.entitled(tx, req);
      const scope = await openScope(tx, access, dto);
      await checkRules(tx, dto.versionId, rules);
      const taken = await takenBy(
        tx,
        dto,
        dto.sections.flatMap((s) => s.questions),
      );
      const demands = demandsOf(rules);
      const counted = dto.fill ? await countedIn(tx, scope, demands, dto) : new Map();
      const items = [];
      for (const rule of rules)
        items.push({
          section: rule.section,
          rule: rule.rule,
          placed: [...counted.values()].filter((d) => demands[d].source === rule).length,
          ...(await countMatches(tx, scope, rule, taken)),
        });
      return { items };
    });
  }

  async draw(req: Request, dto: DrawDto) {
    const { requestKey: _requestKey, ...asked } = dto;
    const requestHash = sha256(canonicalJson(plain(asked)));
    for (let attempt = 1; ; attempt++) {
      const seed = randomBytes(16).toString("hex");
      const first = await this.plan(req, dto, requestHash, seed);
      const outcome =
        "recorded" in first
          ? first.recorded
          : await this.settle(req, dto, requestHash, seed, first);
      if (outcome) return this.present(req, outcome);
      if (attempt === ATTEMPTS)
        throw new ConflictException({
          code: "bank_changed",
          message:
            "Questions were published, withdrawn or used in another paper during the draw. Try again.",
        });
    }
  }

  /** The request as places to fill, with candidates, or the outcome already recorded. */
  private plan(req: Request, dto: DrawDto, requestHash: string, seed: string) {
    return this.access.snapshot(async (tx) => {
      const access = await this.access.entitled(tx, req);
      const recorded = await earlier(tx, access.institution.id, dto.requestKey, requestHash);
      if (recorded) return { recorded };
      const scope = await openScope(tx, access, dto);
      const replaced = dto.replace?.questions.map((q) => q.revisionId) ?? [];
      const kept = dto.sections.flatMap((s) => s.questions).filter((r) => !replaced.includes(r));
      const rules = dto.replace
        ? await rulesBehind(tx, access.institution.id, dto)
        : placed(dto, true);
      await checkRules(tx, dto.versionId, rules);
      const demands = demandsOf(rules);
      const counted = dto.fill && !dto.replace ? await countedIn(tx, scope, demands, dto) : null;
      const wanted = demands.reduce((n, d) => n + d.count, 0) - (counted?.size ?? 0);
      if (!wanted) throw invalid("The questions in the paper already fill every rule.");
      if (kept.length + wanted > MAX_QUESTIONS)
        throw invalid(
          `This paper would present ${kept.length + wanted} questions. The most is ${MAX_QUESTIONS}.`,
        );
      const taken = await takenBy(tx, dto, [...kept, ...replaced]);
      const plan: Plan = {
        scope,
        rules,
        demands,
        taken,
        kept,
        counted: [...(counted?.keys() ?? [])],
      };
      const pool = await loadPool(tx, scope, demands, taken, {
        seed,
        avoid: dto.avoid?.length ?? 0,
      });
      return { plan, pool };
    });
  }

  private async settle(
    req: Request,
    dto: DrawDto,
    requestHash: string,
    seed: string,
    { plan, pool: narrow }: { plan: Plan; pool: Pool },
  ) {
    const avoid = new Set(dto.avoid);
    const { pool, solution } = await decide(
      { demands: plan.demands, kept: plan.counted, avoid, seed },
      narrow,
      () =>
        this.access.snapshot(async (tx) => {
          await openScope(tx, await this.access.entitled(tx, req), dto);
          return loadPool(tx, plan.scope, plan.demands, plan.taken, {
            seed,
            avoid: avoid.size,
            wide: true,
          });
        }),
    );
    return this.record(req, dto, requestHash, seed, pool.hash, plan, solution);
  }

  /**
   * Records the outcome, or returns null when a chosen question is no longer eligible or
   * has been used since. The account row is locked, so no paper is finalized meanwhile.
   */
  private record(
    req: Request,
    dto: DrawDto,
    requestHash: string,
    seed: string,
    candidatesHash: string,
    plan: Plan,
    solution: Settled,
  ) {
    return this.access.write(req, async (tx, access) => {
      const institutionId = access.institution.id;
      // The account row is locked, so a repeated request waits here and finds the first.
      const recorded = await earlier(tx, institutionId, dto.requestKey, requestHash);
      if (recorded) return recorded;
      const scope = await openScope(tx, access, dto, true);
      const picks = solution.state === "SELECTED" ? solution.picks : [];
      if (picks.length && !(await stillEligible(tx, scope, picks))) return null;
      await tx.$executeRaw`
        DELETE FROM paper_generations g
         WHERE g.institution_id = ${institutionId}::uuid
           AND g.created_at < now() - make_interval(days => ${KEEP_DAYS}::int)
           AND NOT EXISTS (SELECT 1 FROM paper_placements p WHERE p.generation_id = g.id)`;
      const result: Stored =
        solution.state === "SELECTED"
          ? {
              repeated: solution.repeated,
              picks: picks.map(({ itemId, revisionId, demand }) => ({
                itemId,
                revisionId,
                rule: plan.rules.indexOf(plan.demands[demand].source),
                difficulty: plan.demands[demand].difficulty,
              })),
            }
          : { shortages: [] };
      if (solution.state !== "SELECTED")
        for (const shortage of solution.shortages)
          result.shortages!.push({
            ...placesOf(shortage, plan.demands),
            inPaper: await countTaken(
              tx,
              plan.scope,
              shortage.demands.map((d) => plan.demands[d]),
              plan.taken,
              plan.counted.map((e) => e.itemId),
            ),
            ...(await countLeftOut(
              tx,
              scope,
              shortage.demands.map((d) => plan.demands[d]),
              plan.taken,
            )),
          });
      const criteria: Criteria = {
        subjects: plan.scope.subjects,
        sections: plan.scope.sections,
        rules: plan.rules,
        kept: plan.kept,
        replaced: dto.replace?.questions.map((q) => q.revisionId) ?? [],
        ...(dto.fill ? { counted: plan.counted.map((e) => e.revisionId) } : {}),
        ...(scope.history
          ? { reuse: { ...normalReuse(dto.reuse), since: scope.history.since } }
          : {}),
      };
      return tx.paperGeneration.create({
        data: {
          id: randomUUID(),
          institutionId,
          createdById: access.user.id,
          requestKey: dto.requestKey,
          requestHash,
          categoryId: dto.categoryId,
          versionId: dto.versionId,
          criteria: jsonInput(criteria),
          algorithm: ALGORITHM,
          seed,
          candidatesHash,
          state: solution.state,
          revisionIds: picks.map((p) => p.revisionId),
          result: jsonInput(result),
        },
        select: recordSelect,
      });
    });
  }

  /** The recorded outcome with public question content, checked against access once more. */
  private present(req: Request, row: Recorded) {
    return this.access.read(async (tx) => {
      const access = await this.access.entitled(tx, req);
      if (!access.categories.some((c) => c.id === row.categoryId)) throw notLicensed();
      const { picks = [], shortages = [], repeated = 0 } = stored(row);
      const { rules } = criteriaOf(row);
      const rows = await tx.questionRevision.findMany({
        where: { id: { in: row.revisionIds }, categoryId: row.categoryId },
        select: {
          id: true,
          offeringId: true,
          passageId: true,
          searchText: true,
          searchEntry: { select: { revisionId: true } },
          ...safeContent,
        },
      });
      const byId = new Map(rows.map((r) => [r.id, r]));
      const sections = new Map<number, object[]>();
      for (const pick of picks) {
        const q = byId.get(pick.revisionId);
        if (!q) continue;
        const { section } = rules[pick.rule];
        const questions = sections.get(section) ?? [];
        questions.push({
          revisionId: q.id,
          itemId: pick.itemId,
          offeringId: q.offeringId,
          format: q.format,
          difficulty: q.difficulty,
          passageId: q.passageId,
          marks: null,
          generationId: row.id,
          // A repeated request may name a question withdrawn since: as in a saved paper.
          excerpt: q.searchEntry ? excerpt(q.searchText, 180) : "Question no longer eligible",
          content: q.searchEntry ? contentOut(q) : null,
        });
        sections.set(section, questions);
      }
      return {
        id: row.id,
        state: row.state,
        repeated,
        sections: [...sections].map(([section, questions]) => ({ section, questions })),
        // Selections recorded before these were considered name none.
        shortages: shortages.map((s) => ({
          ...s,
          usedBefore: s.usedBefore ?? 0,
          unprintable: s.unprintable ?? 0,
        })),
      };
    });
  }
}

/** Settles a problem from the first window of candidates, or from the wide one if needed. */
async function decide(
  problem: Pick<Problem, "demands" | "kept" | "avoid" | "seed">,
  narrow: Pool,
  widen: () => Promise<Pool>,
): Promise<{ pool: Pool; solution: Settled }> {
  let pool = narrow;
  let solution = solve({ ...pool, ...problem });
  if (solution.state === "PARTIAL") {
    pool = await widen();
    solution = solve({ ...pool, ...problem, last: true });
  }
  if (solution.state === "PARTIAL") throw new Error("A final selection cannot be partial.");
  return { pool, solution };
}

const placesOf = ({ demands, ...shortage }: Shortage, all: readonly PoolDemand[]) => ({
  ...shortage,
  places: demands.map((d) => {
    const { section, rule, difficulty, count } = all[d];
    return { section, rule, difficulty, count };
  }),
});

/**
 * Whether the published questions can fill every section of a template at once, by the
 * same engine a selection uses. Nothing is chosen, recorded or reserved. `load` runs
 * its work in a consistent snapshot after checking the caller's access.
 */
export async function checkSupply(
  load: <T>(work: (tx: Transaction) => Promise<T>) => Promise<T>,
  scope: Scope,
  rules: readonly PlacedRule[],
) {
  const demands = demandsOf(rules);
  const seed = randomBytes(16).toString("hex");
  const taken: Taken = { items: [], passages: [] };
  const candidates = (wide: boolean) =>
    load((tx) => loadPool(tx, scope, demands, taken, { seed, avoid: 0, wide }));
  const { solution } = await decide(
    { demands, avoid: new Set(), seed },
    await candidates(false),
    () => candidates(true),
  );
  if (solution.state === "SELECTED") return { state: solution.state, shortages: [] };
  const { shortages } = solution;
  return {
    state: solution.state,
    shortages: await load(async (tx) => {
      const out: StoredShortage[] = [];
      for (const s of shortages)
        out.push({
          ...placesOf(s, demands),
          inPaper: 0,
          ...(await countLeftOut(
            tx,
            scope,
            s.demands.map((d) => demands[d]),
            taken,
          )),
        });
      return out;
    }),
  };
}

/** The questions of each section that fill a place of its rules, and which place. */
async function countedIn(
  tx: Transaction,
  scope: Scope,
  demands: readonly PoolDemand[],
  dto: DrawScopeDto,
): Promise<Map<Element, number>> {
  const placedHere = await placedIn(
    tx,
    scope,
    demands,
    dto.sections.map((s) => s.questions),
  );
  return settled(
    demands.map((d) => d.count),
    placedHere,
  );
}

const recordSelect = {
  id: true,
  requestHash: true,
  categoryId: true,
  state: true,
  revisionIds: true,
  criteria: true,
  result: true,
} as const satisfies Prisma.PaperGenerationSelect;
type Recorded = Prisma.PaperGenerationGetPayload<{ select: typeof recordSelect }>;
// Written only by record(), in these shapes; the database keeps them unchanged.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion
const stored = (row: Pick<Recorded, "result">) => row.result as unknown as Stored;
// oxlint-disable-next-line typescript/no-unsafe-type-assertion
const criteriaOf = (row: Pick<Recorded, "criteria">) => row.criteria as unknown as Criteria;

async function earlier(tx: Transaction, institutionId: string, requestKey: string, hash: string) {
  const row = await tx.paperGeneration.findUnique({
    where: { institutionId_requestKey: { institutionId, requestKey } },
    select: recordSelect,
  });
  if (row && row.requestHash !== hash)
    throw new ConflictException({
      code: "request_reused",
      message: "This request was already used for a different selection.",
    });
  return row;
}

/** The rules of the request, numbered within their sections. */
function placed(dto: DrawScopeDto, required = false): PlacedRule[] {
  const rules = dto.sections.flatMap((s, section) =>
    (s.rules ?? []).map((r, rule) => ({ ...normalRule(r), section, rule })),
  );
  if (rules.length > RULE_LIMITS.paper)
    throw invalid(`Use at most ${RULE_LIMITS.paper} selection rules at a time.`);
  if (required && !rules.length) throw invalid("Add a selection rule first.");
  return rules;
}

type Access = Awaited<ReturnType<InstitutionAccess["entitled"]>>;
/** The licensed category and active edition of the request, or a refusal. */
async function openScope(
  tx: Transaction,
  access: Access,
  dto: DrawScopeDto,
  lock = false,
): Promise<Scope> {
  if (!access.categories.some((c) => c.id === dto.categoryId)) throw notLicensed();
  if (lock)
    await tx.$queryRaw`SELECT id FROM syllabus_versions WHERE id = ${dto.versionId}::uuid FOR SHARE`;
  const active = await tx.syllabusVersion.count({
    where: { id: dto.versionId, categoryId: dto.categoryId, state: "ACTIVE" },
  });
  if (!active) throw invalid("Choose an active syllabus edition.");
  const subjects = [
    ...new Set([...dto.subjects, ...dto.sections.flatMap((s) => s.offeringId ?? [])]),
  ];
  const known = await tx.offering.count({
    where: { id: { in: subjects }, syllabusVersionId: dto.versionId },
  });
  if (known !== subjects.length) throw invalid("Choose subjects in the paper syllabus.");
  return {
    categoryId: dto.categoryId,
    versionId: dto.versionId,
    subjects: dto.subjects,
    sections: dto.sections.map((s) => ({
      offeringId: s.offeringId ?? null,
      format: s.format ?? null,
    })),
    history: await requireHistory(
      tx,
      access.institution.id,
      dto,
      normalReuse(dto.reuse),
      access.now,
    ),
  };
}

/** Rules must add up and name subjects, chapters and topics of the paper's edition. */
export async function checkRules(tx: Transaction, versionId: string, rules: readonly Rule[]) {
  for (const { difficulty, count } of rules)
    if (difficulty && DIFFICULTIES.reduce((n, d) => n + difficulty[d], 0) !== count)
      throw invalid(
        "The numbers of easy, medium and hard questions must add up to the rule's total.",
      );
  const ids = (of: (r: Rule) => string[]) => [...new Set(rules.flatMap(of))];
  const offerings = ids((r) => (r.offeringId ? [r.offeringId] : []));
  const chapters = ids((r) => r.chapterIds);
  const topics = ids((r) => r.topicIds);
  const inVersion = (wanted: string[]) => ({
    where: { id: { in: wanted }, syllabusVersionId: versionId },
  });
  if (
    (offerings.length && (await tx.offering.count(inVersion(offerings))) !== offerings.length) ||
    (chapters.length && (await tx.chapter.count(inVersion(chapters))) !== chapters.length) ||
    (topics.length && (await tx.topic.count(inVersion(topics))) !== topics.length)
  )
    throw invalid("Choose subjects, chapters and topics in the paper syllabus.");
}

/** The questions already placed, and every version of the passages they belong to. */
async function takenBy(tx: Transaction, dto: DrawScopeDto, revisionIds: string[]): Promise<Taken> {
  const pins = [...new Set(revisionIds)];
  if (pins.length !== revisionIds.length) throw invalid("A question can appear only once.");
  if (pins.length > MAX_QUESTIONS)
    throw invalid(`A paper can present at most ${MAX_QUESTIONS} questions.`);
  if (!pins.length) return { items: [], passages: [] };
  const rows = await tx.questionRevision.findMany({
    where: { id: { in: pins }, categoryId: dto.categoryId, syllabusVersionId: dto.versionId },
    select: { itemId: true, passage: { select: { familyId: true } } },
  });
  if (rows.length !== pins.length) throw invalid("A question is unavailable for this syllabus.");
  const families = [...new Set(rows.flatMap((r) => (r.passage ? [r.passage.familyId] : [])))];
  const passages = families.length
    ? await tx.questionPassage.findMany({
        where: { familyId: { in: families }, categoryId: dto.categoryId },
        select: { id: true },
      })
    : [];
  return { items: [...new Set(rows.map((r) => r.itemId))], passages: passages.map((p) => p.id) };
}

/**
 * The rules for replacing questions: the ones that chose them, or for a question picked
 * by hand its own chapter, format, difficulty and language. One that cannot be printed is
 * replaced by a question in any language that can. A passage is replaced whole.
 */
async function rulesBehind(tx: Transaction, institutionId: string, dto: DrawDto) {
  const { section, questions } = dto.replace!;
  const place = dto.sections.at(section);
  const ids = questions.map((q) => q.revisionId);
  if (!place || !ids.every((r) => place.questions.includes(r)))
    throw invalid("Choose questions of the section to replace.");
  const rows = await tx.questionRevision.findMany({
    where: {
      id: { in: place.questions },
      categoryId: dto.categoryId,
      syllabusVersionId: dto.versionId,
    },
    select: {
      id: true,
      offeringId: true,
      chapterId: true,
      format: true,
      difficulty: true,
      language: true,
      passageId: true,
    },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const unprintable = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM unnest(${ids}::uuid[]) AS id WHERE NOT question_printable(id)`;
  const passages = new Set(ids.flatMap((r) => byId.get(r)?.passageId ?? []));
  if (rows.some((r) => r.passageId && passages.has(r.passageId) && !ids.includes(r.id)))
    throw invalid("Replace the questions of a shared passage together.");
  const generations = await tx.paperGeneration.findMany({
    where: {
      id: { in: questions.flatMap((q) => q.generationId ?? []) },
      institutionId,
      categoryId: dto.categoryId,
      versionId: dto.versionId,
    },
    select: { id: true, criteria: true, result: true },
  });
  const merged = new Map<string, Rule>();
  for (const { revisionId, generationId } of questions) {
    const row = byId.get(revisionId);
    if (!row) throw invalid("A question is unavailable for this syllabus.");
    const generation = generations.find((g) => g.id === generationId);
    const pick = generation && stored(generation).picks?.find((p) => p.revisionId === revisionId);
    let rule: Rule;
    if (generation && pick) {
      const {
        section: _section,
        rule: _rule,
        ...chosenBy
      } = criteriaOf(generation).rules[pick.rule];
      rule = { ...chosenBy, ...one(pick.difficulty) };
    } else
      rule = {
        ...normalRule({ count: 1 }),
        ...one(difficultyOf(row.difficulty)),
        offeringId: row.offeringId,
        chapterIds: row.chapterId ? [row.chapterId] : [],
        formats: [row.format],
        language: unprintable.some((r) => r.id === revisionId) ? null : row.language,
      };
    const key = canonicalJson(rule);
    const same = merged.get(key);
    if (!same) merged.set(key, rule);
    else {
      same.count++;
      if (same.difficulty && rule.difficulty)
        for (const d of DIFFICULTIES) same.difficulty[d] += rule.difficulty[d];
    }
  }
  return [...merged.values()].map((r, rule) => ({ ...r, section, rule }));
}
const difficultyOf = (value: string | null) => DIFFICULTIES.find((d) => d === value) ?? null;
const one = (difficulty: Difficulty | null): Pick<Rule, "count" | "difficulty"> => ({
  count: 1,
  difficulty: difficulty && { EASY: 0, MEDIUM: 0, HARD: 0, [difficulty]: 1 },
});

/**
 * Locks the chosen questions, in the order saving and publication lock them, and checks
 * that each is still the published one and can be printed, that no passage has gained a question and that
 * none of them has been used in a way the request rules out.
 */
async function stillEligible(
  tx: Transaction,
  scope: Scope,
  picks: readonly { itemId: string; revisionId: string }[],
) {
  const items = picks.map((p) => p.itemId);
  const revisions = picks.map((p) => p.revisionId);
  await tx.$queryRaw`
    SELECT id FROM question_bank_items WHERE id = ANY(${items}::uuid[]) ORDER BY id FOR SHARE`;
  const current = await tx.questionSearch.findMany({
    where: { revisionId: { in: revisions }, printable: true, ...inScope(scope) },
    select: { passageId: true },
  });
  if (current.length !== picks.length) return false;
  if (scope.history) {
    const [{ used }] = await tx.$queryRaw<{ used: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM question_search s
                      WHERE s.item_id = ANY(${items}::uuid[]) AND ${usedBefore(scope.history)}) AS used`;
    if (used) return false;
  }
  const passages = current.flatMap((q) => q.passageId ?? []);
  if (!passages.length) return true;
  const members = await tx.questionSearch.count({
    where: { passageId: { in: [...new Set(passages)] }, ...inScope(scope) },
  });
  return members === passages.length;
}
const inScope = (scope: Scope) => ({
  categoryId: scope.categoryId,
  syllabusVersionId: scope.versionId,
});
