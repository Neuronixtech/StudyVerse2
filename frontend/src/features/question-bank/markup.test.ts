import { describe, expect, it } from "vitest";
import type { ContentDoc } from "@/lib/question-bank-client";
import { MarkupError, blanksOf, fromDrafts, parseInline, plainText, serializeInline, toDrafts, suggestMath, withoutDelimiters } from "./markup";

describe("inline mini-markup", () => {
  it("reads text, mathematics, marks, scripts and blanks", () => {
    expect(parseInline("H_{2}O is $\\ce{H2O}$; {b:{i:both}} x^{2} [[b1]]")).toEqual([
      { kind: "text", text: "H" },
      { kind: "text", text: "2", marks: ["sub"] },
      { kind: "text", text: "O is " },
      { kind: "math", latex: "\\ce{H2O}" },
      { kind: "text", text: "; " },
      { kind: "text", text: "both", marks: ["bold", "italic"] },
      { kind: "text", text: " x" },
      { kind: "text", text: "2", marks: ["sup"] },
      { kind: "text", text: " " },
      { kind: "blank", id: "b1" },
    ]);
  });

  it("keeps escaped characters literal and leaves HTML as plain text", () => {
    expect(parseInline("costs \\$5 \\{x\\} a\\_{b}")).toEqual([{ kind: "text", text: "costs $5 {x} a_{b}" }]);
    expect(parseInline("<script>alert(1)</script>")).toEqual([{ kind: "text", text: "<script>alert(1)</script>" }]);
    expect(parseInline("a_b and {x} stay")).toEqual([{ kind: "text", text: "a_b and {x} stay" }]);
  });

  it("explains markup it cannot read", () => {
    expect(() => parseInline("$x^2")).toThrow(MarkupError);
    expect(() => parseInline("$ $")).toThrow(/Empty mathematics/);
    expect(() => parseInline("{b:open")).toThrow(/never closed/);
    expect(() => parseInline("x^{_{y}}")).toThrow(/both superscript and subscript/);
  });

  it("round-trips through serialisation, including Hindi and Kannada", () => {
    for (const source of [
      "प्रकाश संश्लेषण $\\frac{a}{b}$ ಕನ್ನಡ",
      "{b:bold} {i:it} {u:under} x^{2} H_{2}O",
      "literal \\{ \\} \\$ \\^ \\_ \\[",
      "Fill [[b1]] and [[b2]]",
    ])
      expect(serializeInline(parseInline(source)), source).toBe(source);
    const nodes = parseInline("{b:{u:x^{2}}}");
    expect(parseInline(serializeInline(nodes))).toEqual(nodes);
  });
});

describe("blocks", () => {
  const doc: ContentDoc = {
    v: 1,
    blocks: [
      { kind: "paragraph", children: [{ kind: "text", text: "Find " }, { kind: "math", latex: "x" }] },
      { kind: "math", latex: "\\int_0^1 x\\,dx" },
      { kind: "list", ordered: true, items: [[{ kind: "text", text: "one" }], [{ kind: "text", text: "two" }]] },
      {
        kind: "table",
        header: true,
        rows: [
          [[{ kind: "text", text: "a|b" }], [{ kind: "math", latex: "y" }]],
          [[{ kind: "text", text: "1" }], [{ kind: "blank", id: "b1" }]],
        ],
      },
      { kind: "image", assetId: "0b8c4d1e-6a51-4f0e-9a43-6c7d1f2e3a41", alt: "A cell", size: "small" },
    ],
  };

  it("edits every block kind without loss", () => {
    const back = fromDrafts(toDrafts(doc));
    expect(back.problems).toEqual({});
    expect(back.doc).toEqual(doc);
  });

  it("drops empty blocks and reports unreadable ones by block", () => {
    const drafts = toDrafts(doc);
    const [first] = drafts;
    if (first.kind !== "paragraph") throw new Error("expected a paragraph");
    first.text = "$unclosed";
    drafts.push({ key: "empty", kind: "paragraph", text: "   " });
    const result = fromDrafts(drafts);
    expect(Object.keys(result.problems)).toEqual([first.key]);
    expect(result.doc.blocks).toHaveLength(4);
  });

  it("suggests $ signs for mathematics written another way, and leaves the rest alone", () => {
    expect(suggestMath("Find \\(x^2\\) and \\[y\\]")).toBe("Find $x^2$ and $y$");
    expect(suggestMath("$$\\frac{1}{2}$$")).toBe("$\\frac{1}{2}$");
    expect(suggestMath("Speed \\frac{d}{t} at \\theta_{1} and $\\pi$")).toBe("Speed $\\frac{d}{t}$ at $\\theta_{1}$ and $\\pi$");
    expect(suggestMath("Water \\ce{H2O}")).toBe("Water $\\ce{H2O}$");
    for (const fine of ["Plain text", "Pay \\$5", "A \\[literal\\_ bracket", "x^{2} and $x$", ""]) expect(suggestMath(fine)).toBeNull();
    expect(withoutDelimiters("$$x$$")).toBe("x");
    expect(withoutDelimiters("\\[ x \\]")).toBe("x");
    expect(withoutDelimiters("x + y")).toBeNull();
  });

  it("lists blanks and plain words", () => {
    expect(blanksOf(doc)).toEqual(["b1"]);
    expect(plainText(doc)).toBe("Find x \\int_0^1 x\\,dx one two a|b y 1 ____ A cell");
  });
});
