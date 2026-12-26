"use client";
import { Callout, Card, CardHeader, Skeleton } from "@/components/ui/feedback";
import { Checkbox, Field, Input, Select, Textarea } from "@/components/ui/form";
import { LoadProblem } from "@/features/taxonomy/taxonomy-shared";
import type { CategoryDetail, CategoryRef } from "@/lib/institution-client";
import type { Problem } from "@/lib/taxonomy-client";
import { ReuseChoice, type useUsage } from "./paper-history";
import { marksText, newSection, type Draft, type Saved } from "./paper-model";
import { SetsChoice } from "./paper-sets";

/** Step 1: what is printed at the top of the paper, and the syllabus its questions come from. */
export function PaperDetails({
  draft,
  saved,
  institutionName,
  categories,
  category,
  subjects,
  selected,
  total,
  usage,
  change,
}: {
  draft: Draft;
  saved?: Saved;
  institutionName: string;
  categories: CategoryRef[];
  category: { data?: CategoryDetail; problem?: Problem; loading: boolean; reload: () => void };
  subjects: { id: string; label: string }[];
  /** How many questions the paper already has. */
  selected: number;
  /** Marks the sections add up to. */
  total: number;
  usage: ReturnType<typeof useUsage>;
  change: (patch: Partial<Draft>) => void;
}) {
  const edition = category.data?.syllabi.find((v) => v.versionId === draft.versionId);
  const locked = !!saved || !!draft.template || selected > 0;
  const lockedHint = draft.template
    ? "Set by the Photon Expert template."
    : saved
      ? "Fixed once a draft is saved. Create another paper to use a different one." : "Remove the selected questions to change this.";
  const syllabusName = (v: { name: string; board: string | null; level: string | null; academicYear: string; edition: number }) =>
    [v.name, v.board, v.level, v.academicYear, "Edition " + v.edition].filter(Boolean).join(" · ");
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="Category and syllabus" description="These decide which questions you can choose." />
        <div className="space-y-4 p-4 sm:p-5">
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Licensed category" required hint={locked ? lockedHint : undefined} className="min-w-0">
              {(p) => (
                <Select
                  {...p}
                  disabled={locked}
                  value={draft.categoryId}
                  onChange={(e) =>
                    change({ categoryId: e.target.value, versionId: "", subjects: [], sections: [newSection(1)], reuse: { ...draft.reuse, paperIds: [] } })
                  }
                >
                  <option value="">Choose category</option>
                  {saved && !categories.some((c) => c.id === draft.categoryId) && (
                    <option value={draft.categoryId}>{category.data?.category.name ?? "Current category"}</option>
                  )}
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field
              label="Programme and syllabus"
              required
              // A long name is cut short by the control, so it is repeated in full.
              hint={edition ? syllabusName(edition) : locked ? lockedHint : draft.categoryId ? undefined : "Choose a category first."}
              className="min-w-0"
            >
              {(p) => (
                <Select
                  {...p}
                  disabled={locked || !draft.categoryId || !category.data}
                  value={draft.versionId}
                  onChange={(e) => change({ versionId: e.target.value, subjects: [], sections: [newSection(1)] })}
                >
                  <option value="">{draft.categoryId && category.loading ? "Loading…" : "Choose active syllabus"}</option>
                  {saved && !edition && (
                    <option value={saved.versionId}>
                      {saved.version.syllabus.name} · edition {saved.version.edition}
                    </option>
                  )}
                  {category.data?.syllabi.map((v) => (
                    <option key={v.versionId} value={v.versionId}>
                      {syllabusName(v)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
          <LoadProblem problem={category.problem} onRetry={category.reload} what="The syllabus list" />
          {category.data && !category.data.syllabi.length && !saved && (
            <Callout tone="info">No syllabus has been published for this category yet. Contact Photon Educare or choose another category.</Callout>
          )}
          {draft.versionId && <SubjectChoice subjects={subjects} chosen={draft.subjects} onChange={(chosen) => change({ subjects: chosen })} />}
        </div>
      </Card>

      <Card>
        <CardHeader title="Printed on the paper" description={institutionName} />
        <div className="grid gap-4 p-4 sm:p-5 md:grid-cols-2">
          <Field label="Examination title" className="min-w-0">
            {(p) => (
              <Input {...p} maxLength={200} placeholder="Weekly test 4" value={draft.title} onChange={(e) => change({ title: e.target.value })} />
            )}
          </Field>
          <Field label="Subtitle" className="min-w-0">
            {(p) => <Input {...p} maxLength={240} placeholder="Optional" value={draft.subtitle} onChange={(e) => change({ subtitle: e.target.value })} />}
          </Field>
          <div className="grid gap-4 sm:grid-cols-3 md:col-span-2">
            <Field label="Examination date" className="min-w-0">
              {(p) => <Input {...p} type="date" value={draft.examDate ?? ""} onChange={(e) => change({ examDate: e.target.value || null })} />}
            </Field>
            <Field label="Duration (minutes)" className="min-w-0">
              {(p) => (
                <Input
                  {...p}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={10080}
                  value={draft.minutes ?? ""}
                  onChange={(e) => change({ minutes: e.target.value ? Number(e.target.value) : null })}
                />
              )}
            </Field>
            <dl className="min-w-0 text-sm">
              <dt className="font-semibold text-fg">Maximum marks</dt>
              <dd className="mt-1.5 flex min-h-11 flex-col justify-center">
                <span className="font-semibold text-fg tabular-nums">{total ? marksText(total) : "None yet"}</span>
                <span className="text-xs text-slate-500">Calculated from the sections.</span>
              </dd>
            </dl>
          </div>
          <Field label="General instructions" className="min-w-0 md:col-span-2">
            {(p) => (
              <Textarea
                {...p}
                maxLength={8000}
                placeholder="For example: Write your roll number on the answer sheet."
                value={draft.instructions}
                onChange={(e) => change({ instructions: e.target.value })}
              />
            )}
          </Field>
        </div>
      </Card>

      <Card>
        <CardHeader title="Sets and earlier papers" description="You can change both until the paper is finalized." />
        <div className="grid items-start gap-4 p-4 sm:p-5 md:grid-cols-2">
          <SetsChoice draft={draft} change={(setCount) => change({ setCount })} />
          <ReuseChoice draft={draft} usage={usage} yearStartsOn={edition?.yearStartsOn} change={(reuse) => change({ reuse })} />
        </div>
      </Card>
    </div>
  );
}

export function SubjectChoice({
  subjects,
  chosen,
  onChange,
}: {
  subjects: { id: string; label: string }[];
  chosen: string[];
  onChange: (chosen: string[]) => void;
}) {
  return (
    <fieldset>
      <legend className="text-sm font-semibold text-fg">Subjects</legend>
      <p className="mt-0.5 mb-2 text-xs text-slate-500">Leave all unticked to use every subject in the syllabus.</p>
      {subjects.length ? (
        <div className="flex flex-wrap gap-x-6 gap-y-1">
          {subjects.map((o) => (
            <Checkbox
              key={o.id}
              className="min-w-0 py-1.5 wrap-anywhere"
              label={o.label}
              checked={chosen.includes(o.id)}
              onChange={(e) => onChange(e.target.checked ? [...chosen, o.id] : chosen.filter((id) => id !== o.id))}
            />
          ))}
        </div>
      ) : (
        <Skeleton className="h-6 w-56" />
      )}
    </fieldset>
  );
}
