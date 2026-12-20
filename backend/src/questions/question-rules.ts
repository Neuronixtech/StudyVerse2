import { randomUUID } from "node:crypto";
import type { FieldError } from "../common/errors/problem-details.js";
import {
  BLANK_ID,
  oneOf,
  CONTENT_LIMITS,
  canonicalJson,
  emptyDoc,
  hasContent,
  readContent,
  sha256,
  type ContentDoc,
  type ContentFacts,
} from "./question-content.js";

/** How a question is answered. One per revision. */
export const FORMATS = [
  "SINGLE",
  "MULTIPLE",
  "NUMERICAL",
  "BLANK",
  "MATCH",
  "DESCRIPTIVE",
] as const;
export type Format = (typeof FORMATS)[number];
/** Independent structural tags; a question can carry several. */
export const STRUCTURES = [
  "ASSERTION_REASON",
  "STATEMENT",
  "DIAGRAM",
  "PASSAGE",
  "CASE_STUDY",
  "GRAPH",
] as const;
export type Structure = (typeof STRUCTURES)[number];
export const DIFFICULTIES = ["EASY", "MEDIUM", "HARD"] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];
export const LANGUAGES = ["en", "hi", "kn"] as const;
export const SOURCE_KINDS = ["PYQ", "TEXTBOOK", "REFERENCE", "ORIGINAL", "OTHER"] as const;

export const QUESTION_LIMITS = {
  choices: { min: 2, max: 8 },
  matchSide: { min: 2, max: 10 },
  sources: 5,
  acceptedAnswers: 10,
  acceptedLength: 200,
  unit: 32,
} as const;

const DECIMAL = /^-?(0|[1-9][0-9]{0,11})(\.[0-9]{1,6})?$/;
const MARKS = /^(0|[1-9][0-9]{0,2})(\.[0-9]{1,2})?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export type OptionSide = "CHOICE" | "LEFT" | "RIGHT";
export type OptionInput = { id?: string; body: unknown };
export type SourceInput = {
  kind: string;
  examName?: string | null;
  examYear?: number | null;
  examSession?: string | null;
  reference?: string | null;
  originalId?: string | null;
};

/** The editable content of a revision, as the API receives it. */
export type ContentInput = {
  format: string;
  structures?: string[];
  difficulty?: string | null;
  language?: string;
  body: unknown;
  options?: OptionInput[];
  left?: OptionInput[];
  right?: OptionInput[];
  marks?: string | null;
  negativeMarks?: string | null;
  sources?: SourceInput[];
  passageOrder?: number | null;
};
/** The restricted parts. Undefined leaves the stored value unchanged. */
export type SecretInput = { answer?: unknown; solution?: unknown };

export type Answer =
  | { v: 1; kind: "single"; optionId: string }
  | { v: 1; kind: "multiple"; optionIds: string[] }
  | { v: 1; kind: "numerical"; value: string; tolerance?: string; unit?: string }
  | { v: 1; kind: "blank"; blanks: Record<string, string[]> }
  | { v: 1; kind: "match"; pairs: Record<string, string> }
  | { v: 1; kind: "descriptive"; guide?: ContentDoc };

export type DraftOption = { id: string; side: OptionSide; position: number; body: ContentDoc };
export type DraftSource = {
  kind: string;
  examName: string | null;
  examYear: number | null;
  examSession: string | null;
  reference: string | null;
  originalId: string | null;
};

/** A validated, normalized revision content. */
export type Draft = {
  format: Format;
  structures: Structure[];
  difficulty: Difficulty | null;
  language: string;
  body: ContentDoc;
  options: DraftOption[];
  marks: string | null;
  negativeMarks: string | null;
  sources: DraftSource[];
  passageOrder: number | null;
  /** Facts used by completeness checks and the search text. */
  facts: { body: ContentFacts; options: Map<string, ContentFacts> };
};
export type Secret = {
  answer: Answer | null;
  solution: ContentDoc | null;
  solutionFacts?: ContentFacts;
};

const kindOf: Record<Format, Answer["kind"]> = {
  SINGLE: "single",
  MULTIPLE: "multiple",
  NUMERICAL: "numerical",
  BLANK: "blank",
  MATCH: "match",
  DESCRIPTIVE: "descriptive",
};
export const choiceFormat = (format: string) => format === "SINGLE" || format === "MULTIPLE";

class Errors {
  readonly list: FieldError[] = [];
  add(field: string, message: string) {
    if (this.list.length < 50) this.list.push({ field, messages: [message] });
  }
  merge(errors: FieldError[]) {
    for (const e of errors) if (this.list.length < 50) this.list.push(e);
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, max: number) => {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return undefined;
  const trimmed = value.normalize("NFC").trim();
  return trimmed === "" ? null : trimmed.length > max ? undefined : trimmed;
};

function readOptions(
  input: OptionInput[] | undefined,
  side: OptionSide,
  path: string,
  max: number,
  errors: Errors,
  facts: Map<string, ContentFacts>,
): DraftOption[] {
  const list = input ?? [];
  if (list.length > max) {
    errors.add(path, `must have at most ${max} entries`);
    return [];
  }
  const seen = new Set<string>();
  return list.flatMap((option, position) => {
    const id = (option.id ?? randomUUID()).toLowerCase();
    if (!UUID.test(id)) errors.add(`${path}.${position}.id`, "must be a UUID");
    if (seen.has(id) || facts.has(id)) errors.add(`${path}.${position}.id`, "is used twice");
    seen.add(id);
    const read = readContent(option.body, `${path}.${position}.body`, {
      maxBlocks: CONTENT_LIMITS.optionBlocks,
    });
    errors.merge(read.errors);
    if (!read.facts) return [];
    facts.set(id, read.facts);
    return [{ id, side, position, body: read.facts.doc }];
  });
}

/**
 * Structural validation of a draft: every document is well formed, every reference
 * points inside the draft and every value is in range. A draft may still be incomplete
 * (missing options or answer): `completeness` decides whether it can be reviewed.
 */
export function readDraft(input: ContentInput): { draft?: Draft; errors: FieldError[] } {
  const errors = new Errors();
  const format = input.format;
  if (!oneOf(FORMATS, format)) {
    errors.add("format", "is not a known format");
    return { errors: errors.list };
  }
  const structures = [...new Set(input.structures ?? [])];
  if (!structures.every((s) => oneOf(STRUCTURES, s)))
    errors.add("structures", "contains an unknown structure");
  const difficulty: Difficulty | null = oneOf(DIFFICULTIES, input.difficulty)
    ? input.difficulty
    : null;
  if (input.difficulty != null && !difficulty)
    errors.add("difficulty", "must be EASY, MEDIUM or HARD");
  const language = input.language ?? "en";
  if (!oneOf(LANGUAGES, language)) errors.add("language", "must be en, hi or kn");

  const body = readContent(input.body, "body", { blanks: format === "BLANK" });
  errors.merge(body.errors);
  const optionFacts = new Map<string, ContentFacts>();
  let options: DraftOption[] = [];
  if (choiceFormat(format)) {
    options = readOptions(
      input.options,
      "CHOICE",
      "options",
      QUESTION_LIMITS.choices.max,
      errors,
      optionFacts,
    );
    if (input.left?.length || input.right?.length)
      errors.add("left", "matching columns are only for MATCH questions");
  } else if (format === "MATCH") {
    options = [
      ...readOptions(
        input.left,
        "LEFT",
        "left",
        QUESTION_LIMITS.matchSide.max,
        errors,
        optionFacts,
      ),
      ...readOptions(
        input.right,
        "RIGHT",
        "right",
        QUESTION_LIMITS.matchSide.max,
        errors,
        optionFacts,
      ),
    ];
    if (input.options?.length) errors.add("options", "answer choices are only for MCQs");
  } else if (input.options?.length || input.left?.length || input.right?.length) {
    errors.add("options", `a ${format.toLowerCase()} question has no options`);
  }

  const marks = input.marks ?? null;
  const negativeMarks = input.negativeMarks ?? null;
  if (marks !== null && (!MARKS.test(marks) || Number(marks) <= 0))
    errors.add("marks", "must be a positive number with at most two decimals, below 1000");
  if (negativeMarks !== null && !MARKS.test(negativeMarks))
    errors.add("negativeMarks", "must be zero or a positive number with at most two decimals");
  if (marks !== null && negativeMarks !== null && Number(negativeMarks) > Number(marks))
    errors.add("negativeMarks", "cannot exceed the marks");

  const sources = (input.sources ?? []).map((source, i) =>
    readSource(source, `sources.${i}`, errors),
  );
  if (sources.length > QUESTION_LIMITS.sources)
    errors.add("sources", `must have at most ${QUESTION_LIMITS.sources} entries`);
  const passageOrder = input.passageOrder ?? null;
  if (
    passageOrder !== null &&
    (!Number.isInteger(passageOrder) || passageOrder < 1 || passageOrder > 50)
  )
    errors.add("passageOrder", "must be between 1 and 50");

  if (errors.list.length || !body.facts) return { errors: errors.list };
  return {
    errors: [],
    draft: {
      format,
      structures: STRUCTURES.filter((s) => structures.includes(s)),
      difficulty,
      language,
      body: body.facts.doc,
      options,
      marks,
      negativeMarks,
      sources,
      passageOrder,
      facts: { body: body.facts, options: optionFacts },
    },
  };
}

function readSource(source: SourceInput, path: string, errors: Errors): DraftSource {
  if (!oneOf(SOURCE_KINDS, source.kind)) errors.add(`${path}.kind`, "is not a known source");
  const field = (key: keyof SourceInput, max: number) => {
    const value = text(source[key], max);
    if (value === undefined)
      errors.add(`${path}.${key}`, `must be text of at most ${max} characters`);
    return value ?? null;
  };
  const examYear = source.examYear ?? null;
  if (examYear !== null && (!Number.isInteger(examYear) || examYear < 1950 || examYear > 2100))
    errors.add(`${path}.examYear`, "must be a year between 1950 and 2100");
  const result: DraftSource = {
    kind: source.kind,
    examName: field("examName", 160),
    examYear,
    examSession: field("examSession", 64),
    reference: field("reference", 300),
    originalId: field("originalId", 120),
  };
  if (result.kind === "PYQ" && (!result.examName || result.examYear === null))
    errors.add(path, "a previous-year question needs the examination name and year");
  return result;
}

/**
 * Validates the restricted parts against the draft: the answer must have the format's
 * shape and refer only to the draft's own options and blanks.
 */
export function readSecret(
  draft: Draft,
  input: { answer: unknown; solution: unknown },
): { secret?: Secret; errors: FieldError[] } {
  const errors = new Errors();
  let solution: ContentDoc | null = null;
  let solutionFacts: ContentFacts | undefined;
  if (input.solution !== null && input.solution !== undefined) {
    const read = readContent(input.solution, "solution");
    errors.merge(read.errors);
    solution = read.facts?.doc ?? null;
    solutionFacts = read.facts;
  }
  const answer =
    input.answer === null || input.answer === undefined
      ? null
      : readAnswer(draft, input.answer, errors);
  if (errors.list.length) return { errors: errors.list };
  return { errors: [], secret: { answer, solution, solutionFacts } };
}

function readAnswer(draft: Draft, value: unknown, errors: Errors): Answer | null {
  if (!isRecord(value) || value.v !== 1 || value.kind !== kindOf[draft.format]) {
    errors.add("answer", `must be a version 1 ${kindOf[draft.format]} answer`);
    return null;
  }
  const allowed = (keys: string[]) => {
    for (const key of Object.keys(value))
      if (!["v", "kind", ...keys].includes(key)) errors.add(`answer.${key}`, "is not allowed");
  };
  const ids = (side: OptionSide) => draft.options.filter((o) => o.side === side).map((o) => o.id);
  switch (draft.format) {
    case "SINGLE": {
      allowed(["optionId"]);
      const id = typeof value.optionId === "string" ? value.optionId.toLowerCase() : "";
      if (!ids("CHOICE").includes(id)) errors.add("answer.optionId", "must be one of the options");
      return { v: 1, kind: "single", optionId: id };
    }
    case "MULTIPLE": {
      allowed(["optionIds"]);
      const list = Array.isArray(value.optionIds) ? value.optionIds : null;
      const choices = ids("CHOICE");
      const picked = (list ?? []).map((id) => (typeof id === "string" ? id.toLowerCase() : ""));
      if (
        !list ||
        !picked.length ||
        new Set(picked).size !== picked.length ||
        !picked.every((id) => choices.includes(id))
      )
        errors.add("answer.optionIds", "must name distinct options of this question");
      return { v: 1, kind: "multiple", optionIds: choices.filter((id) => picked.includes(id)) };
    }
    case "NUMERICAL": {
      allowed(["value", "tolerance", "unit"]);
      const answer: Answer = {
        v: 1,
        kind: "numerical",
        value: typeof value.value === "string" ? value.value : "",
      };
      if (typeof value.value !== "string" || !DECIMAL.test(value.value))
        errors.add("answer.value", "must be a decimal number such as 7, -2.5 or 0.125");
      if (value.tolerance !== undefined && value.tolerance !== null) {
        if (
          typeof value.tolerance !== "string" ||
          !DECIMAL.test(value.tolerance) ||
          value.tolerance.startsWith("-")
        )
          errors.add("answer.tolerance", "must be a non-negative decimal number");
        else answer.tolerance = value.tolerance;
      }
      if (value.unit !== undefined && value.unit !== null) {
        const unit = text(value.unit, QUESTION_LIMITS.unit);
        if (unit === undefined)
          errors.add("answer.unit", `must be at most ${QUESTION_LIMITS.unit} characters`);
        else if (unit) answer.unit = unit;
      }
      return answer;
    }
    case "BLANK": {
      allowed(["blanks"]);
      const blanks: Record<string, string[]> = {};
      const given = isRecord(value.blanks) ? value.blanks : null;
      if (!given) errors.add("answer.blanks", "must map each blank to its accepted answers");
      for (const [id, accepted] of Object.entries(given ?? {})) {
        if (!BLANK_ID.test(id) || !draft.facts.body.blanks.includes(id)) {
          errors.add(`answer.blanks.${id}`, "is not a blank in the question");
          continue;
        }
        const list = Array.isArray(accepted)
          ? accepted.map((a) => text(a, QUESTION_LIMITS.acceptedLength))
          : [];
        if (!list.length || list.length > QUESTION_LIMITS.acceptedAnswers || list.some((a) => !a))
          errors.add(
            `answer.blanks.${id}`,
            `needs 1 to ${QUESTION_LIMITS.acceptedAnswers} accepted answers`,
          );
        blanks[id] = [...new Set(list.filter((a): a is string => !!a))];
      }
      return { v: 1, kind: "blank", blanks };
    }
    case "MATCH": {
      allowed(["pairs"]);
      const pairs: Record<string, string> = {};
      const given = isRecord(value.pairs) ? value.pairs : null;
      if (!given) errors.add("answer.pairs", "must map left entries to right entries");
      const left = ids("LEFT");
      const right = ids("RIGHT");
      for (const [l, r] of Object.entries(given ?? {})) {
        const key = l.toLowerCase();
        const target = typeof r === "string" ? r.toLowerCase() : "";
        if (!left.includes(key) || !right.includes(target)) {
          errors.add(`answer.pairs.${l}`, "must pair a left entry with a right entry");
          continue;
        }
        pairs[key] = target;
      }
      return { v: 1, kind: "match", pairs };
    }
    default: {
      // DESCRIPTIVE
      allowed(["guide"]);
      if (value.guide === undefined || value.guide === null) return { v: 1, kind: "descriptive" };
      const read = readContent(value.guide, "answer.guide");
      errors.merge(read.errors);
      return read.facts && hasContent(read.facts)
        ? { v: 1, kind: "descriptive", guide: read.facts.doc }
        : { v: 1, kind: "descriptive" };
    }
  }
}

/** Placement and passage facts the completeness check needs from the database. */
export type ReviewContext = {
  chapterId: string | null;
  passage: { hasImage: boolean } | null;
};

/**
 * Everything a revision needs before review and publication. Returns the problems,
 * none when complete. Drafts are saved without this check.
 */
export function completeness(draft: Draft, secret: Secret, context: ReviewContext): FieldError[] {
  const errors = new Errors();
  if (!hasContent(draft.facts.body)) errors.add("body", "The question needs content.");
  if (!draft.difficulty) errors.add("difficulty", "Choose a difficulty.");
  if (!context.chapterId) errors.add("chapterId", "Choose a chapter.");

  const sideOf = (side: OptionSide) => draft.options.filter((o) => o.side === side);
  const checkSide = (side: OptionSide, field: string, min: number, max: number, what: string) => {
    const list = sideOf(side);
    if (list.length < min || list.length > max)
      errors.add(field, `Provide ${min} to ${max} ${what}.`);
    const seen = new Map<string, number>();
    for (const option of list) {
      const facts = draft.facts.options.get(option.id);
      if (!facts || !hasContent(facts))
        errors.add(`${field}.${option.position}`, "This entry is empty.");
      const key = canonicalJson(option.body.blocks);
      if (seen.has(key)) errors.add(`${field}.${option.position}`, "Two entries are identical.");
      seen.set(key, option.position);
    }
  };
  if (choiceFormat(draft.format))
    checkSide(
      "CHOICE",
      "options",
      QUESTION_LIMITS.choices.min,
      QUESTION_LIMITS.choices.max,
      "options",
    );
  if (draft.format === "MATCH") {
    checkSide(
      "LEFT",
      "left",
      QUESTION_LIMITS.matchSide.min,
      QUESTION_LIMITS.matchSide.max,
      "left entries",
    );
    checkSide(
      "RIGHT",
      "right",
      QUESTION_LIMITS.matchSide.min,
      QUESTION_LIMITS.matchSide.max,
      "right entries",
    );
  }

  const answer = secret.answer;
  if (!answer && draft.format !== "DESCRIPTIVE")
    errors.add("answer", "Provide the correct answer.");
  if (answer?.kind === "blank") {
    const blanks = draft.facts.body.blanks;
    if (!blanks.length) errors.add("body", "Add at least one blank to the question.");
    for (const id of blanks)
      if (!answer.blanks[id]?.length)
        errors.add(`answer.blanks.${id}`, "Provide the accepted answers for this blank.");
  } else if (draft.format === "BLANK" && !draft.facts.body.blanks.length) {
    errors.add("body", "Add at least one blank to the question.");
  }
  if (answer?.kind === "match")
    for (const left of sideOf("LEFT"))
      if (!answer.pairs[left.id]) errors.add(`answer.pairs.${left.id}`, "Pair every left entry.");

  if (!secret.solutionFacts || !hasContent(secret.solutionFacts))
    errors.add("solution", "Provide the detailed solution.");

  const wantsPassage =
    draft.structures.includes("PASSAGE") || draft.structures.includes("CASE_STUDY");
  if (wantsPassage && !context.passage)
    errors.add("passageId", "A passage or case-study question needs its passage.");
  if (context.passage && !wantsPassage)
    errors.add("structures", "A question with a passage is tagged Passage or Case study.");
  if (draft.structures.includes("DIAGRAM") || draft.structures.includes("GRAPH")) {
    const images =
      draft.facts.body.assets.length > 0 ||
      [...draft.facts.options.values()].some((f) => f.assets.length > 0) ||
      context.passage?.hasImage === true;
    if (!images) errors.add("structures", "A diagram or graph question needs an image.");
  }
  return errors.list;
}

/** Text a search can match: the prompt and its options. Never answers or solutions. */
export function searchTextOf(draft: Draft): string {
  const parts = [
    draft.facts.body.text,
    ...draft.options.map((o) => draft.facts.options.get(o.id)?.text ?? ""),
  ];
  return parts.filter(Boolean).join(" ").slice(0, 30_000);
}

/** Images the revision shows, by where they appear. */
export function assetUses(draft: Draft, secret: Secret) {
  const prompt = new Set([
    ...draft.facts.body.assets,
    ...[...draft.facts.options.values()].flatMap((f) => f.assets),
  ]);
  const solution = new Set(secret.solutionFacts?.assets ?? []);
  if (secret.answer?.kind === "descriptive" && secret.answer.guide) {
    const read = readContent(secret.answer.guide, "guide");
    for (const id of read.facts?.assets ?? []) solution.add(id);
  }
  return { prompt: [...prompt], solution: [...solution] };
}

/**
 * The review digest: SHA-256 of the canonical content including the private parts.
 * Reviewers approve exactly this; any change returns the revision to editing.
 */
export function digestOf(parts: {
  placement: Record<string, string | null>;
  draft: Draft;
  secret: Secret;
  passageId: string | null;
}) {
  const { draft, secret } = parts;
  return sha256(
    canonicalJson({
      v: 1,
      placement: parts.placement,
      format: draft.format,
      structures: draft.structures,
      difficulty: draft.difficulty,
      language: draft.language,
      body: draft.body,
      options: draft.options.map(({ id, side, position, body }) => ({ id, side, position, body })),
      marks: draft.marks,
      negativeMarks: draft.negativeMarks,
      sources: draft.sources,
      passage: parts.passageId,
      passageOrder: draft.passageOrder,
      answer: secret.answer,
      solution: secret.solution ?? emptyDoc(),
    }),
  );
}
