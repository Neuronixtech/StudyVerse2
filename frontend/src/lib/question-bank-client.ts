"use client";

import { identityApi, type Principal } from "./identity-client";
import { query, type Page } from "./taxonomy-client";

/**
 * The central question bank (Photon Exam Phase 5). The server decides everything: who may
 * read, write, review and publish, which answers anyone may see, and which institutions see
 * which published questions. These calls only carry requests and their answers.
 */

export const FORMATS = ["SINGLE", "MULTIPLE", "NUMERICAL", "BLANK", "MATCH", "DESCRIPTIVE"] as const;
export const STRUCTURES = ["ASSERTION_REASON", "STATEMENT", "DIAGRAM", "PASSAGE", "CASE_STUDY", "GRAPH"] as const;
export const DIFFICULTIES = ["EASY", "MEDIUM", "HARD"] as const;
export const LANGUAGES = ["en", "hi", "kn"] as const;
export const SOURCE_KINDS = ["PYQ", "TEXTBOOK", "REFERENCE", "ORIGINAL", "OTHER"] as const;
export const REVISION_STATES = ["DRAFT", "IN_REVIEW", "APPROVED", "PUBLISHED", "SUPERSEDED", "DISCARDED"] as const;
export const ADMIN_STATUSES = ["DRAFT", "IN_REVIEW", "APPROVED", "PUBLISHED", "ARCHIVED", "ALL"] as const;
export type Format = (typeof FORMATS)[number];
export type Structure = (typeof STRUCTURES)[number];
export type Difficulty = (typeof DIFFICULTIES)[number];
export type Language = (typeof LANGUAGES)[number];
export type SourceKind = (typeof SOURCE_KINDS)[number];
export type RevisionState = (typeof REVISION_STATES)[number];
export type AdminStatus = (typeof ADMIN_STATUSES)[number];

export const FORMAT_LABEL: Record<Format, string> = {
  SINGLE: "Single correct",
  MULTIPLE: "Multiple correct",
  NUMERICAL: "Numerical",
  BLANK: "Fill in the blank",
  MATCH: "Match the following",
  DESCRIPTIVE: "Descriptive",
};
export const STRUCTURE_LABEL: Record<Structure, string> = {
  ASSERTION_REASON: "Assertion–reason",
  STATEMENT: "Statement based",
  DIAGRAM: "Diagram",
  PASSAGE: "Passage",
  CASE_STUDY: "Case study",
  GRAPH: "Graph",
};
export const DIFFICULTY_LABEL: Record<Difficulty, string> = { EASY: "Easy", MEDIUM: "Medium", HARD: "Hard" };
export const LANGUAGE_LABEL: Record<Language, string> = { en: "English", hi: "Hindi", kn: "Kannada" };
export const SOURCE_LABEL: Record<SourceKind, string> = {
  PYQ: "Previous-year question",
  TEXTBOOK: "Textbook",
  REFERENCE: "Reference book",
  ORIGINAL: "Original",
  OTHER: "Other",
};
export const STATE_LABEL: Record<RevisionState, string> = {
  DRAFT: "Draft",
  IN_REVIEW: "In review",
  APPROVED: "Approved",
  PUBLISHED: "Published",
  SUPERSEDED: "Superseded",
  DISCARDED: "Discarded",
};
export const STATUS_LABEL: Record<AdminStatus, string> = {
  DRAFT: "Draft",
  IN_REVIEW: "In review",
  APPROVED: "Approved",
  PUBLISHED: "Published",
  ARCHIVED: "Archived",
  ALL: "Any state (not archived)",
};

// ----- Content documents (version 1) --------------------------------------------------

export const MARKS = ["bold", "italic", "underline", "sup", "sub"] as const;
export type Mark = (typeof MARKS)[number];
export type ImageSize = "small" | "medium" | "large";
export type TextNode = { kind: "text"; text: string; marks?: Mark[] };
export type MathInline = { kind: "math"; latex: string };
export type BlankNode = { kind: "blank"; id: string };
export type Inline = TextNode | MathInline | BlankNode;
export type ImageBlock = { kind: "image"; assetId: string; alt: string; caption?: string; size?: ImageSize };
export type Block =
  | { kind: "paragraph"; children: Inline[] }
  | { kind: "math"; latex: string }
  | { kind: "list"; ordered: boolean; items: Inline[][] }
  | { kind: "table"; header: boolean; rows: Inline[][][] }
  | ImageBlock;
export type ContentDoc = { v: 1; blocks: Block[] };
export const emptyDoc = (): ContentDoc => ({ v: 1, blocks: [] });

// ----- Answers --------------------------------------------------------------------------

export type Answer =
  | { v: 1; kind: "single"; optionId: string }
  | { v: 1; kind: "multiple"; optionIds: string[] }
  | { v: 1; kind: "numerical"; value: string; tolerance?: string; unit?: string }
  | { v: 1; kind: "blank"; blanks: Record<string, string[]> }
  | { v: 1; kind: "match"; pairs: Record<string, string> }
  | { v: 1; kind: "descriptive"; guide?: ContentDoc };
export const ANSWER_KIND: Record<Format, Answer["kind"]> = {
  SINGLE: "single",
  MULTIPLE: "multiple",
  NUMERICAL: "numerical",
  BLANK: "blank",
  MATCH: "match",
  DESCRIPTIVE: "descriptive",
};

// ----- Views ----------------------------------------------------------------------------

type Named = { id: string; name: string };
type Person = { id: string; displayName: string };
export type Placement = {
  category: Named;
  syllabus: { versionId: string; name: string; academicYear: string; edition: number; state: string };
  subject: Named;
  chapter: (Named & { code: string }) | null;
  topic: (Named & { code: string }) | null;
};
export type OptionView = { id: string; body: ContentDoc };
export type PassageView = { id: string; familyId: string; number: number; title: string; language: string; body: ContentDoc };
export type Source = {
  kind: SourceKind;
  examName: string | null;
  examYear: number | null;
  examSession: string | null;
  reference: string | null;
  originalId: string | null;
};
export type QuestionContent = {
  format: Format;
  structures: Structure[];
  difficulty: Difficulty | null;
  language: Language;
  body: ContentDoc;
  options: OptionView[];
  left: OptionView[];
  right: OptionView[];
  passage: PassageView | null;
  passageOrder: number | null;
};
export type Revision = QuestionContent & {
  id: string;
  itemId: string;
  number: number;
  state: RevisionState;
  edit: number;
  digest: string | null;
  placement: Placement;
  marks: string | null;
  negativeMarks: string | null;
  sources: Source[];
  hasSecret: boolean;
  basedOnId: string | null;
  author: Person;
  editor: Person;
  approvedBy: Person | null;
  publishedBy: Person | null;
  submittedAt: string | null;
  approvedAt: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
};
export type RevisionSummary = {
  id: string;
  number: number;
  state: RevisionState;
  format: Format;
  difficulty: Difficulty | null;
  createdAt: string;
  submittedAt: string | null;
  approvedAt: string | null;
  publishedAt: string | null;
  author: Person;
  approvedBy: Person | null;
  publishedBy: Person | null;
};
export type QuestionEvent = {
  id: string;
  revisionId: string | null;
  revisionNumber: number | null;
  action: string;
  reason: string | null;
  createdAt: string;
  actor: Person;
};
export type QuestionDetail = {
  id: string;
  edit: number;
  isArchived: boolean;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  currentRevisionId: string | null;
  category: Named;
  createdBy: Person;
  head: Revision;
  current: Revision | null;
  revisions: RevisionSummary[];
  events: QuestionEvent[];
};
export type AdminRow = {
  id: string;
  edit: number;
  isArchived: boolean;
  publishedNumber: number | null;
  createdAt: string;
  updatedAt: string;
  head: {
    id: string;
    number: number;
    state: RevisionState;
    format: Format;
    structures: Structure[];
    difficulty: Difficulty | null;
    language: Language;
    excerpt: string;
  };
  placement: Placement;
};
export type Secret = { revisionId: string; edit: number; answer: Answer | null; solution: ContentDoc | null };
export type MediaAsset = {
  id: string;
  categoryId: string;
  mimeType: string;
  byteSize: number;
  width: number;
  height: number;
  createdAt: string;
};
export type PassageRow = {
  id: string;
  familyId: string;
  number: number;
  categoryId: string;
  title: string;
  language: string;
  excerpt: string;
  questionCount: number;
  createdAt: string;
  createdBy: Person;
};
export type PassageQuestionRef = {
  itemId: string;
  revisionId: string;
  revisionNumber: number;
  state: RevisionState;
  isArchived: boolean;
  passageId: string;
  passageVersion: number;
  passageOrder: number | null;
};
export type PassageDetail = PassageView & {
  categoryId: string;
  createdAt: string;
  createdBy: Person;
  /** Every version of this passage. */
  versions: { id: string; number: number; title: string; createdAt: string }[];
  /** The question group: newest and published revisions that use any version. */
  questions: PassageQuestionRef[];
};

// ----- Requests -------------------------------------------------------------------------

export type OptionInput = { id?: string; body: ContentDoc };
export type SourceInput = Partial<Omit<Source, "kind">> & { kind: SourceKind };
export type QuestionInput = {
  versionId: string;
  offeringId: string;
  chapterId?: string | null;
  topicId?: string | null;
  format: Format;
  structures: Structure[];
  difficulty: Difficulty | null;
  language: Language;
  body: ContentDoc;
  options?: OptionInput[];
  left?: OptionInput[];
  right?: OptionInput[];
  marks?: string | null;
  negativeMarks?: string | null;
  sources?: SourceInput[];
  passageId?: string | null;
  passageOrder?: number | null;
  /** Omit to keep the stored answer (and to need no answer permission). */
  answer?: Answer | null;
  solution?: ContentDoc | null;
};
export type QuestionFilters = {
  offeringIds?: string[];
  categoryId?: string;
  versionId?: string;
  offeringId?: string;
  chapterId?: string;
  topicId?: string;
  difficulty?: Difficulty[];
  format?: Format[];
  structure?: Structure[];
  pyq?: boolean;
  pyqExam?: string;
  pyqYear?: number;
  q?: string;
  limit?: number;
  offset?: number;
  /** Leaves out questions that the institution used before, and says how many. */
  reusePolicy?: string;
  reusePaperIds?: string[];
  /** Lists them all the same, marked. */
  showUsed?: boolean;
};
export type AdminFilters = QuestionFilters & { status?: AdminStatus; order?: "updated" | "created" };

function filterQuery(filters: QuestionFilters & Record<string, unknown>) {
  const params: Record<string, string | number | undefined> = {};
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined || value === null || value === "") continue;
    if (Array.isArray(value)) {
      if (value.length) params[key] = value.join(",");
    } else params[key] = typeof value === "boolean" ? String(value) : (value as string | number);
  }
  return query(params);
}

const admin = <T>(path: string, method = "GET", body?: object) =>
  identityApi<T>("admin/question-bank/" + path, method, body);
const bank = <T>(path: string) => identityApi<T>("institution/question-bank/" + path);
const id = encodeURIComponent;

export const questionAdmin = {
  list: (filters: AdminFilters) => admin<Page<AdminRow>>("questions" + filterQuery(filters)),
  get: (itemId: string) => admin<QuestionDetail>("questions/" + id(itemId)),
  revision: (revisionId: string) => admin<Revision>("revisions/" + id(revisionId)),
  secret: (revisionId: string) => admin<Secret>(`revisions/${id(revisionId)}/secret`),
  create: (input: QuestionInput & { categoryId: string }) => admin<QuestionDetail>("questions", "POST", input),
  save: (revisionId: string, input: QuestionInput, expectedEdit: number) =>
    admin<QuestionDetail>("revisions/" + id(revisionId), "PUT", { ...input, expectedEdit }),
  submit: (revisionId: string, expectedEdit: number) =>
    admin<QuestionDetail>(`revisions/${id(revisionId)}/submit`, "POST", { expectedEdit }),
  approve: (revisionId: string, expectedEdit: number, acknowledgeSelfReview?: boolean) =>
    admin<QuestionDetail>(
      `revisions/${id(revisionId)}/approve`,
      "POST",
      acknowledgeSelfReview ? { expectedEdit, acknowledgeSelfReview } : { expectedEdit },
    ),
  reject: (revisionId: string, expectedEdit: number, reason: string) =>
    admin<QuestionDetail>(`revisions/${id(revisionId)}/reject`, "POST", { expectedEdit, reason }),
  publish: (revisionId: string, expectedEdit: number) =>
    admin<QuestionDetail>(`revisions/${id(revisionId)}/publish`, "POST", { expectedEdit }),
  discard: (revisionId: string, expectedEdit: number) =>
    admin<QuestionDetail>(`revisions/${id(revisionId)}/discard`, "POST", { expectedEdit }),
  duplicate: (revisionId: string) => admin<QuestionDetail>(`revisions/${id(revisionId)}/duplicate`, "POST", {}),
  startRevision: (itemId: string, expectedEdit: number) =>
    admin<QuestionDetail>(`questions/${id(itemId)}/revisions`, "POST", { expectedEdit }),
  archive: (itemId: string, expectedEdit: number, reason?: string) =>
    admin<QuestionDetail>(`questions/${id(itemId)}/archive`, "POST", reason ? { expectedEdit, reason } : { expectedEdit }),
  restore: (itemId: string, expectedEdit: number) =>
    admin<QuestionDetail>(`questions/${id(itemId)}/restore`, "POST", { expectedEdit }),
  passages: (params: { categoryId?: string; q?: string; limit?: number; offset?: number }) =>
    admin<Page<PassageRow>>("passages" + query(params)),
  passage: (passageId: string) => admin<PassageDetail>("passages/" + id(passageId)),
  createPassage: (input: { categoryId: string; familyId?: string; title: string; language?: Language; body: ContentDoc }) =>
    admin<PassageDetail>("passages", "POST", input),
  upload: (categoryId: string, mimeType: string, data: string) =>
    admin<MediaAsset>("media", "POST", { categoryId, mimeType, data }),
  imageUrl: (assetId: string) => "/api/v1/admin/question-bank/media/" + id(assetId),
};

// ----- Institution browsing ---------------------------------------------------------------

export type BankQuestion = QuestionContent & {
  id: string;
  revisionId: string;
  publishedAt: string;
  placement: Placement;
  pyq: { examName: string; examYear: number; examSession: string | null }[];
};
/** How this institution used a question in papers it finalized. */
export type QuestionUsage = {
  uses: number;
  lastUsedAt: string;
  /** The paper's choice of used questions leaves it out. */
  excluded: boolean;
  /** The latest five. */
  papers: { id: string; title: string; status: string; usedAt: string }[];
};
export type BankRow = BankQuestion & {
  excerpt: string;
  /** Null or absent when never used. */
  usage?: QuestionUsage | null;
  /** Whether papers, which are in English, can be printed with it. */
  printable: boolean;
};
export type BankPage = Page<BankRow> & {
  counts: { difficulty: Partial<Record<Difficulty, number>>; format: Partial<Record<Format, number>> };
  /** Matching questions that were used before and are left out. */
  excluded?: number;
  /** Of the total, those that papers cannot be printed with. */
  unprintable: number;
};
export type BankEdition = {
  versionId: string;
  edition: number;
  state: string;
  name: string;
  academicYear: string;
  board: string | null;
  level: string | null;
};
export type BankOutline = {
  versionId: string;
  subjects: (Named & { chapters: (Named & { code: string; topics: (Named & { code: string })[] })[] })[];
};

export const questionBank = {
  list: (filters: QuestionFilters) => bank<BankPage>("questions" + filterQuery(filters)),
  get: (itemId: string) => bank<BankQuestion>("questions/" + id(itemId)),
  editions: (categoryId: string) => bank<{ items: BankEdition[] }>(`categories/${id(categoryId)}/editions`),
  outline: (versionId: string) => bank<BankOutline>(`editions/${id(versionId)}/outline`),
  facets: (categoryId?: string) => bank<{ exams: string[]; years: number[] }>("facets" + query({ category: categoryId })),
  imageUrl: (assetId: string) => "/api/v1/institution/question-bank/media/" + id(assetId),
};

// ----- Access (decides what to offer; the server enforces) --------------------------------

export type QuestionAbilities = {
  read: boolean;
  answers: boolean;
  write: boolean;
  review: boolean;
  publish: boolean;
  owner: boolean;
};
export function questionAbilities(principal: Principal | null | undefined): QuestionAbilities {
  const none = { read: false, answers: false, write: false, review: false, publish: false, owner: false };
  if (!principal?.administrative) return none;
  if (principal.roles.includes("OWNER"))
    return { read: true, answers: true, write: true, review: true, publish: true, owner: true };
  if (!principal.roles.includes("STAFF")) return none;
  const has = (key: string) => principal.permissions.includes(key);
  const read = has("question.read");
  return {
    read,
    answers: read && has("question.answers.read"),
    write: read && has("question.write"),
    review: read && has("question.answers.read") && has("question.review"),
    publish: read && has("question.publish"),
    owner: false,
  };
}
