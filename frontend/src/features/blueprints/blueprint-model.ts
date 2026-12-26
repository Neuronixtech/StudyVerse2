import { identityApi, type Principal } from "@/lib/identity-client";
import type { BankOutline } from "@/lib/question-bank-client";
import { query, type Page } from "@/lib/taxonomy-client";
import { REUSE_POLICIES, newDraft, ruleTotal, rulesBody, type Draft, type ReusePolicy, type Rule, type Section, type Shortage } from "@/features/papers/paper-model";

type Named = { id: string; name: string };
type Person = { id: string; displayName: string };
export type Edition = {
  versionId: string;
  edition: number;
  state: string;
  name: string;
  academicYear: string;
  board: string | null;
  level: string | null;
};
export type Totals = { minutes: number | null; presented: number; toAnswer: number; total: number };
/** A paper section without questions: its rules say how many it has. */
export type SectionPlan = Omit<Section, "questions" | "rules"> & { rules: Rule[] };
/** What any view of a blueprint shows: an institution's preview, or a version in the console. */
export type Outline = Totals & {
  subjects: string[];
  instructions: string;
  maximum: number | null;
  sections: SectionPlan[];
  /** Names of the subjects, chapters and topics mentioned, by id. */
  labels: Record<string, string>;
};
export type SupplyCheck = { state: "SELECTED" | "INFEASIBLE" | "EXHAUSTED"; shortages: Shortage[] };

// ----- Institutions --------------------------------------------------------------------

export type TemplateRow = Totals & {
  versionId: string;
  name: string;
  number: number;
  description: string;
  category: Named;
  edition: Edition;
  subjects: string[];
  sections: number;
  publishedAt: string;
};
export type TemplateDetail = Omit<TemplateRow, "sections"> & Outline & { yearStartsOn: string | null };

const templates = <T>(path = "", method = "GET", body?: object) => identityApi<T>("institution/blueprints" + path, method, body);
export const templateApi = {
  list: (params: { q?: string; categoryId?: string; offset?: number }) => templates<Page<TemplateRow>>(query(params)),
  get: (versionId: string) => templates<TemplateDetail>("/" + encodeURIComponent(versionId)),
  availability: (versionId: string, policy: ReusePolicy = "ALL") =>
    templates<SupplyCheck>(`/${encodeURIComponent(versionId)}/availability`, "POST", policy === "ALL" ? {} : { reuse: { policy, paperIds: [] } }),
};
/** What can be chosen before there is a paper: everything that names no particular ones. */
export const TEMPLATE_POLICIES = REUSE_POLICIES.filter((p) => p !== "PAPERS");
export const templatePolicy = (value?: string): ReusePolicy => TEMPLATE_POLICIES.find((p) => p === value) ?? "ALL";

/** A new paper with everything the template sets. It shares nothing with the template afterwards. */
export const draftFrom = (t: TemplateDetail, policy: ReusePolicy = "ALL"): Draft => ({
  ...newDraft(),
  reuse: { policy, paperIds: [] },
  template: { versionId: t.versionId, name: t.name, number: t.number, offered: true },
  categoryId: t.category.id,
  versionId: t.edition.versionId,
  subjects: [...t.subjects],
  minutes: t.minutes,
  instructions: t.instructions,
  sections: t.sections.map((s) => ({ ...structuredClone(s), questions: [] })),
});

// ----- Administration ------------------------------------------------------------------

export const BLUEPRINT_MANAGE = "blueprint.manage";
export const EXPERT_MANAGE = "expert.manage";
export type BlueprintAbilities = { read: boolean; write: boolean; publish: boolean; check: boolean };
/** What the console offers. The server checks each permission again on every request. */
export function blueprintAbilities(principal: Principal | null | undefined): BlueprintAbilities {
  if (principal?.administrative && principal.roles.includes("OWNER")) return { read: true, write: true, publish: true, check: true };
  if (!principal?.administrative || !principal.roles.includes("STAFF")) return { read: false, write: false, publish: false, check: false };
  const has = (key: string) => principal.permissions.includes(key);
  const read = has(BLUEPRINT_MANAGE) || has(EXPERT_MANAGE);
  return {
    read,
    write: has(BLUEPRINT_MANAGE),
    publish: has(EXPERT_MANAGE) && has("paper.read"),
    check: read && has("question.read"),
  };
}

export type VersionState = "DRAFT" | "PUBLISHED" | "RETIRED";
export type VersionSummary = Totals & {
  id: string;
  number: number;
  state: VersionState;
  edit: number;
  edition: Edition;
  createdBy: Person;
  editedBy: Person;
  publishedBy: Person | null;
  retiredBy: Person | null;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  retiredAt: string | null;
  retireReason: string | null;
};
export type BlueprintRow = Named & {
  isActive: boolean;
  category: Named & { isActive: boolean };
  updatedAt: string;
  versions: VersionSummary[];
};
export type BlueprintDetail = BlueprintRow & { edit: number; createdBy: Person; createdAt: string };
export type BlueprintIssue = { field: string; message: string };
/** A choice of the copied version that the draft's edition does not have, until the author decides. */
export type Unresolved = { id: number; kind: "SUBJECT" | "CHAPTER" | "TOPIC"; name: string; section: number | null; rule: number | null };
export type VersionDetail = VersionSummary &
  Outline & {
    blueprint: Named;
    category: Named & { isActive: boolean };
    description: string;
    source: string;
    digest: string | null;
    issues: BlueprintIssue[];
    offered: boolean;
    unresolved: Unresolved[];
  };
export type BlueprintEvent = { action: string; actor: Person | null; number: number | null; reason: string | null; createdAt: string };
export const BLUEPRINT_STATUSES = { ALL: "Current", DRAFT: "With a draft", PUBLISHED: "Offered to institutions", ARCHIVED: "Archived" } as const;
export type BlueprintStatus = keyof typeof BLUEPRINT_STATUSES;

/** The parts of a draft that its form edits. */
export type Plan = {
  description: string;
  source: string;
  subjects: string[];
  minutes: number | null;
  instructions: string;
  maximum: number | null;
  sections: Section[];
  /** Open choices about the blueprint's subjects. Sections and rules carry their own, so they move and go with them. */
  unresolved: number[];
};
const openAt = (v: VersionDetail, section: number | null, rule: number | null) =>
  v.unresolved.filter((u) => u.section === section && u.rule === rule).map((u) => u.id);
/** Every choice still open, at its present place. Whatever is missing here has been decided. */
export const openChoices = (plan: Plan) => [
  ...plan.unresolved.map((id) => ({ id, section: null, rule: null })),
  ...plan.sections.flatMap((s, section) => [
    ...(s.unresolved ?? []).map((id) => ({ id, section, rule: null })),
    ...(s.rules ?? []).flatMap((r, rule) => (r.unresolved ?? []).map((id) => ({ id, section, rule }))),
  ]),
];
export const planOf = (v: VersionDetail): Plan => ({
  description: v.description,
  source: v.source,
  subjects: v.subjects,
  minutes: v.minutes,
  instructions: v.instructions,
  maximum: v.maximum,
  unresolved: openAt(v, null, null),
  sections: v.sections.map((s, i) => ({
    ...s,
    questions: [],
    unresolved: openAt(v, i, null),
    rules: s.rules.map((r, n) => ({ ...r, unresolved: openAt(v, i, n) })),
  })),
});
/** Questions and marks as the server will count them, while the form is being edited. */
export function planTotals(sections: Pick<Section, "marks" | "answerCount" | "rules">[]) {
  const each = sections.map((s) => {
    const presented = ruleTotal(s.rules);
    const toAnswer = Math.min(s.answerCount ?? presented, presented);
    return { presented, toAnswer, total: toAnswer * s.marks };
  });
  const sum = (key: "presented" | "toAnswer" | "total") => each.reduce((n, s) => n + s[key], 0);
  return { sections: each, presented: sum("presented"), toAnswer: sum("toAnswer"), total: sum("total") };
}

const at = encodeURIComponent;
const admin = <T>(path = "", method = "GET", body?: object) => identityApi<T>("admin/blueprints" + path, method, body);
export const blueprintAdmin = {
  list: (params: { status?: BlueprintStatus; categoryId?: string; q?: string; offset?: number }) => admin<Page<BlueprintRow>>(query(params)),
  create: (body: { name: string; categoryId: string; versionId: string }) => admin<VersionDetail>("", "POST", body),
  get: (id: string) => admin<BlueprintDetail>("/" + at(id)),
  history: (id: string) => admin<{ items: BlueprintEvent[] }>(`/${at(id)}/history`),
  rename: (id: string, name: string, expectedEdit: number) => admin<BlueprintDetail>("/" + at(id), "PUT", { name, expectedEdit }),
  setActive: (id: string, active: boolean, expectedEdit: number) =>
    admin<BlueprintDetail>(`/${at(id)}/${active ? "restore" : "archive"}`, "POST", { expectedEdit }),
  startVersion: (id: string, body: { fromId: string; versionId?: string; expectedEdit: number }) =>
    admin<VersionDetail>(`/${at(id)}/versions`, "POST", body),
  version: (id: string) => admin<VersionDetail>("/versions/" + at(id)),
  save: (version: VersionDetail, plan: Plan) => {
    const unresolved = openChoices(plan);
    return admin<VersionDetail>("/versions/" + at(version.id), "PUT", {
      ...plan,
      unresolved,
      resolved: version.unresolved.map((u) => u.id).filter((id) => !unresolved.some((u) => u.id === id)),
      sections: plan.sections.map((s) => ({
        title: s.title,
        instructions: s.instructions,
        offeringId: s.offeringId,
        format: s.format,
        marks: s.marks,
        negative: s.negative,
        answerCount: s.answerCount,
        rules: rulesBody(s.rules),
      })),
      expectedEdit: version.edit,
    });
  },
  discard: (id: string, expectedEdit: number) => admin<{ id: string; removed: boolean }>(`/versions/${at(id)}/discard`, "POST", { expectedEdit }),
  availability: (id: string) => admin<SupplyCheck>(`/versions/${at(id)}/availability`, "POST", {}),
  publish: (id: string, expectedEdit: number) => admin<VersionDetail>(`/versions/${at(id)}/publish`, "POST", { expectedEdit }),
  withdraw: (id: string, reason: string, expectedEdit: number) =>
    admin<VersionDetail>(`/versions/${at(id)}/withdraw`, "POST", { reason, expectedEdit }),
  outline: (editionId: string) => admin<BankOutline>(`/editions/${at(editionId)}/outline`),
  facets: (categoryId: string) => admin<{ exams: string[]; years: number[] }>("/facets" + query({ categoryId })),
};

export const editionText = (e: Edition) => [e.name, e.board, e.level, e.academicYear, "Edition " + e.edition].filter(Boolean).join(" · ");
