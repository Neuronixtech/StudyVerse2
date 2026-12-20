import type { Prisma } from "../generated/prisma/client.js";

const person = { select: { id: true, displayName: true } } as const;

/** Labels of a placement, for lists and headings. */
export const placementLabels = {
  category: { select: { id: true, name: true } },
  version: {
    select: {
      id: true,
      edition: true,
      state: true,
      syllabus: { select: { name: true, academicYear: true } },
    },
  },
  offering: { select: { id: true, label: true } },
  chapter: { select: { id: true, code: true, name: true } },
  topic: { select: { id: true, code: true, name: true } },
} as const;

type Labels = Prisma.QuestionRevisionGetPayload<{ select: typeof placementLabels }>;
export const placementOut = (r: Labels) => ({
  category: r.category,
  syllabus: {
    versionId: r.version.id,
    name: r.version.syllabus.name,
    academicYear: r.version.syllabus.academicYear,
    edition: r.version.edition,
    state: r.version.state,
  },
  subject: { id: r.offering.id, name: r.offering.label },
  chapter: r.chapter,
  topic: r.topic,
});

/** Safe content: prompt, options (no correctness), passage. Shared by every audience. */
export const safeContent = {
  format: true,
  structures: true,
  difficulty: true,
  language: true,
  body: true,
  options: {
    orderBy: [{ side: "asc" }, { position: "asc" }],
    select: { id: true, side: true, position: true, body: true },
  },
  passageOrder: true,
  passage: {
    select: { id: true, familyId: true, number: true, title: true, language: true, body: true },
  },
} as const satisfies Prisma.QuestionRevisionSelect;

type Safe = Prisma.QuestionRevisionGetPayload<{ select: typeof safeContent }>;
export const contentOut = (r: Safe) => ({
  format: r.format,
  structures: r.structures,
  difficulty: r.difficulty,
  language: r.language,
  body: r.body,
  options: r.options.filter((o) => o.side === "CHOICE").map(({ id, body }) => ({ id, body })),
  left: r.options.filter((o) => o.side === "LEFT").map(({ id, body }) => ({ id, body })),
  right: r.options.filter((o) => o.side === "RIGHT").map(({ id, body }) => ({ id, body })),
  passage: r.passage,
  passageOrder: r.passageOrder,
});

/** The administrative view of a revision. Never the answer or solution. */
export const revisionSelect = {
  id: true,
  itemId: true,
  number: true,
  state: true,
  edit: true,
  digest: true,
  marks: true,
  negativeMarks: true,
  basedOnId: true,
  submittedAt: true,
  approvedAt: true,
  publishedAt: true,
  createdAt: true,
  updatedAt: true,
  chapterId: true,
  topicId: true,
  ...safeContent,
  ...placementLabels,
  sources: {
    orderBy: { position: "asc" },
    select: {
      kind: true,
      examName: true,
      examYear: true,
      examSession: true,
      reference: true,
      originalId: true,
    },
  },
  author: person,
  editor: person,
  approvedBy: person,
  publishedBy: person,
  secret: { select: { revisionId: true } },
} as const satisfies Prisma.QuestionRevisionSelect;

type Revision = Prisma.QuestionRevisionGetPayload<{ select: typeof revisionSelect }>;
export const revisionOut = (r: Revision) => ({
  id: r.id,
  itemId: r.itemId,
  number: r.number,
  state: r.state,
  edit: r.edit,
  digest: r.digest,
  ...contentOut(r),
  placement: placementOut(r),
  marks: r.marks === null ? null : r.marks.toString(),
  negativeMarks: r.negativeMarks === null ? null : r.negativeMarks.toString(),
  sources: r.sources,
  hasSecret: r.secret !== null,
  basedOnId: r.basedOnId,
  author: r.author,
  editor: r.editor,
  approvedBy: r.approvedBy,
  publishedBy: r.publishedBy,
  submittedAt: r.submittedAt,
  approvedAt: r.approvedAt,
  publishedAt: r.publishedAt,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});

/** A short revision line for version history. */
export const revisionSummarySelect = {
  id: true,
  number: true,
  state: true,
  format: true,
  difficulty: true,
  createdAt: true,
  submittedAt: true,
  approvedAt: true,
  publishedAt: true,
  author: person,
  approvedBy: person,
  publishedBy: person,
} as const satisfies Prisma.QuestionRevisionSelect;

export const eventSelect = {
  id: true,
  revisionId: true,
  action: true,
  reason: true,
  createdAt: true,
  actor: person,
  revision: { select: { number: true } },
} as const satisfies Prisma.QuestionEventSelect;
type Event = Prisma.QuestionEventGetPayload<{ select: typeof eventSelect }>;
export const eventOut = ({ revision, ...rest }: Event) => ({
  ...rest,
  revisionNumber: revision?.number ?? null,
});

/** One line of text for a list, from the safe search text. */
export const excerpt = (text: string, max = 240) =>
  text.length <= max ? text : text.slice(0, max - 1).trimEnd() + "…";
