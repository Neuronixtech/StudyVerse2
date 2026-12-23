"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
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
import { InstitutionGate, useInstitutionGate } from "@/features/institution/institution-portal";
import { Pager, useLoad } from "@/features/taxonomy/taxonomy-shared";
import { QuestionBadges, QuestionPreview, placementText } from "./question-preview";

export const BANK_PAGE_SIZE = 20;

/**
 * The bank's filter state. Choosing a level clears the levels below it, so a filter
 * never combines an edition with a chapter of another edition. Reused by paper
 * selection (Phase 6).
 */
export function useBankFilters(initial: QuestionFilters = {}) {
  const [filters, setFilters] = useState<QuestionFilters>({ limit: BANK_PAGE_SIZE, offset: 0, ...initial });
  const LEVELS = ["categoryId", "versionId", "offeringId", "chapterId", "topicId"] as const;
  const set = (change: Partial<QuestionFilters>) =>
    setFilters((f) => {
      const next: QuestionFilters = { ...f, ...change, offset: 0 };
      const changed = LEVELS.findIndex((level) => level in change);
      if (changed >= 0) for (const level of LEVELS.slice(changed + 1)) if (!(level in change)) delete next[level];
      return next;
    });
  return { filters, set, page: (offset: number) => setFilters((f) => ({ ...f, offset })) };
}

/** One page of published questions for the signed-in institution. */
export function useBankSearch(filters: QuestionFilters, enabled = true) {
  return useLoad<BankPage>(enabled ? JSON.stringify(filters) : null, () => questionBank.list(filters));
}

const toggle = <T,>(list: T[] | undefined, value: T) =>
  list?.includes(value) ? list.filter((v) => v !== value) : [...(list ?? []), value];

/** Placement, type, PYQ and text filters over the institution's licensed categories. */
export function BankFilters({
  categories,
  filters,
  onChange,
  counts,
  fixedSyllabus = false,
  fixedFormat = false,
  fixedOffering = false,
}: {
  categories: CategoryRef[];
  filters: QuestionFilters;
  onChange: (change: Partial<QuestionFilters>) => void;
  counts?: BankPage["counts"];
  fixedSyllabus?: boolean;
  fixedFormat?: boolean;
  fixedOffering?: boolean;
}) {
  const [text, setText] = useState(filters.q ?? "");
  useEffect(() => {
    const t = setTimeout(() => {
      if ((text.trim() || undefined) !== filters.q) onChange({ q: text.trim() || undefined });
    }, 300);
    return () => clearTimeout(t);
    // Only the typed text starts a search.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  const editions = useLoad(fixedSyllabus ? null : filters.categoryId ?? null, () => questionBank.editions(filters.categoryId ?? ""));
  const outline = useLoad(filters.versionId ?? null, () => questionBank.outline(filters.versionId ?? ""));
  const facets = useLoad(`facets:${filters.categoryId ?? ""}`, () => questionBank.facets(filters.categoryId));
  const subject = outline.data?.subjects.find((s) => s.id === filters.offeringId);
  const chapter = subject?.chapters.find((c) => c.id === filters.chapterId);

  const select = (label: string, value: string | undefined, items: { id: string; name: string }[], change: (id: string) => void, none: string, disabled = false) => (
    <Field label={label}>
      {(p) => (
        <Select {...p} value={value ?? ""} disabled={disabled} onChange={(e) => change(e.target.value)}>
          <option value="">{none}</option>
          {items.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );

  return (
    <div className="space-y-4">
      <Field label="Search">{(p) => <Input {...p} type="search" maxLength={200} placeholder="Words in the question (any language)" value={text} onChange={(e) => setText(e.target.value)} />}</Field>
      <div className="grid gap-3 sm:grid-cols-2">
        {!fixedSyllabus && select("Exam category", filters.categoryId, categories, (id) => onChange({ categoryId: id || undefined }), "All licensed categories")}
        {!fixedSyllabus && select(
          "Syllabus edition",
          filters.versionId,
          (editions.data?.items ?? []).map((e) => ({ id: e.versionId, name: [e.name, e.academicYear, e.board, e.level, `edition ${e.edition}`].filter(Boolean).join(" · ") })),
          (id) => onChange({ versionId: id || undefined }),
          filters.categoryId ? "All editions" : "Choose a category first",
          !filters.categoryId,
        )}
        {select(
          "Subject",
          filters.offeringId,
          (outline.data?.subjects ?? []).filter(s=>!filters.offeringIds?.length || filters.offeringIds.includes(s.id)),
          (id) => onChange({ offeringId: id || undefined }),
          filters.versionId ? "All subjects" : "Choose an edition first",
          !filters.versionId || fixedOffering,
        )}
        {select(
          "Chapter",
          filters.chapterId,
          (subject?.chapters ?? []).map((c) => ({ id: c.id, name: `${c.code} · ${c.name}` })),
          (id) => onChange({ chapterId: id || undefined }),
          subject ? "All chapters" : "Choose a subject first",
          !subject,
        )}
        {select(
          "Topic",
          filters.topicId,
          (chapter?.topics ?? []).map((t) => ({ id: t.id, name: `${t.code} · ${t.name}` })),
          (id) => onChange({ topicId: id || undefined }),
          chapter ? "All topics" : "Choose a chapter first",
          !chapter,
        )}
      </div>
      <fieldset>
        <legend className="mb-1.5 text-sm font-semibold text-fg">Difficulty</legend>
        <div className="flex flex-wrap gap-3">
          {DIFFICULTIES.map((d) => (
            <Checkbox
              key={d}
              label={`${DIFFICULTY_LABEL[d]}${counts?.difficulty[d] !== undefined ? ` (${counts.difficulty[d]})` : ""}`}
              checked={!!filters.difficulty?.includes(d)}
              onChange={() => onChange({ difficulty: toggle<Difficulty>(filters.difficulty, d) })}
            />
          ))}
        </div>
      </fieldset>
      <fieldset disabled={fixedFormat}>
        <legend className="mb-1.5 text-sm font-semibold text-fg">Format</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {FORMATS.map((f) => (
            <Checkbox
              key={f}
              label={`${FORMAT_LABEL[f]}${counts?.format[f] !== undefined ? ` (${counts.format[f]})` : ""}`}
              checked={!!filters.format?.includes(f)}
              onChange={() => onChange({ format: toggle<Format>(filters.format, f) })}
            />
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-1.5 text-sm font-semibold text-fg">Structure (all selected)</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {STRUCTURES.map((s) => (
            <Checkbox key={s} label={STRUCTURE_LABEL[s]} checked={!!filters.structure?.includes(s)} onChange={() => onChange({ structure: toggle<Structure>(filters.structure, s) })} />
          ))}
        </div>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Previous-year questions">
          {(p) => (
            <Select
              {...p}
              value={filters.pyq === undefined ? "" : String(filters.pyq)}
              onChange={(e) => onChange({ pyq: e.target.value === "" ? undefined : e.target.value === "true" })}
            >
              <option value="">All questions</option>
              <option value="true">Only previous-year</option>
              <option value="false">Exclude previous-year</option>
            </Select>
          )}
        </Field>
        <Field label="PYQ examination">
          {(p) => (
            <Select {...p} value={filters.pyqExam ?? ""} onChange={(e) => onChange({ pyqExam: e.target.value || undefined })}>
              <option value="">Any examination</option>
              {(facets.data?.exams ?? []).map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="PYQ year">
          {(p) => (
            <Select {...p} value={filters.pyqYear?.toString() ?? ""} onChange={(e) => onChange({ pyqYear: e.target.value ? Number(e.target.value) : undefined })}>
              <option value="">Any year</option>
              {(facets.data?.years ?? []).map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
    </div>
  );
}

/**
 * A page of published questions. With `selection`, each row has a checkbox: paper
 * selection (Phase 6) passes the chosen ids and a toggle. A row with an `unavailable`
 * reason shows it and cannot be toggled.
 */
export function BankQuestionList({
  page,
  loading,
  onPreview,
  selection,
}: {
  page?: BankPage;
  loading?: boolean;
  onPreview: (itemId: string) => void;
  selection?: {
    selected: ReadonlySet<string>;
    onToggle: (itemId: string) => void;
    unavailable?: (itemId: string) => string | undefined;
  };
}) {
  if (!page)
    return (
      <div className="p-5">
        <Skeleton className="h-24 w-full" />
      </div>
    );
  if (!page.items.length) return <p className="px-5 py-8 text-center text-sm text-slate-500">No published questions match these filters.</p>;
  return (
    <ul className={loading ? "divide-y divide-line opacity-60" : "divide-y divide-line"} aria-busy={loading}>
      {page.items.map((q) => {
        const reason = selection?.unavailable?.(q.id);
        return (
          <li key={q.id} className="flex items-start gap-3 px-5 py-4">
            {selection && (
              <input
                type="checkbox"
                className="mt-1 size-4 accent-brand-600 disabled:cursor-not-allowed disabled:opacity-50"
                aria-label="Select question"
                aria-describedby={reason ? `unavailable-${q.id}` : undefined}
                disabled={!!reason}
                checked={selection.selected.has(q.id)}
                onChange={() => selection.onToggle(q.id)}
              />
            )}
            <div className="min-w-0 flex-1 space-y-1">
              <button type="button" onClick={() => onPreview(q.id)} className="block w-full space-y-1 text-left">
                <span className="line-clamp-2 block text-sm font-semibold text-fg hover:text-brand-700" lang={q.language}>
                  {q.excerpt || "(diagram question)"}
                </span>
                <span className="block truncate text-xs text-slate-500">
                  {q.placement.category.name} · {placementText(q.placement)}
                </span>
                <span className="flex flex-wrap items-center gap-1.5">
                  <QuestionBadges question={q} />
                  {q.pyq.map((p, i) => (
                    <Badge key={i} size="xs" tone="sky">
                      {p.examName} {p.examYear}
                    </Badge>
                  ))}
                </span>
              </button>
              {reason && (
                <p id={`unavailable-${q.id}`} className="text-xs font-semibold text-fg">
                  {reason}
                </p>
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
  const ready = gate.status === "authenticated" && gate.isInstitution;
  const [categories, setCategories] = useState<{ items?: CategoryRef[]; problem?: Problem } | null>(null);
  const { filters, set, page } = useBankFilters();
  const [preview, setPreview] = useState<string | null>(null);
  const results = useBankSearch(filters, ready && !!categories?.items);

  useEffect(() => {
    if (!ready) return;
    let live = true;
    institutionPortal.categories().then(
      (list) => live && setCategories({ items: list.items }),
      (err: unknown) => live && setCategories({ problem: problemOf(err) }),
    );
    return () => {
      live = false;
    };
  }, [ready]);

  return (
    <section className="container-page max-w-6xl space-y-6 py-10 sm:py-14">
      <InstitutionGate status={gate.status} isInstitution={gate.isInstitution}>
        <Link href="/institution" className="text-sm font-semibold text-brand-700 dark:text-brand-300">
          ← Your institution
        </Link>
        <PageHeader title="Question bank" description="Published questions in your licensed exam categories. Answer keys and solutions are not shown here." />
        {!categories ? (
          <Skeleton className="h-40 w-full" />
        ) : categories.problem ? (
          <Callout tone={categories.problem.status === 403 ? "warning" : "danger"} title={categories.problem.code === "subscription_inactive" ? "Your subscription is not active" : "Questions are unavailable"}>
            {categories.problem.code === "subscription_inactive"
              ? "Questions are available while a subscription period is running. Contact Photon Educare to renew."
              : categories.problem.message}
          </Callout>
        ) : !categories.items?.length ? (
          <Callout tone="info" title="No exam categories yet">
            No exam categories are assigned to your institution yet. Contact Photon Educare to add them.
          </Callout>
        ) : (
          <div className="grid gap-6 lg:grid-cols-[20rem_minmax(0,1fr)]">
            <Card className="self-start">
              <CardHeader title="Filters" />
              <div className="px-5 py-4">
                <BankFilters categories={categories.items} filters={filters} onChange={set} counts={results.data?.counts} />
              </div>
            </Card>
            <div className="min-w-0 space-y-4">
              {results.problem && (
                <Callout tone="danger" action={<Button size="sm" variant="secondary" onClick={results.reload}>Try again</Button>}>
                  {results.problem.code === "subscription_inactive" ? "Your subscription is no longer active." : results.problem.message}
                </Callout>
              )}
              <Card>
                <CardHeader title={results.data ? `${results.data.total} ${results.data.total === 1 ? "question" : "questions"}` : "Questions"} />
                <BankQuestionList page={results.data} loading={results.loading} onPreview={setPreview} />
              </Card>
              <Pager page={results.data} onOffset={page} />
            </div>
          </div>
        )}
        <BankQuestionModal itemId={preview} onClose={() => setPreview(null)} />
      </InstitutionGate>
    </section>
  );
}
