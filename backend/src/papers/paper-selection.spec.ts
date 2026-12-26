import { describe, expect, it } from "vitest";
import {
  settled,
  solve,
  type Demand,
  type Passage,
  type Problem,
  type Single,
} from "./paper-selection.js";

const demand = (count: number, section = 0, rule = 0): Demand => ({ section, rule, count });
const singles = (prefix: string, n: number, demands: number[]): Single[] =>
  Array.from({ length: n }, (_, i) => ({
    itemId: `${prefix}${i}`,
    revisionId: `r-${prefix}${i}`,
    demands,
  }));
const passage = (id: string, members: number[][], familyId = id): Passage => ({
  passageId: id,
  familyId,
  members: members.map((demands, i) => ({
    itemId: `${id}-${i}`,
    revisionId: `r-${id}-${i}`,
    demands,
  })),
});
const kept = (itemId: string, demands: number[]) => ({
  itemId,
  revisionId: "r-" + itemId,
  demands,
});
const problem = (p: Partial<Problem> & Pick<Problem, "demands">): Problem => ({
  singles: [],
  passages: [],
  partial: new Set(),
  avoid: new Set(),
  seed: "seed",
  ...p,
});
const items = (p: Problem) => {
  const result = solve(p);
  if (result.state !== "SELECTED") throw new Error(JSON.stringify(result));
  return result.picks.map((x) => x.itemId);
};

describe("random paper selection", () => {
  it("fills every place once, repeatably for a seed and differently for another", () => {
    const p = problem({
      demands: [demand(5), demand(5, 1)],
      singles: singles("q", 200, [0, 1]),
    });
    const first = items(p);
    expect(new Set(first).size).toBe(10);
    expect(items({ ...p, singles: p.singles.toReversed() })).toEqual(first);
    expect(items({ ...p, seed: "other" })).not.toEqual(first);
  });

  it("gives scarce questions to the rule that needs them", () => {
    // Rule 0 accepts anything; rule 1 only the two scarce questions.
    for (let s = 0; s < 50; s++) {
      const result = solve(
        problem({
          demands: [demand(3), demand(2, 1)],
          singles: [...singles("any", 3, [0]), ...singles("scarce", 2, [0, 1])],
          seed: "s" + s,
        }),
      );
      expect(result.state).toBe("SELECTED");
      if (result.state === "SELECTED")
        expect(
          result.picks
            .filter((x) => x.demand === 1)
            .map((x) => x.itemId)
            .toSorted(),
        ).toEqual(["scarce0", "scarce1"]);
    }
  });

  it("reports one short rule, and rules that are only short together", () => {
    expect(
      solve(problem({ demands: [demand(5), demand(1, 1)], singles: singles("a", 3, [0]) })),
    ).toEqual({
      state: "INFEASIBLE",
      shortages: [
        { reason: "SUPPLY", demands: [0], requested: 5, available: 3, inPassages: 0, blocked: 0 },
        { reason: "SUPPLY", demands: [1], requested: 1, available: 0, inPassages: 0, blocked: 0 },
      ],
    });
    // The specification's example: two sections need the one hard previous-year question.
    expect(
      solve(problem({ demands: [demand(1), demand(1, 1)], singles: singles("only", 1, [0, 1]) })),
    ).toEqual({
      state: "INFEASIBLE",
      shortages: [
        {
          reason: "SHARED",
          demands: [0, 1],
          requested: 2,
          available: 1,
          inPassages: 0,
          blocked: 0,
        },
      ],
    });
  });

  it("keeps a shared passage whole, together and in its own order", () => {
    for (let s = 0; s < 40; s++) {
      const p = problem({
        demands: [demand(6), demand(4, 1)],
        singles: singles("q", 12, [0, 1]),
        passages: [
          passage("p", [
            [0, 1],
            [0, 1],
            [0, 1],
          ]),
          passage("k", [[1], [1]]),
        ],
        seed: "s" + s,
      });
      const result = solve(p);
      if (result.state !== "SELECTED") throw new Error(result.state);
      for (const group of p.passages) {
        const at = result.picks.flatMap((x, i) =>
          x.itemId.startsWith(group.passageId + "-") ? [i] : [],
        );
        expect([0, group.members.length]).toContain(at.length);
        expect(at).toEqual(at.map((_, i) => at[0] + i));
        expect(new Set(at.map((i) => p.demands[result.picks[i].demand].section)).size).toBeLessThan(
          2,
        );
      }
    }
  });

  it("never uses part of a passage whose other questions do not match", () => {
    expect(
      solve(
        problem({
          demands: [demand(2)],
          singles: singles("q", 1, [0]),
          passages: [passage("p", [[0], []])],
        }),
      ),
    ).toEqual({
      state: "INFEASIBLE",
      shortages: [
        { reason: "SUPPLY", demands: [0], requested: 2, available: 1, inPassages: 0, blocked: 1 },
      ],
    });
  });

  it("combines whole passages to reach a number, or proves that they cannot", () => {
    const threes = Array.from({ length: 60 }, (_, i) => passage("p" + i, [[0], [0], [0]]));
    const ten = problem({ demands: [demand(10)], passages: threes });
    expect(solve(ten)).toMatchObject({
      state: "INFEASIBLE",
      shortages: [{ reason: "PASSAGES", requested: 10, available: 180, inPassages: 180 }],
    });
    expect(
      items({ ...ten, passages: [...threes, passage("four", [[0], [0], [0], [0]])] }),
    ).toHaveLength(10);
    expect(items({ ...ten, singles: singles("q", 1, [0]) })).toHaveLength(10);
  });

  it("does not combine two versions of one passage", () => {
    const versions = [passage("v1", [[0], [0]], "family"), passage("v2", [[0], [0]], "family")];
    expect(solve(problem({ demands: [demand(4)], passages: versions })).state).toBe("INFEASIBLE");
    expect(items(problem({ demands: [demand(2)], passages: versions }))).toHaveLength(2);
  });

  it("asks for the rest when passages were cut off, and never calls that proof", () => {
    const p = problem({
      demands: [demand(4)],
      passages: [passage("p", [[0], [0], [0]])],
      partial: new Set([0]),
    });
    expect(solve(p)).toEqual({ state: "PARTIAL" });
    expect(solve({ ...p, last: true })).toMatchObject({
      state: "EXHAUSTED",
      shortages: [{ reason: "LIMIT", requested: 4 }],
    });
    // Another rule's proven shortage does not depend on them.
    expect(solve({ ...p, demands: [demand(4), demand(1, 1)] })).toEqual({ state: "PARTIAL" });
  });

  it("reports a spent search budget as such", () => {
    const passages = Array.from({ length: 12 }, (_, i) =>
      passage(
        "p" + i,
        Array.from({ length: 6 + 2 * i }, () => [0]),
      ),
    );
    expect(solve(problem({ demands: [demand(99)], passages, budget: 5 }))).toMatchObject({
      state: "EXHAUSTED",
      shortages: [{ reason: "LIMIT" }],
    });
  });

  it("repeats an avoided question only when nothing else fits, and says so", () => {
    const p = problem({
      demands: [demand(3)],
      singles: singles("q", 5, [0]),
      avoid: new Set(["q0", "q1"]),
    });
    expect(items(p).toSorted()).toEqual(["q2", "q3", "q4"]);
    expect(solve({ ...p, demands: [demand(4)] })).toMatchObject({ state: "SELECTED", repeated: 1 });
  });

  it("is about as likely to choose any question", () => {
    const seen = new Map<string, number>();
    const p = problem({ demands: [demand(5)], singles: singles("q", 20, [0]) });
    for (let s = 0; s < 2000; s++)
      for (const id of items({ ...p, seed: "s" + s })) seen.set(id, (seen.get(id) ?? 0) + 1);
    // Expected 500 each; six standard deviations is about 116.
    expect(seen.size).toBe(20);
    for (const n of seen.values()) expect(Math.abs(n - 500)).toBeLessThan(116);
  });

  it("agrees with an exhaustive search on small problems", () => {
    let state = 7;
    const random = (n: number) => {
      state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
      return (state >> 8) % n;
    };
    const outcomes = new Map<string, number>();
    for (let round = 0; round < 3000; round++) {
      const demands = Array.from({ length: 1 + random(3) }, (_, i) =>
        demand(1 + random(4), random(2), i),
      );
      const some = () => demands.map((_, d) => d).filter(() => random(2));
      const p = problem({
        demands,
        singles: Array.from({ length: random(5) }, (_, i) => ({
          itemId: "q" + i,
          revisionId: "r" + i,
          demands: some(),
        })),
        passages: Array.from({ length: random(5) }, (_, i) =>
          passage("p" + i, Array.from({ length: 1 + random(3) }, some), random(6) ? "p" + i : "f"),
        ),
        seed: "s" + round,
        budget: 100_000,
      });
      const result = solve(p);
      outcomes.set(result.state, (outcomes.get(result.state) ?? 0) + 1);
      expect(result.state === "SELECTED").toBe(possible(p));
      if (result.state !== "SELECTED") continue;
      expect(new Set(result.picks.map((x) => x.itemId)).size).toBe(result.picks.length);
      const eligible = new Map(
        [...p.singles, ...p.passages.flatMap((x) => x.members)].map((x) => [x.itemId, x.demands]),
      );
      for (const x of result.picks) expect(eligible.get(x.itemId)).toContain(x.demand);
      expect(demands.map((_, d) => result.picks.filter((x) => x.demand === d).length)).toEqual(
        demands.map((d) => d.count),
      );
    }
    expect(outcomes.get("SELECTED")).toBeGreaterThan(300);
    expect(outcomes.get("INFEASIBLE")).toBeGreaterThan(300);
    expect(outcomes.size).toBe(2);
  });

  it("fills sections from passages alone, by difficulty, within the budget", () => {
    // Sizes 2 to 5, one difficulty each, any of four sections: 5 easy, 5 medium, 5 hard.
    const demands = Array.from({ length: 12 }, (_, i) => ({
      section: Math.floor(i / 3),
      rule: 0,
      count: 5,
    }));
    const result = solve(
      problem({
        demands,
        passages: Array.from({ length: 2000 }, (_, i) =>
          passage(
            "p" + i,
            Array.from({ length: 2 + (i % 4) }, () => [0, 3, 6, 9].map((d) => d + (i % 3))),
          ),
        ),
      }),
    );
    expect(result).toMatchObject({ state: "SELECTED" });
  });

  it("finds what a small bank can only just give, and proves what it cannot", () => {
    // 120 passages of 2 to 5 for 30 requirements of six: 4 + 2 or 3 + 3, never a five.
    const demands = Array.from({ length: 30 }, (_, i) => ({
      section: Math.floor(i / 3),
      rule: 0,
      count: 6,
    }));
    const some = (sizes: number[]) =>
      Array.from({ length: 120 }, (_, i) =>
        passage(
          "p" + i,
          Array.from({ length: sizes[i % sizes.length] }, () =>
            demands.flatMap((_d, d) => (d % 3 === i % 3 ? [d] : [])),
          ),
        ),
      );
    expect(solve(problem({ demands, passages: some([2, 3, 4, 5]) })).state).toBe("SELECTED");
    expect(solve(problem({ demands, passages: some([4, 5]) }))).toMatchObject({
      state: "INFEASIBLE",
      shortages: [{ reason: "PASSAGES" }],
    });
  });

  it("tells a passage longer than the places from one that does not match", () => {
    const shortage = (p: Partial<Problem>, n = 1) => {
      const result = solve(problem({ demands: [demand(n)], ...p }));
      if (result.state !== "INFEASIBLE") throw new Error(JSON.stringify(result));
      return result.shortages;
    };
    expect(shortage({ passages: [passage("pair", [[0], [0]])] })).toEqual([
      { reason: "PASSAGES", demands: [0], requested: 1, available: 2, inPassages: 2, blocked: 0 },
    ]);
    expect(shortage({ passages: [passage("half", [[0], []])] })).toEqual([
      { reason: "SUPPLY", demands: [0], requested: 1, available: 0, inPassages: 0, blocked: 1 },
    ]);
    // Even split up, the longer passage would not be enough.
    expect(
      shortage({
        passages: [passage("long", [[0], [0], [0]])],
        demands: [demand(2), demand(2, 1)],
      }),
    ).toMatchObject([
      { reason: "PASSAGES", demands: [0], available: 3 },
      { reason: "SUPPLY", demands: [1], available: 0, blocked: 0 },
    ]);
  });

  it("stops at the budget and says so", () => {
    const passages = Array.from({ length: 200 }, (_, i) =>
      passage(
        "p" + i,
        Array.from({ length: 4 + 2 * (i % 5) }, () => [0]),
      ),
    );
    expect(solve(problem({ demands: [demand(299)], passages, budget: 50 }))).toMatchObject({
      state: "EXHAUSTED",
      shortages: [{ reason: "LIMIT", requested: 299 }],
    });
  });

  describe("with questions already in the paper", () => {
    it("adds only what is missing, and never moves a kept question out", () => {
      const picks = items(
        problem({
          demands: [demand(5)],
          kept: [kept("mine", [0]), kept("also", [0])],
          singles: singles("q", 20, [0]),
        }),
      );
      expect(picks).toHaveLength(3);
      expect(picks).not.toContain("mine");
    });

    it("lets a kept question fill whichever place the bank cannot", () => {
      // The kept question fits both rules. Only rule 0 can be filled from the bank.
      for (let s = 0; s < 20; s++)
        expect(
          items(
            problem({
              demands: [demand(1), demand(1, 0, 1)],
              kept: [kept("mine", [0, 1])],
              singles: singles("q", 3, [0]),
              seed: "k" + s,
            }),
          ),
        ).toHaveLength(1);
    });

    it("does the same where whole passages are needed to finish", () => {
      const picks = items(
        problem({
          demands: [demand(5), demand(1, 0, 1)],
          kept: [kept("mine", [0, 1])],
          passages: [passage("long", [[0], [0], [0]]), passage("pair", [[0], [0]])],
        }),
      );
      expect(picks).toHaveLength(5);
    });

    it("ignores kept questions beyond the numbers or outside the rules", () => {
      const p = problem({
        demands: [demand(2)],
        kept: [kept("a", [0]), kept("b", []), kept("c", [0]), kept("d", [0])],
        singles: singles("q", 5, [0]),
      });
      expect(solve(p)).toMatchObject({ state: "SELECTED", picks: [] });
    });

    it("counts kept questions as available when it explains a shortage", () => {
      expect(
        solve(
          problem({
            demands: [demand(5)],
            kept: [kept("a", [0]), kept("b", [0])],
            singles: singles("q", 1, [0]),
          }),
        ),
      ).toMatchObject({
        state: "INFEASIBLE",
        shortages: [{ reason: "SUPPLY", requested: 5, available: 3 }],
      });
    });

    it("agrees with trying every assignment on small random problems", () => {
      let state = 11;
      const pick = (n: number) => (state = (state * 48271) % 2147483647) % n;
      const some = (n: number) => Array.from({ length: n }, (_, i) => i).filter(() => pick(2));
      const seen = { SELECTED: 0, INFEASIBLE: 0 };
      for (let i = 0; i < 1500; i++) {
        const demands = Array.from({ length: 1 + pick(3) }, (_, d) =>
          demand(1 + pick(3), pick(2), d),
        );
        const p = problem({
          demands,
          // A question in the paper can only fill places of its own section.
          kept: Array.from({ length: pick(4) }, (_, k) => {
            const own = pick(2);
            return kept(
              "k" + k,
              some(demands.length).filter((d) => demands[d].section === own),
            );
          }),
          singles: Array.from({ length: pick(4) }, (_, q) => ({
            ...kept("q" + q, some(demands.length)),
          })),
          passages: Array.from({ length: pick(4) }, (_, g) =>
            passage(
              "g" + g,
              Array.from({ length: 1 + pick(3) }, () => some(demands.length)),
            ),
          ),
          seed: "r" + i,
        });
        const result = solve(p);
        const fixed = [
          ...settled(
            demands.map((d) => d.count),
            p.kept ?? [],
          ).keys(),
        ];
        expect(result.state, JSON.stringify(p)).toBe(
          possible(
            p,
            fixed.map((e) => e.demands),
          )
            ? "SELECTED"
            : "INFEASIBLE",
        );
        if (result.state === "SELECTED") {
          const wanted = demands.reduce((n, d) => n + d.count, 0);
          expect(result.picks).toHaveLength(wanted - fixed.length);
        }
        if (result.state === "SELECTED" || result.state === "INFEASIBLE") seen[result.state]++;
      }
      expect(seen.SELECTED).toBeGreaterThan(100);
      expect(seen.INFEASIBLE).toBeGreaterThan(100);
    });
  });
});

/** Tries every way to assign questions, unit by unit. */
function possible(
  { demands, singles: alone, passages }: Problem,
  required: readonly (readonly number[])[] = [],
): boolean {
  const left = demands.map((d) => d.count);
  const units = [
    ...required.map((d) => ({ family: null as string | null, members: [d] })),
    ...alone.map((s) => ({ family: null as string | null, members: [s.demands] })),
    ...passages.map((p) => ({ family: p.familyId, members: p.members.map((m) => m.demands) })),
  ];
  const families = new Set<string>();
  const next = (u: number): boolean => {
    if (u >= required.length && left.every((n) => !n)) return true;
    if (u === units.length) return false;
    if (u >= required.length && next(u + 1)) return true;
    const { family, members } = units[u];
    if (family && families.has(family)) return false;
    if (family) families.add(family);
    const place = (m: number, section: number | null): boolean => {
      if (m === members.length) return next(u + 1);
      for (const d of members[m]) {
        if (!left[d] || (section !== null && demands[d].section !== section)) continue;
        left[d]--;
        const ok = place(m + 1, demands[d].section);
        left[d]++;
        if (ok) return true;
      }
      return false;
    };
    const ok = place(0, null);
    if (family) families.delete(family);
    return ok;
  };
  return next(0);
}
