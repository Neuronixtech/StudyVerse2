import { describe, expect, it } from "vitest";
import { languageProblems, unprintable } from "./paper-language.js";
import type { StoredSnapshot } from "./paper-snapshot.js";

const doc = (text: string) => ({
  v: 1,
  blocks: [{ kind: "paragraph", children: [{ kind: "text", text }] }],
});
const HINDI = "\u0939\u093f\u0928\u094d\u0926\u0940";
const question = (id: string, more: object = {}, passageId: string | null = null) => ({
  revisionId: id,
  passageId,
  content: { language: "en", body: doc("Why?"), options: [], left: [], right: [], ...more },
});
const paper = (more: object = {}, questions: object[] = [question("q1")]) =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  ({
    institutionName: "School",
    title: "Unit test",
    subtitle: "",
    instructions: "",
    footer: null,
    version: { offerings: [{ label: "Physics" }] },
    sections: [{ title: "Part A", instructions: "", questions }],
    passages: { p: { title: "Passage", body: doc("Words") } },
    ...more,
  }) as unknown as StoredSnapshot;
const none = new Set<string>();
const places = (p: StoredSnapshot, secrets: ReadonlySet<string> = none) =>
  languageProblems(p, secrets).map((m) => /printed, in (.*?)\. Papers/.exec(m)?.[1]);

describe("What papers can be printed with", () => {
  it.each([
    "R\u00e9sum\u00e9, na\u00efve, \u00c5ngstr\u00f6m \u2013 \u2014 \u201cquoted\u201d \u2018x\u2019 \u2026 \u20b9 500",
    "\u03b1 \u03b2 \u03b3 \u0394 \u03a9 \u00b5 \u03bb \u03c0 \u03f5 \u2126 \u212b",
    "\u2264 \u2265 \u2260 \u2248 \u221d \u221e \u2202 \u2207 \u2211 \u222b \u221a \u2208 \u2282 \u222a \u2229 \u2200 \u2203 \u2220 \u22a5 \u2234",
    "6.022 \u00d7 10\u00b2\u00b3 mol\u207b\u00b9, 25 \u2103, 90\u00b0 30\u2032 15\u2033, \u00bd, x\u2099",
    "2H\u2082 + O\u2082 \u2192 2H\u2082O, N\u2082 \u21cc NH\u2083, SO\u2084\u00b2\u207b, \u00b2\u00b3\u2078U, \u0394H\u00b0",
    "\ud835\udc65 \ud835\udefc \u211d \u2124 \u210f \u2135 \\ce{H2O} \\frac{1}{2}",
    "x\u0304 a\u20d7 \u200b\u2060",
  ])("accepts %s", (text) => {
    expect(unprintable(text)).toBe(false);
  });
  it.each([
    HINDI,
    "\u0c95\u0ca8\u0ccd\u0ca8\u0ca1",
    "Digits \u0967\u0968\u0969",
    "A full stop \u0964",
    "\u0416",
    "\u4e2d",
    "Well done \ud83d\udc4d",
    // Of no script, but in none of the fonts: each would be an empty box.
    "Correct \u2705",
    "Next \u23ed",
    "A symbol font \uf0b7",
    "Lost text \ufffd",
  ])("refuses %s, wherever it stands", (text) => {
    expect(unprintable(text)).toBe(true);
    expect(unprintable({ a: [{ b: text }] })).toBe(true);
    expect(unprintable({ alt: text })).toBe(false);
  });
  it.each([
    ['\\char"0939', true],
    ["\\@char{2361}", true],
    ["\\text{\\char`x}", true],
    ["a \\\\ \\char65", true],
    ["\\\\\\char65", true],
    // Not that command: a line break before letters, a longer name, and the letters alone.
    ["a \\\\char", false],
    ["\\charge", false],
    ["char", false],
  ])("knows whether the formula %s writes a character by its number", (latex, expected) => {
    expect(unprintable({ kind: "math", latex })).toBe(expected);
    expect(unprintable({ kind: "text", text: latex })).toBe(false);
  });
  it("accepts what is not text", () => {
    expect(unprintable([null, undefined, 1, true, {}, []])).toBe(false);
  });
});

describe("What to correct in a paper", () => {
  it("finds nothing in an English paper, whatever language a question is filed under", () => {
    expect(languageProblems(paper({}, [question("q1", { language: "hi" })]), none)).toEqual([]);
  });
  it("names every place that is printed", () => {
    const h = doc(HINDI);
    expect(
      places(
        paper({
          institutionName: HINDI,
          title: HINDI,
          subtitle: HINDI,
          instructions: HINDI,
          footer: HINDI,
          version: { offerings: [{ label: HINDI }] },
          passages: { p: { title: "Passage", body: h }, t: { title: HINDI, body: doc("Words") } },
          sections: [
            {
              title: HINDI,
              instructions: HINDI,
              questions: [question("q1"), question("q2", { body: h })],
            },
            {
              title: "Part B",
              instructions: "",
              questions: [
                question("q3", { options: [{ id: "a", body: h }] }),
                question("q4", { left: [{ id: "a", body: h }] }),
                question("q5", { right: [{ id: "a", body: h }] }),
                question("q6", {}, "p"),
                question("q7", {}, "t"),
              ],
            },
          ],
        }),
        new Set(["q1"]),
      ),
    ).toEqual([
      "the institution's name, the title, the subtitle, the general instructions, the title of section 1, the instructions of section 1 and the line under the paper",
      "the name of a subject",
      "questions 2, 3, 4 and 5",
      "the passage of questions 6 and 7",
      "the answer or solution of question 1",
    ]);
  });
  it("names at most twenty questions", () => {
    const all = Array.from({ length: 25 }, (_, i) => question("q" + i, { body: doc(HINDI) }));
    expect(places(paper({}, all))[0]).toMatch(/^questions 1, 2, .*, 20 and more$/);
  });
  it("never repeats what is written", () => {
    const wrong = paper({ title: HINDI }, [question("q1", { body: doc(HINDI) })]);
    expect(languageProblems(wrong, new Set(["q1"])).some(unprintable)).toBe(false);
  });
});
