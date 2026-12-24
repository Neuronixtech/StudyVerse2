import { MARKS, type Block, type ContentDoc, type Inline, type Mark } from "@/lib/question-bank-client";

/**
 * The editor's inline mini-markup, translated to and from the structured content model.
 * Authors never write HTML; the server stores and validates only the structured form.
 *
 *   $\frac{a}{b}$   inline mathematics (KaTeX; \ce{…} for chemistry)
 *   {b:bold}  {i:italic}  {u:underlined}   nest freely: {b:{i:both}}
 *   x^{2}  H_{2}O   superscript and subscript text
 *   [[b1]]          a blank (fill-in-the-blank questions only)
 *   \{ \} \$ \^ \_ \[ \\   a literal character
 */
export class MarkupError extends Error {}

const BLANK = /^\[\[(b[1-9][0-9]?)\]\]/;
const ESCAPABLE = new Set(["{", "}", "$", "^", "_", "[", "\\"]);
const order = (marks: Iterable<Mark>) => MARKS.filter((m) => [...marks].includes(m));

export function parseInline(source: string): Inline[] {
  const out: Inline[] = [];
  let pos = 0;
  const push = (text: string, marks: Mark[]) => {
    if (!text) return;
    const last = out.at(-1);
    const sorted = order(marks);
    if (last?.kind === "text" && (last.marks ?? []).join() === sorted.join()) last.text += text;
    else out.push(sorted.length ? { kind: "text", text, marks: sorted } : { kind: "text", text });
  };

  function run(marks: Mark[], closing: boolean) {
    let buffer = "";
    const flush = () => {
      push(buffer, marks);
      buffer = "";
    };
    while (pos < source.length) {
      const c = source[pos];
      if (c === "\\" && pos + 1 < source.length && ESCAPABLE.has(source[pos + 1])) {
        buffer += source[pos + 1];
        pos += 2;
      } else if (c === "}" && closing) {
        flush();
        pos++;
        return;
      } else if (c === "$") {
        flush();
        let end = pos + 1;
        while (end < source.length && !(source[end] === "$" && source[end - 1] !== "\\")) end++;
        if (end >= source.length) throw new MarkupError("A $ starts mathematics that is never closed with $.");
        const latex = source.slice(pos + 1, end).trim();
        if (!latex) throw new MarkupError("Empty mathematics: write something between the $ signs.");
        out.push({ kind: "math", latex });
        pos = end + 1;
      } else if (c === "[" && BLANK.test(source.slice(pos))) {
        flush();
        const [whole, id] = BLANK.exec(source.slice(pos)) ?? ["", ""];
        out.push({ kind: "blank", id });
        pos += whole.length;
      } else if (c === "{" && /^[biu]:/.test(source.slice(pos + 1, pos + 3))) {
        flush();
        const mark: Mark = source[pos + 1] === "b" ? "bold" : source[pos + 1] === "i" ? "italic" : "underline";
        pos += 3;
        run([...marks, mark], true);
      } else if ((c === "^" || c === "_") && source[pos + 1] === "{") {
        flush();
        const mark: Mark = c === "^" ? "sup" : "sub";
        if (marks.includes(mark === "sup" ? "sub" : "sup"))
          throw new MarkupError("Text cannot be both superscript and subscript.");
        pos += 2;
        run([...marks, mark], true);
      } else {
        buffer += c;
        pos++;
      }
    }
    if (closing) throw new MarkupError("A { is never closed with }.");
    flush();
  }
  run([], false);
  return out;
}

/** \frac{a}{b}, \sqrt[3]{x}, \alpha_{1}: a command with its arguments and scripts. */
const COMMAND = /\\[A-Za-z]{2,}(?:\[[^\][]*\])?(?:\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})*(?:[_^](?:\{[^{}]*\}|[A-Za-z0-9]))*/g;
/**
 * Text holding mathematics written another way, as it would read between $ signs; null
 * when there is none. Offered to the author, never applied without being asked.
 */
export function suggestMath(source: string): string | null {
  const inline = (_: string, latex: string) => `$${latex.trim()}$`;
  const delimited = source
    .replace(/\$\$([^$]+)\$\$/g, inline)
    .replace(/\\\(([\s\S]+?)\\\)/g, inline)
    .replace(/\\\[([\s\S]+?)\\\]/g, inline);
  const next = delimited
    .split(/(\$(?:\\.|[^$\\])+\$)/)
    .map((part, i) => (i % 2 ? part : part.replace(COMMAND, (latex) => `$${latex}$`)))
    .join("");
  return next === source ? null : next;
}
/** An equation block is mathematics already: delimiters pasted around it are not part of it. */
export function withoutDelimiters(latex: string): string | null {
  const found = /^\s*(?:\$\$([\s\S]+)\$\$|\$([^$]+)\$|\\\[([\s\S]+)\\\]|\\\(([\s\S]+)\\\))\s*$/.exec(latex);
  return found ? (found[1] ?? found[2] ?? found[3] ?? found[4]).trim() : null;
}

const escapeText = (text: string) => text.replace(/[\\{}$^_[]/g, (c) => "\\" + c);

export function serializeInline(nodes: Inline[]): string {
  return nodes
    .map((node) => {
      if (node.kind === "math") return `$${node.latex}$`;
      if (node.kind === "blank") return `[[${node.id}]]`;
      let text = escapeText(node.text);
      const marks = node.marks ?? [];
      if (marks.includes("sup")) text = `^{${text}}`;
      if (marks.includes("sub")) text = `_{${text}}`;
      if (marks.includes("underline")) text = `{u:${text}}`;
      if (marks.includes("italic")) text = `{i:${text}}`;
      if (marks.includes("bold")) text = `{b:${text}}`;
      return text;
    })
    .join("");
}

// ----- Blocks as the editor holds them -------------------------------------------------

export type BlockDraft =
  | { key: string; kind: "paragraph"; text: string }
  | { key: string; kind: "math"; latex: string }
  | { key: string; kind: "list"; ordered: boolean; text: string }
  | { key: string; kind: "table"; header: boolean; text: string }
  | { key: string; kind: "image"; assetId: string; alt: string; caption: string; size: "small" | "medium" | "large" };

let counter = 0;
export const blockKey = () => `block-${++counter}`;

/** Lists: one item per line. Tables: one row per line, cells separated by " | ". */
export function toDrafts(doc: ContentDoc | null | undefined): BlockDraft[] {
  return (doc?.blocks ?? []).map((block): BlockDraft => {
    const key = blockKey();
    switch (block.kind) {
      case "paragraph":
        return { key, kind: "paragraph", text: serializeInline(block.children) };
      case "math":
        return { key, kind: "math", latex: block.latex };
      case "list":
        return { key, kind: "list", ordered: block.ordered, text: block.items.map(serializeInline).join("\n") };
      case "table":
        return {
          key,
          kind: "table",
          header: block.header,
          text: block.rows.map((row) => row.map((cell) => serializeInline(cell).replace(/\|/g, "\\|")).join(" | ")).join("\n"),
        };
      case "image":
        return { key, kind: "image", assetId: block.assetId, alt: block.alt, caption: block.caption ?? "", size: block.size ?? "medium" };
    }
  });
}

const lines = (text: string) => text.split("\n").filter((line) => line.trim() !== "");
const cells = (line: string) =>
  line
    .split(/(?<!\\)\|/)
    .map((cell) => cell.replace(/\\\|/g, "|").trim());

/** The document, or the first problem per block (by position) when the markup is invalid. */
export function fromDrafts(drafts: BlockDraft[]): { doc: ContentDoc; problems: Record<string, string> } {
  const problems: Record<string, string> = {};
  const blocks: Block[] = [];
  for (const draft of drafts) {
    try {
      switch (draft.kind) {
        case "paragraph":
          if (draft.text.trim()) blocks.push({ kind: "paragraph", children: parseInline(draft.text) });
          break;
        case "math":
          if (draft.latex.trim()) blocks.push({ kind: "math", latex: draft.latex.trim() });
          break;
        case "list": {
          const items = lines(draft.text).map(parseInline);
          if (items.length) blocks.push({ kind: "list", ordered: draft.ordered, items });
          break;
        }
        case "table": {
          const rows = lines(draft.text).map((line) => cells(line).map(parseInline));
          if (rows.length) blocks.push({ kind: "table", header: draft.header, rows });
          break;
        }
        case "image":
          if (draft.assetId)
            blocks.push({
              kind: "image",
              assetId: draft.assetId,
              alt: draft.alt.trim(),
              ...(draft.caption.trim() ? { caption: draft.caption.trim() } : {}),
              size: draft.size,
            });
          break;
      }
    } catch (error) {
      problems[draft.key] = error instanceof Error ? error.message : "This block could not be read.";
    }
  }
  return { doc: { v: 1, blocks }, problems };
}

/** Blank ids used in a document, in order of appearance. */
export function blanksOf(doc: ContentDoc): string[] {
  const found: string[] = [];
  const visit = (nodes: Inline[]) => nodes.forEach((n) => n.kind === "blank" && !found.includes(n.id) && found.push(n.id));
  for (const block of doc.blocks) {
    if (block.kind === "paragraph") visit(block.children);
    if (block.kind === "list") block.items.forEach(visit);
    if (block.kind === "table") block.rows.forEach((row) => row.forEach(visit));
  }
  return found;
}

/** Plain words of a document, for list excerpts and accessible labels. */
export function plainText(doc: ContentDoc | null | undefined): string {
  const words: string[] = [];
  const visit = (nodes: Inline[]) =>
    nodes.forEach((n) => words.push(n.kind === "text" ? n.text : n.kind === "math" ? n.latex : "____"));
  for (const block of doc?.blocks ?? []) {
    if (block.kind === "paragraph") visit(block.children);
    else if (block.kind === "math") words.push(block.latex);
    else if (block.kind === "list") block.items.forEach(visit);
    else if (block.kind === "table") block.rows.forEach((row) => row.forEach(visit));
    else words.push(block.alt);
  }
  return words.join(" ").replace(/\s+/g, " ").trim();
}

export const hasBody = (doc: ContentDoc | null | undefined) => !!doc && doc.blocks.length > 0;
