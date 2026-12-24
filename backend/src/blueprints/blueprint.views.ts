import { ConflictException, NotFoundException } from "@nestjs/common";
import type { Prisma } from "../generated/prisma/client.js";
import type { Transaction } from "../identity/security.js";
import type { Rule } from "../papers/paper-pool.js";
import type { Config, Places, SectionConfig, Unresolved } from "./blueprint-rules.js";

export const sectionSelect = {
  orderBy: { position: "asc" },
  select: {
    title: true,
    instructions: true,
    offeringId: true,
    format: true,
    marks: true,
    negative: true,
    answerCount: true,
    rules: true,
  },
} as const satisfies Prisma.BlueprintVersion$sectionsArgs;

/** An edition as every blueprint screen names it. */
export const editionSelect = {
  select: {
    id: true,
    edition: true,
    state: true,
    syllabus: {
      select: {
        name: true,
        academicYear: true,
        programme: {
          select: { board: { select: { name: true } }, level: { select: { name: true } } },
        },
      },
    },
  },
} as const satisfies Prisma.SyllabusVersionDefaultArgs;
type Edition = Prisma.SyllabusVersionGetPayload<typeof editionSelect>;
export const editionOut = (v: Edition) => ({
  versionId: v.id,
  edition: v.edition,
  state: v.state,
  name: v.syllabus.name,
  academicYear: v.syllabus.academicYear,
  board: v.syllabus.programme.board?.name ?? null,
  level: v.syllabus.programme.level?.name ?? null,
});

type StoredSection = Prisma.BlueprintSectionGetPayload<{ select: typeof sectionSelect.select }>;
export const sectionsOf = (sections: readonly StoredSection[]): SectionConfig[] =>
  sections.map((s) => ({
    ...s,
    // Written only from normalRule(), and unchanged once published.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    rules: s.rules as unknown as Rule[],
  }));
// Written only by the service from the Unresolved type.
export const unresolvedOf = (stored: Prisma.JsonValue): Unresolved[] =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  stored as unknown as Unresolved[];
export const configOf = (
  version: Omit<Config, "sections"> & { sections: readonly StoredSection[] },
): Config => ({
  subjects: version.subjects,
  minutes: version.minutes,
  instructions: version.instructions,
  maximum: version.maximum,
  sections: sectionsOf(version.sections),
});

/** The rules numbered within their sections, and the limits they apply under. */
export const placedRules = (sections: readonly SectionConfig[]) =>
  sections.flatMap((s, section) => s.rules.map((r, rule) => ({ ...r, section, rule })));
export const scopeOf = (version: {
  categoryId: string;
  versionId: string;
  subjects: readonly string[];
  sections: readonly SectionConfig[];
}) => ({
  categoryId: version.categoryId,
  versionId: version.versionId,
  subjects: version.subjects,
  sections: version.sections.map(({ offeringId, format }) => ({ offeringId, format })),
});

const ids = (list: (string | null)[]) => [...new Set(list.flatMap((id) => id ?? []))];

/** Names of every subject, chapter and topic a version mentions. */
export async function placesOf(tx: Transaction, config: Pick<Config, "subjects" | "sections">) {
  const rules = config.sections.flatMap((s) => s.rules);
  const offerings = await tx.offering.findMany({
    where: {
      id: {
        in: ids([
          ...config.subjects,
          ...config.sections.map((s) => s.offeringId),
          ...rules.map((r) => r.offeringId),
        ]),
      },
    },
    orderBy: { position: "asc" },
    select: { id: true, label: true },
  });
  const chapters = await tx.chapter.findMany({
    where: { id: { in: ids(rules.flatMap((r) => r.chapterIds)) } },
    select: { id: true, name: true, offeringId: true },
  });
  const topics = await tx.topic.findMany({
    where: { id: { in: ids(rules.flatMap((r) => r.topicIds)) } },
    select: { id: true, name: true, chapterId: true, chapter: { select: { offeringId: true } } },
  });
  const places: Places = {
    chapters: new Map(chapters.map((c) => [c.id, c])),
    topics: new Map(
      topics.map((t) => [
        t.id,
        { name: t.name, chapterId: t.chapterId, offeringId: t.chapter.offeringId },
      ]),
    ),
  };
  const labels: Record<string, string> = Object.fromEntries([
    ...offerings.map((o) => [o.id, o.label]),
    ...chapters.map((c) => [c.id, c.name]),
    ...topics.map((t) => [t.id, t.name]),
  ]);
  return { places, labels };
}

export const blueprintNotFound = () => new NotFoundException("Blueprint was not found.");
export const versionNotFound = () => new NotFoundException("Blueprint version was not found.");
/** The same answer for a withdrawn, unlicensed or unknown template: it is not offered. */
export const templateNotOffered = () =>
  new NotFoundException({
    message: "This template is not available. It may have been replaced or withdrawn.",
    code: "template_unavailable",
  });
export const templateWithdrawn = () =>
  new ConflictException({
    message: "This template was replaced or withdrawn before the paper was saved.",
    code: "template_withdrawn",
  });
