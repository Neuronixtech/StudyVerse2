"use client";

import "katex/dist/katex.min.css";
import katex from "katex";
import "katex/contrib/mhchem";
import { Fragment, useMemo, type ReactNode } from "react";
import type { Block, ContentDoc, Inline } from "@/lib/question-bank-client";
import { cn } from "@/lib/utils";

/** Commands the server refuses too: nothing in a question may link, load or redefine. */
const FORBIDDEN =
  /\\(href|url|includegraphics|html[A-Za-z]*|class|cssId|style|data|input|include|write|immediate|openout|def|gdef|edef|xdef|let|newcommand|renewcommand|providecommand|DeclareMathOperator)(?![A-Za-z])/;

/** KaTeX output, or the reason it cannot be shown. trust:false keeps links and HTML out. */
export function renderMath(latex: string, display: boolean): { html?: string; problem?: string } {
  if (FORBIDDEN.test(latex)) return { problem: "uses a command that is not allowed" };
  try {
    return {
      html: katex.renderToString(latex, {
        displayMode: display,
        throwOnError: true,
        trust: false,
        strict: "ignore",
        maxSize: 20,
        maxExpand: 500,
        output: "htmlAndMathml",
      }),
    };
  } catch (error) {
    return { problem: error instanceof Error ? error.message.replace(/^KaTeX parse error: /, "") : "is not valid" };
  }
}

export function MathView({ latex, display = false }: { latex: string; display?: boolean }) {
  const rendered = useMemo(() => renderMath(latex, display), [latex, display]);
  if (rendered.problem)
    return (
      <code className="rounded bg-red-50 px-1 text-red-700 dark:bg-red-500/10 dark:text-red-300" title={rendered.problem}>
        {latex}
      </code>
    );
  // KaTeX escapes every character of the expression; with trust:false it emits no links or raw HTML.
  const Tag = display ? "div" : "span";
  return <Tag className={display ? "my-2 overflow-x-auto overflow-y-hidden py-1" : undefined} dangerouslySetInnerHTML={{ __html: rendered.html ?? "" }} />;
}

function InlineView({ nodes, blankLabel }: { nodes: Inline[]; blankLabel?: (id: string) => ReactNode }) {
  return (
    <>
      {nodes.map((node, i) => {
        if (node.kind === "math") return <MathView key={i} latex={node.latex} />;
        if (node.kind === "blank")
          return (
            <span key={i} className="mx-1 inline-block min-w-16 border-b-2 border-slate-400 text-center text-sm text-slate-500" aria-label={`Blank ${node.id}`}>
              {blankLabel ? blankLabel(node.id) : " "}
            </span>
          );
        let content: ReactNode = node.text;
        const marks = node.marks ?? [];
        if (marks.includes("sup")) content = <sup>{content}</sup>;
        if (marks.includes("sub")) content = <sub>{content}</sub>;
        if (marks.includes("underline")) content = <u>{content}</u>;
        if (marks.includes("italic")) content = <em>{content}</em>;
        if (marks.includes("bold")) content = <strong>{content}</strong>;
        return <Fragment key={i}>{content}</Fragment>;
      })}
    </>
  );
}

const IMAGE_SIZE = { small: "max-w-[12rem]", medium: "max-w-sm", large: "max-w-full" } as const;

function BlockView({ block, imageSrc, blankLabel }: { block: Block; imageSrc: (assetId: string) => string; blankLabel?: (id: string) => ReactNode }) {
  switch (block.kind) {
    case "paragraph":
      return (
        // A formula wider than the page scrolls inside its own paragraph.
        <p className={cn("whitespace-pre-wrap", block.children.some((n) => n.kind === "math") && "-my-1 overflow-x-auto overflow-y-hidden py-1")}>
          <InlineView nodes={block.children} blankLabel={blankLabel} />
        </p>
      );
    case "math":
      return <MathView latex={block.latex} display />;
    case "list": {
      const List = block.ordered ? "ol" : "ul";
      return (
        <List className={cn("ml-5 space-y-1", block.ordered ? "list-decimal" : "list-disc")}>
          {block.items.map((item, i) => (
            <li key={i}>
              <InlineView nodes={item} blankLabel={blankLabel} />
            </li>
          ))}
        </List>
      );
    }
    case "table":
      return (
        <div className="overflow-x-auto">
          <table className="border-collapse text-sm">
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, c) => {
                    const Cell = block.header && r === 0 ? "th" : "td";
                    return (
                      <Cell key={c} className="border border-line px-3 py-1.5 text-left align-top">
                        <InlineView nodes={cell} blankLabel={blankLabel} />
                      </Cell>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "image":
      return (
        <figure className="my-2">
          {/* Private images come from the API, which checks access on every request. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={imageSrc(block.assetId)} alt={block.alt} loading="lazy" className={cn("h-auto w-full rounded-lg border border-line bg-white", IMAGE_SIZE[block.size ?? "medium"])} />
          {block.caption && <figcaption className="mt-1 text-xs text-slate-500">{block.caption}</figcaption>}
        </figure>
      );
  }
}

/** "(1)", "(2)" for blanks in the order in which they are read, or nothing for a single one. */
export function blankNumber(doc: ContentDoc) {
  const inlines = doc.blocks.flatMap((b) => (b.kind === "paragraph" ? b.children : b.kind === "list" ? b.items.flat() : b.kind === "table" ? b.rows.flat(2) : []));
  const ids = inlines.flatMap((n) => (n.kind === "blank" ? [n.id] : []));
  return (id: string) => (ids.length > 1 ? `(${ids.indexOf(id) + 1})` : "\u00a0");
}

/**
 * Renders a structured content document. The same model will feed the paper PDF and the
 * presenter; nothing here interprets HTML from the document.
 */
export function ContentView({
  doc,
  imageSrc,
  blankLabel,
  className,
  lang,
}: {
  doc: ContentDoc | null | undefined;
  imageSrc: (assetId: string) => string;
  blankLabel?: (id: string) => ReactNode;
  className?: string;
  lang?: string;
}) {
  if (!doc?.blocks.length) return null;
  return (
    <div className={cn("min-w-0 space-y-2 leading-relaxed wrap-anywhere", className)} lang={lang}>
      {doc.blocks.map((block, i) => (
        <BlockView key={i} block={block} imageSrc={imageSrc} blankLabel={blankLabel} />
      ))}
    </div>
  );
}
