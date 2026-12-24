import type { QuestionContent, BankRow, PassageView } from "@/lib/question-bank-client";
import { identityApi } from "@/lib/identity-client";
import type { Page } from "@/lib/taxonomy-client";
import { counted } from "@/lib/utils";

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
/** What a candidate-facing sheet needs: a saved draft, or the one being edited. */
export type Printable = Draft & Pick<Saved, "institutionName" | "passages"> & { version: Pick<Saved["version"], "state" | "offerings"> };
export type PaperRow = {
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
/** Exactly what a save sends: pinned revisions and settings, never question content. */
const body = (d: Draft) => ({
  title: d.title,
  subtitle: d.subtitle,
  categoryId: d.categoryId,
  versionId: d.versionId,
  subjects: d.subjects,
  examDate: d.examDate,
  minutes: d.minutes,
  maximum: d.maximum,
  instructions: d.instructions,
  sections: d.sections.map((s) => ({
    title: s.title,
    instructions: s.instructions,
    offeringId: s.offeringId,
    format: s.format,
    marks: s.marks,
    negative: s.negative,
    answerCount: s.answerCount,
    questions: s.questions.map(({ revisionId, marks }) => ({ revisionId, marks })),
  })),
});
export const api = {
  list: (offset: number) => identityApi<Page<PaperRow>>(base + "?offset=" + offset),
  get: (id: string) => identityApi<Saved>(base + "/" + id),
  save: (id: string | undefined, expectedEdit: number, d: Draft) =>
    identityApi<{ id: string; edit: number; issues: string[] }>(id ? base + "/" + id : base, id ? "PUT" : "POST", {
      ...body(d),
      expectedEdit,
    }),
  discard: (id: string, expectedEdit: number) =>
    identityApi<{ id: string }>(base + "/" + id + "/discard", "POST", {
      expectedEdit,
    }),
};
/** Whether two drafts would be stored alike (the server trims the title). */
export const sameDraft = (a: Draft, b: Draft) => {
  const stored = (d: Draft) => JSON.stringify(body({ ...d, title: d.title.trim() }));
  return stored(a) === stored(b);
};
/**
 * After a save whose answer never arrived, finds out whether the server kept it, so a
 * retry neither adds a second paper nor mistakes our own save for a colleague's.
 */
export async function findOwnSave(id: string | undefined, sent: Draft): Promise<{ id: string; edit: number } | null> {
  if (id) {
    const latest = await api.get(id);
    return sameDraft(latest, sent) ? { id, edit: latest.edit } : null;
  }
  const presented = sent.sections.reduce((n, s) => n + s.questions.length, 0);
  const recent = (await api.list(0)).items.filter(
    (row) =>
      row.edit === 1 &&
      row.title === sent.title.trim() &&
      row.presented === presented &&
      Date.now() - Date.parse(row.updatedAt) < 15 * 60_000,
  );
  for (const row of recent.slice(0, 3)) {
    const found = await api.get(row.id);
    if (sameDraft(found, sent)) return { id: row.id, edit: found.edit };
  }
  return null;
}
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
  // Only what the page renders: no source, year or remark is carried into the paper.
  content: {
    format: q.format,
    structures: q.structures,
    difficulty: q.difficulty,
    language: q.language,
    body: q.body,
    options: q.options,
    left: q.left,
    right: q.right,
    passage: q.passage,
    passageOrder: q.passageOrder,
  },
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
/** Marks that differ among questions a candidate may choose between, and how to make them equal. */
export type Equalize = { target: number; changes: { itemId: string; number: number; from: number }[] };
export function unequalMarks(s: Section, firstNumber = 1): Equalize | null {
  if ((s.answerCount ?? s.questions.length) >= s.questions.length) return null;
  const marks = s.questions.map((q) => q.marks ?? s.marks);
  const counts = new Map<number, number>();
  for (const m of marks) counts.set(m, (counts.get(m) ?? 0) + 1);
  if (counts.size < 2) return null;
  // The value most questions already carry; the section's own value when that is a tie.
  const most = Math.max(...counts.values());
  const target = counts.get(s.marks) === most ? s.marks : [...counts].find(([, n]) => n === most)![0];
  return {
    target,
    changes: s.questions.flatMap((q, i) => (marks[i] === target ? [] : [{ itemId: q.itemId, number: firstNumber + i, from: marks[i] }])),
  };
}
export const equalized = (s: Section, target: number): Selection[] =>
  s.questions.map((q) => ({ ...q, marks: target === s.marks ? null : target }));

export type Issue = {
  text: string;
  /** More for the person editing, such as which questions or how far off a total is. */
  hint?: string;
  /** The section to open; without one the issue is in the examination details. */
  section?: number;
  /** The server refuses the save until this is resolved. */
  blocking?: boolean;
  equalize?: Equalize;
};
export function summary(d: Draft) {
  let presented = 0,
    answered = 0,
    total = 0;
  const problems: Issue[] = [];
  const sections: { label: string; first: number; presented: number; answered: number; total: number; equalize: Equalize | null }[] = [];
  if (!d.title.trim()) problems.push({ text: "Enter an examination title." });
  if (!d.sections.length) problems.push({ text: "Add a section.", section: 0 });
  for (const [i, s] of d.sections.entries()) {
    const label = sectionLabel(s, i);
    const n = s.questions.length,
      k = Math.min(s.answerCount ?? n, n);
    const marks = s.questions.map((q) => q.marks ?? s.marks);
    if (!s.title.trim()) problems.push({ text: "Name section " + (i + 1) + ".", section: i });
    if (s.marks < 1) problems.push({ text: "Enter the marks for each question in " + label + ".", section: i, blocking: true });
    if (s.offeringId && d.subjects.length && !d.subjects.includes(s.offeringId))
      problems.push({
        text: "Choose a subject of this paper for " + label + ".",
        hint: "The section's subject is no longer among the paper's subjects.",
        section: i,
        blocking: true,
      });
    if (!n || (s.answerCount ?? n) > n)
      problems.push({
        text: "Add more questions to " + label + ".",
        hint: n ? `It asks for ${s.answerCount} answers and has ${counted(n, "question")}.` : undefined,
        section: i,
      });
    if (s.questions.some((q) => q.content === null))
      problems.push({ text: "Replace unavailable questions in " + label + ".", section: i });
    const unfit = s.questions.flatMap((q, j) =>
      !compatible(s, q) || (d.subjects.length && !d.subjects.includes(q.offeringId)) ? [presented + j + 1] : [],
    );
    if (unfit.length)
      problems.push({
        text: "Review question eligibility in " + label + ".",
        hint: `${unfit.length === 1 ? "Question" : "Questions"} ${unfit.join(", ")} ${unfit.length === 1 ? "does" : "do"} not match the subject or format chosen.`,
        section: i,
        blocking: true,
      });
    const equalize = unequalMarks(s, presented + 1);
    if (equalize)
      problems.push({
        text: "Optional questions must have equal marks in " + label + ".",
        hint: "Candidates choose which questions to answer, so every question here must carry the same marks.",
        section: i,
        blocking: true,
        equalize,
      });
    const sum = k < n ? k * (equalize?.target ?? marks[0]) : marks.reduce((a, b) => a + b, 0);
    sections.push({ label, first: presented + 1, presented: n, answered: k, total: sum, equalize });
    total += sum;
    presented += n;
    answered += k;
  }
  if (d.maximum != null && total !== d.maximum)
    problems.push({
      text: "Maximum marks differ from the section total.",
      hint: `The sections add up to ${points(total)}; the paper says ${points(d.maximum)}.`,
    });
  return { presented, answered, total, sections, problems, issues: problems.map((p) => p.text) };
}
export const points = (minor: number) => String(minor / 100);
export function swap<T>(items: T[], a: number, b: number) {
  const copy = [...items];
  [copy[a], copy[b]] = [copy[b], copy[a]];
  return copy;
}

const longDate = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
/** "2027-01-18" → "18 January 2027", as printed on a paper. */
export const examDate = (date: string) => longDate.format(new Date(date + "T00:00:00Z"));
/** 90 → "1 hour 30 minutes". */
export function duration(minutes: number) {
  const hours = Math.floor(minutes / 60),
    rest = minutes % 60;
  return [hours && counted(hours, "hour"), rest && counted(rest, "minute")].filter(Boolean).join(" ");
}
export const marksText = (minor: number) => `${points(minor)} ${minor === 100 ? "mark" : "marks"}`;

/** "20 questions · 16 to answer · 30 of 30 marks": calculated against declared marks, always together. */
export function scoreText(score: Pick<ReturnType<typeof summary>, "presented" | "answered" | "total">, maximum: number | null) {
  const marks = maximum == null ? marksText(score.total) : `${points(score.total)} of ${marksText(maximum)}`;
  return `${counted(score.presented, "question")} · ${score.answered} to answer · ${marks}`;
}
/** How a section is answered and scored, in words. */
export function sectionRule(s: Section) {
  const n = s.questions.length;
  const k = Math.min(s.answerCount ?? n, n);
  const own = s.questions.some((q) => q.marks != null && q.marks !== s.marks);
  return [
    !n ? "" : k < n ? `Answer any ${k} of ${n} questions` : n === 1 ? "Answer the question" : `Answer all ${n} questions`,
    own ? "marks are shown beside each question" : `${marksText(s.marks)} each`,
    s.negative > 0 ? `${marksText(s.negative)} deducted for a wrong answer` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
