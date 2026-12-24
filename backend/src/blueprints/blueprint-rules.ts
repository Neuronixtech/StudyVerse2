import { canonicalJson, sha256 } from "../questions/question-content.js";
import { DIFFICULTIES } from "../questions/question-rules.js";
import type { Rule } from "../papers/paper-pool.js";
import { MAX_QUESTIONS, RULE_LIMITS } from "../papers/paper.dto.js";

/** What a template fixes, and what a paper copied from it can change. */
export type SectionConfig = {
  title: string;
  instructions: string;
  offeringId: string | null;
  format: string | null;
  marks: number;
  negative: number;
  answerCount: number | null;
  rules: Rule[];
};
export type Config = {
  subjects: readonly string[];
  minutes: number | null;
  instructions: string;
  maximum: number | null;
  sections: readonly SectionConfig[];
};

const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);
/** How many questions a section presents: what its rules add up to. */
export const quantity = (s: Pick<SectionConfig, "rules">) => sum(s.rules.map((r) => r.count));
/** How many of them count, where a choice is offered. Null is every one. */
const answers = (s: Pick<SectionConfig, "rules" | "answerCount">) =>
  s.answerCount === null || s.answerCount >= quantity(s) ? null : s.answerCount;

/** Questions and marks in the units papers use: hundredths of a mark. */
export function summary({ sections }: Pick<Config, "sections">) {
  const toAnswer = (s: SectionConfig) => answers(s) ?? quantity(s);
  return {
    presented: sum(sections.map(quantity)),
    toAnswer: sum(sections.map(toAnswer)),
    total: sum(sections.map((s) => toAnswer(s) * s.marks)),
  };
}

/** The chapters and topics the rules name, with the subject and chapter each belongs to. */
export type Places = {
  chapters: ReadonlyMap<string, { name: string; offeringId: string }>;
  topics: ReadonlyMap<string, { name: string; chapterId: string; offeringId: string }>;
};
export type Issue = { field: string; message: string };

/**
 * A subject, chapter or topic that a version copied to another edition asked for, and
 * that has no counterpart there. It stays with the draft until the author decides, so
 * that leaving it out can never widen a rule unnoticed. `section` and `rule` say where
 * it belongs; both are null for the blueprint's own subjects.
 */
export type Unresolved = {
  id: number;
  kind: "SUBJECT" | "CHAPTER" | "TOPIC";
  name: string;
  section: number | null;
  rule: number | null;
};
export function unresolvedIssue(u: Unresolved, sections: readonly { title: string }[]): Issue {
  const label = u.section === null ? "" : sections[u.section]?.title.trim();
  const where = [
    u.section === null ? "Blueprint subjects" : label || `Section ${u.section + 1}`,
    ...(u.rule === null ? [] : [`rule ${u.rule + 1}`]),
  ].join(", ");
  return {
    field:
      u.section === null
        ? "subjects"
        : `sections.${u.section}${u.rule === null ? ".offeringId" : `.rules.${u.rule}`}`,
    message: `${where}: the ${u.kind.toLowerCase()} “${u.name}” is not in this syllabus edition. Choose what replaces it, or confirm that it is left out.`,
  };
}

/**
 * What must be corrected before a version can be published. A draft can be saved with
 * any of these; the database checks the totals once more when it is published.
 */
export function publicationIssues(
  config: Config & { source: string },
  places: Places,
  unresolved: readonly Unresolved[] = [],
): Issue[] {
  const issues = unresolved.map((u) => unresolvedIssue(u, config.sections));
  const add = (field: string, message: string) => issues.push({ field, message });
  if (!config.source.trim())
    add("source", "Record where this pattern comes from and who verified it.");
  if (config.minutes === null) add("minutes", "Enter the duration.");
  if (!config.sections.length) add("sections", "Add a section.");
  config.sections.forEach((s, i) => {
    const field = `sections.${i}`;
    const label = s.title.trim() || `Section ${i + 1}`;
    if (!s.title.trim()) add(`${field}.title`, `Name section ${i + 1}.`);
    if (!s.rules.length)
      add(`${field}.rules`, `${label}: add a rule that says how many questions it has.`);
    else if (s.answerCount !== null && s.answerCount > quantity(s))
      add(
        `${field}.answerCount`,
        `${label}: ${s.answerCount} questions to answer is more than the ${quantity(s)} it has.`,
      );
    if (s.offeringId && config.subjects.length && !config.subjects.includes(s.offeringId))
      add(`${field}.offeringId`, `${label}: its subject is not one of the blueprint's subjects.`);
    s.rules.forEach((rule, r) => {
      for (const message of ruleIssues(config, s, rule, places))
        add(`${field}.rules.${r}`, `${label}, rule ${r + 1}: ${message}`);
    });
  });
  const { total } = summary(config);
  if (config.maximum === null) add("maximum", "Enter the maximum marks.");
  else if (config.maximum !== total)
    add(
      "maximum",
      `The sections add up to ${marksText(total)} marks, but the maximum is ${marksText(config.maximum)}.`,
    );
  return issues;
}
export const marksText = (hundredths: number) => String(hundredths / 100);

/** Reasons a rule could never match a question, whatever the bank holds. */
function ruleIssues(config: Config, section: SectionConfig, rule: Rule, places: Places): string[] {
  const found: string[] = [];
  if (rule.offeringId && section.offeringId && rule.offeringId !== section.offeringId)
    found.push("its subject differs from the section's.");
  else if (rule.offeringId && config.subjects.length && !config.subjects.includes(rule.offeringId))
    found.push("its subject is not one of the blueprint's subjects.");
  if (section.format && rule.formats.length && !rule.formats.includes(section.format))
    found.push("its question types leave out the section's type.");
  const subject = rule.offeringId ?? section.offeringId;
  const outside = (offeringId: string) =>
    subject
      ? offeringId !== subject
      : config.subjects.length > 0 && !config.subjects.includes(offeringId);
  for (const id of rule.chapterIds) {
    const chapter = places.chapters.get(id);
    if (chapter && outside(chapter.offeringId))
      found.push(`the chapter “${chapter.name}” belongs to another subject.`);
  }
  for (const id of rule.topicIds) {
    const topic = places.topics.get(id);
    if (!topic) continue;
    if (outside(topic.offeringId))
      found.push(`the topic “${topic.name}” belongs to another subject.`);
    else if (rule.chapterIds.length && !rule.chapterIds.includes(topic.chapterId))
      found.push(`the topic “${topic.name}” is not in the chosen chapters.`);
  }
  return found;
}

/** Limits that hold for a draft too, so nothing larger than a paper is ever stored. */
export function limitProblem({ sections }: Pick<Config, "sections">): string | null {
  const presented = sum(sections.map(quantity));
  if (presented > MAX_QUESTIONS)
    return `This blueprint would present ${presented} questions. The most is ${MAX_QUESTIONS}.`;
  if (sum(sections.map((s) => s.rules.length)) > RULE_LIMITS.paper)
    return `Use at most ${RULE_LIMITS.paper} selection rules in one blueprint.`;
  return null;
}

/** Identifies published content: everything a paper is copied from. */
export const digestOf = (version: Config & { versionId: string }) =>
  sha256(
    canonicalJson({
      versionId: version.versionId,
      subjects: version.subjects.toSorted(),
      minutes: version.minutes,
      instructions: version.instructions,
      maximum: version.maximum,
      sections: version.sections.map((s) => ({ ...s, rules: [...s.rules] })),
    }),
  );

// ----- Customized --------------------------------------------------------------------

export const CHANGES = [
  "SUBJECTS",
  "DURATION",
  "INSTRUCTIONS",
  "SECTIONS",
  "QUANTITIES",
  "MARKS",
  "OPTIONAL",
  "DIFFICULTY",
  "RULES",
  "QUESTIONS",
] as const;
export type Change = (typeof CHANGES)[number];

/** A saved section as the comparison sees its questions. */
export type Filled = {
  /** The questions' own marks, where they differ from the section's. */
  marks: number[];
  questions: number;
  /** Questions that match none of the section's free places. */
  extra: number;
};

/**
 * What a paper changed from the template version it was copied from: its settings
 * first, then questions that its own rules do not account for. A paper that is only
 * unfinished has changed nothing.
 */
export function changesFrom(template: Config, paper: Config, filled: readonly Filled[]): Change[] {
  const changes = new Set<Change>();
  const differ = (change: Change, a: unknown, b: unknown) => {
    if (canonicalJson(a) !== canonicalJson(b)) changes.add(change);
  };
  differ("SUBJECTS", template.subjects.toSorted(), paper.subjects.toSorted());
  differ("DURATION", template.minutes, paper.minutes);
  differ("INSTRUCTIONS", text(template.instructions), text(paper.instructions));
  differ("MARKS", template.maximum, paper.maximum);
  if (template.sections.length !== paper.sections.length) changes.add("SECTIONS");
  else
    template.sections.forEach((was, i) => {
      const now = paper.sections[i];
      differ(
        "SECTIONS",
        [text(was.title), was.offeringId, was.format],
        [text(now.title), now.offeringId, now.format],
      );
      differ("INSTRUCTIONS", text(was.instructions), text(now.instructions));
      differ("MARKS", [was.marks, was.negative], [now.marks, now.negative]);
      differ("OPTIONAL", answers(was), answers(now));
      differ("QUANTITIES", quantity(was), quantity(now));
      // Rules are compared whole; what differs in them decides how it is described.
      if (canonicalJson(was.rules) === canonicalJson(now.rules)) return;
      const levels = canonicalJson(mix(was)) !== canonicalJson(mix(now));
      if (levels) changes.add("DIFFICULTY");
      if (
        canonicalJson(others(was)) !== canonicalJson(others(now)) ||
        (!levels && quantity(was) === quantity(now))
      )
        changes.add("RULES");
    });
  paper.sections.forEach((section, i) => {
    const { marks, questions, extra } = filled[i];
    if (marks.some((m) => m !== section.marks)) changes.add("MARKS");
    if (questions > quantity(section)) changes.add("QUANTITIES");
    else if (extra) changes.add("QUESTIONS");
  });
  return CHANGES.filter((c) => changes.has(c));
}
const mix = ({ rules }: SectionConfig) =>
  DIFFICULTIES.map((d) => sum(rules.map((r) => r.difficulty?.[d] ?? 0)));
const others = ({ rules }: SectionConfig) =>
  rules.map(({ count: _count, difficulty: _difficulty, ...rest }) => rest);
const text = (value: string) => value.trim().replace(/\r\n/g, "\n");
