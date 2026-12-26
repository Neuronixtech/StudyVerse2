import { mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { canonicalJson, hasContent, latexProblem, readContent } from "./question-content.js";
import { decodeBase64, FilesystemMediaStorage, inspectImage } from "./question-media.js";
import {
  completeness,
  digestOf,
  readDraft,
  readSecret,
  type ContentInput,
} from "./question-rules.js";
import { jsonInput } from "./question.support.js";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
const GIF = Buffer.from("R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==", "base64");
const text = (value: string, marks?: string[]) => ({
  kind: "text",
  text: value,
  ...(marks ? { marks } : {}),
});
const doc = (...blocks: unknown[]) => ({ v: 1, blocks });
const para = (...children: unknown[]) => ({ kind: "paragraph", children });
const fields = (result: { errors: { field: string }[] }) => result.errors.map((e) => e.field);
const ID = ["0b8c4d1e-6a51-4f0e-9a43-6c7d1f2e3a41", "1c9d5e2f-7b62-4a1f-8b54-7d8e2a3f4b52"];

describe("question content documents", () => {
  it("accepts structured text, mathematics, chemistry, lists, tables and images", () => {
    const read = readContent(
      doc(
        para(
          text("Find "),
          { kind: "math", latex: "\\sqrt[3]{x^2} + \\frac{a}{b}" },
          text("2", ["sup"]),
        ),
        { kind: "math", latex: "\\ce{CH4 + 2O2 -> CO2 + 2H2O}" },
        { kind: "math", latex: "6.022\\times10^{23}\\,\\text{mol}^{-1} \\alpha\\beta\\Omega" },
        { kind: "list", ordered: true, items: [[text("one")], [text("two")]] },
        { kind: "table", header: true, rows: [[[text("x")], [text("y")]]] },
        { kind: "image", assetId: ID[0]?.toUpperCase(), alt: "A cell", size: "medium" },
      ),
      "body",
    );
    expect(read.errors).toEqual([]);
    expect(read.facts?.hasMath).toBe(true);
    // Asset ids are normalised to lower case.
    expect(read.facts?.assets).toEqual([ID[0]]);
    expect(read.facts?.text).toBe("Find 2 one two x y A cell");
    expect(read.facts && hasContent(read.facts)).toBe(true);
  });

  it("keeps Hindi and Kannada, including zero-width joiners, and stores NFC", () => {
    const read = readContent(doc(para(text("क्\u200dष ಕನ್ನಡ Cafe\u0301"))), "body");
    expect(read.errors).toEqual([]);
    expect(JSON.stringify(read.facts?.doc)).toContain("क्\u200dष ಕನ್ನಡ Café");
  });

  it("refuses HTML, unknown keys, unsafe characters and inline binaries", () => {
    const cases: unknown[] = [
      doc({ kind: "html", html: "<img src=x onerror=alert(1)>" }),
      doc(para({ kind: "text", text: "x", style: "color:red" })),
      doc(para(text("right-to-left \u202e override"))),
      doc(para(text("escape \u001b[31m"))),
      doc({ kind: "image", assetId: "data:image/png;base64,AAAA", alt: "x" }),
      doc({ kind: "image", assetId: ID[0], alt: "" }),
      doc(para(text("x", ["sup", "sub"]))),
      doc(para(text("x", ["blink"]))),
      { v: 2, blocks: [] },
      { v: 1, blocks: [], extra: true },
      "<p>plain HTML</p>",
      doc(para({ kind: "blank", id: "b1" })),
    ];
    for (const value of cases)
      expect(readContent(value, "body").errors.length, JSON.stringify(value)).toBeGreaterThan(0);
    expect(
      readContent(doc(para({ kind: "blank", id: "b1" })), "body", { blanks: true }).errors,
    ).toEqual([]);
  });

  it("refuses LaTeX that links, loads, defines macros or does not parse", () => {
    for (const latex of [
      "\\href{javascript:alert(1)}{x}",
      "\\url{https://example.test}",
      "\\includegraphics{x.png}",
      "\\htmlClass{x}{y}",
      "\\def\\x{1}",
      "\\newcommand{\\x}{1}",
      "\\frac{1}{",
      "",
      "x".repeat(1001),
    ])
      expect(latexProblem(latex), latex).toBeDefined();
    for (const latex of [
      "\\int_0^1 x\\,dx",
      "\\vec{F}=m\\vec{a}",
      "\\ce{H2SO4}",
      "\\overline{AB}",
      "\\pi r^2",
    ])
      expect(latexProblem(latex), latex).toBeUndefined();
  });

  it("bounds the size of a document", () => {
    const many = doc(...Array.from({ length: 61 }, () => para(text("x"))));
    expect(fields(readContent(many, "body"))).toContain("body.blocks");
    const long = doc(...Array.from({ length: 5 }, () => para(text("x".repeat(4500)))));
    expect(fields(readContent(long, "body"))).toContain("body");
  });

  it("serialises canonically, independent of key order", () => {
    expect(canonicalJson({ b: 1, a: [{ d: 2, c: 3 }] })).toBe(
      canonicalJson({ a: [{ c: 3, d: 2 }], b: 1 }),
    );
  });
});

const mcq = (overrides: Partial<ContentInput> = {}): ContentInput => ({
  format: "SINGLE",
  difficulty: "EASY",
  body: doc(para(text("Which is a prime?"))),
  options: [
    { id: ID[0], body: doc(para(text("7"))) },
    { id: ID[1], body: doc(para(text("8"))) },
  ],
  ...overrides,
});

describe("question rules", () => {
  it("reads a draft and an answer that refers to its options", () => {
    const { draft, errors } = readDraft(mcq());
    expect(errors).toEqual([]);
    if (!draft) throw new Error("expected a draft");
    const secret = readSecret(draft, {
      answer: { v: 1, kind: "single", optionId: ID[0] },
      solution: doc(para(text("7 has no divisors."))),
    });
    expect(secret.errors).toEqual([]);
    if (!secret.secret) throw new Error("expected a secret");
    expect(completeness(draft, secret.secret, { chapterId: "c", passage: null })).toEqual([]);
    expect(
      completeness(draft, secret.secret, { chapterId: null, passage: null }).map((e) => e.field),
    ).toEqual(["chapterId"]);
    expect(
      fields(
        readSecret(draft, { answer: { v: 1, kind: "single", optionId: "other" }, solution: null }),
      ),
    ).toContain("answer.optionId");
    expect(
      fields(
        readSecret(draft, {
          answer: { v: 1, kind: "multiple", optionIds: [ID[0]] },
          solution: null,
        }),
      ),
    ).toContain("answer");
  });

  it("gives options stable identities and refuses options where a format has none", () => {
    const generated = readDraft(
      mcq({ options: [{ body: doc(para(text("a"))) }, { body: doc(para(text("b"))) }] }),
    );
    expect(generated.draft?.options.map((o) => o.id)).toHaveLength(2);
    expect(generated.draft?.options[0]?.id).not.toBe(generated.draft?.options[1]?.id);
    expect(fields(readDraft(mcq({ format: "NUMERICAL" })))).toContain("options");
    expect(fields(readDraft(mcq({ format: "ESSAY" })))).toEqual(["format"]);
    expect(fields(readDraft(mcq({ structures: ["GRAPH", "PUZZLE"] })))).toContain("structures");
  });

  it("validates numerical, blank and match answers", () => {
    const numerical = readDraft(mcq({ format: "NUMERICAL", options: [] })).draft;
    if (!numerical) throw new Error("expected a draft");
    for (const value of ["7", "-2.5", "0.125", "1e5"])
      expect(
        readSecret(numerical, { answer: { v: 1, kind: "numerical", value }, solution: null }).errors
          .length > 0,
      ).toBe(value === "1e5");
    const blank = readDraft(
      mcq({
        format: "BLANK",
        options: [],
        body: doc(para(text("H"), { kind: "blank", id: "b1" }, text("O"))),
      }),
    ).draft;
    if (!blank) throw new Error("expected a draft");
    expect(
      readSecret(blank, { answer: { v: 1, kind: "blank", blanks: { b1: ["2"] } }, solution: null })
        .errors,
    ).toEqual([]);
    expect(
      fields(
        readSecret(blank, {
          answer: { v: 1, kind: "blank", blanks: { b2: ["2"] } },
          solution: null,
        }),
      ),
    ).toContain("answer.blanks.b2");
  });

  it("asks for everything a reviewer needs and flags duplicate options", () => {
    const { draft } = readDraft(
      mcq({
        difficulty: null,
        structures: ["DIAGRAM", "PASSAGE"],
        options: [{ body: doc(para(text("same"))) }, { body: doc(para(text("same"))) }],
      }),
    );
    if (!draft) throw new Error("expected a draft");
    const problems = completeness(
      draft,
      { answer: null, solution: null },
      { chapterId: null, passage: null },
    );
    const all = JSON.stringify(problems);
    for (const expected of [
      "difficulty",
      "chapterId",
      "answer",
      "solution",
      "identical",
      "passage",
      "image",
    ])
      expect(all, expected).toContain(expected);
  });

  it("changes the review digest when the private answer changes", () => {
    const { draft } = readDraft(mcq());
    if (!draft) throw new Error("expected a draft");
    const placement = { versionId: "v", offeringId: "o", chapterId: "c", topicId: null };
    const solution = null;
    const a = digestOf({
      placement,
      draft,
      secret: { answer: { v: 1, kind: "single", optionId: ID[0] ?? "" }, solution },
      passageId: null,
    });
    const b = digestOf({
      placement,
      draft,
      secret: { answer: { v: 1, kind: "single", optionId: ID[1] ?? "" }, solution },
      passageId: null,
    });
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
  });
});

describe("question images", () => {
  const dir = mkdtempSync(join(tmpdir(), "sv-media-unit-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("identifies images by their bytes and reads their dimensions", () => {
    expect(inspectImage(PNG)).toEqual({ type: "image/png", width: 1, height: 1 });
    expect(inspectImage(GIF)).toEqual({ type: "image/gif", width: 1, height: 1 });
    expect(inspectImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeUndefined();
    expect(inspectImage(Buffer.from("%PDF-1.7"))).toBeUndefined();
    const huge = Buffer.from(PNG);
    huge.writeUInt32BE(20_000, 16);
    expect(inspectImage(huge)).toBeUndefined();
  });

  it("decodes only strict base64", () => {
    expect(decodeBase64(PNG.toString("base64"))?.equals(PNG)).toBe(true);
    for (const bad of ["abc", "ab$=", "YWJj\n", "YQ=a"])
      expect(decodeBase64(bad), bad).toBeUndefined();
  });

  it("stores bytes atomically under contained keys only", async () => {
    const storage = new FilesystemMediaStorage(dir);
    await storage.put("cat/one.png", PNG);
    expect((await storage.get("cat/one.png")).equals(PNG)).toBe(true);
    expect(readdirSync(join(dir, "cat"))).toEqual(["one.png"]);
    for (const key of ["../escape.png", "/etc/passwd", "cat/../../x", "Cat/UPPER.png", ""])
      await expect(storage.put(key, PNG), key).rejects.toThrow(/Invalid media key/);
    await storage.discard("cat/one.png");
    await expect(storage.get("cat/one.png")).rejects.toThrow();
  });

  it("leaves no unfinished file, whether a write fails or its server stopped", async () => {
    const storage = new FilesystemMediaStorage(dir);
    // A folder in the place of the file: writing succeeds, and giving it its name fails.
    mkdirSync(join(dir, "docs", "taken.pdf"), { recursive: true });
    await expect(storage.put("docs/taken.pdf", PNG)).rejects.toThrow();
    expect(readdirSync(join(dir, "docs"))).toEqual(["taken.pdf"]);
    for (const name of [".upload-old", ".upload-new", "kept.pdf"])
      writeFileSync(join(dir, "docs", name), "x");
    const before = new Date(Date.now() - 120_000);
    for (const name of [".upload-old", "kept.pdf"])
      utimesSync(join(dir, "docs", name), before, before);
    await storage.sweep("docs");
    // One that is being written now stays, and so does everything finished.
    expect(readdirSync(join(dir, "docs")).toSorted()).toEqual([
      ".upload-new",
      "kept.pdf",
      "taken.pdf",
    ]);
    await storage.sweep("missing");
    await expect(storage.sweep("../..")).rejects.toThrow(/Invalid media key/);
  });
});

describe("JSON values for the database", () => {
  it("accepts plain JSON and refuses anything else", () => {
    expect(jsonInput({ a: [1, "x", null, { b: true }] })).toEqual({
      a: [1, "x", null, { b: true }],
    });
    for (const bad of [Number.NaN, new Date(), () => 1, { a: new Map() }, null, undefined])
      expect(() => jsonInput(bad)).toThrow();
  });
});
