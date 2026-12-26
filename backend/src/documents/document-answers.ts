import type { ContentDoc } from "../questions/question-content.js";
import type { Answer } from "../questions/question-rules.js";
import { blankNumbers } from "./document-content.js";

export type Answered = {
  body: ContentDoc;
  options: { id: string }[];
  left: { id: string }[];
  right: { id: string }[];
};

export const letter = (index: number) => String.fromCharCode(65 + index);

/** The ids of the correct options of a question that has options. */
export const correctOptions = (answer: Answer | null): ReadonlySet<string> =>
  new Set(
    answer?.kind === "single"
      ? [answer.optionId]
      : answer?.kind === "multiple"
        ? answer.optionIds
        : [],
  );

const place = (list: { id: string }[], id: string) => {
  const at = list.findIndex((o) => o.id === id);
  if (at < 0) throw new Error("An answer names an option that its question does not have.");
  return at;
};

/** The same answer whatever its spaces, its minus sign, or the capital that begins a word. */
const spelling = (answer: string) =>
  answer
    .replace(/\s+/g, " ")
    .replace(/^\u2212(?=[\d.])/, "-")
    .replace(/^\+(?=\d+(\.\d+)?$)/, "")
    .replace(/(?<![\p{L}\p{N}])\p{Lu}(?=\p{Ll}{3,}(?![\p{L}\p{N}]))/gu, (c) => c.toLowerCase());

/**
 * The accepted answers of a blank, each once and as its author first wrote it. Only
 * spellings are compared. "7.0" beside "7", "1/2" beside "0.5" or "Co" beside "CO" may be
 * accepted for a reason, so all of them are printed.
 */
const distinct = (accepted: readonly string[]) => {
  const spellings = accepted.map(spelling);
  return accepted.filter((_, i) => spellings.indexOf(spellings[i]) === i);
};

/**
 * The answer as the key prints it, or null when only the solution can say it. Options are
 * named by the letters of the frozen paper, whose order never changes. An answer that does
 * not fit its question is an error: a wrong key must never be printed.
 */
export function answerText(question: Answered, answer: Answer | null): string | null {
  switch (answer?.kind) {
    case "single":
      return letter(place(question.options, answer.optionId));
    case "multiple":
      return answer.optionIds
        .map((id) => letter(place(question.options, id)))
        .toSorted()
        .join(", ");
    case "numerical":
      return (
        answer.value.replace(/^-/, "\u2212") +
        (answer.unit ? " " + answer.unit : "") +
        (answer.tolerance ? ` (\u00b1 ${answer.tolerance})` : "")
      );
    case "blank": {
      const numbers = blankNumbers(question.body);
      return [...numbers]
        .map(([id, number]) => {
          const accepted = distinct(answer.blanks[id] ?? []).join(" / ");
          if (!accepted) throw new Error("A blank has no answer.");
          return numbers.size > 1 ? `(${number}) ${accepted}` : accepted;
        })
        .join("; ");
    }
    case "match":
      return question.left
        .map(({ id }, i) => `${letter(i)}-${place(question.right, answer.pairs[id] ?? "") + 1}`)
        .join(", ");
    default:
      return null;
  }
}
