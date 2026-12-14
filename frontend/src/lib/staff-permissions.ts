/*
 * Presentation metadata for Staff permissions in integrated mode.
 *
 * The server catalogue (GET /api/v1/admin/staff/permissions) is authoritative: it decides
 * which keys exist and how many may be requested. This module only adds friendly labels,
 * grouping, restricted flags and dependency hints. A key the server lists but this module
 * does not know still appears, under "Other", labelled with its key and server description.
 * Nothing here is a security boundary: the API enforces every permission.
 */
import { PERMISSION_HINT, PERMISSION_LABEL } from "@/lib/access";
import { BOOK_PERMISSION_LABEL } from "@/lib/bookstore";

export interface PermissionDefinition {
  key: string;
  description: string | null;
}
export interface PermissionCatalogue {
  maxPermissionKeys: number;
  permissions: PermissionDefinition[];
}
export interface PermissionOverride {
  effect: string;
  permission: { key: string };
}

interface PermissionMeta {
  label: string;
  group: string;
  hint?: string;
  /** Grants access to answer keys, solutions or answer-bearing files. */
  restricted?: boolean;
  /** Other grants the key is normally combined with to be useful. Never selected automatically. */
  requires?: string[];
}

const PHOTON: Record<string, Omit<PermissionMeta, "hint">> = {
  "taxonomy.manage": { label: "Manage categories, syllabi and topic pools", group: "Academic taxonomy" },
  "question.read": { label: "Browse questions (no answers)", group: "Question bank" },
  "question.answers.read": {
    label: "View answer keys and solutions",
    group: "Question bank",
    restricted: true,
    requires: ["question.read"],
  },
  "question.write": { label: "Author and edit draft questions", group: "Question bank", requires: ["question.read"] },
  "question.import": { label: "Import question files", group: "Question bank" },
  "question.review": {
    label: "Review and approve questions",
    group: "Question bank",
    requires: ["question.read", "question.answers.read"],
  },
  "question.publish": { label: "Publish approved questions", group: "Question bank", requires: ["question.read"] },
  "blueprint.manage": { label: "Manage exam patterns and blueprints", group: "Blueprints" },
  "paper.read": { label: "Browse saved papers", group: "Saved papers" },
  "paper.generate": {
    label: "Create, generate and freeze papers",
    group: "Saved papers",
    requires: ["paper.read", "question.read"],
  },
  "expert.manage": { label: "Endorse Photon Expert papers", group: "Photon Expert", requires: ["paper.read"] },
  "document.generate": { label: "Generate question-only documents", group: "Documents", requires: ["paper.read"] },
  "document.answers": {
    label: "Generate answer keys and solution documents",
    group: "Documents",
    restricted: true,
    requires: ["paper.read", "document.generate"],
  },
  "exam.publish": {
    label: "Schedule and publish official sittings",
    group: "Examination administration",
    requires: ["paper.read"],
  },
  "exam.archive": {
    label: "Archive papers and closed sittings",
    group: "Examination administration",
    requires: ["paper.read"],
  },
  "result.read": { label: "View learner result summaries", group: "Results" },
  "result.release": { label: "Release scores and solutions", group: "Results", requires: ["paper.read"] },
};

export const OTHER_GROUP = "Other";
export const PERMISSION_GROUP_ORDER = [
  "Learning platform",
  "Bookstore",
  "Academic taxonomy",
  "Question bank",
  "Blueprints",
  "Saved papers",
  "Photon Expert",
  "Documents",
  "Examination administration",
  "Results",
  OTHER_GROUP,
];

const META: Record<string, PermissionMeta> = {
  ...Object.fromEntries(
    Object.entries(PERMISSION_LABEL).map(([key, label]) => [
      key,
      { label, group: "Learning platform", hint: PERMISSION_HINT[key as keyof typeof PERMISSION_HINT] },
    ]),
  ),
  ...Object.fromEntries(Object.entries(BOOK_PERMISSION_LABEL).map(([key, label]) => [key, { label, group: "Bookstore" }])),
  ...PHOTON,
};

export interface DescribedPermission {
  key: string;
  label: string;
  hint: string | null;
  group: string;
  restricted: boolean;
  requires: string[];
}

/** Friendly presentation of a server definition, falling back to the key and the server's description. */
export function describePermission({ key, description }: PermissionDefinition): DescribedPermission {
  const meta = Object.hasOwn(META, key) ? META[key] : undefined;
  return {
    key,
    label: meta?.label ?? key,
    hint: description ?? meta?.hint ?? null,
    group: meta?.group ?? OTHER_GROUP,
    restricted: meta?.restricted ?? false,
    requires: meta?.requires ?? [],
  };
}

/** The catalogue in display order: known groups first, unknown keys under "Other". */
export function groupCatalogue(permissions: PermissionDefinition[]) {
  const groups = new Map<string, DescribedPermission[]>();
  for (const definition of permissions) {
    const described = describePermission(definition);
    groups.set(described.group, [...(groups.get(described.group) ?? []), described]);
  }
  return PERMISSION_GROUP_ORDER.filter((name) => groups.has(name)).map((name) => ({
    name,
    permissions: groups.get(name) ?? [],
  }));
}

/** Labels for keys, from the catalogue where possible. */
export function labelFor(key: string, catalogue: PermissionDefinition[]) {
  return describePermission(catalogue.find((p) => p.key === key) ?? { key, description: null }).label;
}

/** ALLOW and DENY override keys, kept apart. */
export function splitOverrides(overrides: PermissionOverride[]) {
  const allow: string[] = [],
    deny: string[] = [];
  for (const { effect, permission } of overrides) (effect === "DENY" ? deny : allow).push(permission.key);
  return { allow, deny };
}

/** Assigned keys the catalogue does not list. Editing such a member could lose them, so editing stops. */
export function missingFromCatalogue(keys: string[], catalogue: PermissionDefinition[]) {
  const known = new Set(catalogue.map((p) => p.key));
  return keys.filter((key) => !known.has(key));
}

/** For each selected key, the usual companion grants that are not selected (or are denied). */
export function dependencyGaps(selected: Set<string>, effective: Set<string> = new Set()) {
  const gaps: { key: string; missing: string[] }[] = [];
  for (const key of selected) {
    const meta = Object.hasOwn(META, key) ? META[key] : undefined;
    const missing = (meta?.requires ?? []).filter((dep) => !selected.has(dep) && !effective.has(dep));
    if (missing.length) gaps.push({ key, missing });
  }
  return gaps.sort((a, b) => a.key.localeCompare(b.key));
}

/** Restricted keys in `next` that were not in `before`: these need confirmation before saving. */
export function newlyRestricted(before: Iterable<string>, next: Iterable<string>) {
  const had = new Set(before);
  return [...next].filter((key) => !had.has(key) && Object.hasOwn(META, key) && META[key].restricted).sort();
}
