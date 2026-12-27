import { createHash } from "node:crypto";
import { Prisma } from "../generated/prisma/client.js";
import type { Transaction } from "../identity/security.js";
import { browseFilters } from "../questions/question-bank.service.js";
import { usedBefore, type History } from "../questions/question-usage.js";
import { DIFFICULTIES, type Difficulty } from "../questions/question-rules.js";
import type { RuleDto } from "./paper.dto.js";
import type { Demand, Element, Passage, Single } from "./paper-selection.js";

/** A rule with every field present, so equal rules are stored and compared alike. */
export type Rule = {
  count: number;
  difficulty: Record<Difficulty, number> | null;
  offeringId: string | null;
  chapterIds: string[];
  topicIds: string[];
  formats: string[];
  structures: string[];
  language: string | null;
  sources: string[];
  pyq: boolean | null;
  pyqExam: string | null;
  pyqYear: number | null;
};
export const normalRule = (r: RuleDto): Rule => ({
  count: r.count,
  difficulty: r.difficulty
    ? { EASY: r.difficulty.EASY, MEDIUM: r.difficulty.MEDIUM, HARD: r.difficulty.HARD }
    : null,
  offeringId: r.offeringId ?? null,
  chapterIds: (r.chapterIds ?? []).toSorted(),
  topicIds: (r.topicIds ?? []).toSorted(),
  formats: (r.formats ?? []).toSorted(),
  structures: (r.structures ?? []).toSorted(),
  language: r.language ?? null,
  sources: (r.sources ?? []).toSorted(),
  pyq: r.pyq ?? null,
  pyqExam: r.pyqExam?.trim().replace(/\s+/g, " ") || null,
  pyqYear: r.pyqYear ?? null,
});

/** A rule in the section it fills. `rule` is its place among that section's rules. */
export type PlacedRule = Rule & { section: number; rule: number };
export type Scope = {
  categoryId: string;
  versionId: string;
  subjects: readonly string[];
  sections: readonly { offeringId: string | null; format: string | null }[];
  /** Earlier uses that keep a question from being drawn. Null: none do. */
  history?: History | null;
};
/** Questions that may not be drawn: those in the paper, and all of their passages. */
export type Taken = { items: readonly string[]; passages: readonly string[] };
export type PoolDemand = Demand & { difficulty: Difficulty | null; source: PlacedRule };

/** One demand for each difficulty asked for, or one for the whole rule. */
export const demandsOf = (rules: readonly PlacedRule[]): PoolDemand[] =>
  rules.flatMap((source): PoolDemand[] => {
    const { section, rule, count, difficulty } = source;
    if (!difficulty) return [{ section, rule, count, difficulty: null, source }];
    return DIFFICULTIES.flatMap((d) =>
      difficulty[d] ? [{ section, rule, count: difficulty[d], difficulty: d, source }] : [],
    );
  });

/**
 * What a question must match: the licensed category, the paper's edition and subjects,
 * the section's own subject and format, and the rule. All of it applies at once.
 */
export function matches(
  scope: Scope,
  rule: PlacedRule,
  difficulty: Difficulty | null = null,
): Prisma.Sql {
  const section = scope.sections[rule.section];
  const parts = [
    browseFilters([scope.categoryId], {
      versionId: scope.versionId,
      offeringIds: [...scope.subjects],
      offeringId: section.offeringId ?? undefined,
      difficulty: difficulty ? [difficulty] : undefined,
      format: section.format ? [section.format] : undefined,
      structure: rule.structures,
      pyq: rule.pyq ?? undefined,
      pyqExam: rule.pyqExam ?? undefined,
      pyqYear: rule.pyqYear ?? undefined,
    }),
  ];
  if (rule.offeringId) parts.push(Prisma.sql`s.offering_id = ${rule.offeringId}::uuid`);
  if (rule.chapterIds.length)
    parts.push(Prisma.sql`s.chapter_id = ANY(${rule.chapterIds}::uuid[])`);
  if (rule.topicIds.length) parts.push(Prisma.sql`s.topic_id = ANY(${rule.topicIds}::uuid[])`);
  if (rule.formats.length) parts.push(Prisma.sql`s.format = ANY(${rule.formats}::text[])`);
  if (rule.language) parts.push(Prisma.sql`s.language = ${rule.language}`);
  if (rule.sources.length) parts.push(Prisma.sql`s.source_kinds && ${rule.sources}::text[]`);
  return Prisma.join(parts, " AND ");
}
const free = (taken: Taken) =>
  Prisma.sql`s.item_id <> ALL(${[...taken.items]}::uuid[])
    AND (s.passage_id IS NULL OR s.passage_id <> ALL(${[...taken.passages]}::uuid[]))`;
/** Questions that papers can be printed with and the institution's history leaves available. */
const usable = ({ history }: Scope) =>
  history ? Prisma.sql`(s.printable AND NOT ${usedBefore(history)})` : Prisma.sql`s.printable`;

const KEYS = 2 ** 31;
/** Rows of passage questions read when the first window does not settle the answer. */
const WIDE_ROWS = 20_000;

/**
 * Candidate questions for each demand, from a random starting point along the stored
 * sampling key, so no query sorts or reads the whole pool. The standalone window is at
 * least as long as the whole selection. That makes it exact: a set of demands that is
 * short in the window is short in the bank, because a window that was cut off could
 * have filled every place alone. Passages are read whole, whichever window found them.
 */
export async function loadPool(
  tx: Transaction,
  scope: Scope,
  demands: readonly PoolDemand[],
  taken: Taken,
  options: { seed: string; avoid: number; wide?: boolean },
): Promise<{ singles: Single[]; passages: Passage[]; partial: Set<number>; hash: string }> {
  const wanted = demands.reduce((n, d) => n + d.count, 0);
  const singles = new Map<string, Single & { demands: number[]; late: boolean }>();
  const early = new Set<string>();
  const found = new Set<string>();
  const partial = new Set<number>();
  for (const [d, demand] of demands.entries()) {
    const start =
      createHash("sha256").update(`${options.seed}:start:${d}`).digest().readUInt32BE() % KEYS;
    const where = Prisma.sql`${matches(scope, demand.source, demand.difficulty)} AND ${free(taken)} AND ${usable(scope)}`;
    const size = wanted + options.avoid + 4 * demand.count + 40;
    const groups = options.wide ? Math.max(size, Math.floor(WIDE_ROWS / demands.length)) : size;
    const part = (kind: Prisma.Sql, side: Prisma.Sql, limit: number) => Prisma.sql`
      (SELECT s.item_id, s.revision_id, s.passage_id, s.sample_key FROM question_search s
        WHERE ${where} AND s.passage_id ${kind} AND s.sample_key ${side}
        ORDER BY s.sample_key LIMIT ${limit})`;
    const alone = Prisma.sql`IS NULL`;
    const shared = Prisma.sql`IS NOT NULL`;
    const after = Prisma.sql`>= ${start}`;
    const before = Prisma.sql`< ${start}`;
    const rows = await tx.$queryRaw<
      { item_id: string; revision_id: string; passage_id: string | null; sample_key: number }[]
    >`${part(alone, after, size)} UNION ALL ${part(alone, before, size)}
      UNION ALL ${part(shared, after, groups)} UNION ALL ${part(shared, before, groups)}`;
    const ordered = rows
      .map((r) => ({ ...r, distance: (r.sample_key - start + KEYS) % KEYS }))
      .toSorted((a, b) => a.distance - b.distance);
    const own = ordered.filter((r) => !r.passage_id).slice(0, size);
    const inPassages = ordered.filter((r) => r.passage_id).slice(0, groups);
    if (inPassages.length === groups) partial.add(d);
    // Where one kind was cut off, the other counts only that far, so passages turn up
    // about as often as they occur. What lies beyond stays available as a reserve.
    const end = Math.min(
      own.length === size ? own[size - 1].distance : KEYS,
      inPassages.length === groups ? inPassages[groups - 1].distance : KEYS,
    );
    for (const r of own) {
      const known = singles.get(r.item_id);
      if (known) {
        known.demands.push(d);
        known.late &&= r.distance > end;
      } else
        singles.set(r.item_id, {
          itemId: r.item_id,
          revisionId: r.revision_id,
          demands: [d],
          late: r.distance > end,
        });
    }
    for (const r of inPassages) {
      found.add(r.passage_id!);
      if (r.distance <= end) early.add(r.passage_id!);
    }
  }
  const passages = await loadPassages(tx, scope, demands, [...found]);
  for (const p of passages) p.late = !early.has(p.passageId);
  const hash = createHash("sha256");
  for (const id of [
    ...[...singles.values()].map((s) => s.revisionId),
    ...passages.flatMap((p) => p.members.map((m) => m.revisionId)),
  ].toSorted())
    hash.update(id);
  return { singles: [...singles.values()], passages, partial, hash: hash.digest("hex") };
}

/** SQL for the places, among these demands, that a question of the projection matches. */
const fitting = (scope: Scope, demands: readonly PoolDemand[]) => {
  const fits = demands.map(
    (d, i) => Prisma.sql`CASE WHEN ${matches(scope, d.source, d.difficulty)} THEN ${i}::int END`,
  );
  return Prisma.sql`array_remove(ARRAY[${Prisma.join(fits)}]::int[], NULL)`;
};

/**
 * Questions already in a section with the demands of that section each one meets. Those
 * no longer published are left out: nothing says what they would match now.
 */
export async function placedIn(
  tx: Transaction,
  scope: Scope,
  demands: readonly PoolDemand[],
  sections: readonly (readonly string[])[],
): Promise<(Element & { section: number })[]> {
  const at = new Map(sections.flatMap((ids, section) => ids.map((id) => [id, section] as const)));
  if (!demands.length || !at.size) return [];
  const rows = await tx.$queryRaw<{ item_id: string; revision_id: string; fits: number[] }[]>`
    SELECT s.item_id, s.revision_id, ${fitting(scope, demands)} AS fits
      FROM question_search s
     WHERE s.revision_id = ANY(${[...at.keys()]}::uuid[])
     ORDER BY s.revision_id`;
  return rows.map((r) => {
    const section = at.get(r.revision_id)!;
    return {
      itemId: r.item_id,
      revisionId: r.revision_id,
      section,
      demands: r.fits.filter((d) => demands[d].section === section),
    };
  });
}

/**
 * Each passage with all of its published questions in this edition, matching or not. One
 * that was used before or cannot be printed fits nowhere, and so keeps its whole passage
 * from being drawn.
 */
async function loadPassages(
  tx: Transaction,
  scope: Scope,
  demands: readonly PoolDemand[],
  ids: string[],
): Promise<Passage[]> {
  if (!ids.length) return [];
  const rows = await tx.$queryRaw<
    {
      item_id: string;
      revision_id: string;
      passage_id: string;
      family_id: string;
      fits: number[];
    }[]
  >`SELECT s.item_id, s.revision_id, s.passage_id, p.family_id,
           CASE WHEN ${usable(scope)} THEN ${fitting(scope, demands)} ELSE '{}' END AS fits
      FROM question_search s
      JOIN question_revisions r ON r.id = s.revision_id
      JOIN question_passages p ON p.id = s.passage_id
     WHERE s.passage_id = ANY(${ids}::uuid[])
       AND s.category_id = ${scope.categoryId}::uuid
       AND s.syllabus_version_id = ${scope.versionId}::uuid
     ORDER BY s.passage_id, r.passage_order NULLS LAST, s.item_id`;
  const passages = new Map<string, Passage>();
  for (const r of rows) {
    const passage = passages.get(r.passage_id) ?? {
      passageId: r.passage_id,
      familyId: r.family_id,
      members: [],
    };
    passage.members.push({ itemId: r.item_id, revisionId: r.revision_id, demands: r.fits });
    passages.set(r.passage_id, passage);
  }
  return [...passages.values()];
}

/**
 * How many questions a rule could choose from now, by difficulty and language, and how
 * many more match but cannot be printed or, of the others, were used before.
 */
export async function countMatches(tx: Transaction, scope: Scope, rule: PlacedRule, taken: Taken) {
  const rows = await tx.$queryRaw<
    {
      difficulty: Difficulty;
      language: string;
      n: number;
      shared: number;
      used: number;
      unprintable: number;
    }[]
  >`SELECT s.difficulty, s.language,
           count(*) FILTER (WHERE s.printable AND h.item_id IS NULL)::int AS n,
           count(s.passage_id) FILTER (WHERE s.printable AND h.item_id IS NULL)::int AS shared,
           count(h.item_id) FILTER (WHERE s.printable)::int AS used,
           count(*) FILTER (WHERE NOT s.printable)::int AS unprintable
      FROM question_search s
      LEFT JOIN (${usedItems(scope)}) h ON h.item_id = s.item_id
     WHERE ${matches(scope, rule)} AND ${free(taken)}
     GROUP BY s.difficulty, s.language`;
  const difficulty: Record<Difficulty, number> = { EASY: 0, MEDIUM: 0, HARD: 0 };
  const language: Record<string, number> = {};
  for (const r of rows) {
    difficulty[r.difficulty] += r.n;
    if (r.n) language[r.language] = (language[r.language] ?? 0) + r.n;
  }
  const total = (of: (r: (typeof rows)[number]) => number) => rows.reduce((n, r) => n + of(r), 0);
  return {
    available: total((r) => r.n),
    inPassages: total((r) => r.shared),
    usedBefore: total((r) => r.used),
    unprintable: total((r) => r.unprintable),
    difficulty,
    language,
  };
}
const usedItems = ({ history }: Scope) =>
  history
    ? Prisma.sql`SELECT DISTINCT u.item_id FROM question_usages u WHERE ${history.counts}`
    : Prisma.sql`SELECT NULL::uuid AS item_id WHERE false`;

const anyOf = (scope: Scope, demands: readonly PoolDemand[]) =>
  Prisma.join(
    demands.map((d) => Prisma.sql`(${matches(scope, d.source, d.difficulty)})`),
    " OR ",
  );

/**
 * Of the questions the demands accept and the paper leaves free, how many were left out:
 * those that cannot be printed and, of the others, those used before.
 */
export async function countLeftOut(
  tx: Transaction,
  scope: Scope,
  demands: readonly PoolDemand[],
  taken: Taken,
) {
  const [counts] = await tx.$queryRaw<{ usedBefore: number; unprintable: number }[]>`
    SELECT count(h.item_id) FILTER (WHERE s.printable)::int AS "usedBefore",
           count(*) FILTER (WHERE NOT s.printable)::int AS unprintable
      FROM question_search s
      LEFT JOIN (${usedItems(scope)}) h ON h.item_id = s.item_id
     WHERE ${free(taken)} AND (${anyOf(scope, demands)})`;
  return counts;
}

/**
 * Of the questions the demands accept, how many the paper already holds or rules out,
 * apart from those counted as filling a place.
 */
export async function countTaken(
  tx: Transaction,
  scope: Scope,
  demands: readonly PoolDemand[],
  taken: Taken,
  counted: readonly string[] = [],
) {
  const [{ n }] = await tx.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n FROM question_search s
     WHERE (s.item_id = ANY(${[...taken.items]}::uuid[]) OR s.passage_id = ANY(${[...taken.passages]}::uuid[]))
       AND s.item_id <> ALL(${[...counted]}::uuid[])
       AND (${anyOf(scope, demands)})`;
  return n;
}
