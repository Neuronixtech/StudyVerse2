import { canonicalJson, sha256 } from "../questions/question-content.js";
import { contentOut, safeContent } from "../questions/question.views.js";
import { planSets, type PaperSet } from "./paper-sets.js";
import type { PrintedLogo } from "../institutions/institution-logos.service.js";
import type { Transaction } from "../identity/security.js";
import type { Prisma } from "../generated/prisma/client.js";

const templateSelect = {
  id: true,
  number: true,
  state: true,
  digest: true,
  blueprint: { select: { name: true } },
} as const satisfies Prisma.BlueprintVersionSelect;

const paperSelect = {
  id: true,
  status: true,
  finalizedAt: true,
  archivedAt: true,
  updatedAt: true,
  edit: true,
  title: true,
  subtitle: true,
  instructions: true,
  examDate: true,
  minutes: true,
  setCount: true,
  setSeed: true,
  reusePolicy: true,
  reusePaperIds: true,
  categoryId: true,
  versionId: true,
  subjects: true,
  method: true,
  changes: true,
  presented: true,
  total: true,
  blueprintVersion: { select: templateSelect },
  version: {
    select: {
      edition: true,
      state: true,
      category: { select: { name: true } },
      syllabus: {
        select: {
          name: true,
          academicYear: true,
          programme: {
            select: { board: { select: { name: true } }, level: { select: { name: true } } },
          },
        },
      },
      offerings: {
        orderBy: [{ position: "asc" }, { id: "asc" }],
        select: { id: true, label: true },
      },
    },
  },
  sections: {
    orderBy: { position: "asc" },
    select: {
      position: true,
      title: true,
      instructions: true,
      offeringId: true,
      format: true,
      marks: true,
      negative: true,
      answerCount: true,
      rules: true,
      placements: {
        orderBy: { position: "asc" },
        select: {
          revisionId: true,
          itemId: true,
          marks: true,
          generationId: true,
          revision: {
            select: { format: true, offeringId: true, difficulty: true, passageId: true },
          },
        },
      },
    },
  },
} as const satisfies Prisma.ExamPaperSelect;

export type Draft = NonNullable<Awaited<ReturnType<typeof readDraft>>>;

/** A draft as it stands now, with the content of every question still eligible. */
export async function readDraft(tx: Transaction, id: string) {
  const paper = await tx.examPaper.findUnique({ where: { id }, select: paperSelect });
  if (!paper) return null;
  const rows = await tx.questionRevision.findMany({
    where: {
      id: { in: paper.sections.flatMap((s) => s.placements.map((q) => q.revisionId)) },
      categoryId: paper.categoryId,
      syllabusVersionId: paper.versionId,
      state: "PUBLISHED",
      searchEntry: { isNot: null },
    },
    select: { id: true, itemId: true, offeringId: true, searchText: true, ...safeContent },
  });
  return { paper, eligible: new Map(rows.map((r) => [r.id, r])) };
}

/**
 * Everything the paper prints and how it was composed, and nothing that can change
 * without the paper changing. Finalizing stores exactly this, so whatever is added here
 * must never reveal an answer: a question revision's own digest covers its answer, and
 * is left out for that reason.
 */
export function snapshotOf(
  { paper, eligible }: Draft,
  branding: { name: string; logo: PrintedLogo | null },
) {
  const { blueprintVersion: template, version, sections } = paper;
  const used = new Set([
    ...paper.subjects,
    ...sections.flatMap((s) => [
      ...(s.offeringId ? [s.offeringId] : []),
      ...s.placements.map((q) => q.revision.offeringId),
    ]),
  ]);
  const passages = new Map(
    [...eligible.values()].flatMap((q) => (q.passage ? [[q.passage.id, q.passage] as const] : [])),
  );
  return {
    v: 3,
    // The branding, for every set alike: the name, the exact logo or none, and the line
    // under the paper. New papers have none; up to version 2 it named the platform.
    institutionName: branding.name,
    logo: branding.logo,
    footer: null as string | null,
    categoryId: paper.categoryId,
    category: version.category.name,
    versionId: paper.versionId,
    version: {
      edition: version.edition,
      syllabus: version.syllabus,
      // Only the paper's subjects, or all of them while nothing names one.
      offerings: version.offerings.filter((o) => !used.size || used.has(o.id)),
    },
    title: paper.title,
    subtitle: paper.subtitle,
    examDate: paper.examDate,
    minutes: paper.minutes,
    // Always what the sections add up to, never a number typed in beside them.
    maximum: paper.total,
    instructions: paper.instructions,
    subjects: paper.subjects,
    method: paper.method,
    template: template && {
      versionId: template.id,
      name: template.blueprint.name,
      number: template.number,
      digest: template.digest,
    },
    changes: paper.changes,
    presented: paper.presented,
    total: paper.total,
    sections: sections.map(({ placements, ...s }) => ({
      ...s,
      questions: placements.map(({ revision, ...q }) => {
        const row = eligible.get(q.revisionId);
        return {
          ...q,
          ...revision,
          content: row ? { ...contentOut(row), passage: null } : null,
        };
      }),
    })),
    passages: Object.fromEntries(passages),
    // The numbers under which every set prints the questions above. Whatever is made of
    // this paper later, its answer key and solutions included, takes them from here.
    sets: planSets(
      sections.map((s) => s.placements.map((q) => q.revision.passageId)),
      paper.setCount,
      paper.setSeed,
    ),
    reuse: { policy: paper.reusePolicy, paperIds: paper.reusePaperIds },
  };
}
export type Snapshot = ReturnType<typeof snapshotOf>;
/**
 * What the database holds. Papers finalized before branding (version 2) name no logo, and
 * those of Phase 6D (version 1) neither sets nor a policy.
 */
export type StoredSnapshot = Omit<Snapshot, "logo" | "sets" | "reuse"> & {
  logo?: PrintedLogo | null;
  sets?: PaperSet[];
  reuse?: Snapshot["reuse"];
};
export const digestOf = (snapshot: Snapshot) => sha256(canonicalJson(snapshot));
