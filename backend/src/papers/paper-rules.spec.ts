import { describe, it, expect } from "vitest";
import type { PaperDto } from "./paper.dto.js";
import { scorePaper, type Pin } from "./paper-rules.js";
function example(counts: number[]) {
  const pins = new Map<string, Pin>();
  const draft: PaperDto = {
    title: "Midterm",
    categoryId: "c",
    versionId: "v",
    expectedEdit: 0,
    subtitle: "",
    instructions: "",
    subjects: [],
    sections: counts.map((count, s) => ({
      title: "Section " + s,
      instructions: "",
      marks: 100,
      negative: 0,
      answerCount: count,
      questions: Array.from({ length: count }, (_, n) => {
        const id = s + "-" + n;
        pins.set(id, { id, itemId: id, offeringId: "o", format: "SINGLE", passageId: null });
        return { revisionId: id, marks: null };
      }),
    })),
  };
  return { draft, pins };
}
describe("paper composition", () => {
  it("counts optional questions using exact hundredths", () => {
    const { draft, pins } = example([10, 8, 5]);
    Object.assign(draft.sections[1], { answerCount: 5, marks: 300 });
    Object.assign(draft.sections[2], { answerCount: 3, marks: 500 });
    expect(scorePaper(draft, pins)).toEqual({
      presented: 23,
      toAnswer: 18,
      total: 4000,
      issues: [],
    });
    draft.sections[1].marks = 33;
    expect(scorePaper(draft, pins).total).toBe(2665);
    draft.sections[1].questions[0].marks = 30;
    expect(() => scorePaper(draft, pins)).toThrow(/equal marks/);
  });
  it("applies the 300-question boundary across sections", () => {
    for (const n of [300, 301]) {
      const { draft, pins } = example([150, n - 150]);
      if (n === 300) expect(scorePaper(draft, pins).presented).toBe(300);
      else expect(() => scorePaper(draft, pins)).toThrow(/300/);
    }
  });
  it("rejects different revisions of the same item", () => {
    const { draft, pins } = example([1, 1]);
    pins.get("1-0")!.itemId = "0-0";
    expect(() => scorePaper(draft, pins)).toThrow(/only once/);
  });
  it("keeps each passage together and counts only its questions", () => {
    const { draft, pins } = example([3]);
    pins.get("0-0")!.passageId = "a";
    pins.get("0-2")!.passageId = "a";
    expect(() => scorePaper(draft, pins)).toThrow(/together/);
    pins.get("0-1")!.passageId = "a";
    expect(scorePaper(draft, pins).presented).toBe(3);
  });
  it("flags incomplete sections, and ignores a declared maximum", () => {
    const { draft, pins } = example([1]);
    draft.sections[0].answerCount = 2;
    draft.maximum = 300;
    expect(scorePaper(draft, pins).issues).toEqual(["Add more questions to Section 0."]);
  });
});
