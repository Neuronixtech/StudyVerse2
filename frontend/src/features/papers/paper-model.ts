import {
  DIFFICULTIES,
  type BankRow,
  type Difficulty,
  type Format,
  type Language,
  type PassageView,
  type QuestionUsage,
  type QuestionContent,
  type SourceKind,
  type Structure,
} from "@/lib/question-bank-client";
import { identityApi, identityFile } from "@/lib/identity-client";
import type { Logo } from "@/lib/institution-client";
import { problemOf, query, type Page } from "@/lib/taxonomy-client";
import { counted } from "@/lib/utils";
import { languageIssues } from "./paper-language";

export type Selection = {
  revisionId: string;
  itemId: string;
  offeringId: string;
  format: string;
  difficulty: string | null;
  passageId: string | null;
  excerpt: string;
  marks: number | null;
  /** The random draw that chose it; null for a question picked by hand. */
  generationId: string | null;
  content?: QuestionContent | null;
};
/** How many questions to draw at random, and what each of them must match. */
export type Rule = {
  count: number;
  /** Exact numbers that add up to `count`, or null for any difficulty. */
  difficulty: Record<Difficulty, number> | null;
  offeringId: string | null;
  chapterIds: string[];
  topicIds: string[];
  formats: Format[];
  structures: Structure[];
  language: Language | null;
  sources: SourceKind[];
  pyq: boolean | null;
  pyqExam: string | null;
  pyqYear: number | null;
  /** Blueprint drafts only: choices of the copied version that this edition does not have, by id. */
  unresolved?: number[];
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
  rules: Rule[] | null;
  /** As in a rule, for the section's subject. */
  unresolved?: number[];
};
/** The published Photon Expert version a paper was copied from. */
export type PaperTemplate = { versionId: string; name: string; number: number; offered: boolean };
/** What a paper changed from its template. Decided by the server; any entry makes it Customized. */
export const CHANGE_LABEL = {
  SUBJECTS: "subjects",
  DURATION: "duration",
  INSTRUCTIONS: "instructions",
  SECTIONS: "sections",
  QUANTITIES: "number of questions",
  MARKS: "marks",
  OPTIONAL: "optional questions",
  DIFFICULTY: "difficulty",
  RULES: "question rules",
  QUESTIONS: "questions outside the rules",
} as const;
export type Change = keyof typeof CHANGE_LABEL;
/** Which questions of earlier finalized papers this paper leaves out. */
export const REUSE_POLICIES = ["ALL", "DAYS_30", "DAYS_90", "YEAR", "PAPERS", "USED"] as const;
export type ReusePolicy = (typeof REUSE_POLICIES)[number];
export type Reuse = { policy: ReusePolicy; /** With PAPERS only. */ paperIds: string[] };
export const REUSE_LABEL: Record<ReusePolicy, string> = {
  ALL: "Allow every question",
  DAYS_30: "Leave out questions used in the last 30 days",
  DAYS_90: "Leave out questions used in the last 90 days",
  YEAR: "Leave out questions used in this academic year",
  PAPERS: "Leave out questions of previous papers I choose",
  USED: "Leave out every question used before",
};
/** Completes "used …". */
export const REUSE_WHEN: Record<ReusePolicy, string> = {
  ALL: "before",
  DAYS_30: "in the last 30 days",
  DAYS_90: "in the last 90 days",
  YEAR: "in this academic year",
  PAPERS: "in the previous papers you chose",
  USED: "before",
};
export const MAX_REUSE_PAPERS = 50;
export const MAX_SETS = 4;
export const SET_LABELS = ["A", "B", "C", "D"] as const;
/** At place n - 1: the number, in set A, of the question this set prints as number n. */
export type PaperSet = { label: string; order: number[] };
export type Usage = {
  /** First day that counts, in India. */
  since: string | null;
  /** Why the choice cannot be applied now. */
  problem: string | null;
  items: (QuestionUsage & { revisionId: string; itemId: string })[];
};

export type Draft = {
  template: PaperTemplate | null;
  title: string;
  subtitle: string;
  examDate: string | null;
  minutes: number | null;
  instructions: string;
  categoryId: string;
  versionId: string;
  subjects: string[];
  sections: Section[];
  /** Printed sets, A to D: the same questions in different orders. */
  setCount: number;
  reuse: Reuse;
};
/** Only a draft can be edited. A final paper can be archived and restored. */
export type Status = "DRAFT" | "FINAL" | "ARCHIVED";
export type Saved = Draft & {
  id: string;
  edit: number;
  status: Status;
  finalizedAt: string | null;
  archivedAt: string | null;
  /** What the sections add up to, calculated by the server. */
  maximum: number | null;
  /** Names exactly what the paper prints; finalizing it quotes this. */
  digest: string;
  /** Of a draft: numbers of the questions whose answer or solution cannot be printed. The server tells nothing else of them. */
  unprintableQuestions: number[];
  /** Printed at the end of the paper. Only papers finalized while there was one have it. */
  footer: string | null;
  /** The logo printed on the paper: of a finalized paper, the one it was finalized with. */
  logo: Logo | null;
  changes: Change[];
  institutionName: string;
  passages: Record<string, PassageView>;
  /** The numbering of each set, as finalizing keeps it. Fewer than asked for when there are no more orders. */
  sets: PaperSet[];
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
export type Printable = Draft & Pick<Saved, "institutionName" | "passages"> & Partial<Pick<Saved, "footer" | "logo" | "maximum">> & { version: Pick<Saved["version"], "state" | "offerings"> };
export type PaperRow = {
  id: string;
  edit: number;
  title: string;
  category: string;
  subjects: string[];
  updatedAt: string;
  method: string;
  template: PaperTemplate | null;
  changes: Change[];
  presented: number;
  total: number;
  status: Status;
  setCount: number;
  examDate: string | null;
  finalizedAt: string | null;
  archivedAt: string | null;
};
/** Without a status: drafts and finalized papers. USED: finalized ones, archived or not. */
export type LibraryFilters = {
  offset: number;
  status?: Status | "USED";
  q?: string;
  categoryId?: string;
  method?: "MANUAL" | "RANDOM" | "MIXED" | "EXPERT";
  sort?: "recent" | "oldest" | "title";
};
/** A new draft: what must be replaced in it, and whether it lost its template. */
export type Copied = { id: string; edit: number; unavailable: number; templateDropped: boolean; /** Ruled out by its choice of used questions. */ usedBefore: number };
const base = "institution/papers";
/**
 * The key of a request to copy a paper that has not been answered yet. It outlives the
 * page, so asking again after a lost answer finds the copy already made; once there is an
 * answer, the next request gets a key of its own.
 */
const copyKeys = {
  /** For a browser that refuses storage. */
  memory: new Map<string, string>(),
  name: (id: string) => "studyverse-paper-copy:" + id,
  of(id: string) {
    let key = this.memory.get(id);
    try {
      key ??= sessionStorage.getItem(this.name(id)) ?? undefined;
      key ??= crypto.randomUUID();
      sessionStorage.setItem(this.name(id), key);
    } catch {
      key ??= crypto.randomUUID();
    }
    this.memory.set(id, key);
    return key;
  },
  drop(id: string) {
    this.memory.delete(id);
    try {
      sessionStorage.removeItem(this.name(id));
    } catch {
      // It was never stored.
    }
  },
};
/** Always in one order: the database returns stored rules with their fields rearranged. */
const ruleBody = (r: Rule): Rule => ({
  count: r.count,
  difficulty: r.difficulty && { EASY: r.difficulty.EASY, MEDIUM: r.difficulty.MEDIUM, HARD: r.difficulty.HARD },
  offeringId: r.offeringId,
  chapterIds: [...r.chapterIds].sort(),
  topicIds: [...r.topicIds].sort(),
  formats: [...r.formats].sort(),
  structures: [...r.structures].sort(),
  language: r.language,
  sources: [...r.sources].sort(),
  pyq: r.pyq,
  pyqExam: r.pyqExam,
  pyqYear: r.pyqYear,
});
export const rulesBody = (rules: Rule[] | null) => (rules?.length ? rules.map(ruleBody) : null);
const reuseBody = ({ policy, paperIds }: Reuse): Reuse => ({ policy, paperIds: policy === "PAPERS" ? [...paperIds].sort() : [] });
/** Exactly what a save sends: pinned revisions and settings, never question content. */
const body = (d: Draft) => ({
  title: d.title,
  subtitle: d.subtitle,
  categoryId: d.categoryId,
  versionId: d.versionId,
  subjects: d.subjects,
  examDate: d.examDate,
  minutes: d.minutes,
  instructions: d.instructions,
  setCount: d.setCount,
  reuse: reuseBody(d.reuse),
  sections: d.sections.map((s) => ({
    title: s.title,
    instructions: s.instructions,
    offeringId: s.offeringId,
    format: s.format,
    marks: s.marks,
    negative: s.negative,
    answerCount: s.answerCount,
    questions: s.questions.map(({ revisionId, marks, generationId }) => ({ revisionId, marks, generationId })),
    rules: rulesBody(s.rules),
  })),
  ...(d.template && { blueprintVersionId: d.template.versionId }),
});
export type SaveResult = { id: string; edit: number; issues: string[]; changes: Change[] };
export const api = {
  list: (filters: LibraryFilters) => identityApi<Page<PaperRow>>(base + query(filters)),
  get: (id: string) => identityApi<Saved>(base + "/" + id),
  save: (id: string | undefined, expectedEdit: number, d: Draft) =>
    identityApi<SaveResult>(id ? base + "/" + id : base, id ? "PUT" : "POST", {
      ...body(d),
      expectedEdit,
    }),
  discard: (id: string, expectedEdit: number) =>
    identityApi<{ id: string }>(base + "/" + id + "/discard", "POST", {
      expectedEdit,
    }),
  /** Freezes the paper that was read, or nothing. Safe to repeat. */
  finalize: ({ id, edit, digest }: Pick<Saved, "id" | "edit" | "digest">) =>
    identityApi<{ status: Status }>(base + "/" + id + "/finalize", "POST", { expectedEdit: edit, digest }),
  /** New orders for sets B to D, and only when asked for. */
  shuffle: ({ id, edit }: Pick<Saved, "id" | "edit">) =>
    identityApi<{ id: string; edit: number }>(base + "/" + id + "/shuffle", "POST", { expectedEdit: edit }),
  documents: (id: string) => identityApi<PaperDocuments>(base + "/" + id + "/documents"),
  /** Safe to repeat: what is ready or on its way stays as it is. */
  requestDocuments: (id: string, documents: DocumentChoice[]) => identityApi<PaperDocuments>(base + "/" + id + "/documents", "POST", { documents }),
  documentFile: (id: string, documentId: string) => identityFile(`${base}/${id}/documents/${documentId}/file`),
  usage: (request: UsageRequest) => identityApi<Usage>(base + "/usage", "POST", request),
  archive: (id: string) => identityApi<{ status: Status }>(base + "/" + id + "/archive", "POST"),
  restore: (id: string) => identityApi<{ status: Status }>(base + "/" + id + "/restore", "POST"),
  duplicate: async (id: string) => {
    try {
      const made = await identityApi<Copied>(base + "/" + id + "/duplicate", "POST", { requestKey: copyKeys.of(id) });
      copyKeys.drop(id);
      return made;
    } catch (e) {
      // Any other refusal says nothing about an earlier request that got no answer.
      if (problemOf(e).code === "copy_discarded") copyKeys.drop(id);
      throw e;
    }
  },
};

/** The PDF documents of a finalized paper. A finished one never changes. */
export type DocumentChoice = { kind: "PAPER" | "SOLUTIONS" | "KEY"; set: string };
export type PaperDocument = DocumentChoice & {
  id: string | null;
  status: "NONE" | "WAITING" | "READY" | "FAILED";
  problem: string | null;
  pages: number | null;
  bytes: number | null;
};
export type PaperDocuments = {
  available: boolean;
  /** Why this paper can never have documents. Empty for every paper finalized since that is checked. */
  problems: string[];
  items: PaperDocument[];
};

export type UsageRequest = { categoryId: string; versionId: string; reuse: Reuse; questions: string[] };
/** What to ask about this paper's earlier uses, or null when its choice rules nothing out. */
export const usageRequest = (d: Draft): UsageRequest | null =>
  d.reuse.policy === "ALL" || !d.versionId || !reuseValid(d.reuse)
    ? null
    : { categoryId: d.categoryId, versionId: d.versionId, reuse: reuseBody(d.reuse), questions: d.sections.flatMap((s) => s.questions.map((q) => q.revisionId)).sort() };
export const reuseValid = (r: Reuse) => r.policy !== "PAPERS" || r.paperIds.length > 0;
export type Conflict = { section: number; number: number; question: Selection; usage: Usage["items"][number] };
/** The questions of a paper that its choice of used questions rules out, by their number in set A. */
export function conflictsIn(sections: Section[], usage: Usage | undefined): Conflict[] {
  const used = new Map(usage?.items.filter((u) => u.excluded).map((u) => [u.itemId, u]));
  let number = 0;
  return sections.flatMap((s, section) =>
    s.questions.flatMap((question) => {
      number++;
      const own = used.get(question.itemId);
      return own ? [{ section, number, question, usage: own }] : [];
    }),
  );
}

// ----- Sets --------------------------------------------------------------------------------

/** How many different sets the sections allow, up to the most a paper can have. */
export function possibleSets(sections: Pick<Section, "questions">[]) {
  let ways = 1;
  for (const s of sections) for (let n = groups(s.questions).length; n > 1 && ways < MAX_SETS; n--) ways *= n;
  return Math.min(ways, MAX_SETS);
}
/** The paper with its questions in the order of one set. Numbers run on through the sections. */
export function inSet<P extends Pick<Draft, "sections">>(paper: P, { order }: PaperSet): P {
  const all = paper.sections.flatMap((s) => s.questions);
  let at = 0;
  return { ...paper, sections: paper.sections.map((s) => ({ ...s, questions: order.slice(at, (at += s.questions.length)).map((n) => all[n - 1]) })) };
}

// ----- Random selection -----------------------------------------------------------------

export type DrawRequest = {
  categoryId: string;
  versionId: string;
  subjects: string[];
  sections: { offeringId: string | null; format: string | null; questions: string[]; rules: Rule[] | null }[];
  replace?: { section: number; questions: { revisionId: string; generationId: string | null }[] };
  avoid?: string[];
  /** Questions already in a section count towards its rules. */
  fill?: true;
  /** Never draw a question this rules out. */
  reuse?: Reuse;
};
export type Shortage = {
  reason: "SUPPLY" | "SHARED" | "PASSAGES" | "LIMIT";
  places: { section: number; rule: number; difficulty: Difficulty | null; count: number }[];
  requested: number;
  available: number;
  inPassages: number;
  blocked: number;
  inPaper: number;
  /** More match, but were used before and are left out. */
  usedBefore: number;
  /** More match, but papers cannot be printed with them. */
  unprintable: number;
};
export type DrawOutcome = {
  id: string;
  state: "SELECTED" | "INFEASIBLE" | "EXHAUSTED";
  repeated: number;
  sections: { section: number; questions: Selection[] }[];
  shortages: Shortage[];
};
export type RuleCount = {
  section: number;
  rule: number;
  /** When filling: questions in the section that already count towards this rule. */
  placed: number;
  available: number;
  inPassages: number;
  usedBefore: number;
  unprintable: number;
  difficulty: Record<Difficulty, number>;
  language: Partial<Record<Language, number>>;
};
export const drawApi = {
  draw: (requestKey: string, request: DrawRequest) => identityApi<DrawOutcome>(base + "/draws", "POST", { ...request, requestKey }),
  availability: (request: DrawRequest) => identityApi<{ items: RuleCount[] }>(base + "/draws/availability", "POST", request),
};
export const RULE_LIMIT = 20;
export const newRule = (): Rule => ({
  count: 10,
  difficulty: null,
  offeringId: null,
  chapterIds: [],
  topicIds: [],
  formats: [],
  structures: [],
  language: null,
  sources: [],
  pyq: null,
  pyqExam: null,
  pyqYear: null,
});
export const ruleTotal = (rules: Rule[] | null) => (rules ?? []).reduce((n, r) => n + r.count, 0);
export const ruleValid = (r: Rule) => Number.isInteger(r.count) && r.count >= 1 && r.count <= 300;
export const drawnIn = (s: Section) => s.questions.filter((q) => q.generationId);
export const pickedIn = (s: Section) => s.questions.filter((q) => !q.generationId);
/** Rules that name another subject or format than the section now has would match nothing. */
export const fitRules = (rules: Rule[] | null, section: Pick<Section, "offeringId" | "format">) =>
  (rules ?? []).map((r) => ({
    ...r,
    ...(section.offeringId && r.offeringId && r.offeringId !== section.offeringId && { offeringId: null, chapterIds: [], topicIds: [] }),
    ...(section.format && { formats: [] }),
  }));

/**
 * The whole paper as a draw sees it, so nothing in it is chosen twice. The sections being
 * drawn give up the questions drawn for them before and keep the ones picked by hand. A template says how many
 * questions a section has, so there the ones kept count towards its rules.
 */
export function drawScope(d: Draft, targets: readonly number[]): DrawRequest {
  return {
    categoryId: d.categoryId,
    versionId: d.versionId,
    subjects: d.subjects,
    sections: d.sections.map((s, i) => ({
      offeringId: s.offeringId,
      format: s.format,
      questions: (targets.includes(i) ? pickedIn(s) : s.questions).map((q) => q.revisionId),
      rules: targets.includes(i) ? rulesBody(s.rules) : null,
    })),
    ...(d.template && targets.length > 0 && { fill: true as const }),
    ...(d.reuse.policy !== "ALL" && { reuse: reuseBody(d.reuse) }),
  };
}
export function withDrawn(d: Draft, targets: readonly number[], outcome: DrawOutcome): Section[] {
  return d.sections.map((s, i) => {
    if (!targets.includes(i)) return s;
    const drawn = outcome.sections.find((x) => x.section === i)?.questions ?? [];
    return { ...s, questions: groups([...pickedIn(s), ...drawn]).flat() };
  });
}
/** New questions in the places, and with the marks, of the ones they replace. */
export function withReplaced(questions: Selection[], old: Selection[], drawn: Selection[]) {
  const gone = new Set(old.map((q) => q.itemId));
  const next = drawn.map((q, i) => ({ ...q, marks: old[i]?.marks ?? null }));
  return groups(questions.flatMap((q) => (q.itemId === old[0].itemId ? next : gone.has(q.itemId) ? [] : [q]))).flat();
}

export const listed = (parts: string[]) => (parts.length > 1 ? parts.slice(0, -1).join(", ") + " and " + parts.at(-1) : (parts[0] ?? ""));
/**
 * What was short, why, and the number that would fit where one change is enough. The
 * section is named unless it is the only one `asked` for.
 */
export function shortageText(s: Shortage, d: { sections: Pick<Section, "title">[] }, { replacing = false, asked = 1 } = {}) {
  const many = d.sections.length > 1 && (asked > 1 || new Set(s.places.map((p) => p.section)).size > 1);
  const name = (p: Shortage["places"][number]) =>
    `rule ${p.rule + 1}${many ? " of " + sectionLabel(d.sections[p.section], p.section) : ""}${p.difficulty ? ` (${p.difficulty.toLowerCase()})` : ""}`;
  const who = replacing ? "this place" : listed(s.places.map(name));
  const Who = who[0].toUpperCase() + who.slice(1);
  const needs = s.places.length > 1 ? "need" : "needs";
  const match = s.available === 1 ? "matches" : "match";
  const none = s.blocked || s.usedBefore || s.unprintable ? "none can be used" : "none match";
  const more = [
    s.unprintable > 0 &&
      `${counted(s.unprintable, "more question")} ${s.unprintable === 1 ? "matches, but has" : "match, but have"} text in another language or a symbol that cannot be printed. Papers are printed in English only.`,
    s.usedBefore > 0 && `${counted(s.usedBefore, "more question")} ${s.usedBefore === 1 ? "matches, but was used before and is" : "match, but were used before and are"} left out.`,
    s.inPaper && `${counted(s.inPaper, "matching question")} ${s.inPaper === 1 ? "is" : "are"} already in this paper.`,
    s.blocked &&
      `${counted(s.blocked, "more question")} ${s.blocked === 1 ? "matches, but its passage" : "match, but their passages"} cannot be used whole here: other questions in the passage do not match, or it is longer than the number asked for.`,
  ];
  const text = {
    SUPPLY: replacing
      ? s.available
        ? `${s.requested} other questions like these are needed, and ${s.available} ${s.available === 1 ? "is" : "are"} available.`
        : "No other question like this one is available."
      : `${Who} ${needs} ${counted(s.requested, "question")} and ${s.available ? `${s.available} ${match}` : none}.`,
    SHARED: `${Who} together need ${counted(s.requested, "question")}, but only ${s.available} different ones match them.`,
    PASSAGES: `${Who} ${needs} ${counted(s.requested, "question")}. Enough match, but they share passages that cannot be split, and whole passages do not add up to that number.`,
    LIMIT: `No way to fill ${who} was found in the time allowed. Fewer questions or wider rules make it easier.`,
  }[s.reason];
  const fix = s.reason === "SUPPLY" && !replacing && s.places.length === 1 && s.available > 0 ? { ...s.places[0], count: s.available } : null;
  return { text: [text, ...more].filter(Boolean).join(" "), fix };
}
/** Asks for the number that exists, for the whole rule or for one difficulty of it. */
export function withCount(rules: Rule[], at: number, difficulty: Difficulty | null, count: number): Rule[] {
  return rules.map((r, i) => (i !== at ? r : withDifficulty(r, difficulty && r.difficulty ? { ...r.difficulty, [difficulty]: count } : null, count)));
}
/** A rule's total always follows its numbers by difficulty, so the two cannot disagree. */
export const withDifficulty = (r: Rule, difficulty: Rule["difficulty"], count = r.count): Rule => ({
  ...r,
  difficulty,
  count: difficulty ? DIFFICULTIES.reduce((n, d) => n + difficulty[d], 0) : count,
});

/** Whether two drafts would be stored alike (the server trims the title). */
export const sameDraft = (a: Draft, b: Draft) => {
  const stored = (d: Draft) => JSON.stringify(body({ ...d, title: d.title.trim() }));
  return stored(a) === stored(b);
};
/**
 * After a save whose answer never arrived, finds out whether the server kept it, so a
 * retry neither adds a second paper nor mistakes our own save for a colleague's.
 */
export async function findOwnSave(id: string | undefined, sent: Draft): Promise<Omit<SaveResult, "issues"> | null> {
  if (id) {
    const latest = await api.get(id);
    return sameDraft(latest, sent) ? { id, edit: latest.edit, changes: latest.changes } : null;
  }
  const presented = sent.sections.reduce((n, s) => n + s.questions.length, 0);
  const recent = (await api.list({ offset: 0 })).items.filter(
    (row) =>
      row.edit === 1 &&
      row.title === sent.title.trim() &&
      row.presented === presented &&
      Date.now() - Date.parse(row.updatedAt) < 15 * 60_000,
  );
  for (const row of recent.slice(0, 3)) {
    const found = await api.get(row.id);
    if (sameDraft(found, sent)) return { id: row.id, edit: found.edit, changes: found.changes };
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
  rules: null,
});
export const newDraft = (): Draft => ({
  template: null,
  title: "",
  subtitle: "",
  examDate: null,
  minutes: null,
  instructions: "",
  categoryId: "",
  versionId: "",
  subjects: [],
  sections: [newSection(1)],
  setCount: 1,
  reuse: { policy: "ALL", paperIds: [] },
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
  generationId: null,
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
export const sectionLabel = (s: Pick<Section, "title">, i: number) => s.title.trim() || "Section " + (i + 1);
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
  /** The selection rule to correct. */
  rule?: number;
  /** The section needs more questions. */
  unfilled?: boolean;
};
export function summary(d: Draft & Partial<Pick<Saved, "passages">>) {
  let presented = 0,
    answered = 0,
    total = 0;
  const problems: Issue[] = [];
  const sections: { label: string; first: number; presented: number; answered: number; total: number; equalize: Equalize | null }[] = [];
  if (!d.title.trim()) problems.push({ text: "Enter an examination title." });
  if (!d.sections.length) problems.push({ text: "Add a section.", section: 0 });
  if (!reuseValid(d.reuse))
    problems.push({ text: "Choose the previous papers whose questions to leave out.", hint: "Or allow every question again.", blocking: true });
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
    const incomplete = (s.rules ?? []).findIndex((r) => !ruleValid(r));
    if (incomplete >= 0)
      problems.push({
        text: `Enter how many questions rule ${incomplete + 1} of ${label} draws.`,
        hint: "A rule draws from 1 to 300 questions.",
        section: i,
        rule: incomplete,
        blocking: true,
      });
    const planned = d.template ? ruleTotal(s.rules) : 0;
    if (n < planned)
      problems.push({
        text: `${label} has ${n} of ${planned} questions.`,
        hint: `Draw or choose ${planned - n} more, or change its rules to need fewer.`,
        section: i,
        unfilled: true,
      });
    else if (!n || (s.answerCount ?? n) > n)
      problems.push({
        text: "Add more questions to " + label + ".",
        hint: n ? `It asks for ${s.answerCount} answers and has ${counted(n, "question")}.` : undefined,
        section: i,
        unfilled: true,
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
  problems.push(...languageIssues(d));
  const possible = possibleSets(d.sections);
  if (presented && possible < d.setCount)
    // The words of the server, so a save does not repeat them.
    problems.push({
      text:
        possible === 1
          ? "This paper can have only one set: no section has two questions or passages that could change places. Choose one set, or add questions."
          : `This paper can have at most ${possible} different sets, not ${d.setCount}. Choose ${possible} sets or fewer, or add questions.`,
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

/** "20 questions · 16 to answer · 30 marks" */
export const scoreText = (score: Pick<ReturnType<typeof summary>, "presented" | "answered" | "total">) =>
  `${counted(score.presented, "question")} · ${score.answered} to answer · ${marksText(score.total)}`;
/** How a section is answered and scored, in words. */
export function sectionRule(s: Section) {
  const n = s.questions.length;
  const k = Math.min(s.answerCount ?? n, n);
  const own = ownMarks(s);
  return [
    !n ? "" : k < n ? `Answer any ${k} of ${n} questions` : n === 1 ? "Answer the question" : `Answer all ${n} questions`,
    own ? "marks are shown beside each question" : `${marksText(s.marks)} each`,
    s.negative > 0 ? `${marksText(s.negative)} deducted for a wrong answer` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

const PRINTED_FORMAT: Record<string, string> = {
  SINGLE: "MCQ",
  MULTIPLE: "Multiple correct",
  NUMERICAL: "Numerical",
  BLANK: "Fill in the blanks",
  MATCH: "Match the following",
  DESCRIPTIVE: "Descriptive",
};
/** As printed: "Physics - Section A ( MCQ )", leaving out what the title already says. */
export function sectionTitle(paper: Pick<Printable, "version">, s: Section, index: number) {
  const title = s.title.trim() || "Section " + (index + 1);
  const says = (word: string) => title.toLowerCase().includes(word.toLowerCase());
  const subject = paper.version.offerings.find((o) => o.id === s.offeringId)?.label;
  const formats = [...new Set(s.questions.map((q) => q.format))];
  const format = formats.length === 1 ? PRINTED_FORMAT[formats[0]] : undefined;
  return (subject && !says(subject) ? subject + " - " : "") + title + (format && !says(format) ? ` ( ${format} )` : "");
}
/** True when a question carries other marks than its section announces. */
export const ownMarks = (s: Section) => s.questions.some((q) => q.marks != null && q.marks !== s.marks);
