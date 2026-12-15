"use client";

import { useContext, useState, type FormEvent } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { Button, IconButton } from "@/components/ui/button";
import { Callout, EmptyState, Skeleton } from "@/components/ui/feedback";
import { Checkbox, Field, Input, Segmented, Select } from "@/components/ui/form";
import { ConfirmDialog } from "@/components/ui/modal";
import {
  isShared,
  moved,
  slugify,
  taxonomyApi,
  type CatalogueEntry,
  type CatalogueKind,
  type Impact,
  type SharedKind,
  type Status,
} from "@/lib/taxonomy-client";
import {
  ActiveBadge,
  ConfirmButton,
  LoadProblem,
  OwnerContext,
  Pager,
  ProblemCallout,
  useAction,
  useLoad,
} from "./taxonomy-shared";

type KindInfo = {
  title: string;
  noun: string;
  /** Categories and subjects have URL slugs; boards and levels have codes. */
  key: "slug" | "code";
  nameMax: number;
  hint: string;
};
const KINDS: Record<CatalogueKind, KindInfo> = {
  categories: {
    title: "Exam categories",
    noun: "category",
    key: "slug",
    nameMax: 120,
    hint: "Shared with courses, tests and the bookstore. Archiving one hides it there too and stops new programmes using it.",
  },
  subjects: {
    title: "Subjects",
    noun: "subject",
    key: "slug",
    nameMax: 120,
    hint: "Shared with courses, tests and the bookstore. A syllabus edition places subjects under its category.",
  },
  boards: {
    title: "Boards",
    noun: "board",
    key: "code",
    nameMax: 160,
    hint: "Optional: competitive programmes often have no board.",
  },
  levels: {
    title: "Academic levels",
    noun: "level",
    key: "code",
    nameMax: 160,
    hint: "Classes or stages, in display order. Optional for programmes.",
  },
};
const CODE = /^[A-Z0-9][A-Z0-9_-]{0,63}$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PAGE = 20;

export function CataloguePanel() {
  const [kind, setKind] = useState<CatalogueKind>("categories");
  return (
    <div className="space-y-4">
      <Field label="Catalogue">
        {(props) => (
          <Select {...props} value={kind} onChange={(e) => setKind(e.target.value as CatalogueKind)} className="sm:max-w-xs">
            {(Object.keys(KINDS) as CatalogueKind[]).map((k) => (
              <option key={k} value={k}>
                {KINDS[k].title}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {/* A new kind starts with fresh filters and forms. */}
      <CatalogueList key={kind} kind={kind} />
    </div>
  );
}

function CatalogueList({ kind }: { kind: CatalogueKind }) {
  const info = KINDS[kind];
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<Status>("active");
  const [offset, setOffset] = useState(0);
  const params = { q: search, status, limit: kind === "levels" ? 100 : PAGE, offset };
  const list = useLoad(`${kind}:${JSON.stringify(params)}`, () => taxonomyApi.list<CatalogueEntry>(kind, params));
  const action = useAction();
  // Shared entries are global: the server refuses every change to them except the Owner's.
  const owner = useContext(OwnerContext);
  const locked = isShared(kind) && !owner;
  const items = list.data?.items ?? [];
  // Levels are ordered as one complete list, so ordering is offered only on the full list.
  const orderable = kind === "levels" && status === "all" && !search && list.data && list.data.total <= 100;

  async function reorder(index: number, delta: -1 | 1) {
    const ids = moved(items, index, delta);
    if (ids && (await action.run(() => taxonomyApi.orderLevels(ids), "Order saved"))) list.reload();
  }

  return (
    <section aria-label={info.title} className="space-y-4">
      <p className="text-sm text-slate-500">{info.hint}</p>
      {locked ? (
        <Callout tone="info" title={`${info.title} are shared`}>
          Courses, tests and bookstore products use the same {info.title.toLowerCase()}, so only the Owner can add, rename,
          archive or restore them. You can use the active ones in programmes and syllabus editions.
        </Callout>
      ) : (
        <CreateForm kind={kind} onCreated={list.reload} />
      )}
      <form
        role="search"
        className="flex flex-col gap-3 sm:flex-row sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          setOffset(0);
          setSearch(q.trim());
        }}
      >
        <Field label={`Search ${info.title.toLowerCase()}`} className="flex-1">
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
      {kind === "levels" && !orderable && (
        <p className="text-xs text-slate-500">Show all levels without a search to change their order.</p>
      )}
      <LoadProblem problem={list.problem} onRetry={list.reload} what={info.title} />
      <ProblemCallout problem={action.problem} onReload={list.reload} />
      {list.loading && !list.data ? (
        <div className="space-y-2" role="status" aria-label={`Loading ${info.title.toLowerCase()}`}>
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      ) : list.data && !items.length ? (
        <EmptyState
          title={search ? `No ${info.title.toLowerCase()} match “${search}”` : `No ${status === "archived" ? "archived " : ""}${info.title.toLowerCase()} yet`}
          description={status === "active" && !search && !locked ? `Add the first ${info.noun} above.` : undefined}
        />
      ) : (
        <ul className="divide-y divide-line rounded-xl border border-line bg-surface" aria-busy={list.loading}>
          {items.map((item, index) => (
            <Row
              key={item.id + ":" + item.edit}
              kind={kind}
              item={item}
              locked={locked}
              onChanged={list.reload}
              order={
                orderable ? (
                  <span className="flex gap-1">
                    <IconButton
                      label={`Move ${item.name} up`}
                      size="sm"
                      disabled={action.pending || index === 0}
                      onClick={() => void reorder(index, -1)}
                    >
                      <ArrowUp />
                    </IconButton>
                    <IconButton
                      label={`Move ${item.name} down`}
                      size="sm"
                      disabled={action.pending || index === items.length - 1}
                      onClick={() => void reorder(index, 1)}
                    >
                      <ArrowDown />
                    </IconButton>
                  </span>
                ) : null
              }
            />
          ))}
        </ul>
      )}
      <Pager page={list.data} onOffset={setOffset} />
    </section>
  );
}

function CreateForm({ kind, onCreated }: { kind: CatalogueKind; onCreated: () => void }) {
  const info = KINDS[kind];
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [keyEdited, setKeyEdited] = useState(false);
  const [description, setDescription] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const action = useAction();
  const derived = keyEdited ? key : info.key === "slug" ? slugify(name) : key;

  async function submit(e: FormEvent) {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (name.trim().length < 2) next.name = "Enter at least 2 characters.";
    if (info.key === "slug" && !SLUG.test(derived)) next.key = "Use lower-case letters, digits and single hyphens.";
    if (info.key === "code" && !CODE.test(derived.toUpperCase()))
      next.key = "Use letters, digits, hyphens or underscores (up to 64).";
    setErrors(next);
    if (Object.keys(next).length) return;
    const body =
      info.key === "slug"
        ? { name: name.trim(), slug: derived, ...(kind === "categories" && description.trim() ? { description: description.trim() } : {}) }
        : { name: name.trim(), code: derived.toUpperCase() };
    const created = await action.run(() => taxonomyApi.create(kind, body), `${capital(info.noun)} added`);
    if (created) {
      setName("");
      setKey("");
      setKeyEdited(false);
      setDescription("");
      onCreated();
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} aria-label={`Add ${info.noun}`} className="space-y-3 rounded-xl border border-line bg-surface p-4" noValidate>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name" required error={errors.name}>
          {(props) => <Input {...props} value={name} maxLength={info.nameMax} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field
          label={info.key === "slug" ? "Slug" : "Code"}
          required
          error={errors.key}
          hint={info.key === "slug" ? "Used in links. Cannot be changed later." : "Short identifier, for example CBSE. Cannot be changed later."}
        >
          {(props) => (
            <Input
              {...props}
              value={derived}
              maxLength={info.key === "slug" ? 140 : 64}
              onChange={(e) => {
                setKeyEdited(true);
                setKey(e.target.value);
              }}
            />
          )}
        </Field>
        {kind === "categories" && (
          <Field label="Description" className="sm:col-span-2">
            {(props) => <Input {...props} value={description} maxLength={2000} onChange={(e) => setDescription(e.target.value)} />}
          </Field>
        )}
      </div>
      <ProblemCallout problem={action.problem} />
      <Button type="submit" disabled={action.pending}>
        {action.pending ? "Adding…" : `Add ${info.noun}`}
      </Button>
    </form>
  );
}

function Row({
  kind,
  item,
  locked,
  onChanged,
  order,
}: {
  kind: CatalogueKind;
  item: CatalogueEntry;
  locked: boolean;
  onChanged: () => void;
  order: React.ReactNode;
}) {
  const info = KINDS[kind];
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(item.name);
  const action = useAction();
  const identifier = "code" in item ? item.code : item.slug;

  async function rename(e: FormEvent) {
    e.preventDefault();
    if (name.trim().length < 2) return;
    const done = await action.run(
      () => taxonomyApi.update(kind, item.id, { name: name.trim(), expectedEdit: item.edit }),
      `${capital(info.noun)} renamed`,
    );
    if (done) {
      setEditing(false);
      onChanged();
    }
  }
  async function toggle() {
    const done = await action.run(
      () => taxonomyApi.archive(kind, item.id, item.edit, !item.isActive),
      `${capital(info.noun)} ${item.isActive ? "archived" : "restored"}`,
    );
    if (done) onChanged();
  }

  return (
    <li className="space-y-2 p-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1">
          {editing ? (
            <form onSubmit={(e) => void rename(e)} className="flex flex-wrap items-end gap-2" aria-label={`Rename ${item.name}`}>
              <Field label="New name" className="flex-1">
                {(props) => (
                  <Input {...props} value={name} minLength={2} maxLength={info.nameMax} onChange={(e) => setName(e.target.value)} />
                )}
              </Field>
              <Button type="submit" size="sm" disabled={action.pending || name.trim().length < 2}>
                Save
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            </form>
          ) : (
            <p className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-fg">{item.name}</span>
              <code className="text-xs text-slate-500">{identifier}</code>
              <ActiveBadge active={item.isActive} />
            </p>
          )}
        </div>
        {!editing && !locked && (
          <div className="flex flex-wrap items-center gap-2">
            {order}
            <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(true)} disabled={action.pending}>
              Rename
            </Button>
            {isShared(kind) ? (
              <SharedToggle
                kind={kind}
                item={item}
                noun={info.noun}
                disabled={action.pending}
                onConfirm={(acknowledged) =>
                  void action
                    .run(
                      () => taxonomyApi.archive(kind, item.id, item.edit, !item.isActive, acknowledged),
                      `${capital(info.noun)} ${item.isActive ? "archived" : "restored"}`,
                    )
                    .then((done) => {
                      if (done) onChanged();
                    })
                }
              />
            ) : (
            <ConfirmButton
              label={item.isActive ? "Archive" : "Restore"}
              title={item.isActive ? `Archive ${item.name}?` : `Restore ${item.name}?`}
              description={
                item.isActive
                  ? "It stays in published history but cannot be used for new programmes, syllabi or subjects. The server refuses while something active still uses it."
                  : "It becomes available again for new taxonomy entries."
              }
              confirmLabel={item.isActive ? "Archive" : "Restore"}
              danger={item.isActive}
              disabled={action.pending}
              onConfirm={() => void toggle()}
            />
            )}
          </div>
        )}
      </div>
      <ProblemCallout problem={action.problem} onReload={onChanged} />
    </li>
  );
}

/**
 * The Owner's archive or restore of a shared category or subject. The dialog shows the
 * server's count of courses, tests and bookstore products that the change affects, and
 * the Owner must acknowledge that impact before confirming. The server counts again
 * when it makes the change and refuses if the impact was not acknowledged.
 */
function SharedToggle({
  kind,
  item,
  noun,
  disabled,
  onConfirm,
}: {
  kind: SharedKind;
  item: CatalogueEntry;
  noun: string;
  disabled: boolean;
  onConfirm: (acknowledged: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const impact = useLoad(open ? `impact:${kind}:${item.id}:${item.edit}` : null, () => taxonomyApi.impact(kind, item.id));
  const archiving = item.isActive;
  const affected = impact.data ? impact.data.courses + impact.data.tests + impact.data.products : 0;
  const close = () => {
    setOpen(false);
    setAcknowledged(false);
  };
  return (
    <>
      <Button type="button" size="sm" variant={archiving ? "danger" : "secondary"} disabled={disabled} onClick={() => setOpen(true)}>
        {archiving ? "Archive" : "Restore"}
      </Button>
      <ConfirmDialog
        open={open}
        onClose={close}
        onConfirm={() => {
          const confirmed = affected > 0 && acknowledged;
          close();
          onConfirm(confirmed);
        }}
        title={archiving ? `Archive ${item.name}?` : `Restore ${item.name}?`}
        description={
          archiving
            ? `This ${noun} is shared across StudyVerse. Archiving it is a global change, not only a taxonomy change.`
            : `Restoring this ${noun} makes it available again across StudyVerse.`
        }
        confirmLabel={archiving ? "Archive everywhere" : "Restore everywhere"}
        tone={archiving ? "danger" : "default"}
        confirmVariant={archiving ? "danger" : "primary"}
        confirmDisabled={!impact.data || (affected > 0 && !acknowledged)}
      >
        <ImpactSummary impact={impact.data} archiving={archiving} />
        <LoadProblem problem={impact.problem} onRetry={impact.reload} what="Where it is used" />
        {affected > 0 && (
          <Checkbox
            className="mt-3"
            checked={acknowledged}
            onChange={(e) => setAcknowledged(e.target.checked)}
            label={archiving ? "I understand this also hides it in those places" : "I understand this also shows it again in those places"}
          />
        )}
      </ConfirmDialog>
    </>
  );
}

function ImpactSummary({ impact, archiving }: { impact?: Impact; archiving: boolean }) {
  if (!impact) return <Skeleton className="h-16 w-full" />;
  const rows = [
    ["Courses", impact.courses],
    ["Tests", impact.tests],
    ["Bookstore products", impact.products],
    ["Programmes", impact.programmes],
    ["Syllabus editions", impact.syllabusEditions],
  ] as const;
  const affected = impact.courses + impact.tests + impact.products;
  return (
    <div className="space-y-3">
      <dl aria-label="Where it is used" className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
        {rows.map(([label, count]) => (
          <div key={label} className="contents">
            <dt className="text-slate-500">{label}</dt>
            <dd className="text-right font-semibold tabular-nums text-fg">{count}</dd>
          </div>
        ))}
      </dl>
      {affected > 0 ? (
        <Callout tone="warning" title="Affects other modules">
          {archiving
            ? "Courses, tests and bookstore products that use it will no longer show it. Published syllabus editions keep their recorded names."
            : "Courses, tests and bookstore products that use it will show it again."}
        </Callout>
      ) : (
        <p className="text-sm text-slate-500">No course, test or bookstore product uses it.</p>
      )}
    </div>
  );
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
