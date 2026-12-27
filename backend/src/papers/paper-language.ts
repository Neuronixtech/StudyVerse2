import type { Transaction } from "../identity/security.js";
import type { StoredSnapshot } from "./paper-snapshot.js";
import { BY_NUMBER, UNPRINTABLE } from "./printable.js";

/** Whether any text in this value cannot be printed. The description of a picture is not. */
export const unprintable = (value: unknown): boolean =>
  typeof value === "string"
    ? UNPRINTABLE.test(value)
    : typeof value === "object" &&
      value !== null &&
      Object.entries(value).some(
        ([key, part]) =>
          key !== "alt" && (unprintable(part) || (key === "latex" && BY_NUMBER.test(String(part)))),
      );

/**
 * The revisions of a paper whose answer or solution cannot be printed. Only their ids
 * leave this function: an institution must not read an answer in a message about it.
 */
export async function unprintableSecrets(
  tx: Transaction,
  revisionIds: string[],
): Promise<ReadonlySet<string>> {
  const rows = await tx.questionSecret.findMany({
    where: { revisionId: { in: revisionIds } },
    select: { revisionId: true, answer: true, solution: true },
  });
  return new Set(rows.filter((r) => unprintable([r.answer, r.solution])).map((r) => r.revisionId));
}

export const revisionsOf = (paper: StoredSnapshot) =>
  paper.sections.flatMap((s) => s.questions.map((q) => q.revisionId));

/** The numbers, in set A, of the questions whose answer or solution cannot be printed. */
export const numbersOf = (paper: StoredSnapshot, revisions: ReadonlySet<string>) =>
  revisionsOf(paper).flatMap((id, i) => (revisions.has(id) ? [i + 1] : []));

const listed = (parts: readonly string[]) =>
  parts.length > 1 ? parts.slice(0, -1).join(", ") + " and " + parts.at(-1) : parts[0];
const shown = (numbers: readonly number[]) =>
  (numbers.length === 1 ? "question " : "questions ") +
  (numbers.length > 20
    ? numbers.slice(0, 20).join(", ") + " and more"
    : listed(numbers.map(String)));
const WHAT = "text in another language, or a symbol that cannot be printed";
const RULE = "Papers are printed in English only.";

/** What to correct before this paper can be printed: where, never what is written there. */
export function languageProblems(paper: StoredSnapshot, secrets: ReadonlySet<string>): string[] {
  const places = [
    unprintable(paper.institutionName) && "the institution's name",
    unprintable(paper.title) && "the title",
    unprintable(paper.subtitle) && "the subtitle",
    unprintable(paper.instructions) && "the general instructions",
    ...paper.sections.flatMap((s, i) => [
      unprintable(s.title) && `the title of section ${i + 1}`,
      unprintable(s.instructions) && `the instructions of section ${i + 1}`,
    ]),
    unprintable(paper.footer) && "the line under the paper",
  ].filter((p) => p !== false);
  const all = paper.sections.flatMap((s) => s.questions);
  const where = (wrong: (question: (typeof all)[number]) => unknown) =>
    all.flatMap((q, i) => (unprintable(wrong(q)) ? [i + 1] : []));
  const parts = [
    {
      of: "",
      numbers: where(({ content: c }) => c && [c.body, c.options, c.left, c.right]),
    },
    {
      of: "the passage of ",
      numbers: where(({ passageId }) => {
        const passage = passageId ? paper.passages[passageId] : undefined;
        return passage && [passage.title, passage.body];
      }),
    },
    { of: "the answer or solution of ", numbers: numbersOf(paper, secrets) },
  ].filter((p) => p.numbers.length);
  return [
    ...(places.length ? [`There is ${WHAT}, in ${listed(places)}. ${RULE} Change it there.`] : []),
    ...(unprintable(paper.version.offerings.map((o) => o.label))
      ? [`There is ${WHAT}, in the name of a subject. ${RULE} Contact Photon Educare.`]
      : []),
    ...parts.map(
      ({ of, numbers }) =>
        `There is ${WHAT}, in ${of}${shown(numbers)}. ${RULE} Replace or remove ${numbers.length === 1 ? "the question" : "the questions"}.`,
    ),
  ];
}
