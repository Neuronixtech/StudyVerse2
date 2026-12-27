import { listed, type Draft, type Issue, type Saved } from "./paper-model";
import { BY_NUMBER, UNPRINTABLE } from "./printable";

/*
 * Papers are printed in English. The server decides, with this same rule, when a paper is
 * finalized (paper-language.ts of the backend). Here it tells the author while they work.
 */

/** Whether any text in this value cannot be printed. The description of a picture is not. */
export const unprintable = (value: unknown): boolean =>
  typeof value === "string" ? UNPRINTABLE.test(value) : typeof value === "object" && value !== null && Object.entries(value).some(([key, part]) => key !== "alt" && (unprintable(part) || (key === "latex" && BY_NUMBER.test(String(part)))));

const found = (where: string, then: string) => `There is text in another language, or a symbol that cannot be printed, in ${where}. Papers are printed in English only. ${then}`;
const inQuestions = (numbers: number[], of = "") => {
  const one = numbers.length === 1;
  const shown = numbers.length > 20 ? numbers.slice(0, 20).join(", ") + " and more" : listed(numbers.map(String));
  return found(`${of}${one ? "question" : "questions"} ${shown}`, `Replace or remove the ${one ? "question" : "questions"}.`);
};
const inPlaces = (places: (string | false)[]) => {
  const named = places.filter((p) => p !== false);
  return named.length ? [found(listed(named), "Change it there.")] : [];
};

/** What the author can see and correct in the editor. Questions are named by their number in set A. */
export function languageIssues(d: Draft & Partial<Pick<Saved, "passages">>): Issue[] {
  let number = 0;
  return [
    ...inPlaces([unprintable(d.title) && "the title", unprintable(d.subtitle) && "the subtitle", unprintable(d.instructions) && "the general instructions"]).map((text) => ({ text })),
    ...d.sections.flatMap((s, section) => {
      const own: number[] = [];
      const passages: number[] = [];
      for (const { content: c, excerpt, passageId } of s.questions) {
        number++;
        if (unprintable(c ? [c.body, c.options, c.left, c.right] : excerpt)) own.push(number);
        const passage = c?.passage ?? (passageId ? d.passages?.[passageId] : undefined);
        if (passage && unprintable([passage.title, passage.body])) passages.push(number);
      }
      return [
        ...inPlaces([unprintable(s.title) && `the title of section ${section + 1}`, unprintable(s.instructions) && `the instructions of section ${section + 1}`]),
        ...(own.length ? [inQuestions(own)] : []),
        ...(passages.length ? [inQuestions(passages, "the passage of ")] : []),
      ].map((text) => ({ text, section }));
    }),
  ];
}

/** What only a saved draft shows: names kept elsewhere, and answers of which the server tells no more than the number. */
export function hiddenLanguageIssues(paper: Saved): string[] {
  const used = new Set([...paper.subjects, ...paper.sections.flatMap((s) => [s.offeringId, ...s.questions.map((q) => q.offeringId)])]);
  return [
    ...inPlaces([unprintable(paper.institutionName) && "the institution's name"]),
    ...(unprintable(paper.version.offerings.filter((o) => used.has(o.id)).map((o) => o.label)) ? [found("the name of a subject", "Contact Photon Educare.")] : []),
    ...(paper.unprintableQuestions.length ? [inQuestions(paper.unprintableQuestions, "the answer or solution of ")] : []),
  ];
}
