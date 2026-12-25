import { describe, expect, it } from "vitest";
import { planSets, setsOf, setsProblem } from "./paper-sets.js";

const alone = (n: number) => Array.from<null>({ length: n }).fill(null);
const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const orders = (sections: (string | null)[][], count: number, seed = "seed") =>
  planSets(sections, count, seed).map((s) => s.order);
const texts = (list: number[][]) => list.map((o) => o.join());

describe("sets of a paper", () => {
  it("prints one set in the paper's own order unless more are asked for", () => {
    expect(planSets([alone(3), alone(2)], 1, "seed")).toEqual([
      { label: "A", order: [1, 2, 3, 4, 5] },
    ]);
    expect(planSets([], 1, "seed")).toEqual([{ label: "A", order: [] }]);
  });

  it.each([2, 3, 4])("makes %i different sets of the same questions", (count) => {
    const sets = planSets([alone(10), alone(5)], count, "seed");
    expect(sets.map((s) => s.label)).toEqual(["A", "B", "C", "D"].slice(0, count));
    expect(sets[0].order).toEqual(upTo(15));
    expect(new Set(texts(sets.map((s) => s.order))).size).toBe(count);
    for (const { order } of sets) {
      // Sections stay where they are and keep their questions.
      expect(order.slice(0, 10).toSorted((a, b) => a - b)).toEqual(upTo(10));
      expect(order.slice(10).toSorted((a, b) => a - b)).toEqual([11, 12, 13, 14, 15]);
    }
  });

  it("moves a shared passage as a whole and in its own order", () => {
    const section = [null, "p", "p", "p", null, "q", "q", null];
    for (let i = 0; i < 200; i++)
      for (const order of orders([section], 4, `seed ${i}`)) {
        const at = order.indexOf(2);
        expect(order.slice(at, at + 3)).toEqual([2, 3, 4]);
        expect(order[order.indexOf(6) + 1]).toBe(7);
      }
  });

  it("keeps apart passages that follow one another", () => {
    // Two groups can only swap: exactly two orders exist.
    expect(orders([["p", "p", "q", "q"]], 4)).toEqual([
      [1, 2, 3, 4],
      [3, 4, 1, 2],
    ]);
  });

  it("gives the same orders for the same seed, and others for another", () => {
    const sections = [alone(20), alone(20)];
    expect(orders(sections, 4)).toEqual(orders(sections, 4));
    expect(orders(sections, 4, "another")).not.toEqual(orders(sections, 4));
    // What changes in one place never changes the order of set A.
    expect(orders(sections, 4, "another")[0]).toEqual(upTo(40));
  });

  it("finds every order there is, for papers that barely have enough", () => {
    for (let i = 0; i < 100; i++) {
      // Two sections of two: four orders, all of them needed.
      const four = orders([alone(2), alone(2)], 4, `seed ${i}`);
      expect(new Set(texts(four)).size).toBe(4);
      // One section of three has six; any four may be chosen, never twice the same.
      expect(new Set(texts(orders([alone(3)], 4, `seed ${i}`))).size).toBe(4);
    }
  });

  it("prefers orders with other numbers, each of those about equally often", () => {
    const seen = new Map<string, number>();
    for (let i = 0; i < 5000; i++) {
      const [, b] = texts(orders([alone(3)], 2, `seed ${i}`));
      seen.set(b, (seen.get(b) ?? 0) + 1);
    }
    // Of the five other orders, these two give every question another number.
    expect([...seen.keys()].toSorted()).toEqual(["2,3,1", "3,1,2"]);
    for (const n of seen.values()) expect(Math.abs(n - 2500)).toBeLessThan(250);
    // Any order of a longer section can still be reached.
    const longer = Array.from({ length: 5000 }, (_, i) => orders([alone(4)], 2, `seed ${i}`)[1]);
    expect(new Set(texts(longer)).size).toBe(9); // all that leave no question in its place
  });

  it("varies the sets as far as it can, and refuses none for having numbers in common", () => {
    const common = (sections: null[][]) => {
      let pairs = 0;
      let shared = 0;
      for (let i = 0; i < 50; i++) {
        const sets = orders(sections, 4, `seed ${i}`);
        for (const [s, a] of sets.entries())
          for (const b of sets.slice(s + 1)) {
            pairs++;
            shared += a.filter((n, at) => n === b[at]).length;
          }
      }
      return shared / pairs;
    };
    // An ordinary shuffle leaves about one question of each section in its place.
    expect(common([alone(100)])).toBeLessThan(0.3);
    expect(common([alone(30), alone(30), alone(30)])).toBeLessThan(1.5);
    // Two sections of two have four orders. All are used, though numbers repeat.
    expect(orders([alone(2), alone(2)], 4)).toHaveLength(4);
  });

  it.each([
    { sections: [], possible: 1 },
    { sections: [[null]], possible: 1 },
    { sections: [[null], [null], [null]], possible: 1 },
    { sections: [["p", "p", "p"]], possible: 1 },
    { sections: [alone(2)], possible: 2 },
    { sections: [["p", "p", null]], possible: 2 },
    { sections: [alone(2), alone(2)], possible: 4 },
    { sections: [alone(3)], possible: 4 },
  ])("offers $possible of 4 sets for $sections", ({ sections, possible }) => {
    expect(orders(sections, 4)).toHaveLength(possible);
    expect(setsProblem(possible, 4)).toHaveLength(possible === 4 ? 0 : 1);
  });

  it("explains what is possible instead", () => {
    expect(setsProblem(4, 4)).toEqual([]);
    expect(setsProblem(1, 2)[0]).toMatch(/only one set/);
    expect(setsProblem(2, 4)[0]).toMatch(/at most 2 different sets, not 4\. Choose 2 sets/);
  });

  it("handles the largest paper", () => {
    const [a, b, c, d] = orders([alone(300)], 4);
    expect(a).toEqual(upTo(300));
    for (const order of [b, c, d]) expect(order.toSorted((x, y) => x - y)).toEqual(a);
    // A thorough shuffle: hardly any question keeps its number.
    for (const order of [b, c, d])
      expect(order.filter((n, i) => n === i + 1).length).toBeLessThan(15);
  });

  it("reads a paper finalized before there were sets as set A", () => {
    expect(setsOf({ presented: 3 })).toEqual([{ label: "A", order: [1, 2, 3] }]);
    const sets = [{ label: "A", order: [1] }];
    expect(setsOf({ presented: 1, sets })).toBe(sets);
  });
});
