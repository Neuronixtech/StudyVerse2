import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ContentDoc, PassageView } from "@/lib/question-bank-client";
import { AS_DRAFT } from "@/test/paper";
import { hiddenLanguageIssues, languageIssues, unprintable } from "./paper-language";
import { newDraft, newSection, summary, type Saved, type Selection } from "./paper-model";

const HINDI = "हिन्दी";
const doc = (text: string): ContentDoc => ({ v: 1, blocks: [{ kind: "paragraph", children: [{ kind: "text", text }] }] });
const question = (id: string, text = "Why?", more: Partial<Selection> = {}): Selection => ({
  revisionId: "r" + id,
  itemId: id,
  offeringId: "o",
  format: "DESCRIPTIVE",
  difficulty: null,
  passageId: null,
  excerpt: "",
  marks: null,
  generationId: null,
  content: { format: "DESCRIPTIVE", structures: [], difficulty: null, language: "hi", body: doc(text), options: [], left: [], right: [], passage: null, passageOrder: null },
  ...more,
});
const passage: PassageView = { id: "p", familyId: "p", number: 1, title: "Passage", language: "hi", body: doc(HINDI) };
const where = (texts: string[]) => texts.map((t) => /printed, in (.*?)\. Papers/.exec(t)?.[1]);

describe("What papers can be printed with", () => {
  it.each(["Résumé – “quoted” … ₹ 500", "α Δ Ω µ λ π ≤ ≠ ∝ ∞ ∇ ∑ ∫ √ ∈ ∴", "6.022 × 10²³ mol⁻¹, 25 ℃, 90° 30′", "2H₂ + O₂ → 2H₂O, N₂ ⇌ NH₃, SO₄²⁻", "𝑥 𝛼 ℝ ℏ ℵ \\ce{H2O}"])("accepts %s", (text) => {
    expect(unprintable(text)).toBe(false);
  });
  it.each([HINDI, "ಕನ್ನಡ", "१२३", "A full stop ।", "Ж", "Well done 👍", "Correct ✅", "A symbol font \uf0b7"])("refuses %s", (text) => {
    expect(unprintable({ blocks: [{ text }] })).toBe(true);
    expect(unprintable({ alt: text })).toBe(false);
  });
});

it("refuses a formula that writes a character by its number, which only the text of a formula can do", () => {
  expect(unprintable({ latex: '\\char"0939' })).toBe(true);
  expect(unprintable({ latex: "a \\\\char" })).toBe(false);
  expect(unprintable({ text: '\\char"0939' })).toBe(false);
});

it("is the rule that the server applies", () => {
  const list = (path: string) => /PRINTABLE = `([^`]+)`/.exec(readFileSync(path, "utf8"))![1].trim();
  expect(list("src/features/papers/printable.ts")).toBe(list("../backend/src/papers/printable.ts"));
  const byNumber = (path: string) => /BY_NUMBER = (.+);/.exec(readFileSync(path, "utf8"))![1];
  expect(byNumber("src/features/papers/printable.ts")).toBe(byNumber("../backend/src/papers/printable.ts"));
});

describe("What the author must correct", () => {
  const draft = { ...newDraft(), title: "Unit test" };
  it("accepts English text filed under another language", () => {
    expect(languageIssues({ ...draft, sections: [{ ...newSection(1), questions: [question("a")] }] })).toEqual([]);
  });
  it("names each place, leads to its section, and does not stop a save", () => {
    const paper = {
      ...draft,
      subtitle: HINDI,
      instructions: HINDI,
      sections: [
        { ...newSection(1), questions: [question("a"), question("b", HINDI)] },
        // One chosen a moment ago, of which only the excerpt is known, and one in a passage kept beside the paper.
        { ...newSection(2), instructions: HINDI, questions: [question("c", "", { content: undefined, excerpt: HINDI }), question("d", "Why?", { passageId: "p" })] },
      ],
      passages: { p: passage },
    };
    const issues = summary(paper).problems;
    expect(where(issues.map((i) => i.text))).toEqual(["the subtitle and the general instructions", "question 2", "the instructions of section 2", "question 3", "the passage of question 4"]);
    expect(issues.map((i) => i.section)).toEqual([undefined, 0, 1, 1, 1]);
    expect(issues.some((i) => i.blocking)).toBe(false);
  });
  it("adds names kept elsewhere and the numbers that only the server can know", () => {
    const paper = {
      ...draft,
      ...AS_DRAFT,
      institutionName: HINDI,
      unprintableQuestions: [2, 5],
      sections: [{ ...newSection(1), questions: [question("a")] }],
      version: { offerings: [{ id: "o", label: HINDI }, { id: "unused", label: HINDI }] },
    } as unknown as Saved;
    expect(where(hiddenLanguageIssues(paper))).toEqual(["the institution's name", "the name of a subject", "the answer or solution of questions 2 and 5"]);
    expect(hiddenLanguageIssues({ ...paper, institutionName: "School", unprintableQuestions: [], version: { ...paper.version, offerings: [{ id: "o", label: "Physics" }, { id: "unused", label: HINDI }] } })).toEqual([]);
  });
});
