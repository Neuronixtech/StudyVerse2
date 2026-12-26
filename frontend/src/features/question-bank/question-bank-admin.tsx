"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { ArrowRight, Copy, Eye, History, Plus } from "lucide-react";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Callout, Card, CardHeader, PageHeader, Skeleton } from "@/components/ui/feedback";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { toast } from "@/components/ui/toast";
import { integratedIdentity, refreshIdentity, useIdentity } from "@/lib/identity-client";
import {
  ADMIN_STATUSES,
  DIFFICULTIES,
  DIFFICULTY_LABEL,
  FORMATS,
  FORMAT_LABEL,
  STATE_LABEL,
  STATUS_LABEL,
  questionAbilities,
  questionAdmin,
  type AdminFilters,
  type AdminStatus,
  type Difficulty,
  type Format,
  type QuestionAbilities,
  type QuestionDetail,
  type Revision,
  type RevisionState,
  type Secret,
} from "@/lib/question-bank-client";
import { problemOf, taxonomySelectors, type Problem } from "@/lib/taxonomy-client";
import { formatInstant } from "@/lib/institution-client";
import { RemotePicker } from "@/features/taxonomy/remote-picker";
import { AccessContext, LoadProblem, Pager, useLoad, useLostAccess } from "@/features/taxonomy/taxonomy-shared";
import { QuestionForm } from "./question-form";
import { QuestionBadges, QuestionPreview, placementText } from "./question-preview";

export const STATE_TONE: Record<RevisionState, Tone> = {
  DRAFT: "amber",
  IN_REVIEW: "sky",
  APPROVED: "violet",
  PUBLISHED: "green",
  SUPERSEDED: "slate",
  DISCARDED: "slate",
};
export function StateBadge({ state }: { state: RevisionState }) {
  return (
    <Badge size="xs" tone={STATE_TONE[state]} dot>
      {STATE_LABEL[state]}
    </Badge>
  );
}

/** What this screen offers; the server re-checks every permission on each request. */
function Gate({ title, children }: { title: string; children: (abilities: QuestionAbilities) => ReactNode }) {
  const { status, principal } = useIdentity();
  const access = useLostAccess();
  if (!integratedIdentity)
    return (
      <div className="space-y-6">
        <PageHeader title={title} />
        <Callout tone="info" title="Available with server sign-in">
          The question bank is stored by the StudyVerse API. This prototype build has no API connection.
        </Callout>
      </div>
    );
  if (status === "loading") return <Skeleton className="h-40 w-full" />;
  const abilities = questionAbilities(principal);
  if (access.lost || !abilities.read)
    return (
      <div className="space-y-6">
        <PageHeader title={title} />
        <Callout
          tone="warning"
          title={access.lost ? "Your access changed" : "You don't have access to the question bank"}
          action={
            access.lost ? (
              <Button type="button" variant="secondary" size="sm" onClick={() => void refreshIdentity().then(() => window.location.reload())}>
                Reload
              </Button>
            ) : undefined
          }
        >
          {access.lost
            ? "The server refused the last request. Your question permissions may have changed. Nothing more was changed."
            : "Ask the Owner to grant the question bank permissions you need."}
        </Callout>
      </div>
    );
  return <AccessContext.Provider value={access.report}>{children(abilities)}</AccessContext.Provider>;
}

// ----------------------------------------------------------------------------
// List
// ----------------------------------------------------------------------------

export function QuestionBankList() {
  return <Gate title="Question bank">{(abilities) => <ListBody abilities={abilities} />}</Gate>;
}

function ListBody({ abilities }: { abilities: QuestionAbilities }) {
  const [text, setText] = useState("");
  const [filters, setFilters] = useState<AdminFilters>({ limit: 20, offset: 0, order: "updated" });
  useEffect(() => {
    const t = setTimeout(() => setFilters((f) => (f.q === (text.trim() || undefined) ? f : { ...f, q: text.trim() || undefined, offset: 0 })), 300);
    return () => clearTimeout(t);
  }, [text]);
  const set = (change: Partial<AdminFilters>) => setFilters((f) => ({ ...f, ...change, offset: 0 }));
  const page = useLoad(JSON.stringify(filters), () => questionAdmin.list(filters));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Question bank"
        description="Authoring, review and publication of questions placed in the academic taxonomy."
        actions={
          abilities.write ? (
            <ButtonLink href="/admin/question-bank/new">
              <Plus /> New question
            </ButtonLink>
          ) : undefined
        }
      />
      <Card>
        <div className="grid gap-3 px-5 py-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Search">{(p) => <Input {...p} type="search" placeholder="Words in the question" maxLength={200} value={text} onChange={(e) => setText(e.target.value)} />}</Field>
          <RemotePicker
            label="Exam category"
            value={filters.categoryId ?? ""}
            onChange={(id) => set({ categoryId: id || undefined })}
            load={(params) => taxonomySelectors.categories(params)}
            name={(c) => c.name}
            none="All categories"
          />
          <Field label="Status">
            {(p) => (
              <Select {...p} value={filters.status ?? ""} onChange={(e) => set({ status: (e.target.value || undefined) as AdminStatus | undefined })}>
                <option value="">Not archived</option>
                {ADMIN_STATUSES.filter((s) => s !== "ALL").map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABEL[s]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Format">
            {(p) => (
              <Select {...p} value={filters.format?.[0] ?? ""} onChange={(e) => set({ format: e.target.value ? [e.target.value as Format] : undefined })}>
                <option value="">All formats</option>
                {FORMATS.map((f) => (
                  <option key={f} value={f}>
                    {FORMAT_LABEL[f]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Difficulty">
            {(p) => (
              <Select {...p} value={filters.difficulty?.[0] ?? ""} onChange={(e) => set({ difficulty: e.target.value ? [e.target.value as Difficulty] : undefined })}>
                <option value="">Any difficulty</option>
                {DIFFICULTIES.map((d) => (
                  <option key={d} value={d}>
                    {DIFFICULTY_LABEL[d]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Sort">
            {(p) => (
              <Select {...p} value={filters.order} onChange={(e) => set({ order: e.target.value as "updated" | "created" })}>
                <option value="updated">Recently changed</option>
                <option value="created">Recently created</option>
              </Select>
            )}
          </Field>
        </div>
      </Card>
      <LoadProblem problem={page.problem} onRetry={page.reload} what="Questions" />
      <Card>
        {!page.data ? (
          <div className="p-5">
            <Skeleton className="h-24 w-full" />
          </div>
        ) : page.data.items.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-slate-500">
            {filters.q || filters.categoryId || filters.status || filters.format || filters.difficulty ? "No questions match these filters. Remove a filter or use fewer words." : abilities.write ? "No questions yet. Choose New question to write the first one." : "No questions yet."}
          </p>
        ) : (
          <ul className={page.loading ? "divide-y divide-line opacity-60" : "divide-y divide-line"} aria-busy={page.loading}>
            {page.data.items.map((q) => (
              <li key={q.id}>
                <Link href={`/admin/question-bank/${q.id}`} className="flex flex-col gap-3 px-4 py-4 hover:bg-slate-50 sm:flex-row sm:items-start sm:px-5 dark:hover:bg-white/5">
                  <span className="min-w-0 flex-1 space-y-1">
                    <span className="line-clamp-3 block text-sm font-semibold text-fg wrap-anywhere" lang={q.head.language}>
                      {q.head.excerpt || "(no text)"}
                    </span>
                    <span className="block text-xs text-slate-500 wrap-anywhere">
                      {q.placement.category.name} · {placementText(q.placement)}
                    </span>
                    <QuestionBadges question={q.head} />
                  </span>
                  <span className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 sm:flex-col sm:items-end">
                    {q.isArchived ? (
                      <Badge size="xs" tone="slate">
                        Archived
                      </Badge>
                    ) : (
                      <StateBadge state={q.head.state} />
                    )}
                    {q.publishedNumber && q.head.state !== "PUBLISHED" && <span>v{q.publishedNumber} published</span>}
                    <span>Changed {formatInstant(q.updatedAt)}</span>
                  </span>
                  <ArrowRight className="mt-1 hidden size-4 shrink-0 text-slate-400 sm:block" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Pager page={page.data} onOffset={(offset) => setFilters((f) => ({ ...f, offset }))} />
    </div>
  );
}

// ----------------------------------------------------------------------------
// Create
// ----------------------------------------------------------------------------

export function QuestionCreatePage() {
  const router = useRouter();
  return (
    <Gate title="New question">
      {(abilities) =>
        !abilities.write ? (
          <Callout tone="warning" title="You can't create questions">
            Ask the Owner for the question writing permission.
          </Callout>
        ) : (
          <div className="space-y-6">
            <Link href="/admin/question-bank" className="text-sm font-semibold text-brand-700 dark:text-brand-300">
              ← Question bank
            </Link>
            <PageHeader title="New question" description="Saved as a draft. Submit it for review when it is complete." />
            <QuestionForm
              abilities={abilities}
              onSaved={(detail) => {
                toast({ title: "Draft created", tone: "success" });
                router.push(`/admin/question-bank/${detail.id}`);
              }}
              onCancel={() => router.push("/admin/question-bank")}
            />
          </div>
        )
      }
    </Gate>
  );
}

// ----------------------------------------------------------------------------
// Detail, workflow and history
// ----------------------------------------------------------------------------

export function QuestionDetailView({ itemId }: { itemId: string }) {
  return <Gate title="Question">{(abilities) => <DetailBody itemId={itemId} abilities={abilities} />}</Gate>;
}

type Dialog = { kind: "reject" | "archive" } | { kind: "selfReview" } | null;

function DetailBody({ itemId, abilities }: { itemId: string; abilities: QuestionAbilities }) {
  const router = useRouter();
  const loaded = useLoad(itemId, () => questionAdmin.get(itemId));
  const [detail, setDetail] = useState<QuestionDetail | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [secret, setSecret] = useState<Secret | null>(null);
  const [editing, setEditing] = useState<{ secret: Secret | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [reason, setReason] = useState("");

  const current = detail ?? loaded.data ?? null;
  const shownId = viewing ?? current?.head.id ?? null;
  // The head and published revisions come with the question; older ones load on demand.
  const known = current && shownId ? [current.head, current.current].find((r) => r?.id === shownId) : undefined;
  const older = useLoad(!known && shownId ? shownId : null, () => questionAdmin.revision(shownId ?? ""));
  const revision: Revision | null = known ?? older.data ?? null;

  async function run(work: () => Promise<QuestionDetail>, done: string) {
    if (busy) return false;
    setBusy(true);
    setProblem(null);
    try {
      const next = await work();
      setDetail(next);
      setViewing(null);
      toast({ title: done, tone: "success" });
      return true;
    } catch (err) {
      const found = problemOf(err);
      if (found.code === "self_review_unconfirmed") setDialog({ kind: "selfReview" });
      else setProblem(found);
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function reload() {
    setProblem(null);
    try {
      setDetail(await questionAdmin.get(itemId));
    } catch (err) {
      setProblem(problemOf(err));
    }
  }
  async function showKey(id: string) {
    try {
      setSecret(await questionAdmin.secret(id));
    } catch (err) {
      setProblem(problemOf(err));
    }
  }
  async function startEditing() {
    if (!current) return;
    let next = current;
    if (current.head.state === "PUBLISHED") {
      const ok = await run(() => questionAdmin.startRevision(current.id, current.edit), "New revision started");
      if (!ok) return;
      next = await questionAdmin.get(current.id);
      setDetail(next);
    }
    let stored: Secret | null = null;
    if (abilities.answers && next.head.hasSecret) {
      try {
        stored = await questionAdmin.secret(next.head.id);
      } catch (err) {
        return setProblem(problemOf(err));
      }
    }
    setEditing({ secret: stored });
  }

  if (loaded.problem && !current)
    return (
      <Callout tone="danger" title={loaded.problem.status === 404 ? "Question not found" : "Couldn't load the question"}>
        {loaded.problem.message}
      </Callout>
    );
  if (!current) return <Skeleton className="h-64 w-full" />;

  const head = current.head;
  const published = !!current.currentRevisionId;
  const pending = published && head.id !== current.currentRevisionId;
  const archived = current.isArchived;
  const recent = problem?.status === 401;

  if (editing)
    return (
      <div className="space-y-6">
        <PageHeader title={`Edit draft · revision ${head.number}`} description={`${current.category.name}. Published versions never change; this draft becomes a new version when published.`} />
        <QuestionForm
          abilities={abilities}
          revision={head}
          secret={editing.secret}
          itemCategoryId={current.category.id}
          onSaved={(next) => {
            setDetail(next);
            setEditing(null);
            toast({ title: "Draft saved", tone: "success" });
          }}
          onCancel={() => setEditing(null)}
        />
      </div>
    );

  const actions: ReactNode[] = [];
  if (!archived && head.state === "DRAFT" && abilities.write) {
    actions.push(
      <Button key="edit" variant="secondary" onClick={() => void startEditing()} disabled={busy}>
        Edit draft
      </Button>,
      <Button key="submit" onClick={() => void run(() => questionAdmin.submit(head.id, head.edit), "Submitted for review")} loading={busy}>
        Submit for review
      </Button>,
    );
    if (pending)
      actions.push(
        <Button key="discard" variant="ghost" onClick={() => void run(() => questionAdmin.discard(head.id, head.edit), "Draft discarded")} disabled={busy}>
          Discard change
        </Button>,
      );
  }
  if (head.state === "IN_REVIEW" && abilities.review)
    actions.push(
      <Button key="approve" onClick={() => void run(() => questionAdmin.approve(head.id, head.edit), "Approved")} loading={busy}>
        Approve
      </Button>,
      <Button key="reject" variant="secondary" onClick={() => setDialog({ kind: "reject" })} disabled={busy}>
        Return with comments
      </Button>,
    );
  if (head.state === "APPROVED") {
    if (abilities.publish && !archived)
      actions.push(
        <Button key="publish" onClick={() => void run(() => questionAdmin.publish(head.id, head.edit), "Published")} loading={busy}>
          Publish
        </Button>,
      );
    if (abilities.review)
      actions.push(
        <Button key="reject" variant="secondary" onClick={() => setDialog({ kind: "reject" })} disabled={busy}>
          Return to draft
        </Button>,
      );
  }
  if (!archived && head.state === "PUBLISHED" && abilities.write)
    actions.push(
      <Button key="revise" variant="secondary" onClick={() => void startEditing()} disabled={busy}>
        Edit (new revision)
      </Button>,
    );
  if (abilities.write)
    actions.push(
      <Button
        key="duplicate"
        variant="ghost"
        disabled={busy}
        onClick={() =>
          void questionAdmin.duplicate(shownId ?? head.id).then(
            (copy) => {
              toast({ title: "Duplicated as a new draft", tone: "success" });
              router.push(`/admin/question-bank/${copy.id}`);
            },
            (err: unknown) => setProblem(problemOf(err)),
          )
        }
      >
        <Copy /> Duplicate
      </Button>,
    );
  // Archiving and restoring are Owner-only (the server enforces this too).
  if (abilities.owner)
    actions.push(
      archived ? (
        <Button key="restore" variant="secondary" onClick={() => void run(() => questionAdmin.restore(current.id, current.edit), "Restored")} disabled={busy}>
          Restore
        </Button>
      ) : (
        <Button key="archive" variant="danger" onClick={() => setDialog({ kind: "archive" })} disabled={busy}>
          Archive
        </Button>
      ),
    );

  return (
    <div className="space-y-6">
      <Link href="/admin/question-bank" className="text-sm font-semibold text-brand-700 dark:text-brand-300">
        ← Question bank
      </Link>
      <PageHeader
        title={`${current.category.name} question`}
        description={`${placementText(head.placement)} · ${head.placement.syllabus.name} ${head.placement.syllabus.academicYear}, edition ${head.placement.syllabus.edition}`}
        eyebrow={archived ? <Badge tone="slate">Archived</Badge> : <StateBadge state={head.state} />}
        actions={<div className="flex flex-wrap gap-2">{actions}</div>}
      />
      {recent ? (
        <Callout
          tone="warning"
          title="Confirm your sign-in"
          action={
            <ButtonLink size="sm" variant="secondary" href={`/admin/login?next=${encodeURIComponent(`/admin/question-bank/${current.id}`)}`}>
              Sign in again
            </ButtonLink>
          }
        >
          Publishing needs a sign-in within the last 10 minutes; archiving and restoring, an Owner sign-in within the last 10 minutes. Nothing was changed.
        </Callout>
      ) : (
        problem && (
          <Callout
            tone={problem.code === "edit_conflict" ? "warning" : "danger"}
            title={problem.code === "incomplete" ? "Not ready for review" : problem.code === "edit_conflict" ? "Changed elsewhere. Nothing was saved." : undefined}
            action={
              problem.code === "edit_conflict" ? (
                <Button size="sm" variant="secondary" onClick={() => void reload()}>
                  Reload
                </Button>
              ) : undefined
            }
          >
            {problem.message}
            {problem.errors && (
              <ul className="mt-2 list-disc pl-5">
                {problem.errors.map((e, i) => (
                  <li key={i}>{e.messages.join("; ")}</li>
                ))}
              </ul>
            )}
          </Callout>
        )
      )}
      {pending && (
        <Callout tone="info" title="A change is in progress">
          Institutions see the published version {current.current ? `(revision ${current.current.number})` : ""} until this revision is published.
        </Callout>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <Card>
          <CardHeader
            title={revision ? `Revision ${revision.number}` : "Revision"}
            description={revision ? `${STATE_LABEL[revision.state]} · by ${revision.author.displayName}${revision.publishedAt ? ` · published ${formatInstant(revision.publishedAt)}` : ""}` : undefined}
            action={
              abilities.answers && revision?.hasSecret ? (
                secret?.revisionId === revision.id ? (
                  <Button size="sm" variant="ghost" onClick={() => setSecret(null)}>
                    Hide answer key
                  </Button>
                ) : (
                  <Button size="sm" variant="secondary" onClick={() => void showKey(revision.id)} title="Viewing the answer key is recorded in the audit log.">
                    <Eye /> Show answer key
                  </Button>
                )
              ) : undefined
            }
          />
          <div className="px-5 py-4">
            {!revision ? (
              <Skeleton className="h-40 w-full" />
            ) : (
              <QuestionPreview
                question={revision}
                imageSrc={questionAdmin.imageUrl}
                answer={secret?.revisionId === revision.id ? secret.answer : undefined}
                solution={secret?.revisionId === revision.id ? secret.solution : undefined}
                marks={revision}
                pyq={revision.sources.filter((s) => s.kind === "PYQ")}
              />
            )}
            {revision && !revision.hasSecret && <p className="mt-4 text-xs text-slate-500">No answer key or solution stored yet.</p>}
          </div>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Versions" description="Published revisions are kept for papers that used them." />
            <ul className="divide-y divide-line">
              {current.revisions.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => setViewing(r.id)}
                    aria-current={r.id === shownId ? "true" : undefined}
                    className={`flex w-full items-center gap-2 px-5 py-2.5 text-left text-sm ${r.id === shownId ? "bg-brand-50 dark:bg-brand-500/10" : "hover:bg-slate-50 dark:hover:bg-white/5"}`}
                  >
                    <History className="size-4 text-slate-400" />
                    <span className="flex-1 font-semibold text-fg">Revision {r.number}</span>
                    <StateBadge state={r.state} />
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          <Card>
            <CardHeader title="History" />
            <ol className="space-y-3 px-5 py-4 text-sm">
              {current.events.map((e) => (
                <li key={e.id}>
                  <p className="font-semibold text-fg">
                    {e.action.charAt(0) + e.action.slice(1).toLowerCase().replace(/_/g, " ")}
                    {e.revisionNumber ? ` · revision ${e.revisionNumber}` : ""}
                  </p>
                  <p className="text-xs text-slate-500">
                    {e.actor.displayName} · {formatInstant(e.createdAt)}
                  </p>
                  {e.reason && <p className="mt-1 rounded bg-slate-50 px-2 py-1 text-xs dark:bg-white/5">{e.reason}</p>}
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>

      <Modal
        open={dialog?.kind === "reject" || dialog?.kind === "archive"}
        onClose={() => !busy && setDialog(null)}
        title={dialog?.kind === "archive" ? "Archive question" : "Return to the author"}
        description={
          dialog?.kind === "archive"
            ? "Institutions stop seeing it and it won't be selected for new papers. Its history is kept and it can be restored."
            : "The revision goes back to draft. Explain what needs to change."
        }
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const work =
              dialog?.kind === "archive"
                ? () => questionAdmin.archive(current.id, current.edit, reason.trim() || undefined)
                : () => questionAdmin.reject(head.id, head.edit, reason.trim());
            void run(work, dialog?.kind === "archive" ? "Archived" : "Returned to draft").then((ok) => {
              // On failure too: the refusal is shown on the page behind the dialog.
              setDialog(null);
              if (ok) setReason("");
            });
          }}
        >
          <Field label="Reason" required={dialog?.kind === "reject"}>
            {(p) => <Textarea {...p} rows={3} maxLength={500} required={dialog?.kind === "reject"} value={reason} onChange={(e) => setReason(e.target.value)} />}
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setDialog(null)} disabled={busy}>
              Back
            </Button>
            <Button type="submit" variant={dialog?.kind === "archive" ? "danger" : "primary"} loading={busy}>
              {dialog?.kind === "archive" ? "Archive" : "Return to draft"}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={dialog?.kind === "selfReview"}
        onClose={() => !busy && setDialog(null)}
        title="Approve your own work?"
        description="You wrote or edited this revision. As the Owner you may approve it yourself; this is recorded in its history."
      >
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={() => setDialog(null)} disabled={busy}>
            Back
          </Button>
          <Button
            type="button"
            loading={busy}
            onClick={() => void run(() => questionAdmin.approve(head.id, head.edit, true), "Approved").then((ok) => ok && setDialog(null))}
          >
            I reviewed it: approve
          </Button>
        </div>
      </Modal>
    </div>
  );
}
