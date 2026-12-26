"use client";

import { useContext, useState, type FormEvent, type ReactNode } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, ChevronRight } from "lucide-react";
import { Button, IconButton } from "@/components/ui/button";
import { Callout, EmptyState, Skeleton } from "@/components/ui/feedback";
import { Field, Input, Segmented, Select } from "@/components/ui/form";
import {
  moved,
  programmeLabel,
  slugify,
  taxonomyApi,
  type Chapter,
  type Offering,
  type Outline,
  type Programme,
  type Status,
  type Subject,
  type Syllabus,
  type Topic,
  type Version,
} from "@/lib/taxonomy-client";
import { formatLocalDate } from "@/lib/institution-client";
import { counted } from "@/lib/utils";
import { activeBoards, activeCategories, activeLevels, nameOf } from "./programmes-panel";
import { SyllabusCategoryField } from "./syllabus-category-field";
import { RemotePicker } from "./remote-picker";
import {
  ActiveBadge,
  ConfirmButton,
  LoadProblem,
  OwnerContext,
  Pager,
  ProblemCallout,
  StateBadge,
  useAction,
  useLoad,
} from "./taxonomy-shared";

const YEAR = /^[0-9]{4}(-[0-9]{2}|-[0-9]{4})?$/;
const CODE = /^[A-Z0-9][A-Z0-9._-]{0,63}$/;

/** Syllabi, filtered by category, board and level, opening into their editions. */
export function SyllabiPanel() {
  const [open, setOpen] = useState<string | null>(null);
  if (open) return <SyllabusDetail id={open} onBack={() => setOpen(null)} />;
  return <SyllabusList onOpen={setOpen} />;
}

function SyllabusList({ onOpen }: { onOpen: (id: string) => void }) {
  const [filters, setFilters] = useState({ categoryId: "", boardId: "", levelId: "" });
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<Status>("active");
  const [offset, setOffset] = useState(0);
  const params = {
    categoryId: filters.categoryId || undefined,
    boardId: filters.boardId || undefined,
    levelId: filters.levelId || undefined,
    q: search,
    status,
    limit: 20,
    offset,
  };
  const list = useLoad(`syllabi:${JSON.stringify(params)}`, () => taxonomyApi.syllabi(params));
  const items = list.data?.items ?? [];
  const filter = (key: keyof typeof filters, value: string) => {
    setOffset(0);
    setFilters((f) => ({ ...f, [key]: value }));
  };

  return (
    <section aria-label="Syllabi" className="space-y-4">
      <CreateSyllabus onCreated={(id) => onOpen(id)} />
      <div className="grid gap-3 sm:grid-cols-3">
        <RemotePicker
          label="Category"
          value={filters.categoryId}
          onChange={(id) => filter("categoryId", id)}
          load={activeCategories}
          name={nameOf}
          none="All categories"
        />
        <RemotePicker
          label="Board"
          value={filters.boardId}
          onChange={(id) => filter("boardId", id)}
          load={activeBoards}
          name={nameOf}
          none="Any board"
        />
        <RemotePicker
          label="Level"
          value={filters.levelId}
          onChange={(id) => filter("levelId", id)}
          load={activeLevels}
          name={nameOf}
          none="Any level"
        />
      </div>
      <form
        role="search"
        className="flex flex-col gap-3 sm:flex-row sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          setOffset(0);
          setSearch(q.trim());
        }}
      >
        <Field label="Search syllabi by name or year" className="flex-1">
          {(props) => <Input {...props} value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} />}
        </Field>
        <Segmented<Status>
          label="Show"
          value={status}
          onChange={(v) => {
            setOffset(0);
            setStatus(v);
          }}
          options={[
            { value: "active", label: "Active" },
            { value: "archived", label: "Archived" },
            { value: "all", label: "All" },
          ]}
        />
        <Button type="submit" variant="secondary">
          Search
        </Button>
      </form>
      <LoadProblem problem={list.problem} onRetry={list.reload} what="Syllabi" />
      {list.loading && !list.data ? (
        <div className="space-y-2" role="status" aria-label="Loading syllabi">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : list.data && !items.length ? (
        <EmptyState
          title="No syllabi found"
          description="Create a syllabus for a programme above, or change the filters."
        />
      ) : (
        <ul className="divide-y divide-line rounded-xl border border-line bg-surface" aria-busy={list.loading}>
          {items.map((s) => {
            const active = s.versions.find((v) => v.state === "ACTIVE");
            const draft = s.versions.find((v) => v.state === "DRAFT");
            return (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => onOpen(s.id)}
                  className="flex w-full items-center gap-3 p-3 text-left hover:bg-slate-50 dark:hover:bg-white/5"
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-fg">{s.name}</span>
                      <span className="text-sm text-slate-500">{s.academicYear}</span>
                      <ActiveBadge active={s.isActive} />
                      {active && <StateBadge state="ACTIVE" />}
                      {draft && <StateBadge state="DRAFT" />}
                    </span>
                    <span className="block text-xs text-slate-500">{programmeLabel(s.programme)}</span>
                  </span>
                  <ChevronRight className="size-4 text-slate-400" aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <Pager page={list.data} onOffset={setOffset} />
    </section>
  );
}

function CreateSyllabus({ onCreated }: { onCreated: (id: string) => void }) {
  const [{ categoryId, programmeId }, setSelection] = useState({ categoryId: "", programmeId: "" });
  const [programmeRevision, setProgrammeRevision] = useState(0);
  const [academicYear, setAcademicYear] = useState("");
  const [name, setName] = useState("");
  const [period, setPeriod] = useState<Period>({ startsOn: "", endsOn: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const action = useAction();

  async function submit(e: FormEvent) {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (!categoryId) next.category = "Choose an exam category.";
    if (!programmeId) next.programme = "Choose a programme.";
    if (!YEAR.test(academicYear.trim())) next.year = "Use a year like 2026, 2026-27 or 2026-2027.";
    if (name.trim().length < 2) next.name = "Enter at least 2 characters.";
    if (periodProblem(period)) next.period = periodProblem(period)!;
    setErrors(next);
    if (Object.keys(next).length) return;
    const created = await action.run(
      () => taxonomyApi.create<Syllabus>("syllabi", { programmeId, academicYear: academicYear.trim(), name: name.trim(), ...(period.startsOn && period) }),
      "Syllabus created",
    );
    if (created) onCreated(created.id);
  }

  return (
    <form onSubmit={(e) => void submit(e)} aria-label="Create syllabus" className="space-y-3 rounded-xl border border-line bg-surface p-4" noValidate>
      <h2 className="font-bold text-fg">Create syllabus</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <SyllabusCategoryField
          value={categoryId}
          error={errors.category}
          onChange={(id) => {
            setSelection({ categoryId: id, programmeId: "" });
            setErrors((old) => ({ ...old, category: "", programme: "" }));
          }}
        />
        <RemotePicker<Programme>
          label="Programme"
          required
          error={errors.programme}
          hint={categoryId ? "Choose a programme for this category." : "Choose an exam category first."}
          value={programmeId}
          onChange={(id) => setSelection({ categoryId, programmeId: id })}
          disabled={!categoryId}
          scope={categoryId + ":" + programmeRevision}
          emptyContent={categoryId && (
            <FirstProgramme categoryId={categoryId} onCreated={(id) => {
              setSelection((current) => current.categoryId === categoryId ? { categoryId, programmeId: id } : current);
              setProgrammeRevision((revision) => revision + 1);
              setErrors((old) => ({ ...old, programme: "" }));
            }} />
          )}
          load={(p) =>
            categoryId
              ? taxonomyApi.programmes({ ...p, categoryId, status: "active" })
              : Promise.resolve({ items: [], total: 0, limit: p.limit, offset: 0 })
          }
          name={programmeLabel}
          none="Choose…"
        />
        <Field label="Academic year" required error={errors.year} hint="For example 2026-27.">
          {(props) => <Input {...props} value={academicYear} maxLength={9} onChange={(e) => setAcademicYear(e.target.value)} />}
        </Field>
        <Field label="Name" required error={errors.name}>
          {(props) => <Input {...props} value={name} maxLength={160} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <PeriodFields value={period} onChange={setPeriod} error={errors.period} />
      </div>
      <ProblemCallout problem={action.problem} />
      <Button type="submit" disabled={action.pending}>
        {action.pending ? "Creating…" : "Create syllabus"}
      </Button>
    </form>
  );
}

function FirstProgramme({ categoryId, onCreated }: { categoryId: string; onCreated: (id: string) => void }) {
  const [boardId, setBoardId] = useState("");
  const [levelId, setLevelId] = useState("");
  const action = useAction();

  async function add() {
    const programme = await action.run(() => taxonomyApi.create<Programme>("programmes", {
      categoryId, ...(boardId && { boardId }), ...(levelId && { levelId }),
    }), "Programme added");
    if (programme) onCreated(programme.id);
  }

  return (
    <div className="mt-2 space-y-2">
      <p className="text-sm text-slate-500">Add the first programme for this category. Board and level are optional.</p>
      <RemotePicker label="Board" value={boardId} onChange={setBoardId} load={activeBoards} name={nameOf} none="No board" />
      <RemotePicker label="Level" value={levelId} onChange={setLevelId} load={activeLevels} name={nameOf} none="No level" />
      <ProblemCallout problem={action.problem} />
      <Button type="button" size="sm" variant="secondary" disabled={action.pending} onClick={() => void add()}>
        Add programme
      </Button>
    </div>
  );
}

function SyllabusDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const syllabus = useLoad("syllabus:" + id, () => taxonomyApi.syllabus(id));
  const [versionId, setVersionId] = useState<string | null>(null);
  const [cloneFrom, setCloneFrom] = useState("");
  const action = useAction();
  const s = syllabus.data;
  const draft = s?.versions.find((v) => v.state === "DRAFT");
  const selected = versionId ?? draft?.id ?? s?.versions.find((v) => v.state === "ACTIVE")?.id ?? s?.versions[0]?.id ?? null;

  async function newEdition() {
    const created = await action.run(() => taxonomyApi.createVersion(id, cloneFrom || undefined), "Draft edition created");
    if (created) {
      setVersionId(created.id);
      setCloneFrom("");
      syllabus.reload();
    }
  }
  async function toggle() {
    if (!s) return;
    const done = await action.run(
      () => taxonomyApi.archive("syllabi", s.id, s.edit, !s.isActive),
      s.isActive ? "Syllabus archived" : "Syllabus restored",
    );
    if (done) syllabus.reload();
  }

  return (
    <section aria-label="Syllabus" className="space-y-4">
      <Button type="button" variant="ghost" size="sm" onClick={onBack}>
        <ArrowLeft className="size-4" aria-hidden /> All syllabi
      </Button>
      <LoadProblem problem={syllabus.problem} onRetry={syllabus.reload} what="This syllabus" />
      {!s ? (
        !syllabus.problem && <Skeleton className="h-32 w-full" />
      ) : (
        <>
          <header className="space-y-2 rounded-xl border border-line bg-surface p-4">
            <RenameTitle
              key={s.edit}
              value={s.name}
              label="syllabus"
              onSave={(name) => action.run(() => taxonomyApi.update("syllabi", s.id, { name, expectedEdit: s.edit }), "Syllabus renamed")}
              onSaved={syllabus.reload}
            />
            <p className="flex flex-wrap items-center gap-2 text-sm text-slate-500">
              <span>{s.academicYear}</span>·<span>{programmeLabel(s.programme)}</span>
              <ActiveBadge active={s.isActive} />
            </p>
            <YearDates
              key={"dates:" + s.edit}
              syllabus={s}
              pending={action.pending}
              onSave={(dates) => action.run(() => taxonomyApi.update("syllabi", s.id, { name: s.name, ...dates, expectedEdit: s.edit }), "Academic year dates saved")}
              onSaved={syllabus.reload}
            />
            <div className="flex flex-wrap gap-2">
              <ConfirmButton
                label={s.isActive ? "Archive syllabus" : "Restore syllabus"}
                title={s.isActive ? `Archive ${s.name}?` : `Restore ${s.name}?`}
                description={
                  s.isActive
                    ? "Retire its draft and active editions first. Archived syllabi keep their history and stay out of selectors."
                    : "It appears in lists and selectors again."
                }
                confirmLabel={s.isActive ? "Archive" : "Restore"}
                danger={s.isActive}
                disabled={action.pending}
                onConfirm={() => void toggle()}
              />
            </div>
            <ProblemCallout problem={action.problem} onReload={syllabus.reload} />
          </header>

          <section aria-label="Editions" className="space-y-3">
            <h2 className="font-bold text-fg">Editions</h2>
            {s.versions.length ? (
              <div className="flex flex-wrap gap-2" role="list">
                {s.versions.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    role="listitem"
                    aria-current={selected === v.id ? "true" : undefined}
                    onClick={() => setVersionId(v.id)}
                    className={
                      "flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm " +
                      (selected === v.id ? "border-brand-500 bg-brand-50 dark:bg-brand-400/10" : "border-line bg-surface")
                    }
                  >
                    Edition {v.edition} <StateBadge state={v.state} />
                  </button>
                ))}
              </div>
            ) : (
              <EmptyState title="No editions yet" description="Start a draft edition to add subjects, chapters and topics." />
            )}
            {!draft && s.isActive && (
              <div className="flex flex-col gap-2 rounded-xl border border-dashed border-line-strong p-3 sm:flex-row sm:items-end">
                <Field label="Start the new draft from" className="flex-1">
                  {(props) => (
                    <Select {...props} value={cloneFrom} onChange={(e) => setCloneFrom(e.target.value)}>
                      <option value="">An empty edition</option>
                      {s.versions.map((v) => (
                        <option key={v.id} value={v.id}>
                          A copy of edition {v.edition} ({v.state.toLowerCase()})
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Button type="button" disabled={action.pending} onClick={() => void newEdition()}>
                  New draft edition
                </Button>
              </div>
            )}
          </section>
          {selected && <EditionEditor key={selected} id={selected} onLifecycle={syllabus.reload} />}
        </>
      )}
    </section>
  );
}

type Period = { startsOn: string; endsOn: string };
const periodProblem = ({ startsOn, endsOn }: Period) =>
  !startsOn !== !endsOn ? "Enter both days, or neither." : startsOn && endsOn <= startsOn ? "The year must end after it starts." : null;

function PeriodFields({ value, onChange, error }: { value: Period; onChange: (value: Period) => void; error?: string }) {
  return (
    <>
      <Field label="Year starts on" error={error} hint="Optional. With both days, institutions can leave out questions they used in the current academic year.">
        {(p) => <Input {...p} type="date" value={value.startsOn} onChange={(e) => onChange({ ...value, startsOn: e.target.value })} />}
      </Field>
      <Field label="Year ends on">
        {(p) => <Input {...p} type="date" min={value.startsOn || undefined} value={value.endsOn} onChange={(e) => onChange({ ...value, endsOn: e.target.value })} />}
      </Field>
    </>
  );
}

/** When the academic year runs. Nothing is assumed from its name. */
function YearDates({
  syllabus,
  pending,
  onSave,
  onSaved,
}: {
  syllabus: Syllabus;
  pending: boolean;
  onSave: (dates: { startsOn: string | null; endsOn: string | null }) => Promise<unknown>;
  onSaved: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState<Period>({ startsOn: syllabus.startsOn ?? "", endsOn: syllabus.endsOn ?? "" });
  const [error, setError] = useState("");
  if (!editing)
    return (
      <div className="flex flex-wrap items-center gap-x-2 text-sm">
        <p>
          {syllabus.startsOn && syllabus.endsOn
            ? `Academic year: ${formatLocalDate(syllabus.startsOn)} to ${formatLocalDate(syllabus.endsOn)}`
            : "The dates of the academic year are not entered, so institutions cannot leave out questions used in the current one."}
        </p>
        <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(true)}>
          {syllabus.startsOn ? "Change dates" : "Enter dates"}
        </Button>
      </div>
    );
  return (
    <form
      noValidate
      aria-label="Academic year dates"
      className="grid items-start gap-3 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        const problem = periodProblem(value);
        setError(problem ?? "");
        if (problem) return;
        void onSave({ startsOn: value.startsOn || null, endsOn: value.endsOn || null }).then((done) => {
          if (done) onSaved();
        });
      }}
    >
      <PeriodFields value={value} onChange={setValue} error={error} />
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" size="sm" disabled={pending}>
          Save dates
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function RenameTitle({
  value,
  label,
  onSave,
  onSaved,
}: {
  value: string;
  label: string;
  onSave: (name: string) => Promise<unknown>;
  onSaved: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(value);
  if (!editing)
    return (
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-xl font-bold text-fg">{value}</h2>
        <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(true)}>
          Rename
        </Button>
      </div>
    );
  return (
    <form
      aria-label={`Rename ${label}`}
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim().length < 2) return;
        void onSave(name.trim()).then((done) => {
          if (done) onSaved();
        });
      }}
    >
      <Field label="Name" className="flex-1">
        {(props) => <Input {...props} value={name} maxLength={160} onChange={(e) => setName(e.target.value)} />}
      </Field>
      <Button type="submit" size="sm" disabled={name.trim().length < 2}>
        Save
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
        Cancel
      </Button>
    </form>
  );
}

/** One edition: lifecycle, subjects, and the chapters and topics of the chosen subject. */
function EditionEditor({ id, onLifecycle }: { id: string; onLifecycle: () => void }) {
  const version = useLoad("version:" + id, () => taxonomyApi.version(id));
  const [offeringId, setOfferingId] = useState<string | null>(null);
  const action = useAction();
  const v = version.data;
  const draft = v?.state === "DRAFT";
  const current = offeringId ?? v?.offerings[0]?.id ?? null;

  async function lifecycle(work: () => Promise<Version>, message: string) {
    if (await action.run(work, message)) {
      version.reload();
      onLifecycle();
    }
  }
  async function reorder(index: number, delta: -1 | 1) {
    if (!v) return;
    const ids = moved(v.offerings, index, delta);
    if (ids && (await action.run(() => taxonomyApi.orderOfferings(v.id, ids)))) version.reload();
  }

  return (
    <section aria-label="Edition" className="space-y-4 rounded-xl border border-line bg-surface p-4">
      <LoadProblem problem={version.problem} onRetry={version.reload} what="This edition" />
      {!v ? (
        !version.problem && <Skeleton className="h-40 w-full" />
      ) : (
        <>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <h3 className="flex flex-1 items-center gap-2 text-lg font-bold text-fg">
              Edition {v.edition} <StateBadge state={v.state} />
            </h3>
            <div className="flex flex-wrap gap-2">
              {draft && (
                <ConfirmButton
                  label="Activate"
                  title={`Activate edition ${v.edition}?`}
                  description="Its subjects, chapters and topics are sealed and the current names are captured. Any active edition of this syllabus is retired in the same step."
                  confirmLabel="Activate"
                  disabled={action.pending}
                  onConfirm={() => void lifecycle(() => taxonomyApi.activate(v.id, v.edit), "Edition activated")}
                />
              )}
              {v.state !== "RETIRED" && (
                <ConfirmButton
                  label={draft ? "Discard draft" : "Retire"}
                  title={draft ? `Discard draft edition ${v.edition}?` : `Retire edition ${v.edition}?`}
                  description={
                    draft
                      ? "The draft is retired and kept for the record. It cannot be edited or activated again."
                      : "It stops being offered for new placements. Its history stays intact."
                  }
                  confirmLabel={draft ? "Discard" : "Retire"}
                  danger
                  disabled={action.pending}
                  onConfirm={() => void lifecycle(() => taxonomyApi.retire(v.id, v.edit), draft ? "Draft discarded" : "Edition retired")}
                />
              )}
            </div>
          </div>
          {!draft && (
            <Callout tone="info">
              {v.state === "ACTIVE" ? "This edition is active and sealed." : "This edition is retired."} To change its
              content, start a new draft edition from a copy of it.
            </Callout>
          )}
          <ProblemCallout problem={action.problem} onReload={version.reload} />
          <EditionSearch versionId={v.id} onPick={setOfferingId} />

          <div className="grid gap-4 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
            <div className="space-y-3">
              <h4 className="text-sm font-semibold text-fg">Subjects</h4>
              {v.offerings.length ? (
                <ul className="space-y-1">
                  {v.offerings.map((o, index) => (
                    <li key={o.id} className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setOfferingId(o.id)}
                        aria-current={current === o.id ? "true" : undefined}
                        className={
                          "min-w-0 flex-1 truncate rounded-lg px-3 py-2 text-left text-sm " +
                          (current === o.id ? "bg-brand-50 font-semibold dark:bg-brand-400/10" : "hover:bg-slate-50 dark:hover:bg-white/5")
                        }
                      >
                        {o.label} <span className="text-xs text-slate-500">({o.chapterCount})</span>
                      </button>
                      {draft && (
                        <>
                          <IconButton label={`Move ${o.label} up`} size="sm" disabled={action.pending || index === 0} onClick={() => void reorder(index, -1)}>
                            <ArrowUp />
                          </IconButton>
                          <IconButton
                            label={`Move ${o.label} down`}
                            size="sm"
                            disabled={action.pending || index === v.offerings.length - 1}
                            onClick={() => void reorder(index, 1)}
                          >
                            <ArrowDown />
                          </IconButton>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-slate-500">No subjects yet.</p>
              )}
              {draft && <AddSubject version={v} onAdded={(o) => { setOfferingId(o.id); version.reload(); }} />}
            </div>
            <div>
              {current ? (
                <OfferingOutline
                  key={current}
                  offeringId={current}
                  editable={draft}
                  onChanged={version.reload}
                  onRemoved={() => {
                    setOfferingId(null);
                    version.reload();
                  }}
                />
              ) : (
                <EmptyState title="Add a subject" description="Each subject of the edition holds its chapters and topics." />
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}

function EditionSearch({ versionId, onPick }: { versionId: string; onPick: (offeringId: string) => void }) {
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const hits = useLoad(term ? `search:${versionId}:${term}` : null, () => taxonomyApi.search(versionId, term));
  return (
    <div className="space-y-2">
      <form
        role="search"
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setTerm(q.trim());
        }}
      >
        <Field label="Find a chapter or topic" className="flex-1">
          {(props) => <Input {...props} value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} />}
        </Field>
        <Button type="submit" variant="secondary" disabled={!q.trim()}>
          Find
        </Button>
      </form>
      <LoadProblem problem={hits.problem} onRetry={hits.reload} what="Search results" />
      {term && hits.data && (
        hits.data.length ? (
          <ul className="space-y-1 text-sm" aria-label="Search results">
            {hits.data.map((hit) => (
              <li key={hit.kind + hit.id}>
                <button type="button" className="text-left hover:underline" onClick={() => onPick(hit.offeringId)}>
                  <span className="font-semibold">{hit.code}</span> {hit.name}{" "}
                  <span className="text-xs text-slate-500">
                    {hit.kind} · {hit.path}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-500">Nothing matches “{term}”.</p>
        )
      )}
    </div>
  );
}

function AddSubject({ version, onAdded }: { version: Version; onAdded: (o: Offering) => void }) {
  const [subjectId, setSubjectId] = useState("");
  const [name, setName] = useState<string | null>(null);
  const [created, setCreated] = useState(0);
  const owner = useContext(OwnerContext);
  const action = useAction();
  const used = new Set(version.offerings.map((o) => o.subject.id));
  const slug = slugify(name?.trim() ?? "");
  async function add(id: string) {
    const o = await action.run(() => taxonomyApi.addOffering(version.id, id), "Subject added");
    if (!o) return;
    setSubjectId("");
    setName(null);
    onAdded(o);
  }
  /** Subjects are a shared catalogue only the Owner changes; the server enforces it too. */
  async function create() {
    const subject = await action.run(() => taxonomyApi.create<Subject>("subjects", { name: name!.trim(), slug }));
    if (!subject) return;
    // Listed from now on, even if adding it to this edition fails.
    setCreated((n) => n + 1);
    setSubjectId(subject.id);
    setName(null);
    await add(subject.id);
  }
  const guidance = (text: string) => <p className="mt-1 text-xs">{text}</p>;
  const askOwner = "Ask the Owner to add the subject in Catalogue, under Subjects.";
  return (
    <form
      aria-label="Add subject to edition"
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (name !== null) {
          if (slug && !action.pending) void create();
        } else if (subjectId) void add(subjectId);
      }}
    >
      <RemotePicker<Subject>
        label="Add subject"
        value={subjectId}
        onChange={setSubjectId}
        load={(p) => taxonomyApi.list<Subject>("subjects", { ...p, status: "active" })}
        name={nameOf}
        exclude={used}
        none="Choose…"
        scope={String(created)}
        disabled={name !== null}
        emptyContent={guidance(owner ? "No subjects exist yet. Create the first one below." : "No subjects exist yet. " + askOwner)}
        exhaustedContent={guidance("Every existing subject is already in this edition. " + (owner ? "Create another below if you need one." : askOwner))}
      />
      <ProblemCallout problem={action.problem} />
      {name === null ? (
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" disabled={action.pending || !subjectId}>
            Add subject
          </Button>
          {owner && (
            <Button size="sm" variant="secondary" disabled={action.pending} onClick={() => setName("")}>
              Create a new subject
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-2 rounded-lg border border-line p-3">
          <Field
            label="New subject name"
            required
            hint={
              name.trim() && !slug
                ? "Add this subject in Catalogue, where you can choose its web address."
                : "For example Physics. It joins the shared catalogue and this edition."
            }
          >
            {(p) => <Input {...p} autoFocus maxLength={120} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />}
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={action.pending || name.trim().length < 2 || !slug}>
              Create and add
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={action.pending}
              onClick={() => {
                setName(null);
                action.clear();
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
    </form>
  );
}

function OfferingOutline({
  offeringId,
  editable,
  onChanged,
  onRemoved,
}: {
  offeringId: string;
  editable: boolean;
  onChanged: () => void;
  onRemoved: () => void;
}) {
  const outline = useLoad("outline:" + offeringId, () => taxonomyApi.outline(offeringId));
  const action = useAction();
  const o = outline.data;
  const refresh = () => {
    outline.reload();
    onChanged();
  };
  async function reorder(index: number, delta: -1 | 1) {
    if (!o) return;
    const ids = moved(o.chapters, index, delta);
    if (ids && (await action.run(() => taxonomyApi.orderChapters(o.id, ids)))) outline.reload();
  }
  if (!o)
    return (
      <>
        <LoadProblem problem={outline.problem} onRetry={outline.reload} what="Chapters" />
        {!outline.problem && <Skeleton className="h-40 w-full" />}
      </>
    );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="flex-1 font-bold text-fg">
          {o.label} <span className="text-sm font-normal text-slate-500">({o.subject.name})</span>
        </h4>
        {editable && (
          <>
            <InlineEdit
              label={`Rename ${o.label}`}
              fields={[{ key: "label", label: "Label", value: o.label, max: 160 }]}
              onSave={({ label }) => action.run(() => taxonomyApi.relabelOffering(o.id, label ?? o.label, o.edit), "Subject renamed")}
              onSaved={refresh}
            />
            <ConfirmButton
              label="Remove"
              title={`Remove ${o.label} from this draft?`}
              description={o.chapters.length ? `Its ${counted(o.chapters.length, "chapter")} and their topics are removed from this draft edition too.` : "It has no chapters yet."}
              confirmLabel="Remove"
              danger
              disabled={action.pending}
              onConfirm={() =>
                void action
                  .run(() => taxonomyApi.removeOffering(o.id, o.edit).then(() => true), "Subject removed")
                  .then((done) => {
                    if (done) onRemoved();
                  })
              }
            />
          </>
        )}
      </div>
      <ProblemCallout problem={action.problem} onReload={refresh} />
      {o.chapters.length ? (
        <ol className="space-y-2">
          {o.chapters.map((chapter, index) => (
            <ChapterItem
              key={chapter.id + ":" + chapter.edit}
              chapter={chapter}
              editable={editable}
              onChanged={refresh}
              order={
                editable ? (
                  <>
                    <IconButton label={`Move ${chapter.name} up`} size="sm" disabled={action.pending || index === 0} onClick={() => void reorder(index, -1)}>
                      <ArrowUp />
                    </IconButton>
                    <IconButton
                      label={`Move ${chapter.name} down`}
                      size="sm"
                      disabled={action.pending || index === o.chapters.length - 1}
                      onClick={() => void reorder(index, 1)}
                    >
                      <ArrowDown />
                    </IconButton>
                  </>
                ) : null
              }
            />
          ))}
        </ol>
      ) : (
        <p className="text-sm text-slate-500">No chapters yet.</p>
      )}
      {editable && (
        <AddEntry
          noun="chapter"
          onAdd={(code, name) => action.run(() => taxonomyApi.addChapter(o.id, code, name), "Chapter added")}
          onAdded={refresh}
        />
      )}
    </div>
  );
}

function ChapterItem({
  chapter,
  editable,
  onChanged,
  order,
}: {
  chapter: Outline["chapters"][number];
  editable: boolean;
  onChanged: () => void;
  order: ReactNode;
}) {
  const action = useAction();
  async function reorder(index: number, delta: -1 | 1) {
    const ids = moved(chapter.topics, index, delta);
    if (ids && (await action.run(() => taxonomyApi.orderTopics(chapter.id, ids)))) onChanged();
  }
  return (
    <li className="space-y-2 rounded-lg border border-line p-3">
      <EntryLine
        entry={chapter}
        editable={editable}
        order={order}
        onUpdate={(change) => action.run(() => taxonomyApi.updateChapter(chapter.id, change, chapter.edit), "Chapter saved")}
        onRemove={() =>
          action.run(() => taxonomyApi.removeChapter(chapter.id, chapter.edit).then(() => true), "Chapter removed")
        }
        removeNote={chapter.topics.length ? `Its ${counted(chapter.topics.length, "topic")} ${chapter.topics.length === 1 ? "is" : "are"} removed too.` : undefined}
        onChanged={onChanged}
        heading
      />
      <ProblemCallout problem={action.problem} onReload={onChanged} />
      {chapter.topics.length > 0 && (
        <ol className="ml-4 space-y-1 border-l border-line pl-3">
          {chapter.topics.map((topic, index) => (
            <TopicItem
              key={topic.id + ":" + topic.edit}
              topic={topic}
              editable={editable}
              onChanged={onChanged}
              order={
                editable ? (
                  <>
                    <IconButton label={`Move ${topic.name} up`} size="sm" disabled={action.pending || index === 0} onClick={() => void reorder(index, -1)}>
                      <ArrowUp />
                    </IconButton>
                    <IconButton
                      label={`Move ${topic.name} down`}
                      size="sm"
                      disabled={action.pending || index === chapter.topics.length - 1}
                      onClick={() => void reorder(index, 1)}
                    >
                      <ArrowDown />
                    </IconButton>
                  </>
                ) : null
              }
            />
          ))}
        </ol>
      )}
      {editable && (
        <div className="ml-4 pl-3">
          <AddEntry
            noun="topic"
            onAdd={(code, name) => action.run(() => taxonomyApi.addTopic(chapter.id, code, name), "Topic added")}
            onAdded={onChanged}
          />
        </div>
      )}
    </li>
  );
}

function TopicItem({ topic, editable, onChanged, order }: { topic: Topic; editable: boolean; onChanged: () => void; order: ReactNode }) {
  const action = useAction();
  return (
    <li className="space-y-1">
      <EntryLine
        entry={topic}
        editable={editable}
        order={order}
        onUpdate={(change) => action.run(() => taxonomyApi.updateTopic(topic.id, change, topic.edit), "Topic saved")}
        onRemove={() => action.run(() => taxonomyApi.removeTopic(topic.id, topic.edit).then(() => true), "Topic removed")}
        onChanged={onChanged}
      />
      <ProblemCallout problem={action.problem} onReload={onChanged} />
    </li>
  );
}

function EntryLine({
  entry,
  editable,
  order,
  onUpdate,
  onRemove,
  removeNote,
  onChanged,
  heading,
}: {
  entry: Chapter | Topic;
  editable: boolean;
  order: ReactNode;
  onUpdate: (change: { code?: string; name?: string }) => Promise<unknown>;
  onRemove: () => Promise<unknown>;
  removeNote?: string;
  onChanged: () => void;
  heading?: boolean;
}) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <p className={"min-w-0 flex-1 " + (heading ? "font-semibold text-fg" : "text-sm")}>
        <code className="mr-2 text-xs text-slate-500">{entry.code}</code>
        {entry.name}
      </p>
      {editable && (
        <span className="flex flex-wrap items-center gap-1">
          {order}
          <InlineEdit
            label={`Edit ${entry.name}`}
            fields={[
              { key: "code", label: "Code", value: entry.code, max: 64 },
              { key: "name", label: "Name", value: entry.name, max: 240 },
            ]}
            onSave={(change) => onUpdate(change)}
            onSaved={onChanged}
          />
          <ConfirmButton
            label="Remove"
            title={`Remove ${entry.name}?`}
            description={removeNote ?? "It is removed from this draft edition."}
            confirmLabel="Remove"
            danger
            onConfirm={() =>
              void onRemove().then((done) => {
                // Resolves to true only after the server confirmed the removal.
                if (done) onChanged();
              })
            }
          />
        </span>
      )}
    </div>
  );
}

type EditField = { key: "code" | "name" | "label"; label: string; value: string; max: number };
function InlineEdit({
  label,
  fields,
  onSave,
  onSaved,
}: {
  label: string;
  fields: EditField[];
  onSave: (change: Partial<Record<EditField["key"], string>>) => Promise<unknown>;
  onSaved: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  if (!open)
    return (
      <Button
        type="button"
        size="sm"
        variant="ghost"
        aria-label={label}
        onClick={() => {
          setValues(Object.fromEntries(fields.map((f) => [f.key, f.value])));
          setError("");
          setOpen(true);
        }}
      >
        Edit
      </Button>
    );
  return (
    <form
      aria-label={label}
      className="flex w-full flex-wrap items-end gap-2"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const change: Partial<Record<EditField["key"], string>> = {};
        for (const f of fields) {
          const next = (f.key === "code" ? values[f.key]?.toUpperCase() : values[f.key])?.trim() ?? "";
          if (!next) return setError(`${f.label} is required.`);
          if (f.key === "code" && !CODE.test(next)) return setError("Codes use letters, digits, dots, hyphens and underscores.");
          if (next !== f.value) change[f.key] = next;
        }
        if (!Object.keys(change).length) return setOpen(false);
        void onSave(change).then((done) => {
          if (done) {
            setOpen(false);
            onSaved();
          }
        });
      }}
    >
      {fields.map((f) => (
        <Field key={f.key} label={f.label} className={f.key === "code" ? "w-32" : "min-w-40 flex-1"}>
          {(props) => (
            <Input {...props} value={values[f.key] ?? ""} maxLength={f.max} onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))} />
          )}
        </Field>
      ))}
      <Button type="submit" size="sm">
        Save
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
        Cancel
      </Button>
      {error && <p className="w-full text-xs text-red-600">{error}</p>}
    </form>
  );
}

function AddEntry({
  noun,
  onAdd,
  onAdded,
}: {
  noun: "chapter" | "topic";
  onAdd: (code: string, name: string) => Promise<unknown>;
  onAdded: () => void;
}) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  return (
    <form
      aria-label={`Add ${noun}`}
      className="flex flex-wrap items-end gap-2"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const upper = code.trim().toUpperCase();
        if (!CODE.test(upper)) return setError("Codes use letters, digits, dots, hyphens and underscores (up to 64).");
        if (!name.trim()) return setError("Enter a name.");
        setError("");
        void onAdd(upper, name.trim()).then((done) => {
          if (done) {
            setCode("");
            setName("");
            onAdded();
          }
        });
      }}
    >
      <Field label={`New ${noun} code`} className="w-32">
        {(props) => <Input {...props} value={code} maxLength={64} onChange={(e) => setCode(e.target.value)} />}
      </Field>
      <Field label={`New ${noun} name`} className="min-w-40 flex-1">
        {(props) => <Input {...props} value={name} maxLength={240} onChange={(e) => setName(e.target.value)} />}
      </Field>
      <Button type="submit" size="sm" variant="secondary">
        Add {noun}
      </Button>
      {error && <p className="w-full text-xs text-red-600">{error}</p>}
    </form>
  );
}
