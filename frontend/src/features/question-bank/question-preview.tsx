"use client";

import { memo } from "react";
import { Check } from "lucide-react";
import { Badge, type Tone } from "@/components/ui/badge";
import {
  DIFFICULTY_LABEL,
  FORMAT_LABEL,
  LANGUAGE_LABEL,
  STRUCTURE_LABEL,
  type Answer,
  questionBank,
  type ContentDoc,
  type Difficulty,
  type PassageView,
  type Placement,
  type QuestionContent,
  type QuestionUsage,
} from "@/lib/question-bank-client";
import { formatDay } from "@/lib/institution-client";
import { cn, counted } from "@/lib/utils";
import { ContentView } from "./content-view";
import { plainText } from "./markup";

export const DIFFICULTY_TONE: Record<Difficulty, Tone> = { EASY: "green", MEDIUM: "amber", HARD: "red" };
export const optionLetter = (i: number) => String.fromCharCode(65 + i);

export function placementText(p: Placement) {
  return [p.subject.name, p.chapter?.name, p.topic?.name].filter(Boolean).join(" › ");
}

/** Format, structure, difficulty and language, as badges. */
export function QuestionBadges({ question, className }: { question: Pick<QuestionContent, "format" | "structures" | "difficulty" | "language">; className?: string }) {
  return (
    <span className={cn("flex flex-wrap items-center gap-1.5", className)}>
      <Badge size="xs" tone="brand">
        {FORMAT_LABEL[question.format]}
      </Badge>
      {question.structures.map((s) => (
        <Badge key={s} size="xs" tone="violet">
          {STRUCTURE_LABEL[s]}
        </Badge>
      ))}
      {question.difficulty && (
        <Badge size="xs" tone={DIFFICULTY_TONE[question.difficulty]}>
          {DIFFICULTY_LABEL[question.difficulty]}
        </Badge>
      )}
      {question.language !== "en" && (
        <Badge size="xs" tone="slate">
          {LANGUAGE_LABEL[question.language]}
        </Badge>
      )}
    </span>
  );
}

/**
 * Passage, stem, options and match columns. "cards" outlines each option for reading and
 * checking on screen; "plain" sets them as a printed paper does: A), B), …
 */
export function QuestionBody({
  question,
  imageSrc,
  blankLabel,
  correct,
  look = "cards",
}: {
  question: QuestionContent;
  imageSrc: (assetId: string) => string;
  blankLabel?: (id: string) => string;
  correct?: ReadonlySet<string>;
  look?: "cards" | "plain";
}) {
  const plain = look === "plain";
  const mark = (letter: string) => <span className={cn("shrink-0", !plain && "font-semibold text-slate-500")}>{plain ? `${letter})` : `${letter}.`}</span>;
  // Short choices sit side by side where there is room, as on a printed paper.
  const within = (length: number) =>
    plain && question.options.every(({ body }) => body.blocks.length === 1 && (body.blocks[0].kind === "paragraph" ? plainText(body).length <= length : body.blocks[0].kind === "image" && body.blocks[0].size === "small"));
  return (
    <>
      {question.passage && <PassageBox passage={question.passage} imageSrc={imageSrc} />}
      <ContentView doc={question.body} imageSrc={imageSrc} blankLabel={blankLabel} className="text-fg" />
      {question.options.length > 0 && (
        <div className="@container">
          <ol className={plain ? cn("grid gap-x-6 gap-y-1.5", within(32) && "@md:grid-cols-2", within(14) && "@xl:grid-cols-4") : "space-y-2"} aria-label="Options">
            {question.options.map((o, i) => {
              const right = correct?.has(o.id);
              return (
                <li
                  key={o.id}
                  className={cn(
                    "flex min-w-0 gap-2",
                    !plain && "gap-3 rounded-lg border px-3 py-2",
                    !plain && (right ? "border-green-500 bg-green-50 dark:bg-green-500/10" : "border-line"),
                  )}
                >
                  {mark(optionLetter(i))}
                  <ContentView doc={o.body} imageSrc={imageSrc} className="min-w-0 flex-1" />
                  {right && <Check className="size-4 shrink-0 text-green-600" aria-label="Correct" />}
                </li>
              );
            })}
          </ol>
        </div>
      )}
      {question.format === "MATCH" && plain && (
        <table className="w-full table-fixed border-collapse">
          <thead>
            <tr>
              {["Column I", "Column II"].map((name) => (
                <th key={name} scope="col" className="border border-current px-1.5 py-1 text-left font-bold">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: Math.max(question.left.length, question.right.length) }, (_, i) => (
              <tr key={i}>
                {([question.left[i], question.right[i]] as const).map((o, side) => (
                  <td key={side} className="border border-current px-1.5 py-1 align-top">
                    {o && (
                      <div className="flex min-w-0 gap-2">
                        {mark(side ? String(i + 1) : optionLetter(i))}
                        <ContentView doc={o.body} imageSrc={imageSrc} className="min-w-0 flex-1" />
                      </div>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {question.format === "MATCH" && !plain && (
        <div className="@container">
          <div className="grid gap-3 @md:grid-cols-2">
            {(["left", "right"] as const).map((side) => (
              <ol key={side} className="min-w-0 space-y-2" aria-label={side === "left" ? "Column I" : "Column II"}>
                <li className="text-xs font-bold tracking-wide text-slate-500 uppercase">{side === "left" ? "Column I" : "Column II"}</li>
                {question[side].map((o, i) => (
                  <li key={o.id} className="flex min-w-0 gap-3 rounded-lg border border-line px-3 py-2">
                    {mark(side === "left" ? optionLetter(i) : `${i + 1}`)}
                    <ContentView doc={o.body} imageSrc={imageSrc} className="min-w-0 flex-1" />
                  </li>
                ))}
              </ol>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

/** A shared passage in a tinted box, or plain where the page around it draws the frame. */
export function PassageBox({ passage, imageSrc, plain }: { passage: PassageView; imageSrc: (assetId: string) => string; plain?: boolean }) {
  return (
    <section className={plain ? undefined : "rounded-xl border border-line bg-slate-50 p-4 text-sm dark:bg-white/5"} aria-label="Passage">
      <p className="mb-2 font-semibold text-fg">{passage.title}</p>
      <ContentView doc={passage.body} imageSrc={imageSrc} lang={passage.language} />
    </section>
  );
}

/**
 * A question in a list: the stem apart from its labelled options, with mathematics,
 * tables and images rendered. Kept from rendering again while a list around it changes.
 */
export const QuestionSummary = memo(function QuestionSummary({ question, stemOnly }: { question: QuestionContent; stemOnly?: boolean }) {
  return (
    <div className="space-y-2 text-sm" lang={question.language}>
      {question.passage && !stemOnly && (
        <p className="text-xs text-slate-500">
          Reads with the passage <span className="font-semibold text-fg">{question.passage.title}</span>
        </p>
      )}
      <QuestionBody
        look="plain"
        imageSrc={questionBank.imageUrl}
        question={{ ...question, passage: null, ...(stemOnly ? { options: [], left: [], right: [], format: "SINGLE" } : {}) }}
      />
    </div>
  );
});
/** Words that name a question to assistive technology, without its options. */
export const questionName = (q: Pick<QuestionContent, "body">) => {
  const words = plainText(q.body);
  return words.length > 90 ? words.slice(0, 90).trimEnd() + "…" : words || "diagram question";
};

/**
 * A question as a candidate sees it. With `answer` (only ever passed to administrators
 * who may read answers) the key and solution are shown too.
 */
export function QuestionPreview({
  question,
  imageSrc,
  answer,
  solution,
  pyq,
  marks,
}: {
  question: QuestionContent;
  imageSrc: (assetId: string) => string;
  answer?: Answer | null;
  solution?: ContentDoc | null;
  pyq?: { examName: string | null; examYear: number | null; examSession?: string | null }[];
  marks?: { marks: string | null; negativeMarks: string | null };
}) {
  const correct = new Set(answer?.kind === "single" ? [answer.optionId] : answer?.kind === "multiple" ? answer.optionIds : []);
  const lang = question.language;
  const blankLabel = answer?.kind === "blank" ? (id: string) => answer.blanks[id]?.join(" / ") ?? "" : undefined;
  const leftIndex = new Map(question.left.map((o, i) => [o.id, i]));
  const rightIndex = new Map(question.right.map((o, i) => [o.id, i]));
  return (
    <article className="space-y-4" lang={lang}>
      <div className="flex flex-wrap items-center gap-2">
        <QuestionBadges question={question} />
        {pyq?.filter((p) => p.examName).map((p, i) => (
          <Badge key={i} size="xs" tone="sky">
            {p.examName} {p.examYear}
            {p.examSession ? ` · ${p.examSession}` : ""}
          </Badge>
        ))}
        {marks?.marks && (
          <span className="text-xs text-slate-500">
            +{marks.marks}
            {marks.negativeMarks && Number(marks.negativeMarks) > 0 ? ` / −${marks.negativeMarks}` : ""} marks
          </span>
        )}
      </div>

      <QuestionBody question={question} imageSrc={imageSrc} blankLabel={blankLabel} correct={correct} />

      {answer && (
        <section className="space-y-2 rounded-xl border border-green-300 bg-green-50/60 p-4 text-sm dark:border-green-500/30 dark:bg-green-500/5" aria-label="Answer key">
          <p className="font-semibold text-green-800 dark:text-green-300">Answer key</p>
          {answer.kind === "single" && <p>{optionLetter(question.options.findIndex((o) => o.id === answer.optionId))}</p>}
          {answer.kind === "multiple" && (
            <p>{question.options.flatMap((o, i) => (answer.optionIds.includes(o.id) ? [optionLetter(i)] : [])).join(", ")}</p>
          )}
          {answer.kind === "numerical" && (
            <p>
              {answer.value}
              {answer.unit ? ` ${answer.unit}` : ""}
              {answer.tolerance ? ` (± ${answer.tolerance})` : ""}
            </p>
          )}
          {answer.kind === "blank" &&
            Object.entries(answer.blanks).map(([id, accepted]) => (
              <p key={id}>
                {id}: {accepted.join(" / ")}
              </p>
            ))}
          {answer.kind === "match" && (
            <p>
              {Object.entries(answer.pairs)
                .map(([l, r]) => `${optionLetter(leftIndex.get(l) ?? -1)} → ${(rightIndex.get(r) ?? -1) + 1}`)
                .toSorted()
                .join(", ")}
            </p>
          )}
          {answer.kind === "descriptive" &&
            (answer.guide ? <ContentView doc={answer.guide} imageSrc={imageSrc} /> : <p className="text-slate-500">No marking guide.</p>)}
        </section>
      )}
      {solution && solution.blocks.length > 0 && (
        <section className="space-y-2 rounded-xl border border-line p-4 text-sm" aria-label="Solution">
          <p className="font-semibold text-fg">Solution</p>
          <ContentView doc={solution} imageSrc={imageSrc} />
        </section>
      )}
    </article>
  );
}

/** "Used in 3 papers, last on 12 Dec 2026 in Weekly test 3" */
export function usedText({ uses, lastUsedAt, papers }: Pick<QuestionUsage, "uses" | "lastUsedAt" | "papers">) {
  // Papers of a category that is no longer licensed are counted and not named.
  const last = papers.find((p) => p.usedAt === lastUsedAt);
  return `Used in ${uses === 1 ? "a paper" : counted(uses, "paper") + ", last"} on ${formatDay(lastUsedAt)}${last ? `: ${last.title || "Untitled paper"}` : ""}`;
}
