import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { unprintable } from "../papers/paper-language.js";
import type { StoredSnapshot } from "../papers/paper-snapshot.js";
import {
  latexProblem,
  type Block,
  type ContentDoc,
  type Inline,
} from "../questions/question-content.js";
import type { MediaStorage } from "../questions/question-media.js";
import type { Answer, Format } from "../questions/question-rules.js";
import { answerText } from "./document-answers.js";
import { contentHtml, type Pictures } from "./document-content.js";
import {
  documentHtml,
  printsBoxes,
  usedPictures,
  type Kind,
  type Secrets,
} from "./document-html.js";
import { loadPictures, type StoredPicture } from "./document-pictures.js";

const text = (value: string): Inline => ({ kind: "text", text: value });
const doc = (...blocks: (Block | string)[]): ContentDoc => ({
  v: 1,
  blocks: blocks.map((b) =>
    typeof b === "string" ? { kind: "paragraph", children: [text(b)] } : b,
  ),
});
const image = (assetId: string, size?: "small" | "large"): Block => ({
  kind: "image",
  assetId,
  alt: "A picture",
  size,
});
const plain: Pictures = (id) => ({ uri: "data:image/png;base64," + id, width: 10, height: 10 });
const options = (id: string) =>
  ["w", "x", "y", "z"].map((o) => ({ id: id + o, body: doc(`Option ${id}${o}`) }));

type Made = { format: Format; answer: Answer; passage?: string; marks?: number; body?: ContentDoc };
/** A frozen paper of two sections, whose questions are named q1, q2 and so on. */
function paperOf(sections: Made[][], order?: number[]) {
  const secrets = new Map<string, { answer: Answer | null; solution: ContentDoc | null }>();
  let n = 0;
  const made = {
    v: 3,
    institutionName: "Test <Academy>",
    logo: null,
    footer: null,
    version: {
      offerings: [
        { id: "phy", label: "Physics" },
        { id: "che", label: "Chemistry" },
      ],
    },
    title: "Unit & test",
    subtitle: "",
    examDate: "2027-01-05",
    minutes: 90,
    maximum: 1200,
    total: 1200,
    instructions: "Read <carefully>.",
    subjects: [],
    sections: sections.map((questions, i) => ({
      title: "Section " + "AB"[i],
      offeringId: i ? "che" : "phy",
      marks: 400,
      negative: 100,
      answerCount: null,
      instructions: "",
      questions: questions.map((q) => {
        const id = "q" + ++n;
        secrets.set(id, { answer: q.answer, solution: doc("Solution of " + id) });
        return {
          revisionId: id,
          passageId: q.passage ?? null,
          offeringId: i ? "che" : "phy",
          marks: q.marks ?? null,
          content: {
            format: q.format,
            body: q.body ?? doc("Body of " + id),
            options: q.format === "SINGLE" || q.format === "MULTIPLE" ? options(id) : [],
            left: [],
            right: [],
          },
        };
      }),
    })),
    passages: { p: { title: "A shared passage", body: doc("Words of the passage") } },
    sets: [
      { label: "A", order: Array.from({ length: n }, (_, i) => i + 1) },
      ...(order ? [{ label: "B", order }] : []),
    ],
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return { paper: made as unknown as StoredSnapshot, secrets: secrets as Secrets };
}
const single = (id: string, at: number, more: Partial<Made> = {}): Made => ({
  format: "SINGLE",
  answer: { v: 1, kind: "single", optionId: id + "wxyz"[at] },
  ...more,
});
const four = () =>
  paperOf(
    [
      [single("q1", 0), single("q2", 1), single("q3", 2)],
      [single("q4", 3, { passage: "p" }), single("q5", 0, { passage: "p" })],
    ],
    [3, 1, 2, 4, 5],
  );
const made = ({ paper, secrets }: ReturnType<typeof paperOf>, kind: Kind, set = "A") =>
  documentHtml({
    paper,
    kind,
    set,
    secrets: kind === "PAPER" ? undefined : secrets,
    pictures: plain,
  }).replace(/<style>.*<\/style>/s, "");

describe("Documents of a paper", () => {
  it("prints a question paper without any answer, and with what candidates need", () => {
    const html = made(four(), "PAPER");
    expect(html).toContain("<h1>Test &#60;Academy&#62;</h1>");
    expect(html).toContain("Read &#60;carefully&#62;.");
    expect(html).toContain("<b>Maximum marks</b> : 12<");
    expect(html).toContain("1 hour 30 minutes");
    expect(html).toContain("5 January 2027");
    expect(html).toContain("Read the passage and answer questions 4 and 5.");
    expect(html.match(/Words of the passage/g)).toHaveLength(1);
    expect(html).not.toMatch(/Solution|Correct Answer|class="right"/);
  });

  it("never accepts answers for a question paper, nor omits them from a key", () => {
    const { paper, secrets } = four();
    const base = { paper, set: "A", pictures: plain };
    expect(() => documentHtml({ ...base, kind: "PAPER", secrets })).toThrow(/Answers belong/);
    expect(() => documentHtml({ ...base, kind: "KEY" })).toThrow(/Answers belong/);
    for (const kind of ["KEY", "SOLUTIONS"] as const)
      expect(() => documentHtml({ ...base, kind, secrets: new Map() })).toThrow(/no answer/);
  });

  it("gives a question one number in the paper, the key and the solutions of every set", () => {
    const four4 = four();
    const answers: Record<string, string> = { q1: "A", q2: "B", q3: "C", q4: "D", q5: "A" };
    for (const [set, order] of [
      ["A", ["q1", "q2", "q3", "q4", "q5"]],
      ["B", ["q3", "q1", "q2", "q4", "q5"]],
    ] as const) {
      const numbered = (html: string) =>
        [...html.matchAll(/class="number">(\d+)\.<.*?Body of (q\d)/gs)].map((m) => [m[1], m[2]]);
      const expected = order.map((id, i) => [String(i + 1), id]);
      const solutions = made(four4, "SOLUTIONS", set);
      expect(numbered(made(four4, "PAPER", set))).toEqual(expected);
      expect(numbered(solutions)).toEqual(expected);
      expect(
        [...solutions.matchAll(/Correct Answer: (\w) \).*?Solution of (q\d)/gs)].map((m) => [
          m[1],
          m[2],
        ]),
      ).toEqual(order.map((id) => [answers[id], id]));
      const key = made(four4, "KEY", set);
      expect([...key.matchAll(/<li>(\d+) - (\w)<\/li>/g)].map((m) => [m[1], m[2]])).toEqual(
        order.map((id, i) => [String(i + 1), answers[id]]),
      );
      // The key holds nothing but numbers and answers.
      expect(key).not.toMatch(/Body of|Solution of|Option q|Words of/);
      expect(key).toContain(`<b>Set ${set}</b>`);
    }
    expect(() => made(four4, "PAPER", "C")).toThrow(/no such set/);
  });

  it("shows marks beside questions only where they differ from the section's", () => {
    expect(made(four(), "PAPER")).not.toContain('class="marks"');
    const mixed = paperOf([[single("q1", 0, { marks: 200 }), single("q2", 0)]]);
    expect(made(mixed, "PAPER")).toContain('<p class="marks">[2 marks]</p>');
    expect(made(mixed, "PAPER")).toContain('<p class="marks">[4 marks]</p>');
  });

  it("prints the frozen footer of an older paper, a logo only if there is one, and no other line", () => {
    const { paper } = four();
    const base = { kind: "PAPER", set: "A", pictures: plain } as const;
    expect(documentHtml({ ...base, paper })).not.toMatch(
      /Powered|class="footer"|class="watermark"/,
    );
    const old = { ...paper, footer: "An older line" };
    expect(documentHtml({ ...base, paper: old })).toContain('<p class="footer">An older line</p>');
    const logo = { id: "l", sha256: "", mimeType: "image/png", width: 1, height: 1 };
    const branded = { ...paper, logo } as StoredSnapshot;
    expect(() => documentHtml({ ...base, paper: branded })).toThrow(/logo/);
    expect(documentHtml({ ...base, paper: branded, logo: "data:image/png;base64,AA" })).toContain(
      '<img class="watermark" src="data:image/png;base64,AA"',
    );
  });

  it("refers to nothing outside itself and has no script", () => {
    const html = documentHtml({
      ...four(),
      secrets: undefined,
      kind: "PAPER",
      set: "A",
      pictures: plain,
    });
    expect(html).not.toMatch(/<script|<link|https?:\/\/(?!www\.w3\.org)|url\((?!data:)/);
  });

  it("refuses text that its fonts cannot print instead of printing empty boxes", () => {
    const greek = paperOf([[single("q1", 0, { body: doc("Résumé: α, β → γ ≤ 5 µm, “10 Ω”") })]]);
    expect(made(greek, "PAPER")).toContain("α, β → γ");
    const other = paperOf([[single("q1", 0, { body: doc("A letter: \u0416") })]]);
    expect(() => made(other, "PAPER")).toThrow(expect.objectContaining({ problem: "not_english" }));
  });

  it("prints every formula that finalization accepts, whichever command of KaTeX it uses", () => {
    const source = readFileSync(
      createRequire(import.meta.url).resolve("katex/dist/katex.js"),
      "utf8",
    );
    const commands = new Set(
      [...source.matchAll(/"(\\\\(?:[a-zA-Z@]+|[^a-zA-Z"\\]))"/g)].map(
        ([, name]) => JSON.parse(`"${name}"`) as string,
      ),
    );
    const formulas = [
      ...[...commands].flatMap((c) => [
        `${c} x`,
        `x ${c} y`,
        `${c}{ABCabc123}`,
        `${c}{x}{y}`,
        `\\left${c} x \\right.`,
        `\\text{${c}{a}}`,
      ]),
      "\\ce{2H2O <=>> H3O+ + OH- ^ v}",
      "\\ce{A <--> B ->[\\Delta] C~-D#E\\bond{...}F}",
      "\\ce{^{227}_{90}Th+ KCr(SO4)2.12H2O}",
    ].filter((latex) => !latexProblem(latex) && !unprintable({ latex }));
    const wrong = formulas.filter((latex) =>
      printsBoxes(contentHtml(doc({ kind: "math", latex }), plain)),
    );
    expect(wrong).toEqual([]);
    expect(commands.size).toBeGreaterThan(1000);
    expect(formulas.length).toBeGreaterThan(3000);
  }, 60_000);

  it("prints a marking guide under a heading of its own, after the solution", () => {
    const essay = (guide?: ContentDoc): Made => ({
      format: "DESCRIPTIVE",
      answer: { v: 1, kind: "descriptive", ...(guide && { guide }) },
    });
    const paper = paperOf([[essay(doc("Two marks for the diagram")), essay()]]);
    const solutions = made(paper, "SOLUTIONS");
    expect(solutions).toContain(
      "<h3>Solution :</h3><p>Solution of q1</p><h3>Marking Guide :</h3><p>Two marks for the diagram</p></section>",
    );
    // No heading without a guide, and no guide where answers do not belong.
    expect(solutions).toContain("<h3>Solution :</h3><p>Solution of q2</p></section>");
    expect(made(paper, "PAPER") + made(paper, "KEY")).not.toMatch(/Marking Guide|Two marks/);
  });

  it("keeps the watermark behind the content and leaves every picture as it is", () => {
    const { paper } = paperOf([[single("q1", 0, { body: doc(image("diagram")) })]]);
    const logo = { id: "l", sha256: "", mimeType: "image/png", width: 1, height: 1 };
    const html = documentHtml({
      paper: { ...paper, logo } as StoredSnapshot,
      kind: "PAPER",
      set: "A",
      pictures: plain,
      logo: "data:image/png;base64,AA",
    });
    const rules = [...html.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1], m[2]]);
    expect(rules.find(([name]) => name.trim() === ".watermark")?.[1]).toMatch(
      /z-index: -1;.*opacity: \.2;/,
    );
    // Nothing blends, fades or filters a picture to let the logo through.
    for (const [name, rule] of rules)
      if (/img|figure/.test(name)) expect(rule).not.toMatch(/blend|opacity|filter|mask/);
    expect(html).toContain(
      '<img src="data:image/png;base64,diagram" alt="A picture" style="width:10pt;height:10pt">',
    );
  });
});

describe("Answers", () => {
  const list = (n: number) => Array.from({ length: n }, (_, i) => ({ id: "o" + i }));
  const asked = { body: doc("?"), options: list(4), left: list(2), right: list(3) };
  it.each<[Answer | null, string | null]>([
    [{ v: 1, kind: "single", optionId: "o2" }, "C"],
    [{ v: 1, kind: "multiple", optionIds: ["o3", "o0"] }, "A, D"],
    [
      { v: 1, kind: "numerical", value: "-2.50", unit: "m", tolerance: "0.1" },
      "\u22122.50 m (\u00b1 0.1)",
    ],
    [{ v: 1, kind: "match", pairs: { o0: "o2", o1: "o0" } }, "A-3, B-1"],
    [{ v: 1, kind: "descriptive" }, null],
    [null, null],
  ])("prints %j", (answer, printed) => {
    expect(answerText(asked, answer)).toBe(printed);
  });
  it("numbers blanks as they are read", () => {
    const body = doc({
      kind: "paragraph",
      children: [
        { kind: "blank", id: "b2" },
        { kind: "blank", id: "b1" },
      ],
    });
    const answer: Answer = { v: 1, kind: "blank", blanks: { b1: ["one"], b2: ["two", "2"] } };
    expect(answerText({ ...asked, body }, answer)).toBe("(1) two / 2; (2) one");
  });
  it.each([
    // The same answer, spelt in several ways: as its author first wrote it.
    [["+7", "7"], "+7"],
    [["7", "+7", "seven"], "7 / seven"],
    [["-2.5", "\u22122.5"], "-2.5"],
    [["Mitochondria", "mitochondria"], "Mitochondria"],
    [["newton  metre", "Newton metre", "N m"], "newton  metre / N m"],
    // Different answers, or answers that only mathematics or chemistry could call equal.
    [["7", "7.0"], "7 / 7.0"],
    [["1/2", "0.5"], "1/2 / 0.5"],
    [["7", "-7"], "7 / -7"],
    [["+x", "x"], "+x / x"],
    [["2+", "+2"], "2+ / +2"],
    [["CO", "Co"], "CO / Co"],
    [["mW", "MW"], "mW / MW"],
    [["Pa", "pa"], "Pa / pa"],
    [["newton", "N"], "newton / N"],
  ])("prints accepted answers %j as %s, and leaves them as stored", (accepted, printed) => {
    const body = doc({ kind: "paragraph", children: [{ kind: "blank", id: "b1" }] });
    const answer: Answer = { v: 1, kind: "blank", blanks: { b1: accepted } };
    const before = structuredClone(answer);
    expect(answerText({ ...asked, body }, answer)).toBe(printed);
    expect(answer).toEqual(before);
  });
  it("refuses an answer that names an unknown option", () => {
    expect(() => answerText(asked, { v: 1, kind: "single", optionId: "other" })).toThrow(
      /does not have/,
    );
  });
});

describe("Content", () => {
  it("escapes text and draws every kind of block", () => {
    const html = contentHtml(
      doc(
        '<img src=x onerror=alert(1)> & "quotes"',
        { kind: "math", latex: "\\frac{1}{2}" },
        { kind: "list", ordered: true, items: [[text("one")]] },
        { kind: "table", header: true, rows: [[[text("H")]], [[text("c")]]] },
        { ...image("pic"), caption: "<b>" } as Block,
      ),
      plain,
    );
    expect(html).toContain("&#60;img src=x onerror=alert(1)&#62; &#38;");
    expect(html).toMatch(/<ol><li>one<\/li><\/ol>.*<th>H<\/th>.*<td>c<\/td>/s);
    expect(html).toContain(
      '<img src="data:image/png;base64,pic" alt="A picture" style="width:10pt;height:10pt">',
    );
    expect(html).toContain("<figcaption>&#60;b&#62;</figcaption>");
    expect(html).toContain('class="katex-display"');
  });
});

describe("Pictures", () => {
  const files = new Map<string, Buffer>();
  const storage: MediaStorage = {
    put: () => Promise.resolve(),
    get: (key) => Promise.resolve(files.get(key)!),
    discard: () => Promise.resolve(),
    sweep: () => Promise.resolve(),
  };
  async function stored(id: string, width: number, height: number, turned = false) {
    const base = sharp({ create: { width, height, channels: 3, background: "#369" } });
    const bytes = await (
      turned ? base.jpeg().withMetadata({ orientation: 6 }) : base.png()
    ).toBuffer();
    files.set(id, bytes);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    return [
      id,
      { id, storageKey: id, sha256, mimeType: turned ? "image/jpeg" : "image/png", width, height },
    ] as const;
  }
  const bytesOf = (uri: string) => Buffer.from(uri.slice(uri.indexOf(",") + 1), "base64");

  it("embeds the pixels its printed size needs, never enlarges, and turns photographs", async () => {
    const assets = new Map<string, StoredPicture>([
      await stored("large", 3000, 1500),
      await stored("tiny", 40, 20),
      await stored("turned", 1000, 500, true),
    ]);
    const use = (assetId: string) => ({ assetId, size: "medium", place: "text" }) as const;
    const pictures = await loadPictures(storage, assets, ["large", "tiny", "turned"].map(use));
    const large = pictures("large", "medium", "text");
    expect(large).toMatchObject({ width: 288, height: 144 });
    expect(await sharp(bytesOf(large.uri)).metadata()).toMatchObject({ width: 800, height: 400 });
    expect(pictures("tiny", "medium", "text")).toMatchObject({ width: 30, height: 15 });
    const turned = pictures("turned", "medium", "text");
    expect(turned.height / turned.width).toBeCloseTo(2, 1);
  });

  it("ends the document when a picture is missing, changed or unknown", async () => {
    const [id, asset] = await stored("damaged", 10, 10);
    const uses = [{ assetId: id, size: "small", place: "text" }] as const;
    const unavailable = expect.objectContaining({ problem: "picture_unavailable" });
    await expect(loadPictures(storage, new Map(), uses)).rejects.toEqual(unavailable);
    files.set(id, Buffer.from("changed"));
    await expect(loadPictures(storage, new Map([[id, asset]]), uses)).rejects.toEqual(unavailable);
  });

  it("collects pictures of solutions for the solutions alone, and none for a key", () => {
    const { paper, secrets } = paperOf([[single("q1", 0, { body: doc(image("a", "large")) })]]);
    const withPicture: Secrets = new Map([
      ["q1", { answer: secrets.get("q1")!.answer, solution: doc(image("b")) }],
    ]);
    const ids = (kind: Kind) => usedPictures(paper, kind, withPicture).map((u) => u.assetId);
    expect(ids("PAPER")).toEqual(["a"]);
    expect(ids("SOLUTIONS")).toEqual(["a", "b"]);
    expect(ids("KEY")).toEqual([]);
  });
});
