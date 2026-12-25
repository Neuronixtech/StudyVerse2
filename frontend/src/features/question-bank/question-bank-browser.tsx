"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Eye, SlidersHorizontal, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Callout, Card, CardHeader, PageHeader, Skeleton } from "@/components/ui/feedback";
import { Checkbox, Field, Input, Select } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { institutionPortal, type CategoryRef } from "@/lib/institution-client";
import {
  DIFFICULTIES,
  DIFFICULTY_LABEL,
  FORMATS,
  FORMAT_LABEL,
  STRUCTURES,
  STRUCTURE_LABEL,
  questionBank,
  type BankPage,
  type BankQuestion,
  type Difficulty,
  type Format,
  type QuestionFilters,
  type Structure,
} from "@/lib/question-bank-client";
import { problemOf, type Problem } from "@/lib/taxonomy-client";
import { counted, cn } from "@/lib/utils";
import { AccessEnded, useAccessWatch } from "@/features/institution/access-recovery";
import { BackLink, InstitutionGate, useInstitutionGate } from "@/features/institution/institution-portal";
import { LoadProblem, Pager, useLoad } from "@/features/taxonomy/taxonomy-shared";
import { QuestionBadges, QuestionPreview, QuestionSummary, placementText, questionName, usedText } from "./question-preview";

export const BANK_PAGE_SIZE = 20;

/**
 * The bank's filter state. Choosing a level clears the levels below it, so a filter
 * never combines an edition with a chapter of another edition. Reused by paper
 * selection (Phase 6).
 */
export function useBankFilters(initial: QuestionFilters = {}) {
  const start: QuestionFilters = { limit: BANK_PAGE_SIZE, offset: 0, ...initial };
  const [state, setState] = useState({ filters: start, epoch: 0 });
  const set = (change: Partial<QuestionFilters>) =>
    setState((s) => {
      const next: QuestionFilters = { ...s.filters, ...change, offset: 0 };
      const changed = LEVELS.findIndex((level) => level in change);
      if (changed >= 0) for (const level of LEVELS.slice(changed + 1)) if (!(level in change)) delete next[level];
      return { ...s, filters: next };
    });
  return {
    filters: state.filters,
    set,
    page: (offset: number) => setState((s) => ({ ...s, filters: { ...s.filters, offset } })),
    /** Back to no filters. The epoch tells the search box to empty itself too. */
    clear: () => setState((s) => ({ filters: start, epoch: s.epoch + 1 })),
    epoch: state.epoch,
  };
}
const LEVELS = ["categoryId", "versionId", "offeringId", "chapterId", "topicId"] as const;

/** One page of published questions for the signed-in institution. */
export function useBankSearch(filters: QuestionFilters, enabled = true) {
  return useLoad<BankPage>(enabled ? JSON.stringify(filters) : null, () => questionBank.list(filters));
}

const toggle = <T,>(list: T[] | undefined, value: T) =>
  list?.includes(value) ? list.filter((v) => v !== value) : [...(list ?? []), value];

type FilterProps = {
  categories: CategoryRef[];
  filters: QuestionFilters;
  onChange: (change: Partial<QuestionFilters>) => void;
  counts?: BankPage["counts"];
  /** The paper fixes the category and syllabus; its section may fix the subject and format. */
  fixedSyllabus?: boolean;
  fixedFormat?: boolean;
  fixedOffering?: boolean;
};

/** The names behind the chosen ids, loaded once for both the controls and the chips. */
function useBankOptions({ filters, fixedSyllabus }: FilterProps) {
  const editions = useLoad(fixedSyllabus ? null : (filters.categoryId ?? null), () => questionBank.editions(filters.categoryId ?? ""));
  const outline = useLoad(filters.versionId ?? null, () => questionBank.outline(filters.versionId ?? ""));
  const facets = useLoad(`facets:${filters.categoryId ?? ""}`, () => questionBank.facets(filters.categoryId));
  const subject = outline.data?.subjects.find((s) => s.id === filters.offeringId);
  const chapter = subject?.chapters.find((c) => c.id === filters.chapterId);
  return {
    editions: (editions.data?.items ?? []).map((e) => ({
      id: e.versionId,
      name: [e.name, e.academicYear, e.board, e.level, `edition ${e.edition}`].filter(Boolean).join(" · "),
    })),
    subjects: (outline.data?.subjects ?? []).filter((s) => !filters.offeringIds?.length || filters.offeringIds.includes(s.id)),
    chapters: subject?.chapters.map((c) => ({ id: c.id, name: `${c.code} · ${c.name}` })),
    topics: chapter?.topics.map((t) => ({ id: t.id, name: `${t.code} · ${t.name}` })),
    exams: facets.data?.exams ?? [],
    years: facets.data?.years ?? [],
    problem: editions.problem ?? outline.problem ?? facets.problem,
    retry: () => [editions, outline, facets].forEach((l) => l.problem && l.reload()),
  };
}

/**
 * Search, filters and the filters in use, in full: a long chapter name cut short by its
 * drop-down is still readable. `sidebar` keeps the controls open where there is a column
 * for them; otherwise they open on request.
 */
export function BankFilters({ sidebar, onClear, epoch, ...props }: FilterProps & { sidebar?: boolean; onClear: () => void; epoch: number }) {
  const { filters, onChange } = props;
  const [open, setOpen] = useState(false);
  const panel = useId();
  const options = useBankOptions(props);
  const nameOf = (list: { id: string; name: string }[] | undefined, id?: string) => list?.find((x) => x.id === id)?.name;

  const chips: { label: string; clear: Partial<QuestionFilters> }[] = [];
  const chip = (value: unknown, label: string | undefined, clear: Partial<QuestionFilters>) => {
    if (value !== undefined && label) chips.push({ label, clear });
  };
  chip(filters.q, `“${filters.q}”`, { q: undefined });
  if (!props.fixedSyllabus) {
    chip(filters.categoryId, props.categories.find((c) => c.id === filters.categoryId)?.name, { categoryId: undefined });
    chip(filters.versionId, nameOf(options.editions, filters.versionId), { versionId: undefined });
  }
  if (!props.fixedOffering) chip(filters.offeringId, nameOf(options.subjects, filters.offeringId), { offeringId: undefined });
  chip(filters.chapterId, nameOf(options.chapters, filters.chapterId), { chapterId: undefined });
  chip(filters.topicId, nameOf(options.topics, filters.topicId), { topicId: undefined });
  for (const d of filters.difficulty ?? []) chip(d, DIFFICULTY_LABEL[d], { difficulty: toggle<Difficulty>(filters.difficulty, d) });
  if (!props.fixedFormat) for (const f of filters.format ?? []) chip(f, FORMAT_LABEL[f], { format: toggle<Format>(filters.format, f) });
  for (const s of filters.structure ?? []) chip(s, STRUCTURE_LABEL[s], { structure: toggle<Structure>(filters.structure, s) });
  chip(filters.pyq, filters.pyq ? "Only previous-year" : "No previous-year", { pyq: undefined });
  chip(filters.pyqExam, filters.pyqExam, { pyqExam: undefined });
  chip(filters.pyqYear, String(filters.pyqYear), { pyqYear: undefined });

  return (
    <div className="space-y-3">
      <div className="flex items-end gap-2">
        <SearchBox key={epoch} value={filters.q} onChange={(q) => onChange({ q })} />
        <Button
          variant="secondary"
          className={cn("shrink-0", sidebar && "lg:hidden")}
          aria-expanded={open}
          aria-controls={panel}
          onClick={() => setOpen((o) => !o)}
        >
          <SlidersHorizontal aria-hidden /> Filters
        </Button>
      </div>
      {chips.length > 0 && (
        <ul className="flex flex-wrap items-center gap-2" aria-label="Filters in use">
          {chips.map((c) => (
            <li key={c.label} className="min-w-0">
              <button
                type="button"
                onClick={() => onChange(c.clear)}
                className="inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-2xl border border-brand-200 bg-brand-50 px-3 py-1 text-left text-xs font-semibold text-brand-800 hover:border-brand-400 dark:border-brand-400/30 dark:bg-brand-400/10 dark:text-brand-200"
              >
                <span className="sr-only">Remove filter </span>
                <span className="min-w-0 wrap-anywhere">{c.label}</span>
                <X className="size-3.5 shrink-0" aria-hidden />
              </button>
            </li>
          ))}
          <li>
            <Button size="xs" variant="ghost" className="h-8" onClick={onClear}>
              Clear all filters
            </Button>
          </li>
        </ul>
      )}
      <div id={panel} className={cn(!open && (sidebar ? "hidden lg:block" : "hidden"))}>
        <FilterControls {...props} options={options} />
      </div>
    </div>
  );
}

function SearchBox({ value, onChange }: { value?: string; onChange: (q: string | undefined) => void }) {
  const [text, setText] = useState(value ?? "");
  useEffect(() => {
    const t = setTimeout(() => {
      if ((text.trim() || undefined) !== value) onChange(text.trim() || undefined);
    }, 300);
    return () => clearTimeout(t);
    // Only the typed text starts a search.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  return (
    <Field label="Search" className="min-w-0 flex-1">
      {(p) => (
        <Input
          {...p}
          type="search"
          maxLength={200}
          placeholder="Words in the question"
          value={text}
          onChange={(e) => setText(e.target.value)}
          // Inside a paper, Enter must search rather than save the draft.
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            if ((text.trim() || undefined) !== value) onChange(text.trim() || undefined);
          }}
        />
      )}
    </Field>
  );
}

/** Placement, type and previous-year filters over the institution's licensed categories. */
function FilterControls({
  categories,
  filters,
  onChange,
  counts,
  fixedSyllabus,
  fixedFormat,
  fixedOffering,
  options,
}: FilterProps & { options: ReturnType<typeof useBankOptions> }) {
  const select = (label: string, value: string | undefined, items: { id: string; name: string }[] | undefined, change: (id: string) => void, none: string, disabled = false) => (
    <Field label={label} className="min-w-0">
      {(p) => (
        <Select {...p} value={value ?? ""} title={items?.find((i) => i.id === value)?.name} disabled={disabled} onChange={(e) => change(e.target.value)}>
          <option value="">{none}</option>
          {items?.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );
  return (
    <div className="@container space-y-4">
      {options.problem && (
        <Callout tone="warning" action={<Button size="sm" variant="secondary" onClick={options.retry}>Try again</Button>}>
          Some filter choices could not be loaded.
        </Callout>
      )}
      <div className="grid gap-3 @lg:grid-cols-2">
        {!fixedSyllabus && select("Exam category", filters.categoryId, categories, (id) => onChange({ categoryId: id || undefined }), "All licensed categories")}
        {!fixedSyllabus &&
          select(
            "Syllabus edition",
            filters.versionId,
            options.editions,
            (id) => onChange({ versionId: id || undefined }),
            filters.categoryId ? "All editions" : "Choose a category first",
            !filters.categoryId,
          )}
        {select(
          "Subject",
          filters.offeringId,
          options.subjects,
          (id) => onChange({ offeringId: id || undefined }),
          filters.versionId ? "All subjects" : "Choose an edition first",
          !filters.versionId || fixedOffering,
        )}
        {select(
          "Chapter",
          filters.chapterId,
          options.chapters,
          (id) => onChange({ chapterId: id || undefined }),
          options.chapters ? "All chapters" : "Choose a subject first",
          !options.chapters,
        )}
        {select(
          "Topic",
          filters.topicId,
          options.topics,
          (id) => onChange({ topicId: id || undefined }),
          options.topics ? "All topics" : "Choose a chapter first",
          !options.topics,
        )}
      </div>
      <fieldset>
        <legend className="mb-1.5 text-sm font-semibold text-fg">Difficulty</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {DIFFICULTIES.map((d) => (
            <Checkbox
              key={d}
              className="py-1"
              label={`${DIFFICULTY_LABEL[d]}${counts?.difficulty[d] !== undefined ? ` (${counts.difficulty[d]})` : ""}`}
              checked={!!filters.difficulty?.includes(d)}
              onChange={() => onChange({ difficulty: toggle<Difficulty>(filters.difficulty, d) })}
            />
          ))}
        </div>
      </fieldset>
      {fixedFormat ? (
        <p className="text-sm">
          <span className="font-semibold text-fg">Format</span> · {filters.format?.map((f) => FORMAT_LABEL[f]).join(", ")}, set by this section
        </p>
      ) : (
        <fieldset>
          <legend className="mb-1.5 text-sm font-semibold text-fg">Format</legend>
          <div className="grid gap-x-4 gap-y-1 @sm:grid-cols-2">
            {FORMATS.map((f) => (
              <Checkbox
                key={f}
                className="py-1"
                label={`${FORMAT_LABEL[f]}${counts?.format[f] !== undefined ? ` (${counts.format[f]})` : ""}`}
                checked={!!filters.format?.includes(f)}
                onChange={() => onChange({ format: toggle<Format>(filters.format, f) })}
              />
            ))}
          </div>
        </fieldset>
      )}
      <fieldset>
        <legend className="mb-1.5 text-sm font-semibold text-fg">Structure (all selected)</legend>
        <div className="grid gap-x-4 gap-y-1 @sm:grid-cols-2">
          {STRUCTURES.map((s) => (
            <Checkbox key={s} className="py-1" label={STRUCTURE_LABEL[s]} checked={!!filters.structure?.includes(s)} onChange={() => onChange({ structure: toggle<Structure>(filters.structure, s) })} />
          ))}
        </div>
      </fieldset>
      <div className="grid gap-3 @lg:grid-cols-3">
        {select(
          "Previous-year questions",
          filters.pyq === undefined ? undefined : String(filters.pyq),
          [
            { id: "true", name: "Only previous-year" },
            { id: "false", name: "Exclude previous-year" },
          ],
          (v) => onChange({ pyq: v === "" ? undefined : v === "true" }),
          "All questions",
        )}
        {select(
          "PYQ examination",
          filters.pyqExam,
          options.exams.map((x) => ({ id: x, name: x })),
          (v) => onChange({ pyqExam: v || undefined }),
          "Any examination",
        )}
        {select(
          "PYQ year",
          filters.pyqYear?.toString(),
          options.years.map((y) => ({ id: String(y), name: String(y) })),
          (v) => onChange({ pyqYear: v ? Number(v) : undefined }),
          "Any year",
        )}
      </div>
    </div>
  );
}

const PLACEMENT_FILTERS = ["limit", "offset", "categoryId", "versionId", "offeringIds", "reusePolicy", "reusePaperIds", "showUsed"];
/** What to show instead of a list: loading, a failed request, nothing published, or nothing matching. */
export function BankListState({
  results,
  filters,
  fixed = [],
  onClear,
}: {
  results: { data?: BankPage; problem?: Problem; reload: () => void };
  filters: QuestionFilters;
  /** Filters the surrounding page imposes, which clearing cannot lift. */
  fixed?: (keyof QuestionFilters)[];
  onClear: () => void;
}) {
  if (results.problem)
    return (
      <Callout tone="danger" className="m-4" title="Questions could not be loaded" action={<Button size="sm" variant="secondary" onClick={results.reload}>Try again</Button>}>
        {results.problem.message}
      </Callout>
    );
  if (!results.data)
    return (
      <div className="space-y-4 p-5" role="status" aria-label="Loading questions">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-20 w-full" />
        ))}
      </div>
    );
  if (results.data.items.length) return null;
  // The reader is told how many there are, and why they are not listed, above the list.
  if (results.data.excluded && !filters.showUsed)
    return <p className="px-5 py-10 text-center text-sm font-semibold text-fg">Every matching question is left out because it was used before</p>;
  const filtered = Object.entries(filters).some(
    ([key, value]) => !PLACEMENT_FILTERS.includes(key) && !fixed.includes(key as keyof QuestionFilters) && value !== undefined && (!Array.isArray(value) || value.length),
  );
  return (
    <div className="space-y-3 px-5 py-10 text-center text-sm">
      <p className="font-semibold text-fg">{filtered ? "No questions match these filters" : "No published questions here yet"}</p>
      <p>
        {filtered
          ? "Remove a filter or use fewer words."
          : fixed.length
            ? "Photon Educare has not published questions for this subject and format yet. Try another subject or format in the section settings."
            : "Photon Educare has not published questions here yet."}
      </p>
      {filtered && (
        <Button size="sm" variant="secondary" onClick={onClear}>
          Clear filters
        </Button>
      )}
    </div>
  );
}

/**
 * A page of published questions, each with its stem and labelled options. With
 * `selection`, each row has a checkbox. A row with an `unavailable` reason shows it and
 * cannot be toggled.
 */
export function BankQuestionList({
  page,
  loading,
  onPreview,
  selection,
  showCategory = true,
}: {
  page: BankPage;
  loading?: boolean;
  onPreview: (itemId: string) => void;
  selection?: {
    selected: ReadonlySet<string>;
    onToggle: (itemId: string) => void;
    unavailable?: (itemId: string) => string | undefined;
    /** Questions unavailable because another place holds them, and the way there. */
    owned?: { has: (itemId: string) => boolean };
    onOpenOwner?: (itemId: string) => void;
  };
  showCategory?: boolean;
}) {
  return (
    <ul className={cn("divide-y divide-line", loading && "opacity-60")} aria-busy={loading}>
      {page.items.map((q) => {
        const reason = selection?.unavailable?.(q.id);
        const name = questionName(q);
        const chosen = selection?.selected.has(q.id);
        return (
          <li key={q.id} className={cn("flex items-start gap-1 py-4 pr-4", selection ? "pl-1" : "pl-5", chosen && "bg-brand-50/60 dark:bg-brand-400/5")}>
            {selection && (
              <label className={cn("-mt-2 grid size-11 shrink-0 place-items-center", reason ? "cursor-not-allowed" : "cursor-pointer")}>
                <input
                  type="checkbox"
                  className="size-5 accent-brand-600 disabled:opacity-50"
                  aria-label={"Select question: " + name}
                  aria-describedby={reason ? `unavailable-${q.id}` : undefined}
                  disabled={!!reason}
                  checked={chosen}
                  onChange={() => selection.onToggle(q.id)}
                />
              </label>
            )}
            <div className="min-w-0 flex-1 space-y-2.5">
              <QuestionSummary question={q} />
              <p className="text-xs text-slate-500 wrap-anywhere">
                {showCategory && q.placement.category.name + " · "}
                {placementText(q.placement)}
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                <QuestionBadges question={q} />
                {q.pyq.map((p, i) => (
                  <Badge key={i} size="xs" tone="sky">
                    {p.examName} {p.examYear}
                  </Badge>
                ))}
                <Button size="xs" variant="ghost" className="ml-auto h-8" aria-label={"Preview question: " + name} onClick={() => onPreview(q.id)}>
                  <Eye aria-hidden /> Preview
                </Button>
              </div>
              {q.usage && <p className="text-xs font-medium text-amber-800 wrap-anywhere dark:text-amber-200">{usedText(q.usage)}</p>}
              {reason && (
                <div className="flex flex-wrap items-center gap-x-2 text-xs font-semibold text-fg">
                  <p id={`unavailable-${q.id}`} className="wrap-anywhere">
                    {reason}
                  </p>
                  {selection?.owned?.has(q.id) && (
                    <Button size="xs" variant="ghost" className="-ml-2.5 h-8 text-brand-700 sm:ml-0 dark:text-brand-300" aria-describedby={`unavailable-${q.id}`} onClick={() => selection.onOpenOwner?.(q.id)}>
                      Go to that section
                    </Button>
                  )}
                </div>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** A published question for institutions: content, options, passage and source. Never the key. */
export function BankQuestionModal({ itemId, onClose }: { itemId: string | null; onClose: () => void }) {
  const [state, setState] = useState<{ id: string; question?: BankQuestion; problem?: Problem } | null>(null);
  useEffect(() => {
    if (!itemId) return;
    let live = true;
    questionBank.get(itemId).then(
      (question) => live && setState({ id: itemId, question }),
      (err: unknown) => live && setState({ id: itemId, problem: problemOf(err) }),
    );
    return () => {
      live = false;
    };
  }, [itemId]);
  const current = state?.id === itemId ? state : null;
  return (
    <Modal open={!!itemId} onClose={onClose} title="Question preview" size="xl">
      {!current ? (
        <Skeleton className="h-40 w-full" />
      ) : current.problem ? (
        <Callout tone="danger" title={current.problem.status === 404 ? "Not available" : "Couldn't load the question"}>
          {current.problem.status === 404 ? "This question is no longer available to your institution." : current.problem.message}
        </Callout>
      ) : current.question ? (
        <div className="space-y-3">
          <p className="text-xs text-slate-500">
            {current.question.placement.category.name} · {current.question.placement.syllabus.name} {current.question.placement.syllabus.academicYear} ·{" "}
            {placementText(current.question.placement)}
          </p>
          <QuestionPreview question={current.question} imageSrc={questionBank.imageUrl} pyq={current.question.pyq} />
        </div>
      ) : null}
    </Modal>
  );
}

/** The institution's question bank: published questions in its licensed categories. */
export function InstitutionQuestionBank() {
  const gate = useInstitutionGate("/institution/question-bank");
  return (
    <section className="container-page max-w-6xl space-y-6 py-8 sm:py-12">
      <InstitutionGate {...gate}>
        <BackLink />
        <PageHeader title="Question bank" description="Published questions in your licensed exam categories. Answer keys and solutions are not shown here." />
        <Browser />
      </InstitutionGate>
    </section>
  );
}

function Browser() {
  const [ended, setEnded] = useState(false);
  const categories = useLoad(ended ? null : "categories", institutionPortal.categories);
  const { filters, set, page, clear, epoch } = useBankFilters();
  const [preview, setPreview] = useState<string | null>(null);
  const results = useBankSearch(filters, !!categories.data);
  const top = useRef<HTMLDivElement>(null);
  const inactive = [categories.problem, results.problem].some((p) => p?.code === "subscription_inactive");
  useAccessWatch(!!categories.data && !inactive && !ended, (refusal) => refusal === "subscription" && setEnded(true));

  if (ended || inactive)
    return (
      <AccessEnded
        onRetry={() => {
          setEnded(false);
          categories.reload();
          results.reload();
        }}
      />
    );
  if (categories.problem) return <LoadProblem problem={categories.problem} onRetry={categories.reload} what="Your exam categories" />;
  if (!categories.data) return <Skeleton className="h-40 w-full" />;
  if (!categories.data.items.length)
    return (
      <Callout tone="info" title="No exam categories yet">
        No exam categories are assigned to your institution yet. Contact Photon Educare to add them.
      </Callout>
    );
  return (
    <div ref={top} className="grid scroll-mt-24 gap-6 lg:grid-cols-[20rem_minmax(0,1fr)]">
      <Card className="min-w-0 self-start p-4 sm:p-5">
        <h2 className="sr-only">Search and filters</h2>
        <BankFilters sidebar categories={categories.data.items} filters={filters} onChange={set} onClear={clear} epoch={epoch} counts={results.data?.counts} />
      </Card>
      <div className="min-w-0 space-y-4">
        <Card>
          <CardHeader title={<span role="status">{results.data ? counted(results.data.total, "question") : "Questions"}</span>} />
          <BankListState results={results} filters={filters} onClear={clear} />
          {results.data && !results.problem && <BankQuestionList page={results.data} loading={results.loading} onPreview={setPreview} />}
        </Card>
        <Pager
          page={results.data}
          onOffset={(offset) => {
            page(offset);
            top.current?.scrollIntoView?.({ block: "start" });
          }}
        />
      </div>
      <BankQuestionModal itemId={preview} onClose={() => setPreview(null)} />
    </div>
  );
}
