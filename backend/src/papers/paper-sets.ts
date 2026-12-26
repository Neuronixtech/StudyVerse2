import { createHash } from "node:crypto";

/**
 * The sets of one paper (Photon Exam Phase 6E): set A is the paper's own order, and sets
 * B to D shuffle the questions inside each section. A shared passage moves as a whole
 * and keeps its own order, so candidates of every set read the same groups.
 *
 * It is pure and deterministic. The orders follow from the seed stored with the draft
 * and from how its sections are made up, so a preview shows exactly what finalizing
 * stores, and nothing is shuffled again unless somebody asks for a new seed.
 */
export const SET_LABELS = ["A", "B", "C", "D"] as const;
export type PaperSet = {
  label: string;
  /** At place n - 1: the number, in set A, of the question printed as number n. */
  order: number[];
};

/** Every question's number in set A, as the units of a section that may change places. */
function unitsOf(sections: readonly (readonly (string | null)[])[]): number[][][] {
  let number = 0;
  return sections.map((questions) => {
    const units: number[][] = [];
    let group: string | null = null;
    for (const passage of questions) {
      number++;
      if (passage && passage === group) units[units.length - 1].push(number);
      else units.push([number]);
      group = passage;
    }
    return units;
  });
}

const factorial = (n: number) => {
  let product = 1n;
  for (let i = 2n; i <= n; i++) product *= i;
  return product;
};
/** Orders tried for each further set. A paper with no more than these has all of them tried. */
const TRIED = 24;

/** A number below `limit` that depends only on the seed and `use`, as good as uniform. */
function numberBelow(limit: bigint, seed: string, use: string) {
  const wanted = limit.toString(16).length + 32;
  let hex = "";
  for (let block = 0; hex.length < wanted; block++)
    hex += createHash("sha256").update(`${seed}:${use}:${block}`).digest("hex");
  return BigInt("0x" + hex) % limit;
}

/** The units in the order that `rank` names: 0 leaves them alone, and no two ranks agree. */
function arrange<T>(units: readonly T[], rank: bigint): T[] {
  const left = [...units];
  const out: T[] = [];
  let rest = rank;
  let each = factorial(left.length);
  for (let n = left.length; n > 0; n--) {
    each /= BigInt(n);
    out.push(...left.splice(Number(rest / each), 1));
    rest %= each;
  }
  return out;
}

/**
 * The first `count` sets, or as many as the paper has different orders for. Each order of
 * the whole paper has a rank, and every set takes a different one, so two sets are never
 * alike and none is refused that would have been possible. Of the orders tried, a set
 * takes one that prints the fewest questions under a number they have in an earlier set.
 * That is a preference: no paper is refused because its sets have numbers in common.
 *
 * @param sections For each question of each section, its shared passage if it has one.
 */
export function planSets(
  sections: readonly (readonly (string | null)[])[],
  count: number,
  seed: string,
): PaperSet[] {
  const units = unitsOf(sections);
  const ways = units.map((u) => factorial(u.length));
  const total = ways.reduce((product, n) => product * n, 1n);
  const possible = total < BigInt(count) ? Number(total) : count;
  const orderOf = (rank: bigint) => {
    let rest = rank;
    return units.flatMap((u, i) => {
      const own = rest % ways[i];
      rest /= ways[i];
      return arrange(u, own).flat();
    });
  };
  const taken = [{ rank: 0n, order: orderOf(0n) }];
  while (taken.length < possible) {
    const set = `set:${taken.length}`;
    const used = taken.map((t) => t.rank).toSorted((a, b) => (a < b ? -1 : 1));
    const free = total - BigInt(used.length);
    const all = free <= BigInt(TRIED);
    const tried = Array.from({ length: all ? Number(free) : TRIED }, (_, i) => {
      // One of the ranks still free, counted past those already taken.
      let rank = all ? BigInt(i) : numberBelow(free, seed, `${set}:${i}`);
      for (const r of used) if (rank >= r) rank++;
      const order = orderOf(rank);
      const same = order.filter((n, at) => taken.some((t) => t.order[at] === n)).length;
      return { rank, order, same };
    });
    const least = Math.min(...tried.map((t) => t.same));
    const best = tried.filter((t) => t.same === least);
    taken.push(best[Number(numberBelow(BigInt(best.length), seed, set))]);
  }
  return taken.map(({ order }, set) => ({ label: SET_LABELS[set], order }));
}

/** What to do when a paper has fewer different orders than the sets asked for. */
export function setsProblem(possible: number, asked: number): string[] {
  if (possible >= asked) return [];
  return [
    possible === 1
      ? "This paper can have only one set: no section has two questions or passages that could change places. Choose one set, or add questions."
      : `This paper can have at most ${possible} different sets, not ${asked}. Choose ${possible} sets or fewer, or add questions.`,
  ];
}

/**
 * The sets of a stored paper: its one source of question numbers, for the paper, the
 * answer key and the solutions alike. A paper finalized before there were several sets
 * has only set A.
 */
export const setsOf = (snapshot: { presented: number; sets?: PaperSet[] }): PaperSet[] =>
  snapshot.sets ?? [
    { label: SET_LABELS[0], order: Array.from({ length: snapshot.presented }, (_, i) => i + 1) },
  ];
