"use client";
import { useEffect, useState } from "react";
import { Dices, History, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Callout, Skeleton } from "@/components/ui/feedback";
import { Checkbox, Field, Input, Select } from "@/components/ui/form";
import { LoadProblem, Pager, useLoad } from "@/features/taxonomy/taxonomy-shared";
import { usedText } from "@/features/question-bank/question-preview";
import { formatDay, formatLocalDate } from "@/lib/institution-client";
import { counted } from "@/lib/utils";
import {
  MAX_REUSE_PAPERS,
  REUSE_LABEL,
  REUSE_POLICIES,
  REUSE_WHEN,
  api,
  listed,
  sectionLabel,
  usageRequest,
  type Conflict,
  type Draft,
  type LibraryFilters,
  type Reuse,
  type ReusePolicy,
  type Section,
  type Usage,
  type UsageRequest,
} from "./paper-model";

/* Questions of this institution's earlier papers: which ones a paper leaves out, and what
 * to do about those already in it. The server applies the choice; nothing here is a filter. */

/** Asks how a draft's questions were used, after a pause in editing. The last answer stays until the next. */
export function useUsage(draft: Draft, enabled = true) {
  const request = enabled ? usageRequest(draft) : null;
  const scope = request && JSON.stringify({ ...request, questions: [] });
  const wanted = request && JSON.stringify(request);
  const [key, setKey] = useState(wanted);
  useEffect(() => {
    const t = setTimeout(() => setKey(wanted), 400);
    return () => clearTimeout(t);
  }, [wanted]);
  const load = useLoad(key, () => api.usage(JSON.parse(key!) as UsageRequest));
  const [kept, setKept] = useState<{ scope: string; data: Usage } | null>(null);
  if (key && load.data && kept?.data !== load.data) setKept({ scope: JSON.stringify({ ...(JSON.parse(key) as UsageRequest), questions: [] }), data: load.data });
  return { data: kept && kept.scope === scope ? kept.data : undefined, problem: key === wanted ? load.problem : undefined, reload: load.reload };
}

const NO_YEAR = "The academic year cannot be chosen yet: Photon Educare has not entered its dates for this syllabus.";

export function ReuseField({
  value,
  onChange,
  policies = REUSE_POLICIES,
  yearStartsOn,
  hint,
  error,
  className,
}: {
  value: ReusePolicy;
  onChange: (value: ReusePolicy) => void;
  policies?: readonly ReusePolicy[];
  /** Null while nobody has entered the dates of the academic year. The choice is then explained, not offered. */
  yearStartsOn?: string | null;
  hint?: string;
  error?: string | null;
  className?: string;
}) {
  const noYear = yearStartsOn === null;
  return (
    <Field
      label="Questions used in your earlier papers"
      hint={noYear ? `${hint ? hint + " " : ""}${NO_YEAR}` : hint}
      error={error}
      className={className}
    >
      {(p) => (
        <Select {...p} value={value} onChange={(e) => onChange(e.target.value as ReusePolicy)}>
          {policies.map((policy) => (
            <option key={policy} value={policy} disabled={noYear && policy === "YEAR"}>
              {REUSE_LABEL[policy]}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );
}

/** The choice for one paper, what it means today, and the earlier papers it names. */
export function ReuseChoice({
  draft,
  usage,
  yearStartsOn,
  change,
}: {
  draft: Draft;
  usage: ReturnType<typeof useUsage>;
  /** Unknown until a syllabus is chosen, and for an edition no longer offered. */
  yearStartsOn?: string | null;
  change: (reuse: Reuse) => void;
}) {
  const { policy, paperIds } = draft.reuse;
  const since = usage.data?.since;
  return (
    <div className="min-w-0 space-y-3">
      <ReuseField
        value={policy}
        yearStartsOn={yearStartsOn}
        onChange={(next) => change({ policy: next, paperIds: next === "PAPERS" ? paperIds : [] })}
        error={usage.data?.problem ?? usage.problem?.message}
        hint={
          policy === "ALL"
            ? "A question counts as used once a paper with it is finalized, even if that paper is archived later."
            : since
              ? `Counts papers finalized since ${formatLocalDate(since)}.`
              : "Counts finalized and archived papers, never drafts."
        }
      />
      {policy === "PAPERS" &&
        (draft.categoryId ? (
          <EarlierPapers categoryId={draft.categoryId} chosen={paperIds} onChange={(ids) => change({ policy, paperIds: ids })} />
        ) : (
          <p className="text-sm">Choose a category first.</p>
        ))}
    </div>
  );
}

function EarlierPapers({ categoryId, chosen, onChange }: { categoryId: string; chosen: string[]; onChange: (ids: string[]) => void }) {
  const [text, setText] = useState("");
  const [filters, setFilters] = useState<LibraryFilters>({ offset: 0 });
  useEffect(() => {
    const q = text.trim() || undefined;
    const t = setTimeout(() => setFilters((f) => (f.q === q ? f : { q, offset: 0 })), 300);
    return () => clearTimeout(t);
  }, [text]);
  const wanted: LibraryFilters = { ...filters, status: "USED", categoryId };
  const page = useLoad(JSON.stringify(wanted), () => api.list(wanted));
  const full = chosen.length >= MAX_REUSE_PAPERS;
  return (
    <fieldset className="min-w-0 space-y-3 rounded-lg border border-line p-3">
      <legend className="px-1 text-sm font-semibold text-fg">Previous papers</legend>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <p role="status" className="mr-auto">
          {chosen.length ? `${counted(chosen.length, "paper")} chosen` : "Choose at least one paper."}
          {full && ", the most a paper can name"}
        </p>
        {chosen.length > 0 && (
          <Button size="sm" variant="ghost" onClick={() => onChange([])}>
            Clear
          </Button>
        )}
      </div>
      <Input type="search" aria-label="Search previous papers by title" placeholder="Examination title" maxLength={200} value={text} onChange={(e) => setText(e.target.value)} />
      <LoadProblem problem={page.problem} onRetry={page.reload} what="The list of papers" />
      {!page.data ? (
        !page.problem && <Skeleton className="h-16" />
      ) : !page.data.total ? (
        <p className="text-sm">{filters.q ? "No finalized paper has this title." : "Your institution has not finalized a paper in this category yet."}</p>
      ) : (
        <>
          <ul className="max-h-72 divide-y divide-line overflow-y-auto">
            {page.data.items.map((p) => (
              <li key={p.id}>
                <Checkbox
                  className="min-w-0 py-2.5 wrap-anywhere"
                  label={p.title || "Untitled paper"}
                  description={`${counted(p.presented, "question")}, finalized ${formatDay(p.finalizedAt!)}${p.status === "ARCHIVED" ? ", archived" : ""}`}
                  checked={chosen.includes(p.id)}
                  disabled={full && !chosen.includes(p.id)}
                  onChange={(e) => onChange(e.target.checked ? [...chosen, p.id] : chosen.filter((id) => id !== p.id))}
                />
              </li>
            ))}
          </ul>
          <Pager page={page.data} onOffset={(offset) => setFilters((f) => ({ ...f, offset }))} />
        </>
      )}
    </fieldset>
  );
}

/** Names the questions of a paper that its choice rules out, as the server does when it refuses to finalize. */
export function conflictText(numbers: number[], policy: ReusePolicy) {
  const shown = numbers.length > 20 ? numbers.slice(0, 20).join(", ") + " and more" : listed(numbers.map(String));
  return `${numbers.length === 1 ? "Question" : "Questions"} ${shown} ${numbers.length === 1 ? "was" : "were"} used ${REUSE_WHEN[policy]}. Replace or remove ${numbers.length === 1 ? "it" : "them"}, or allow used questions in the examination details.`;
}

/** At most this many draws for one press; a draw takes one request. */
export const REPLACE_AT_ONCE = 30;
const SHOWN = 10;

/** Questions already in the paper that its choice rules out. Nothing happens to them until somebody decides. */
export function ReuseConflicts({
  conflicts,
  sections,
  policy,
  onReplace,
  onRemove,
  onOpen,
}: {
  conflicts: Conflict[];
  sections: Section[];
  policy: ReusePolicy;
  /** Absent where nothing new can be drawn. */
  onReplace?: (conflicts: Conflict[]) => void;
  onRemove: (conflicts: Conflict[]) => void;
  onOpen: (conflict: Conflict) => void;
}) {
  const [all, setAll] = useState(false);
  if (!conflicts.length) return null;
  const n = conflicts.length;
  const batch = conflicts.slice(0, REPLACE_AT_ONCE);
  const shown = all ? conflicts : conflicts.slice(0, SHOWN);
  return (
    <Callout tone="warning" icon={<History />} title={`${counted(n, "question")} of this paper ${n === 1 ? "was" : "were"} used ${REUSE_WHEN[policy]}`}>
      <p>
        {n === 1 ? "It is" : "They are"} still in the paper. Replace or remove {n === 1 ? "it" : "them"} before finalizing, or allow used questions in the examination
        details.
      </p>
      <ul className="mt-2 divide-y divide-line">
        {shown.map((c) => {
          const name = `question ${c.number}`;
          return (
            <li key={c.question.itemId} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <p className="min-w-0 flex-1 basis-56 wrap-anywhere">
                <button type="button" className="font-semibold text-fg underline" onClick={() => onOpen(c)}>
                  Question {c.number}
                </button>
                {sections.length > 1 && `, ${sectionLabel(sections[c.section], c.section)}`}. {usedText(c.usage)}
              </p>
              <span className="flex flex-wrap gap-2">
                {onReplace && (
                  <Button size="sm" variant="secondary" aria-label={`Replace ${name} with an unused one`} onClick={() => onReplace([c])}>
                    <Dices aria-hidden /> Replace
                  </Button>
                )}
                <Button size="sm" variant="ghost" className="text-red-700 dark:text-red-300" aria-label={`Remove used ${name}`} onClick={() => onRemove([c])}>
                  Remove
                </Button>
              </span>
            </li>
          );
        })}
      </ul>
      {n > 1 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {n > SHOWN && (
            <Button size="sm" variant="ghost" aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? "Show fewer" : `Show all ${n}`}
            </Button>
          )}
          {onReplace && (
            <Button size="sm" variant="secondary" onClick={() => onReplace(batch)}>
              <Dices aria-hidden /> Replace {batch.length < n ? `the first ${batch.length}` : `all ${n}`} at random
            </Button>
          )}
          <Button size="sm" variant="secondary" className="text-red-700 dark:text-red-300" onClick={() => onRemove(conflicts)}>
            <Trash2 aria-hidden /> Remove all {n}
          </Button>
        </div>
      )}
    </Callout>
  );
}
