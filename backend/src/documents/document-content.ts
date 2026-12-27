import katex from "katex";
import "katex/contrib/mhchem";
import type { Block, ContentDoc, Inline } from "../questions/question-content.js";

/** Text for HTML and for double-quoted attributes. Everything printed passes through here. */
export const escape = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`).replaceAll("\u00a0", "&nbsp;");

/** A picture ready to print: its embedded bytes and its size in points. */
export type Picture = { uri: string; width: number; height: number };
/** Where a picture stands decides how large it is printed. */
export type Place = "text" | "option";
export type Pictures = (assetId: string, size: ImageSize, place: Place) => Picture;
export type ImageSize = "small" | "medium" | "large";

/** The same limits as when the question was checked and as on screen. */
function math(latex: string, display: boolean) {
  return katex.renderToString(latex, {
    displayMode: display,
    throwOnError: true,
    trust: false,
    strict: "ignore",
    maxSize: 20,
    maxExpand: 500,
    output: "htmlAndMathml",
  });
}

const TAGS = { sup: "sup", sub: "sub", underline: "u", italic: "em", bold: "strong" } as const;

function inline(nodes: readonly Inline[], blanks?: ReadonlyMap<string, number>): string {
  return nodes
    .map((node) => {
      if (node.kind === "math") return math(node.latex, false);
      if (node.kind === "blank") {
        // Numbered only when there are several, as the answers then are.
        const number = (blanks?.size ?? 0) > 1 ? `(${blanks?.get(node.id)})` : "";
        return `<span class="blank">${number}</span>`;
      }
      let html = escape(node.text);
      for (const mark of ["sup", "sub", "underline", "italic", "bold"] as const)
        if (node.marks?.includes(mark)) html = `<${TAGS[mark]}>${html}</${TAGS[mark]}>`;
      return html;
    })
    .join("");
}

/** Shrinks what is wider than its place, such as a long formula or a table of ten columns. */
const fitted = (html: string) => `<div data-fit><div>${html}</div></div>`;

function block(
  b: Block,
  pictures: Pictures,
  place: Place,
  blanks?: ReadonlyMap<string, number>,
): string {
  switch (b.kind) {
    case "paragraph": {
      const html = `<p>${inline(b.children, blanks)}</p>`;
      return b.children.some((n) => n.kind === "math") ? fitted(html) : html;
    }
    case "math":
      return fitted(math(b.latex, true));
    case "list": {
      const tag = b.ordered ? "ol" : "ul";
      return `<${tag}>${b.items.map((i) => `<li>${inline(i, blanks)}</li>`).join("")}</${tag}>`;
    }
    case "table": {
      const row = (cells: Inline[][], tag: string) =>
        `<tr>${cells.map((c) => `<${tag}>${inline(c, blanks)}</${tag}>`).join("")}</tr>`;
      const [first, ...rest] = b.rows;
      const head = b.header ? `<thead>${row(first, "th")}</thead>` : "";
      const body = (b.header ? rest : b.rows).map((r) => row(r, "td")).join("");
      return fitted(`<table class="table">${head}<tbody>${body}</tbody></table>`);
    }
    case "image": {
      const { uri, width, height } = pictures(b.assetId, b.size ?? "medium", place);
      const caption = b.caption ? `<figcaption>${escape(b.caption)}</figcaption>` : "";
      return `<figure><img src="${uri}" alt="${escape(b.alt)}" style="width:${width}pt;height:${height}pt">${caption}</figure>`;
    }
  }
}

/** The blanks of a question, numbered in the order in which they are read. */
export function blankNumbers(doc: ContentDoc): Map<string, number> {
  const found = new Map<string, number>();
  const read = (nodes: readonly Inline[]) => {
    for (const n of nodes) if (n.kind === "blank") found.set(n.id, found.size + 1);
  };
  for (const b of doc.blocks) {
    if (b.kind === "paragraph") read(b.children);
    else if (b.kind === "list") b.items.forEach(read);
    else if (b.kind === "table") b.rows.flat().forEach(read);
  }
  return found;
}

export const contentHtml = (
  doc: ContentDoc,
  pictures: Pictures,
  place: Place = "text",
  blanks?: ReadonlyMap<string, number>,
) => doc.blocks.map((b) => block(b, pictures, place, blanks)).join("");

/** Every picture a document shows, with the size it is shown at. */
export const picturesOf = (doc: ContentDoc) =>
  doc.blocks.flatMap((b) =>
    b.kind === "image" ? [{ assetId: b.assetId, size: b.size ?? ("medium" as const) }] : [],
  );
