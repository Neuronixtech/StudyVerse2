import type { QuestionContent, BankRow, PassageView } from "@/lib/question-bank-client";
import { identityApi } from "@/lib/identity-client";
import type { Page } from "@/lib/taxonomy-client";

export type Selection = {
  revisionId: string;
  itemId: string;
  offeringId: string;
  format: string;
  difficulty: string | null;
  passageId: string | null;
  excerpt: string;
  marks: number | null;
  content?: QuestionContent | null;
};
export type Section = {
  title: string;
  instructions: string;
  offeringId: string | null;
  format: string | null;
  marks: number;
  negative: number;
  answerCount: number | null;
  questions: Selection[];
};
export type Draft = {
  title: string;
  subtitle: string;
  examDate: string | null;
  minutes: number | null;
  maximum: number | null;
  instructions: string;
  categoryId: string;
  versionId: string;
  subjects: string[];
  sections: Section[];
};
export type Saved = Draft & {
  id: string;
  edit: number;
  institutionName: string;
  passages: Record<string, PassageView>;
  version: {
    state: string;
    edition: number;
    syllabus: {
      name: string;
      academicYear: string;
      programme: {
        board: { name: string } | null;
        level: { name: string } | null;
      };
    };
    offerings: { id: string; label: string }[];
  };
};
type Row = {
  id: string;
  edit: number;
  title: string;
  category: string;
  subjects: string[];
  updatedAt: string;
  method: string;
  presented: number;
  total: number;
  status: string;
};
const base = "institution/papers";
export const api = {
  list: (offset: number) => identityApi<Page<Row>>(base + "?offset=" + offset),
  get: (id: string) => identityApi<Saved>(base + "/" + id),
  save: (id: string | undefined, expectedEdit: number, d: Draft) =>
    identityApi<{ id: string; edit: number; issues: string[] }>(id ? base + "/" + id : base, id ? "PUT" : "POST", {
      title: d.title,
      subtitle: d.subtitle,
      categoryId: d.categoryId,
      versionId: d.versionId,
      subjects: d.subjects,
      examDate: d.examDate,
      minutes: d.minutes,
      maximum: d.maximum,
      instructions: d.instructions,
      expectedEdit,
      sections: d.sections.map((s) => ({
        title: s.title,
        instructions: s.instructions,
        offeringId: s.offeringId,
        format: s.format,
        marks: s.marks,
        negative: s.negative,
        answerCount: s.answerCount,
        questions: s.questions.map(({ revisionId, marks }) => ({
          revisionId,
          marks,
        })),
      })),
    }),
  discard: (id: string, expectedEdit: number) =>
    identityApi<{ id: string }>(base + "/" + id + "/discard", "POST", {
      expectedEdit,
    }),
};
export const newSection = (n: number): Section => ({
  title: "Section " + n,
  instructions: "",
  offeringId: null,
  format: null,
  marks: 100,
  negative: 0,
  answerCount: null,
  questions: [],
});
export const newDraft = (): Draft => ({
  title: "",
  subtitle: "",
  examDate: null,
  minutes: null,
  maximum: null,
  instructions: "",
  categoryId: "",
  versionId: "",
  subjects: [],
  sections: [newSection(1)],
});
export const fromBank = (q: BankRow): Selection => ({
  revisionId: q.revisionId,
  itemId: q.id,
  offeringId: q.placement.subject.id,
  format: q.format,
  difficulty: q.difficulty,
  passageId: q.passage?.id ?? null,
  excerpt: q.excerpt,
  marks: null,
});
export const compatible = (s: Section, q: Selection) =>
  (!s.offeringId || s.offeringId === q.offeringId) && (!s.format || s.format === q.format);
/** A section's name as the API reports it; an untitled section is known by its place. */
export const sectionLabel = (s: Section, i: number) => s.title.trim() || "Section " + (i + 1);
/** Every question placed outside the current section, with a name that identifies its owner. */
export function placedElsewhere(all: Section[], current: number) {
  const labels = all.map(sectionLabel);
  return new Map(
    all.flatMap((s, i) => {
      if (i === current) return [];
      const shared = labels.filter((label) => label === labels[i]).length > 1;
      const owner = shared ? labels[i] + " (section " + (i + 1) + " of the paper)" : labels[i];
      return s.questions.map((q) => [q.itemId, owner] as const);
    }),
  );
}
export const groupKey = (q: Selection) => q.passageId ?? q.itemId;
export function groups(questions: Selection[]) {
  const result = new Map<string, Selection[]>();
  questions.forEach((q) => {
    const key = groupKey(q);
    const group = result.get(key);
    if (group) group.push(q);
    else result.set(key, [q]);
  });
  return [...result.values()];
}
export function summary(d: Draft) {
  let presented = 0,
    answered = 0,
    total = 0;
  const issues: string[] = [];
  if (!d.title.trim()) issues.push("Enter an examination title.");
  if (!d.sections.length) issues.push("Add a section.");
  for (const [i, s] of d.sections.entries()) {
    const label = sectionLabel(s, i);
    const n = s.questions.length,
      k = Math.min(s.answerCount ?? n, n);
    const marks = s.questions.map((q) => q.marks ?? s.marks);
    if (!s.title.trim()) issues.push("Name section " + (i + 1) + ".");
    if (!n || (s.answerCount ?? n) > n) issues.push("Add more questions to " + label + ".");
    if (s.questions.some((q) => q.content === null)) issues.push("Replace unavailable questions in " + label + ".");
    if (s.questions.some((q) => !compatible(s, q) || (d.subjects.length && !d.subjects.includes(q.offeringId))))
      issues.push("Review question eligibility in " + label + ".");
    if (k < n && new Set(marks).size > 1) issues.push("Optional questions must have equal marks in " + label + ".");
    else total += k < n ? k * marks[0] : marks.reduce((a, b) => a + b, 0);
    presented += n;
    answered += k;
  }
  if (d.maximum != null && total !== d.maximum) issues.push("Maximum marks differ from the section total.");
  return { presented, answered, total, issues };
}
export const points = (minor: number) => String(minor / 100);
export function swap<T>(items: T[], a: number, b: number) {
  const copy = [...items];
  [copy[a], copy[b]] = [copy[b], copy[a]];
  return copy;
}
