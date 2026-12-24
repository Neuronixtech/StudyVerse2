import { createHash } from "node:crypto";

/**
 * Random selection for examination papers (Photon Exam Phase 6B): decides which of the
 * candidate questions fill which places. It is pure and deterministic. The same problem
 * and seed give the same answer, so a recorded selection can be explained later.
 *
 * A demand is a number of places with one set of requirements, such as "five hard
 * questions of rule 2 in section 1". A question may qualify for several demands and
 * fills one place. A shared passage brings all of its questions, in one section, or none.
 *
 * Questions that stand alone form a bipartite matching. Adding them in random order with
 * augmenting paths therefore always completes when it can be completed, and otherwise
 * identifies the demands that together have too few questions (Hall's theorem). Whole
 * passages make the problem combinatorial, so where they are needed to finish, a search
 * with a fixed budget runs, and running out of budget is reported as such.
 */
export const ALGORITHM = "matching-1";

export type Demand = { section: number; rule: number; count: number };
export type Single = {
  itemId: string;
  revisionId: string;
  demands: readonly number[];
  /** Outside the first sampling window; used only after the others. */
  late?: boolean;
};
export type Passage = {
  passageId: string;
  /** Versions of one passage never appear together. */
  familyId: string;
  /** Every question of the passage, in its own order. */
  members: { itemId: string; revisionId: string; demands: readonly number[] }[];
  late?: boolean;
};
export type Problem = {
  demands: readonly Demand[];
  singles: readonly Single[];
  passages: readonly Passage[];
  /**
   * Questions already in the paper that count towards its demands. As many as fit are
   * placed first. Others may move them between demands but never displace them, and
   * they are not part of the answer. Each stays in its section: its demands are all of
   * one section, which the search relies on.
   */
  kept?: readonly Element[];
  /** Demands with more passage questions than were loaded. */
  partial: ReadonlySet<number>;
  /** No more can be loaded: report the limit rather than asking for the rest. */
  last?: boolean;
  /** Items to use only when nothing else fits: those just replaced, for example. */
  avoid: ReadonlySet<string>;
  seed: string;
  /** Search steps before giving up: one for each arrangement examined or passage tried. */
  budget?: number;
};
export type Pick = { itemId: string; revisionId: string; demand: number };
export type Shortage = {
  /**
   * SUPPLY: one requirement has too few questions. SHARED: several compete for the same
   * ones. PASSAGES: enough questions, but whole passages cannot make up the number.
   * LIMIT: the search stopped before finding or ruling out an answer.
   */
  reason: "SUPPLY" | "SHARED" | "PASSAGES" | "LIMIT";
  demands: number[];
  requested: number;
  available: number;
  /** Of those available, how many belong to shared passages. */
  inPassages: number;
  /** More match, but in passages with others that do not, or longer than the places. */
  blocked: number;
};
export type Solution =
  | { state: "SELECTED"; picks: Pick[]; repeated: number }
  | { state: "INFEASIBLE" | "EXHAUSTED"; shortages: Shortage[] }
  /** Not settled by what was loaded. Load more passages and solve again. */
  | { state: "PARTIAL" };

export type Element = { itemId: string; revisionId: string; demands: readonly number[] };

/** Elements placed so far. Adding one may move others between demands, never remove one. */
class Matching {
  readonly placed: Set<Element>[];
  constructor(
    readonly capacity: readonly number[],
    private readonly at = new Map<Element, number>(),
  ) {
    this.placed = capacity.map(() => new Set());
    for (const [element, d] of at) this.placed[d].add(element);
  }
  get size() {
    return this.at.size;
  }
  /** Places still empty among these demands. */
  room(demands: readonly number[]) {
    return sum(demands.map((d) => this.capacity[d] - this.placed[d].size));
  }
  copy() {
    return new Matching(this.capacity, new Map(this.at));
  }
  entries() {
    return this.at.entries();
  }
  /** Places the element, or returns false when no rearrangement makes room. */
  add(element: Element): boolean {
    const from = new Map<number, { demand: number; element: Element } | null>();
    const queue: number[] = [];
    for (const d of element.demands)
      if (!from.has(d)) {
        from.set(d, null);
        queue.push(d);
      }
    for (let head = 0; head < queue.length; head++) {
      const d = queue[head];
      if (this.placed[d].size < this.capacity[d]) {
        let target = d;
        for (let step = from.get(target); step; step = from.get(target)) {
          this.move(step.element, target);
          target = step.demand;
        }
        this.move(element, target);
        return true;
      }
      for (const other of this.placed[d])
        for (const next of other.demands)
          if (!from.has(next)) {
            from.set(next, { demand: d, element: other });
            queue.push(next);
          }
    }
    return false;
  }
  private move(element: Element, to: number) {
    const from = this.at.get(element);
    if (from !== undefined) this.placed[from].delete(element);
    this.at.set(element, to);
    this.placed[to].add(element);
  }
}

/** A place for as many of these elements as possible, each with the demand it fills. */
export function settled<E extends Element>(capacity: readonly number[], elements: readonly E[]) {
  const matching = new Matching(capacity);
  const placed = elements.filter((e) => matching.add(e));
  const at = new Map(matching.entries());
  return new Map(placed.map((e) => [e, at.get(e)!]));
}

const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);
const signature = (demands: readonly number[]) => demands.join();

/** The sections a passage fits whole, with each question's places there. */
type Fit = { section: number; places: number[]; elements: Element[]; key: string };
type Unit = { passage: Passage; fits: Fit[]; type: string };

export function solve(problem: Problem): Solution {
  const { demands, avoid } = problem;
  const capacity = demands.map((d) => d.count);
  const wanted = sum(capacity);
  const rank = ranking(problem.seed);

  const families = new Map<string, number>();
  for (const p of problem.passages) families.set(p.familyId, (families.get(p.familyId) ?? 0) + 1);
  const usable: Unit[] = [];
  const blocked: Passage[] = [];
  for (const passage of problem.passages) {
    const fits = fitsOf(passage, demands, capacity);
    if (!fits.length) blocked.push(passage);
    else
      usable.push({
        passage,
        fits,
        // Passages with equal types are interchangeable, except versions of one family.
        type:
          fits.map((f) => f.key).join("/") +
          ((families.get(passage.familyId) ?? 0) > 1 ? "#" + passage.familyId : ""),
      });
  }

  // First everything in one random order, so passages appear about as often as they
  // occur. This completes whenever standalone questions alone could.
  type Entry = { late: number; avoided: number; rank: string; single?: Single; unit?: Unit };
  const entries: Entry[] = [
    ...problem.singles.map((single) => ({
      late: single.late ? 1 : 0,
      avoided: avoid.has(single.itemId) ? 1 : 0,
      rank: rank(single.itemId),
      single,
    })),
    ...usable.map((unit) => ({
      late: unit.passage.late ? 1 : 0,
      avoided: unit.passage.members.some((m) => avoid.has(m.itemId)) ? 1 : 0,
      rank: rank(unit.passage.passageId),
      unit,
    })),
  ].toSorted(
    (a, b) =>
      a.avoided - b.avoided || a.late - b.late || (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0),
  );
  const kept = [...settled(capacity, problem.kept ?? []).keys()];
  const base = new Matching(capacity);
  for (const element of kept) base.add(element);
  let matching = base.copy();
  const refused = new Set<string>();
  const used = new Set<string>();
  for (const { single, unit } of entries) {
    if (matching.size === wanted) break;
    if (single) addSingle(matching, single, refused);
    else if (unit && !used.has(unit.passage.familyId)) {
      const fits = unit.fits.toSorted((a, b) =>
        rank(unit.passage.passageId + a.section) < rank(unit.passage.passageId + b.section)
          ? -1
          : 1,
      );
      for (const fit of fits) {
        const next = addWhole(matching, fit, refused);
        if (!next) continue;
        matching = next;
        used.add(unit.passage.familyId);
        break;
      }
    }
  }
  if (matching.size === wanted) return selected(problem, matching, rank);

  const singles = entries.flatMap((e) => (e.single ? [e.single] : []));
  const units = entries.flatMap((e) => (e.unit ? [e.unit] : []));
  const long = blocked.filter((p) => matchesWhole(p, demands));
  const supply = shortSupply(problem, base, kept, singles, units, blocked, long);
  if (supply?.every((s) => s.demands.every((d) => !problem.partial.has(d))))
    return { state: "INFEASIBLE", shortages: supply };
  const found = supply ? null : search(problem, base, singles, units);
  if (found?.matching) return selected(problem, found.matching, rank);
  if (problem.partial.size && !problem.last) return { state: "PARTIAL" };
  const proven = found && !found.exhausted && !problem.partial.size;
  const short = found?.short ?? [...new Set(supply?.flatMap((s) => s.demands))];
  return {
    state: proven ? "INFEASIBLE" : "EXHAUSTED",
    shortages: [
      {
        ...count(short, demands, [...kept, ...singles], units, blocked),
        reason: proven ? "PASSAGES" : "LIMIT",
      },
    ],
  };
}

/** A repeatable random order: the seed decides it, not the order rows arrived in. */
function ranking(seed: string) {
  const known = new Map<string, string>();
  return (id: string) => {
    let value = known.get(id);
    if (!value) {
      value = createHash("sha256").update(`${seed}:${id}`).digest("hex").slice(0, 16);
      known.set(id, value);
    }
    return value;
  };
}

function fitsOf(passage: Passage, demands: readonly Demand[], capacity: readonly number[]): Fit[] {
  const sections = new Set(
    passage.members.flatMap((m) => m.demands.map((d) => demands[d].section)),
  );
  return [...sections]
    .toSorted((a, b) => a - b)
    .flatMap((section) => {
      const places = demands.flatMap((d, i) => (d.section === section ? [i] : []));
      const elements = passage.members.map((m) => ({
        itemId: m.itemId,
        revisionId: m.revisionId,
        demands: m.demands.filter((d) => demands[d].section === section),
      }));
      const alone = new Matching(capacity);
      if (!elements.every((e) => e.demands.length && alone.add(e))) return [];
      const key =
        section +
        "=" +
        elements
          .map((e) => signature(e.demands))
          .toSorted()
          .join(";");
      return [{ section, places, elements, key }];
    });
}

/** Whether every question has a place in one section, so that only its length rules it out. */
const matchesWhole = (passage: Passage, demands: readonly Demand[]) =>
  passage.members[0].demands.some((first) =>
    passage.members.every((m) =>
      m.demands.some((d) => demands[d].section === demands[first].section),
    ),
  );

// Once no rearrangement can place a question, none ever will as more are placed: the
// matched questions of a bipartite graph form a matroid. So a refusal is remembered.
function addSingle(matching: Matching, single: Element, refused: Set<string>) {
  const key = signature(single.demands);
  if (refused.has(key)) return;
  if (!matching.add(single)) refused.add(key);
}
function addWhole(matching: Matching, fit: Fit, refused?: Set<string>) {
  if (refused?.has(fit.key)) return null;
  if (matching.room(fit.places) >= fit.elements.length) {
    const next = matching.copy();
    if (fit.elements.every((e) => next.add(e))) return next;
  }
  refused?.add(fit.key);
  return null;
}

/** Demands that cannot be met even if passages could be split, or null if none. */
function shortSupply(
  { demands }: Problem,
  base: Matching,
  kept: readonly Element[],
  singles: readonly Single[],
  units: readonly Unit[],
  blocked: readonly Passage[],
  long: readonly Passage[],
): Shortage[] | null {
  const alone: Element[] = [...kept, ...singles];
  const elements: Element[] = [...singles, ...units.flatMap(partsOf)];
  const matching = base.copy();
  const refused = new Set<string>();
  for (const e of elements) addSingle(matching, e, refused);
  if (matching.size === sum(matching.capacity)) return null;
  // Where the longer passages would make up the number, their length is the reason.
  const explain = (reason: "SUPPLY" | "SHARED", s: Omit<Shortage, "reason">): Shortage => {
    const { blocked: more } = count(s.demands, demands, [], [], long);
    return s.available + more < s.requested
      ? { ...s, reason }
      : {
          ...s,
          available: s.available + more,
          inPassages: s.inPassages + more,
          blocked: s.blocked - more,
          reason: "PASSAGES",
        };
  };
  const shortages: Shortage[] = [];
  for (const set of shortSets(matching, [...kept, ...elements])) {
    const lacking = set.flatMap((d) => {
      const one = count([d], demands, alone, units, blocked);
      return one.available < one.requested ? [one] : [];
    });
    shortages.push(...lacking.map((s) => explain("SUPPLY", s)));
    const all = count(set, demands, alone, units, blocked);
    const explained = sum(lacking.map((s) => s.requested - s.available));
    if (all.requested - all.available > explained) shortages.push(explain("SHARED", all));
  }
  return shortages;
}
const partsOf = (unit: Unit): Element[] =>
  unit.passage.members.map((m, i) => ({
    itemId: m.itemId,
    revisionId: m.revisionId,
    demands: unit.fits.flatMap((f) => f.elements[i].demands),
  }));

/** For a maximum matching, the separate groups of demands that lack questions together. */
function shortSets(matching: Matching, elements: readonly Element[]): number[][] {
  const eligible = matching.capacity.map(() => [] as Element[]);
  for (const e of elements) for (const d of e.demands) eligible[d].push(e);
  const at = new Map(matching.entries());
  const sets: Set<number>[] = [];
  matching.capacity.forEach((n, start) => {
    if (matching.placed[start].size >= n) return;
    const reached = new Set([start]);
    for (const d of reached)
      for (const e of eligible[d]) {
        const owner = at.get(e);
        if (owner !== undefined) reached.add(owner);
      }
    const overlapping = sets.filter((s) => [...reached].some((d) => s.has(d)));
    for (const s of overlapping) {
      for (const d of s) reached.add(d);
      sets.splice(sets.indexOf(s), 1);
    }
    sets.push(reached);
  });
  return sets.map((s) => [...s].toSorted((a, b) => a - b));
}

function count(
  set: readonly number[],
  demands: readonly Demand[],
  singles: readonly Element[],
  units: readonly Unit[],
  blocked: readonly Passage[],
): Omit<Shortage, "reason"> {
  const touches = (e: { demands: readonly number[] }) => e.demands.some((d) => set.includes(d));
  const inPassages = sum(units.map((u) => partsOf(u).filter(touches).length));
  return {
    demands: [...set],
    requested: sum(set.map((d) => demands[d].count)),
    available: singles.filter(touches).length + inPassages,
    inPassages,
    blocked: sum(blocked.map((p) => p.members.filter(touches).length)),
  };
}

/** Drops standalone questions beyond what their places could hold: they are interchangeable. */
function useful(singles: readonly Single[], capacity: readonly number[]) {
  const left = new Map<string, number>();
  return singles.filter(({ demands }) => {
    const key = signature(demands);
    const n = left.get(key) ?? sum(demands.map((d) => capacity[d]));
    left.set(key, n - 1);
    return n > 0;
  });
}

/**
 * Finds passages that, with the standalone questions, fill every place. Any answer must
 * include another passage for every group of demands that is still short. So a group no
 * passage fits ends the attempt, and only the group with the fewest is tried further,
 * first with passages that exactly fill what their section lacks and then the longest,
 * which keeps short ones for the gaps. After one is ruled out, so are all
 * interchangeable with it.
 */
function search(
  problem: Problem,
  base: Matching,
  all: readonly Single[],
  units: readonly Unit[],
): { matching?: Matching; exhausted: boolean; short: number[] } {
  const { capacity } = base;
  const wanted = sum(capacity);
  const singles = useful(all, capacity);
  const types = new Map<string, Unit[]>();
  for (const unit of units) {
    const same = types.get(unit.type);
    if (same) same.push(unit);
    else types.set(unit.type, [unit]);
  }
  let steps = problem.budget ?? BUDGET;
  const spend = (n = 1) => {
    if ((steps -= n) < 0) throw new BudgetSpent();
  };
  let short: number[] | undefined;
  const visit = (
    chosen: Matching,
    used: ReadonlySet<Unit>,
    families: ReadonlySet<string>,
    ruledOut: ReadonlySet<string>,
  ): Matching | null => {
    spend(1 + Math.floor(types.size / 100));
    const matching = chosen.copy();
    const refused = new Set<string>();
    for (const single of singles) {
      if (matching.size === wanted) break;
      addSingle(matching, single, refused);
    }
    if (matching.size === wanted) return matching;
    const available = new Set<Element>(singles);
    for (const [element] of chosen.entries()) available.add(element);
    const groups = shortSets(matching, [...available]);
    short ??= groups.flat().toSorted((a, b) => a - b);
    const dead = new Set(ruledOut);
    const options: Option[] = [];
    for (const [type, same] of types) {
      const unit = same.find((u) => !used.has(u) && !families.has(u.passage.familyId));
      for (const fit of unit?.fits ?? []) {
        const id = `${type}@${fit.section}`;
        if (unit && !dead.has(id)) options.push({ unit, fit, id });
      }
    }
    const fitting = ({ fit, id }: Option) => {
      if (dead.has(id)) return null;
      spend();
      const next = addWhole(chosen, fit);
      if (!next) dead.add(id);
      return next;
    };
    let fewest: Option[] | undefined;
    for (const group of groups) {
      const touching = options.filter(
        ({ fit, id }) =>
          !dead.has(id) && fit.elements.some((e) => e.demands.some((d) => group.includes(d))),
      );
      if (!touching.some(fitting)) return null;
      if (!fewest || touching.length < fewest.length) fewest = touching;
    }
    const exact = ({ fit }: Option) => matching.room(fit.places) === fit.elements.length;
    for (const option of fewest?.toSorted(
      (a, b) => +exact(b) - +exact(a) || b.fit.elements.length - a.fit.elements.length,
    ) ?? []) {
      const next = fitting(option);
      const { unit, id } = option;
      const found =
        next &&
        visit(next, new Set([...used, unit]), new Set([...families, unit.passage.familyId]), dead);
      if (found) return found;
      dead.add(id);
    }
    return null;
  };
  try {
    const matching = visit(base, new Set(), new Set(), new Set());
    return { matching: matching ?? undefined, exhausted: false, short: short ?? [] };
  } catch (error) {
    if (!(error instanceof BudgetSpent)) throw error;
    return { exhausted: true, short: short ?? [] };
  }
}
type Option = { unit: Unit; fit: Fit; id: string };
class BudgetSpent extends Error {}
const BUDGET = 4_000;

/** The chosen questions in paper order: by section and rule, passages whole, else random. */
function selected(problem: Problem, matching: Matching, rank: (id: string) => string): Solution {
  const demandOf = new Map([...matching.entries()].map(([e, d]) => [e.itemId, d]));
  const units: { demand: number; rank: string; picks: Pick[] }[] = [];
  const group = (id: string, members: readonly { itemId: string; revisionId: string }[]) => {
    const picks = members.flatMap(({ itemId, revisionId }) => {
      const demand = demandOf.get(itemId);
      return demand === undefined ? [] : [{ itemId, revisionId, demand }];
    });
    if (picks.length)
      units.push({ demand: Math.min(...picks.map((p) => p.demand)), rank: rank(id), picks });
  };
  for (const p of problem.passages) group(p.passageId, p.members);
  for (const s of problem.singles) group(s.itemId, [s]);
  const place = (u: { demand: number }) => problem.demands[u.demand];
  const picks = units
    .toSorted(
      (a, b) =>
        place(a).section - place(b).section ||
        place(a).rule - place(b).rule ||
        (a.rank < b.rank ? -1 : 1),
    )
    .flatMap((u) => u.picks);
  return {
    state: "SELECTED",
    picks,
    repeated: picks.filter((p) => problem.avoid.has(p.itemId)).length,
  };
}
