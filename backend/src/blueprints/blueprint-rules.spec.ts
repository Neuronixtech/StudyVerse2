import { describe, expect, it } from "vitest";
import { normalRule } from "../papers/paper-pool.js";
import {
  changesFrom,
  digestOf,
  limitProblem,
  publicationIssues,
  summary,
  type Config,
  type Filled,
  type Places,
  type SectionConfig,
} from "./blueprint-rules.js";

// Illustrative numbers only: not the pattern of any real examination.
const section = (more: Partial<SectionConfig> = {}): SectionConfig => ({
  title: "Part A",
  instructions: "Answer all.",
  offeringId: null,
  format: null,
  marks: 100,
  negative: 0,
  answerCount: null,
  rules: [normalRule({ count: 10 })],
  ...more,
});
const config = (more: Partial<Config> = {}): Config => ({
  subjects: ["bio"],
  minutes: 60,
  instructions: "Read each question.",
  maximum: 1900,
  sections: [
    section(),
    section({
      title: "Part B",
      marks: 300,
      answerCount: 3,
      rules: [normalRule({ count: 5, difficulty: { EASY: 2, MEDIUM: 2, HARD: 1 } })],
    }),
  ],
  ...more,
});
const asking = (count: number) => section({ rules: [normalRule({ count })] });
const digest = (more: Partial<Config>) => digestOf({ ...config(more), versionId: "v1" });
const places: Places = {
  chapters: new Map([
    ["cells", { name: "Cells", offeringId: "bio" }],
    ["waves", { name: "Waves", offeringId: "phy" }],
  ]),
  topics: new Map([["mitosis", { name: "Mitosis", chapterId: "cells", offeringId: "bio" }]]),
};
const issues = (more: Partial<Config> = {}, source = "Verified against the board circular") =>
  publicationIssues({ ...config(more), source }, places).map((i) => `${i.field}: ${i.message}`);

describe("blueprint totals", () => {
  it("counts optional questions as presented but not as marks", () => {
    expect(summary(config())).toEqual({ presented: 15, toAnswer: 13, total: 1900 });
    expect(summary({ sections: [section({ answerCount: 10 })] })).toEqual({
      presented: 10,
      toAnswer: 10,
      total: 1000,
    });
  });
  it("refuses more than a paper can hold, even in a draft", () => {
    expect(limitProblem({ sections: [asking(150), asking(150)] })).toBeNull();
    expect(limitProblem({ sections: [asking(150), asking(151)] })).toContain("301 questions");
    const rules = Array.from({ length: 20 }, () => normalRule({ count: 1 }));
    expect(
      limitProblem({ sections: Array.from({ length: 4 }, () => section({ rules })) }),
    ).toContain("at most 60");
  });
});

describe("blueprint publication", () => {
  it("accepts a complete blueprint", () => {
    expect(issues()).toEqual([]);
  });
  it("names everything that is missing", () => {
    expect(issues({ minutes: null, maximum: null, sections: [] }, " ")).toEqual([
      "source: Record where this pattern comes from and who verified it.",
      "minutes: Enter the duration.",
      "sections: Add a section.",
      "maximum: Enter the maximum marks.",
    ]);
    expect(issues({ sections: [section({ title: " ", rules: [] })], maximum: 500 })).toEqual([
      "sections.0.title: Name section 1.",
      "sections.0.rules: Section 1: add a rule that says how many questions it has.",
      "maximum: The sections add up to 0 marks, but the maximum is 5.",
    ]);
  });
  it("finds rules that no question could ever meet", () => {
    const rule = normalRule({
      count: 1,
      offeringId: "phy",
      chapterIds: ["cells"],
      formats: ["MATCH"],
    });
    expect(
      issues({
        maximum: 100,
        sections: [section({ offeringId: "bio", format: "MCQ_SINGLE", rules: [rule] })],
      }),
    ).toEqual([
      "sections.0.rules.0: Part A, rule 1: its subject differs from the section's.",
      "sections.0.rules.0: Part A, rule 1: its question types leave out the section's type.",
      "sections.0.rules.0: Part A, rule 1: the chapter “Cells” belongs to another subject.",
    ]);
    const outside = normalRule({ count: 1, chapterIds: ["waves"], topicIds: ["mitosis"] });
    expect(issues({ maximum: 100, sections: [section({ rules: [outside] })] })).toEqual([
      "sections.0.rules.0: Part A, rule 1: the chapter “Waves” belongs to another subject.",
      "sections.0.rules.0: Part A, rule 1: the topic “Mitosis” is not in the chosen chapters.",
    ]);
  });
  it("refuses more questions to answer than there are, and a section outside the subjects", () => {
    expect(
      issues({ maximum: 1000, sections: [section({ answerCount: 11, offeringId: "phy" })] }),
    ).toEqual([
      "sections.0.answerCount: Part A: 11 questions to answer is more than the 10 it has.",
      "sections.0.offeringId: Part A: its subject is not one of the blueprint's subjects.",
    ]);
  });
  it("identifies content, whatever order its subjects were chosen in", () => {
    expect(digest({ subjects: ["a", "b"] })).toBe(digest({ subjects: ["b", "a"] }));
    expect(digest({ minutes: 61 })).not.toBe(digest({}));
  });
});

describe("Customized", () => {
  const none: Filled = { marks: [], questions: 0, extra: 0 };
  const changes = (more: Partial<Config> = {}, filled = [none, none]) =>
    changesFrom(config(), config(more), filled);
  const [a, b] = config().sections;
  const withA = (more: Partial<SectionConfig>) => changes({ sections: [{ ...a, ...more }, b] });

  it("is not claimed for an untouched or unfinished paper", () => {
    expect(changes()).toEqual([]);
    expect(
      changes({}, [
        { ...none, questions: 4 },
        { ...none, questions: 5 },
      ]),
    ).toEqual([]);
    // The same marks written on a question, and answering all of them said explicitly.
    expect(changes({}, [{ marks: [100], questions: 10, extra: 0 }, none])).toEqual([]);
    expect(withA({ answerCount: 10 })).toEqual([]);
    expect(withA({ instructions: " Answer all.\r\n" })).toEqual([]);
  });
  it("names each kind of change", () => {
    expect(changes({ subjects: [] })).toEqual(["SUBJECTS"]);
    expect(changes({ minutes: 90 })).toEqual(["DURATION"]);
    expect(changes({ instructions: "Other" })).toEqual(["INSTRUCTIONS"]);
    // It follows from the sections, which are compared one by one.
    expect(changes({ maximum: 2000 })).toEqual([]);
    expect(changes({ sections: [a] }, [none])).toEqual(["SECTIONS"]);
    expect(changes({ sections: [b, a] })).toContain("SECTIONS");
    expect(withA({ title: "Part One" })).toEqual(["SECTIONS"]);
    expect(withA({ format: "MCQ_SINGLE" })).toEqual(["SECTIONS"]);
    expect(withA({ instructions: "" })).toEqual(["INSTRUCTIONS"]);
    expect(withA({ negative: 25 })).toEqual(["MARKS"]);
    expect(withA({ answerCount: 8 })).toEqual(["OPTIONAL"]);
    expect(withA({ rules: [normalRule({ count: 12 })] })).toEqual(["QUANTITIES"]);
    expect(
      withA({ rules: [normalRule({ count: 10, difficulty: { EASY: 10, MEDIUM: 0, HARD: 0 } })] }),
    ).toEqual(["DIFFICULTY"]);
    expect(withA({ rules: [normalRule({ count: 10, language: "kn" })] })).toEqual(["RULES"]);
    expect(withA({ rules: [normalRule({ count: 4 }), normalRule({ count: 6 })] })).toEqual([
      "RULES",
    ]);
  });
  it("counts questions the rules do not account for", () => {
    expect(changes({}, [{ marks: [200], questions: 10, extra: 0 }, none])).toEqual(["MARKS"]);
    expect(changes({}, [{ marks: [], questions: 11, extra: 1 }, none])).toEqual(["QUANTITIES"]);
    expect(changes({}, [{ marks: [], questions: 10, extra: 1 }, none])).toEqual(["QUESTIONS"]);
  });
});
