import { BadRequestException } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client.js";
import type { Transaction } from "../identity/security.js";
import { localDate, localMidnight } from "../institutions/institution.support.js";

/**
 * Which earlier uses of a question rule it out of a new paper (Photon Exam Phase 6E).
 * One place decides this for browsing, random selection, replacement, templates, copies
 * and finalizing, so they can never disagree.
 *
 * A use is a question of a paper this institution finalized, whatever revision was
 * current then and whether or not the paper has been archived since. Drafts are never
 * uses, and another institution's papers are never read.
 */
export const REUSE_POLICIES = ["ALL", "DAYS_30", "DAYS_90", "YEAR", "PAPERS", "USED"] as const;
export type ReusePolicy = (typeof REUSE_POLICIES)[number];
export const MAX_REUSE_PAPERS = 50;
export type Reuse = { policy: ReusePolicy; paperIds: string[] };
export const NO_LIMIT: Reuse = { policy: "ALL", paperIds: [] };

/** A policy as it applies at one moment, to one institution. */
export type History = {
  policy: ReusePolicy;
  /** The first India Standard Time day that counts; null when every day does. */
  since: string | null;
  /** Condition on a row `u` of question_usages. */
  counts: Prisma.Sql;
};

export const normalReuse = (r?: { policy: string; paperIds?: string[] | null } | null): Reuse => {
  const policy = REUSE_POLICIES.find((p) => p === r?.policy) ?? "ALL";
  const paperIds = (r?.paperIds ?? []).toSorted();
  if ((policy === "PAPERS") !== paperIds.length > 0)
    throw new BadRequestException(
      policy === "PAPERS"
        ? "Choose the previous papers whose questions to leave out."
        : "Previous papers can be named only when their questions are left out.",
    );
  return { policy, paperIds };
};

/**
 * What a policy means now, in whole India Standard Time days. `problem` says why it cannot
 * be applied: it is then never treated as if nothing had been used.
 */
export async function historyFor(
  tx: Transaction,
  institutionId: string,
  place: { categoryId?: string; versionId?: string },
  { policy, paperIds }: Reuse,
  now: Date,
): Promise<{ history: History | null; problem: string | null }> {
  if (policy === "ALL") return { history: null, problem: null };
  const own = Prisma.sql`u.institution_id = ${institutionId}::uuid`;
  const from = (since: string) => ({
    history: {
      policy,
      since,
      counts: Prisma.sql`${own} AND u.used_at >= ${localMidnight(since)!}`,
    },
    problem: null,
  });
  const today = localDate(now);
  if (policy === "DAYS_30") return from(daysBefore(today, 30));
  if (policy === "DAYS_90") return from(daysBefore(today, 90));
  if (policy === "YEAR") {
    const start =
      place.versionId && (await yearStarts(tx, [place.versionId], today)).get(place.versionId);
    return start
      ? from(start)
      : {
          history: null,
          problem:
            "The dates of the current academic year are not entered for this syllabus, so questions used this year cannot be left out. Ask Photon Educare to enter them, or choose another period.",
        };
  }
  if (policy === "PAPERS") {
    const known = await tx.examPaper.count({
      where: {
        id: { in: paperIds },
        institutionId,
        categoryId: place.categoryId,
        status: { not: "DRAFT" },
      },
    });
    if (known !== paperIds.length)
      throw new BadRequestException({
        code: "papers_unknown",
        message: "Choose finalized papers of this exam category.",
      });
    return {
      history: {
        policy,
        since: null,
        counts: Prisma.sql`${own} AND u.paper_id = ANY(${paperIds}::uuid[])`,
      },
      problem: null,
    };
  }
  return { history: { policy, since: null, counts: own }, problem: null };
}

/** The same, for work that cannot go on without an answer. */
export async function requireHistory(...args: Parameters<typeof historyFor>) {
  const { history, problem } = await historyFor(...args);
  if (problem) throw new BadRequestException({ code: "academic_year_unset", message: problem });
  return history;
}

const daysBefore = (date: string, days: number) =>
  new Date(Date.parse(date) - days * 86_400_000).toISOString().slice(0, 10);

/**
 * For each edition, the first day of the academic year that today belongs to: as entered
 * for its own syllabus, or while that has not begun or is over, for the one of the same
 * programme that runs. An edition without entered dates has none.
 */
export async function yearStarts(tx: Transaction, versionIds: string[], today: string) {
  const day = new Date(today);
  const versions = await tx.syllabusVersion.findMany({
    where: { id: { in: versionIds } },
    select: {
      id: true,
      syllabusId: true,
      syllabus: {
        select: {
          programme: {
            select: {
              syllabi: {
                where: { startsOn: { lte: day }, endsOn: { gte: day } },
                orderBy: [{ startsOn: "desc" }, { id: "asc" }],
                select: { id: true, startsOn: true },
              },
            },
          },
        },
      },
    },
  });
  return new Map(
    versions.flatMap(({ id, syllabusId, syllabus }) => {
      const running = syllabus.programme.syllabi;
      const year = running.find((s) => s.id === syllabusId) ?? running.at(0);
      return year?.startsOn ? [[id, year.startsOn.toISOString().slice(0, 10)] as const] : [];
    }),
  );
}

/** Whether question `s` of the projection is ruled out by its earlier uses. */
export const usedBefore = (history: History) =>
  Prisma.sql`EXISTS (SELECT 1 FROM question_usages u WHERE ${history.counts} AND u.item_id = s.item_id)`;

/** Of these questions, the ones that history rules out. */
export async function ruledOut(tx: Transaction, itemIds: readonly string[], history: History) {
  if (!itemIds.length) return new Set<string>();
  const rows = await tx.$queryRaw<{ item_id: string }[]>`
    SELECT DISTINCT u.item_id FROM question_usages u
     WHERE ${history.counts} AND u.item_id = ANY(${[...itemIds]}::uuid[])`;
  return new Set(rows.map((r) => r.item_id));
}

export type Usage = {
  uses: number;
  lastUsedAt: Date;
  /** Ruled out by the policy asked about. */
  excluded: boolean;
  /** The latest papers that used it. */
  papers: { id: string; title: string; status: string; usedAt: Date }[];
};
const PAPERS_SHOWN = 5;

/** How this institution has used each of these questions; one never used has no entry. */
export async function usageOf(
  tx: Transaction,
  institutionId: string,
  categories: readonly string[],
  itemIds: readonly string[],
  history: History | null,
): Promise<Map<string, Usage>> {
  if (!itemIds.length) return new Map();
  const rows = await tx.$queryRaw<
    { item_id: string; uses: number; last_used: Date; excluded: boolean }[]
  >`SELECT u.item_id, count(*)::int AS uses, max(u.used_at) AS last_used,
           coalesce(bool_or(${history ? history.counts : Prisma.sql`false`}), false) AS excluded
      FROM question_usages u
     WHERE u.institution_id = ${institutionId}::uuid AND u.item_id = ANY(${[...itemIds]}::uuid[])
     GROUP BY u.item_id`;
  const usage = new Map<string, Usage>(
    rows.map((r) => [
      r.item_id,
      { uses: r.uses, lastUsedAt: r.last_used, excluded: r.excluded, papers: [] },
    ]),
  );
  if (!rows.length) return usage;
  const papers = await tx.$queryRaw<
    { item_id: string; id: string; title: string; status: string; used_at: Date }[]
  >`SELECT x.item_id, x.id, x.title, x.status, x.used_at FROM (
      SELECT u.item_id, p.id, p.title, p.status, u.used_at,
             row_number() OVER (PARTITION BY u.item_id ORDER BY u.used_at DESC, p.id) AS n
        FROM question_usages u JOIN exam_papers p ON p.id = u.paper_id
       WHERE u.institution_id = ${institutionId}::uuid AND u.item_id = ANY(${rows.map((r) => r.item_id)}::uuid[])
         AND p.category_id = ANY(${[...categories]}::uuid[])) x
     WHERE x.n <= ${PAPERS_SHOWN} ORDER BY x.item_id, x.n`;
  for (const { item_id, used_at, ...paper } of papers)
    usage.get(item_id)?.papers.push({ ...paper, usedAt: used_at });
  return usage;
}

const WHEN: Record<Exclude<ReusePolicy, "ALL">, [one: string, many: string]> = {
  DAYS_30: ["was used in the last 30 days", "were used in the last 30 days"],
  DAYS_90: ["was used in the last 90 days", "were used in the last 90 days"],
  YEAR: ["was used in this academic year", "were used in this academic year"],
  PAPERS: ["is in a previous paper you chose", "are in the previous papers you chose"],
  USED: ["was used before", "were used before"],
};
/** Names the questions of a paper, by their number in set A, that its policy rules out. */
export function conflictText(numbers: readonly number[], policy: ReusePolicy): string[] {
  if (!numbers.length || policy === "ALL") return [];
  const shown = numbers.slice(0, 20).join(", ") + (numbers.length > 20 ? " and more" : "");
  const [one, many] = WHEN[policy];
  return [
    numbers.length === 1
      ? `Question ${shown} ${one}. Replace or remove it, or change which used questions this paper leaves out.`
      : `Questions ${shown} ${many}. Replace or remove them, or change which used questions this paper leaves out.`,
  ];
}
