import { createHash } from "node:crypto";
import katex from "katex";
import "katex/contrib/mhchem";
import type { FieldError } from "../common/errors/problem-details.js";

/**
 * Structured question content, version 1 (QUESTION_CONTENT_SPEC.md). A closed set of
 * block and inline nodes; there is no HTML, no URL and no style anywhere in the tree,
 * so renderers (admin editor, institution browser, future PDF and presenter) escape
 * text and draw each node themselves. Mathematics is LaTeX rendered by KaTeX with
 * `trust: false`; chemistry is `\ce{...}` (mhchem) inside a math node. Images name an
 * uploaded media asset by id, never by URL or inline bytes.
 */
export const CONTENT_VERSION = 1;

export const MARKS = ["bold", "italic", "underline", "sup", "sub"] as const;
export type Mark = (typeof MARKS)[number];
export const IMAGE_SIZES = ["small", "medium", "large"] as const;

export type TextNode = { kind: "text"; text: string; marks?: Mark[] };
export type MathInline = { kind: "math"; latex: string };
export type BlankNode = { kind: "blank"; id: string };
export type Inline = TextNode | MathInline | BlankNode;
export type Block =
  | { kind: "paragraph"; children: Inline[] }
  | { kind: "math"; latex: string }
  | { kind: "list"; ordered: boolean; items: Inline[][] }
  | { kind: "table"; header: boolean; rows: Inline[][][] }
  | {
      kind: "image";
      assetId: string;
      alt: string;
      caption?: string;
      size?: (typeof IMAGE_SIZES)[number];
    };
export type ContentDoc = { v: 1; blocks: Block[] };

/** Bounds that keep every document small enough to store, render and print. */
export const CONTENT_LIMITS = {
  blocks: 60,
  optionBlocks: 10,
  inlines: 200,
  text: 5000,
  totalText: 20_000,
  latex: 1000,
  listItems: 30,
  tableRows: 30,
  tableColumns: 10,
  alt: 300,
  blanks: 20,
} as const;

/** Commands that could link, load or style outside the content model. */
const FORBIDDEN_LATEX =
  /\\(href|url|includegraphics|html[A-Za-z]*|class|cssId|style|data|input|include|write|immediate|openout|def|gdef|edef|xdef|let|newcommand|renewcommand|providecommand|DeclareMathOperator)(?![A-Za-z])/;
const KATEX_OPTIONS = {
  throwOnError: true,
  trust: false,
  strict: "ignore",
  maxSize: 20,
  maxExpand: 500,
  output: "mathml",
} as const;
// C0 controls other than tab and newline, DEL, C1 controls and bidi overrides.
// Zero-width joiners (U+200C, U+200D) are kept: Hindi and Kannada need them.
const UNSAFE_CHARACTERS = /(?![\t\n])[\p{Cc}\u202a-\u202e\u2066-\u2069]/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** Whether a value is one of a fixed list of strings: a type guard, not an assertion. */
export function oneOf<T extends string>(list: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (list as readonly string[]).includes(value);
}
export const BLANK_ID = /^b[1-9][0-9]?$/;

export type ContentContext = {
  /** Allow blank placeholders (only the body of a fill-in-the-blank question). */
  blanks?: boolean;
  /** Maximum top-level blocks. */
  maxBlocks?: number;
};

/** What a valid document contains, for completeness checks and asset references. */
export type ContentFacts = {
  doc: ContentDoc;
  /** Visible words (text, list, table and captions), for emptiness checks and search. */
  text: string;
  assets: string[];
  blanks: string[];
  hasMath: boolean;
};

class ContentErrors {
  readonly errors: FieldError[] = [];
  add(field: string, message: string) {
    if (this.errors.length < 50) this.errors.push({ field, messages: [message] });
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function exactKeys(
  value: Record<string, unknown>,
  required: string[],
  optional: string[],
  path: string,
  errors: ContentErrors,
) {
  for (const key of required)
    if (!Object.hasOwn(value, key)) errors.add(`${path}.${key}`, "is required");
  for (const key of Object.keys(value))
    if (!required.includes(key) && !optional.includes(key))
      errors.add(`${path}.${key}`, "is not allowed");
}

/** Throws nothing: returns the reason a LaTeX expression is refused, if it is. */
export function latexProblem(latex: string): string | undefined {
  if (!latex.trim()) return "must not be empty";
  if (latex.length > CONTENT_LIMITS.latex)
    return `must be at most ${CONTENT_LIMITS.latex} characters`;
  if (FORBIDDEN_LATEX.test(latex)) return "uses a command that is not allowed";
  try {
    katex.renderToString(latex, KATEX_OPTIONS);
    return undefined;
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    // KaTeX messages quote the expression position, never server data.
    return "is not valid mathematics" + (message ? ": " + message.slice(0, 160) : "");
  }
}

class Walker {
  readonly errors = new ContentErrors();
  private text = 0;
  readonly words: string[] = [];
  readonly assets = new Set<string>();
  readonly blanks: string[] = [];
  hasMath = false;

  constructor(private readonly context: ContentContext) {}

  string(value: unknown, path: string, max: number, required = true): string | undefined {
    if (typeof value !== "string") {
      this.errors.add(path, "must be text");
      return undefined;
    }
    const normalized = value.normalize("NFC");
    if (UNSAFE_CHARACTERS.test(normalized)) this.errors.add(path, "contains control characters");
    if (normalized.length > max) this.errors.add(path, `must be at most ${max} characters`);
    if (required && !normalized.trim()) this.errors.add(path, "must not be empty");
    return normalized;
  }

  inline(value: unknown, path: string): Inline | undefined {
    if (!isRecord(value)) {
      this.errors.add(path, "must be an object");
      return undefined;
    }
    switch (value.kind) {
      case "text": {
        exactKeys(value, ["kind", "text"], ["marks"], path, this.errors);
        const text = this.string(value.text, `${path}.text`, CONTENT_LIMITS.text, false);
        if (text === undefined) return undefined;
        this.text += text.length;
        this.words.push(text);
        const node: TextNode = { kind: "text", text };
        if (value.marks !== undefined) {
          const marks = value.marks;
          if (
            !Array.isArray(marks) ||
            marks.length > MARKS.length ||
            new Set(marks).size !== marks.length ||
            !marks.every((m: unknown): m is Mark => oneOf(MARKS, m))
          )
            this.errors.add(`${path}.marks`, "must be distinct marks from " + MARKS.join(", "));
          else if (marks.includes("sup") && marks.includes("sub"))
            this.errors.add(`${path}.marks`, "cannot be both superscript and subscript");
          else if (marks.length) node.marks = [...marks].toSorted();
        }
        return node;
      }
      case "math": {
        exactKeys(value, ["kind", "latex"], [], path, this.errors);
        return this.math(value.latex, `${path}.latex`);
      }
      case "blank": {
        exactKeys(value, ["kind", "id"], [], path, this.errors);
        if (!this.context.blanks) {
          this.errors.add(path, "blanks are only allowed in a fill-in-the-blank question");
          return undefined;
        }
        if (typeof value.id !== "string" || !BLANK_ID.test(value.id)) {
          this.errors.add(`${path}.id`, "must look like b1");
          return undefined;
        }
        if (this.blanks.includes(value.id)) this.errors.add(`${path}.id`, "is used twice");
        this.blanks.push(value.id);
        if (this.blanks.length > CONTENT_LIMITS.blanks)
          this.errors.add(path, `at most ${CONTENT_LIMITS.blanks} blanks`);
        return { kind: "blank", id: value.id };
      }
      default:
        this.errors.add(`${path}.kind`, "must be text, math or blank");
        return undefined;
    }
  }

  math(value: unknown, path: string): MathInline | undefined {
    const latex = this.string(value, path, CONTENT_LIMITS.latex);
    if (latex === undefined) return undefined;
    const problem = latexProblem(latex);
    if (problem) this.errors.add(path, problem);
    this.hasMath = true;
    return { kind: "math", latex };
  }

  inlines(value: unknown, path: string): Inline[] {
    if (!Array.isArray(value)) {
      this.errors.add(path, "must be a list");
      return [];
    }
    if (value.length > CONTENT_LIMITS.inlines)
      this.errors.add(path, `must have at most ${CONTENT_LIMITS.inlines} parts`);
    return value
      .slice(0, CONTENT_LIMITS.inlines)
      .flatMap((node, i) => this.inline(node, `${path}.${i}`) ?? []);
  }

  block(value: unknown, path: string): Block | undefined {
    if (!isRecord(value)) {
      this.errors.add(path, "must be an object");
      return undefined;
    }
    switch (value.kind) {
      case "paragraph":
        exactKeys(value, ["kind", "children"], [], path, this.errors);
        return { kind: "paragraph", children: this.inlines(value.children, `${path}.children`) };
      case "math": {
        exactKeys(value, ["kind", "latex"], [], path, this.errors);
        const math = this.math(value.latex, `${path}.latex`);
        return math && { kind: "math", latex: math.latex };
      }
      case "list": {
        exactKeys(value, ["kind", "ordered", "items"], [], path, this.errors);
        if (typeof value.ordered !== "boolean")
          this.errors.add(`${path}.ordered`, "must be true or false");
        const items = Array.isArray(value.items) ? value.items : [];
        if (!Array.isArray(value.items) || !items.length || items.length > CONTENT_LIMITS.listItems)
          this.errors.add(`${path}.items`, `must have 1 to ${CONTENT_LIMITS.listItems} items`);
        return {
          kind: "list",
          ordered: value.ordered === true,
          items: items
            .slice(0, CONTENT_LIMITS.listItems)
            .map((item, i) => this.inlines(item, `${path}.items.${i}`)),
        };
      }
      case "table": {
        exactKeys(value, ["kind", "header", "rows"], [], path, this.errors);
        if (typeof value.header !== "boolean")
          this.errors.add(`${path}.header`, "must be true or false");
        const rows = Array.isArray(value.rows) ? value.rows : [];
        if (!rows.length || rows.length > CONTENT_LIMITS.tableRows)
          this.errors.add(`${path}.rows`, `must have 1 to ${CONTENT_LIMITS.tableRows} rows`);
        const width = Array.isArray(rows[0]) ? rows[0].length : 0;
        if (width < 1 || width > CONTENT_LIMITS.tableColumns)
          this.errors.add(`${path}.rows`, `must have 1 to ${CONTENT_LIMITS.tableColumns} columns`);
        const cells = rows.slice(0, CONTENT_LIMITS.tableRows).map((row, r) => {
          if (!Array.isArray(row) || row.length !== width) {
            this.errors.add(`${path}.rows.${r}`, "every row needs the same number of cells");
            return [];
          }
          return row
            .slice(0, CONTENT_LIMITS.tableColumns)
            .map((cell, c) => this.inlines(cell, `${path}.rows.${r}.${c}`));
        });
        return { kind: "table", header: value.header === true, rows: cells };
      }
      case "image": {
        exactKeys(value, ["kind", "assetId", "alt"], ["caption", "size"], path, this.errors);
        if (typeof value.assetId !== "string" || !UUID.test(value.assetId)) {
          this.errors.add(`${path}.assetId`, "must be an uploaded image");
          return undefined;
        }
        const assetId = value.assetId.toLowerCase();
        this.assets.add(assetId);
        const alt = this.string(value.alt, `${path}.alt`, CONTENT_LIMITS.alt) ?? "";
        this.words.push(alt);
        const node: Block = { kind: "image", assetId, alt };
        if (value.caption !== undefined) {
          const caption = this.string(value.caption, `${path}.caption`, CONTENT_LIMITS.alt, false);
          if (caption?.trim()) {
            node.caption = caption;
            this.words.push(caption);
          }
        }
        if (value.size !== undefined) {
          const size: unknown = value.size;
          if (!oneOf(IMAGE_SIZES, size))
            this.errors.add(`${path}.size`, "must be small, medium or large");
          else node.size = size;
        }
        return node;
      }
      default:
        this.errors.add(`${path}.kind`, "must be paragraph, math, list, table or image");
        return undefined;
    }
  }

  doc(value: unknown, path: string): ContentDoc | undefined {
    if (!isRecord(value)) {
      this.errors.add(path, "must be a content document");
      return undefined;
    }
    exactKeys(value, ["v", "blocks"], [], path, this.errors);
    if (value.v !== CONTENT_VERSION) this.errors.add(`${path}.v`, "must be 1");
    const max = this.context.maxBlocks ?? CONTENT_LIMITS.blocks;
    if (!Array.isArray(value.blocks) || value.blocks.length > max) {
      this.errors.add(`${path}.blocks`, `must be a list of at most ${max} blocks`);
      return undefined;
    }
    const blocks = value.blocks.flatMap(
      (block, i) => this.block(block, `${path}.blocks.${i}`) ?? [],
    );
    if (this.text > CONTENT_LIMITS.totalText)
      this.errors.add(path, `must have at most ${CONTENT_LIMITS.totalText} characters of text`);
    return { v: 1, blocks };
  }
}

/**
 * Validates and normalizes one document (NFC text, sorted marks, lower-case asset ids).
 * Returns its facts, or the field errors under `path`.
 */
export function readContent(
  value: unknown,
  path: string,
  context: ContentContext = {},
): { facts?: ContentFacts; errors: FieldError[] } {
  const walker = new Walker(context);
  const doc = walker.doc(value, path);
  if (!doc || walker.errors.errors.length) return { errors: walker.errors.errors };
  return {
    errors: [],
    facts: {
      doc,
      text: walker.words.join(" ").replace(/\s+/g, " ").trim(),
      assets: [...walker.assets],
      blanks: walker.blanks,
      hasMath: walker.hasMath,
    },
  };
}

/** True when a document shows something: words, mathematics or an image. */
export const hasContent = (facts: ContentFacts) =>
  facts.text.length > 0 || facts.hasMath || facts.assets.length > 0;

export const emptyDoc = (): ContentDoc => ({ v: 1, blocks: [] });

/** Deterministic JSON: object keys sorted, arrays in order. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (isRecord(value))
    return (
      "{" +
      Object.keys(value)
        .filter((key) => value[key] !== undefined)
        .toSorted()
        .map((key) => JSON.stringify(key) + ":" + canonicalJson(value[key]))
        .join(",") +
      "}"
    );
  return JSON.stringify(value) ?? "null";
}

export const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
