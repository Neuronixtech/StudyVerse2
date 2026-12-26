"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ArrowRight, Building2, Mail, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Callout, Card, CardHeader, PageHeader, Skeleton } from "@/components/ui/feedback";
import { Field, Input, Select } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { toast } from "@/components/ui/toast";
import { IdentityError, integratedIdentity, useIdentity } from "@/lib/identity-client";
import {
  formatInstant,
  formatLocalDate,
  institutionAdmin,
  subscriptionSummary,
  subscriptionTone,
  todayInIndia,
  type InstitutionDetail,
  type InstitutionSummary,
  type PeriodState,
} from "@/lib/institution-client";
import { BrandingCard } from "./branding-card";
import { taxonomyApi, type Category } from "@/lib/taxonomy-client";

const messageOf = (error: unknown) => (error instanceof Error ? error.message : "The request failed. Try again.");

/** The Owner manages institutions; the server re-checks this on every request. */
function OwnerOnly({ title, children }: { title: string; children: React.ReactNode }) {
  const { status, principal } = useIdentity();
  if (!integratedIdentity)
    return (
      <div className="space-y-6">
        <PageHeader title={title} />
        <Callout tone="info" title="Available with server sign-in">
          Institutions are stored by the StudyVerse API. This prototype build has no API connection.
        </Callout>
      </div>
    );
  if (status === "loading") return <Skeleton className="h-40 w-full" />;
  if (!principal?.administrative || !principal.roles.includes("OWNER"))
    return (
      <div className="space-y-6">
        <PageHeader title={title} />
        <Callout tone="warning" title="Owner only">
          Only the platform Owner manages institutions.
        </Callout>
      </div>
    );
  return <>{children}</>;
}

const statusBadge = (status: InstitutionSummary["status"]) =>
  status === "ACTIVE" ? <Badge tone="green" dot>Active</Badge> : <Badge tone="red" dot>Suspended</Badge>;

// ----------------------------------------------------------------------------
// List and create
// ----------------------------------------------------------------------------

export function InstitutionList() {
  return (
    <OwnerOnly title="Institutions">
      <InstitutionListBody />
    </OwnerOnly>
  );
}

function InstitutionListBody() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<"all" | "active" | "suspended">("all");
  const [page, setPage] = useState<{ items: InstitutionSummary[]; total: number } | null>(null);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [createError, setCreateError] = useState("");

  const load = useCallback(() => {
    setError("");
    institutionAdmin
      .list({ q: q.trim() || undefined, status })
      .then(setPage)
      .catch((e: unknown) => setError(messageOf(e)));
  }, [q, status]);
  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setCreateError("");
    try {
      const created = await institutionAdmin.create(String(data.get("name") ?? ""), String(data.get("email") ?? ""));
      toast({ title: "Institution created", description: "Send the invitation from its page when you're ready." });
      // Close the modal first: the router keeps this page alive (hidden) after navigating, and an
      // open modal dialog would stay in the top layer and block the next page.
      setCreating(false);
      router.push(`/admin/institutions/${created.id}`);
    } catch (e) {
      setCreateError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Institutions"
        description="Institution accounts, their subscription periods and licensed exam categories."
        actions={
          <Button onClick={() => setCreating(true)}>
            <Plus /> New institution
          </Button>
        }
      />
      <div className="flex flex-wrap gap-3">
        <Input aria-label="Search institutions" placeholder="Search by name or email" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-sm" />
        <Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="w-44">
          <option value="all">All statuses</option>
          <option value="active">Active</option>
          <option value="suspended">Suspended</option>
        </Select>
      </div>
      {error && <Callout tone="danger">{error}</Callout>}
      <Card>
        {!page ? (
          <div className="p-5">
            <Skeleton className="h-24 w-full" />
          </div>
        ) : page.items.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-slate-500">{q || status !== "all" ? "No institutions match." : "No institutions yet."}</p>
        ) : (
          <ul className="divide-y divide-line">
            {page.items.map((i) => (
              <li key={i.id}>
                <Link href={`/admin/institutions/${i.id}`} className="flex flex-wrap items-center gap-3 px-5 py-4 hover:bg-slate-50 dark:hover:bg-white/5">
                  <Building2 className="size-5 shrink-0 text-brand-600" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-fg">{i.name}</span>
                    <span className="block truncate text-xs text-slate-500">{i.contactEmail}</span>
                  </span>
                  {statusBadge(i.status)}
                  <Badge tone={subscriptionTone(i.subscription.state)}>{subscriptionSummary(i.subscription)}</Badge>
                  <span className="text-xs text-slate-500">
                    {i.categoryCount} {i.categoryCount === 1 ? "category" : "categories"} · {i.hasAccount ? "Account set up" : "No account yet"}
                  </span>
                  <ArrowRight className="size-4 text-slate-400" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {page && page.total > page.items.length && (
        <p className="text-sm text-slate-500">
          Showing {page.items.length} of {page.total}. Search to narrow the list.
        </p>
      )}

      <Modal open={creating} onClose={() => !busy && setCreating(false)} title="New institution" description="One account per institution. The contact email becomes its sign-in email.">
        <form onSubmit={create} className="space-y-4">
          {createError && <Callout tone="danger">{createError}</Callout>}
          <Field label="Institution name" required>
            {(p) => <Input {...p} name="name" required minLength={2} maxLength={200} autoComplete="organization" />}
          </Field>
          <Field label="Contact email" required hint="Must not already belong to a learner, staff member or another institution.">
            {(p) => <Input {...p} name="email" type="email" required maxLength={320} autoComplete="off" />}
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setCreating(false)} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Create institution
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

// ----------------------------------------------------------------------------
// Detail
// ----------------------------------------------------------------------------

const periodTone: Record<PeriodState, "green" | "sky" | "slate" | "red"> = {
  active: "green",
  scheduled: "sky",
  ended: "slate",
  cancelled: "red",
};

export function InstitutionDetailView({ institutionId }: { institutionId: string }) {
  return (
    <OwnerOnly title="Institution">
      <DetailBody institutionId={institutionId} />
    </OwnerOnly>
  );
}

type Reasoned = { kind: "suspend" | "reactivate" } | { kind: "cancel"; periodId: string; label: string };

function DetailBody({ institutionId }: { institutionId: string }) {
  const [detail, setDetail] = useState<InstitutionDetail | null>(null);
  const [loadError, setLoadError] = useState<IdentityError | Error | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [reasoned, setReasoned] = useState<Reasoned | null>(null);

  const reload = useCallback(() => {
    institutionAdmin
      .get(institutionId)
      .then((d) => {
        setDetail(d);
        setLoadError(null);
      })
      .catch((e: Error) => setLoadError(e));
  }, [institutionId]);
  useEffect(reload, [reload]);

  /** Runs one change; the server's answer replaces what is shown. */
  async function run(work: () => Promise<InstitutionDetail>, done: string) {
    if (busy) return false;
    setBusy(true);
    setProblem("");
    try {
      setDetail(await work());
      toast({ title: done });
      return true;
    } catch (e) {
      setProblem(messageOf(e));
      if (e instanceof IdentityError && e.status === 409) reload();
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (loadError)
    return (
      <Callout tone="danger" title={loadError instanceof IdentityError && loadError.status === 404 ? "Institution not found" : "Couldn't load the institution"}>
        {loadError.message}
      </Callout>
    );
  if (!detail) return <Skeleton className="h-64 w-full" />;

  const suspended = detail.status === "SUSPENDED";
  const invitation = detail.invitation;
  return (
    <div className="space-y-6">
      <Link href="/admin/institutions" className="text-sm font-semibold text-brand-700 dark:text-brand-300">
        ← All institutions
      </Link>
      <PageHeader
        title={detail.name}
        description={detail.contactEmail}
        eyebrow={statusBadge(detail.status)}
        actions={
          suspended ? (
            <Button variant="secondary" onClick={() => setReasoned({ kind: "reactivate" })} disabled={busy}>
              Reactivate
            </Button>
          ) : (
            <Button variant="danger" onClick={() => setReasoned({ kind: "suspend" })} disabled={busy}>
              Suspend
            </Button>
          )
        }
      />
      {problem && <Callout tone="danger">{problem}</Callout>}
      {suspended && (
        <Callout tone="warning" title="Suspended">
          {detail.suspensionReason ?? "No reason recorded."} Sign-in is blocked and existing sessions were ended. Records are kept.
        </Callout>
      )}

      <Card>
        <CardHeader title="Account" description="The institution sets its own password from a single-use emailed link." />
        <div className="space-y-3 px-5 py-4 text-sm">
          {detail.account ? (
            <p>
              <Badge tone={detail.account.status === "ACTIVE" ? "green" : "red"}>Account {detail.account.status.toLowerCase()}</Badge>{" "}
              <span className="text-slate-500">
                Set up {formatInstant(detail.account.createdAt)}
                {detail.account.lastLoginAt ? ` · last sign-in ${formatInstant(detail.account.lastLoginAt)}` : " · not signed in yet"}
              </span>
            </p>
          ) : (
            <>
              <p className="text-slate-500">
                {invitation
                  ? invitation.status === "PENDING"
                    ? `Invitation sent ${formatInstant(invitation.createdAt)}; the link expires ${formatInstant(invitation.expiresAt)}.`
                    : invitation.status === "EXPIRED"
                      ? `The last invitation expired ${formatInstant(invitation.expiresAt)}.`
                      : "The last invitation was withdrawn."
                  : "No invitation sent yet."}
              </p>
              {!suspended && (
                <Button size="sm" onClick={() => void run(() => institutionAdmin.invite(detail.id), "Invitation sent")} loading={busy}>
                  <Mail /> {invitation ? "Send a new invitation" : "Send invitation"}
                </Button>
              )}
            </>
          )}
        </div>
      </Card>

      <BrandingCard
        value={detail}
        logoUrl={(logoId) => institutionAdmin.logoUrl(detail.id, logoId)}
        onUpload={async (logo, onProgress) => setDetail(await institutionAdmin.uploadLogo(detail.id, logo, onProgress))}
        onRemove={async (edit) => setDetail(await institutionAdmin.removeLogo(detail.id, edit))}
        onRename={async (name, edit) => setDetail(await institutionAdmin.rename(detail.id, name, edit))}
        onReload={reload}
      />
      <PeriodsCard detail={detail} busy={busy} run={run} onCancel={(periodId, label) => setReasoned({ kind: "cancel", periodId, label })} />
      {/* Keyed by the licences: a saved change starts the selection from the server's answer. */}
      <CategoriesCard key={detail.categories.map((c) => c.id).sort().join()} detail={detail} busy={busy} run={run} />

      <ReasonDialog
        key={reasoned ? JSON.stringify(reasoned) : "closed"}
        reasoned={reasoned}
        busy={busy}
        onClose={() => setReasoned(null)}
        onSubmit={async (reason) => {
          if (!reasoned) return;
          const ok = await run(
            () =>
              reasoned.kind === "cancel"
                ? institutionAdmin.cancelPeriod(detail.id, reasoned.periodId, reason)
                : reasoned.kind === "suspend"
                  ? institutionAdmin.suspend(detail.id, reason)
                  : institutionAdmin.reactivate(detail.id, reason),
            reasoned.kind === "cancel" ? "Period cancelled" : reasoned.kind === "suspend" ? "Institution suspended" : "Institution reactivated",
          );
          if (ok) setReasoned(null);
        }}
      />
    </div>
  );
}

type Run = (work: () => Promise<InstitutionDetail>, done: string) => Promise<boolean>;

function PeriodsCard({ detail, busy, run, onCancel }: { detail: InstitutionDetail; busy: boolean; run: Run; onCancel: (id: string, label: string) => void }) {
  const [start, setStart] = useState(() => todayInIndia());
  const [end, setEnd] = useState("");
  const [note, setNote] = useState("");
  async function add(event: FormEvent) {
    event.preventDefault();
    const ok = await run(() => institutionAdmin.addPeriod(detail.id, { startDate: start, endDate: end, note: note.trim() || undefined }), "Period added");
    if (ok) {
      setEnd("");
      setNote("");
    }
  }
  return (
    <Card>
      <CardHeader
        title="Subscription periods"
        description="Dates are India time. A period covers its first and last day in full."
        action={<Badge tone={subscriptionTone(detail.subscription.state)} dot>{subscriptionSummary(detail.subscription)}</Badge>}
      />
      {detail.periods.length === 0 ? (
        <p className="px-5 py-4 text-sm text-slate-500">No periods recorded.</p>
      ) : (
        <ul className="divide-y divide-line">
          {detail.periods.map((p) => {
            const label = `${formatLocalDate(p.startDate)} – ${formatLocalDate(p.endDate)}`;
            return (
              <li key={p.id} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
                <span className="font-semibold text-fg">{label}</span>
                <Badge tone={periodTone[p.state]}>{p.state}</Badge>
                <span className="min-w-0 flex-1 truncate text-slate-500">
                  {p.state === "cancelled" ? `Cancelled: ${p.cancellationReason ?? ""}` : (p.note ?? "")}
                </span>
                {(p.state === "active" || p.state === "scheduled") && (
                  <Button size="xs" variant="ghost" onClick={() => onCancel(p.id, label)} disabled={busy}>
                    Cancel period
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <form onSubmit={add} className="grid gap-3 border-t border-line px-5 py-4 sm:grid-cols-[repeat(2,minmax(0,1fr))_minmax(0,2fr)_auto] sm:items-end">
        <Field label="First day" required>
          {(p) => <Input {...p} type="date" required value={start} onChange={(e) => setStart(e.target.value)} />}
        </Field>
        <Field label="Last day" required>
          {(p) => <Input {...p} type="date" required min={start} value={end} onChange={(e) => setEnd(e.target.value)} />}
        </Field>
        <Field label="Note (invoice, agreement)">
          {(p) => <Input {...p} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />}
        </Field>
        <Button type="submit" loading={busy}>
          Add period
        </Button>
      </form>
    </Card>
  );
}

function CategoriesCard({ detail, busy, run }: { detail: InstitutionDetail; busy: boolean; run: Run }) {
  const [catalogue, setCatalogue] = useState<Category[] | null>(null);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<Set<string>>(() => new Set(detail.categories.map((c) => c.id)));
  const assigned = detail.categories.map((c) => c.id).sort().join(",");
  useEffect(() => {
    taxonomyApi
      .list<Category>("categories", { status: "active", limit: 100 })
      .then((page) => setCatalogue(page.items))
      .catch((e: unknown) => setError(messageOf(e)));
  }, []);
  const changed = [...selected].sort().join(",") !== assigned;
  const toggle = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  // Categories already assigned but archived since stay listed so the Owner can remove them.
  const options = [
    ...(catalogue ?? []).map((c) => ({ id: c.id, name: c.name, archived: false })),
    ...detail.categories.filter((g) => !catalogue?.some((c) => c.id === g.id)).map((g) => ({ id: g.id, name: g.name, archived: !g.isActive })),
  ];
  return (
    <Card>
      <CardHeader title="Licensed exam categories" description="Content is limited to these categories while a period is active. No categories means no content." />
      <div className="space-y-4 px-5 py-4">
        {error && <Callout tone="danger">{error}</Callout>}
        {!catalogue && !error ? (
          <Skeleton className="h-16 w-full" />
        ) : options.length === 0 ? (
          <p className="text-sm text-slate-500">No active exam categories exist yet. Add them under Academic taxonomy.</p>
        ) : (
          <fieldset className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            <legend className="sr-only">Exam categories</legend>
            {options.map((c) => (
              <label key={c.id} className="flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm">
                <input type="checkbox" checked={selected.has(c.id)} onChange={() => toggle(c.id)} disabled={busy || (c.archived && !selected.has(c.id))} />
                <span className="font-semibold text-fg">{c.name}</span>
                {c.archived && <Badge tone="amber" size="xs">archived</Badge>}
              </label>
            ))}
          </fieldset>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={() => void run(() => institutionAdmin.replaceCategories(detail.id, [...selected], detail.edit), "Categories saved")} disabled={!changed} loading={busy}>
            Save categories
          </Button>
          {changed && (
            <Button variant="ghost" onClick={() => setSelected(new Set(assigned ? assigned.split(",") : []))} disabled={busy}>
              Discard changes
            </Button>
          )}
        </div>
        {detail.categoryHistory.length > 0 && (
          <details className="text-sm text-slate-500">
            <summary className="cursor-pointer font-semibold">Previously licensed ({detail.categoryHistory.length})</summary>
            <ul className="mt-2 space-y-1">
              {detail.categoryHistory.map((g) => (
                <li key={g.grantId}>
                  {g.name}: {formatInstant(g.grantedAt)} – {g.revokedAt ? formatInstant(g.revokedAt) : ""}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </Card>
  );
}

function ReasonDialog({
  reasoned,
  busy,
  onClose,
  onSubmit,
}: {
  reasoned: Reasoned | null;
  busy: boolean;
  onClose: () => void;
  onSubmit: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  const copy =
    reasoned?.kind === "suspend"
      ? { title: "Suspend institution", body: "Sign-in is blocked and every session ends immediately. Records are kept.", action: "Suspend" }
      : reasoned?.kind === "reactivate"
        ? { title: "Reactivate institution", body: "The institution can sign in again. Its subscription and categories are unchanged.", action: "Reactivate" }
        : { title: "Cancel period", body: `Cancel ${reasoned?.kind === "cancel" ? reasoned.label : ""}. Access during these days stops at once; the record is kept.`, action: "Cancel period" };
  return (
    <Modal open={!!reasoned} onClose={() => !busy && onClose()} title={copy.title} description={copy.body}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void onSubmit(reason.trim());
        }}
        className="space-y-4"
      >
        <Field label="Reason" required>
          {(p) => <Input {...p} required minLength={3} maxLength={reasoned?.kind === "cancel" ? 500 : 160} value={reason} onChange={(e) => setReason(e.target.value)} />}
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
            Back
          </Button>
          <Button type="submit" variant={reasoned?.kind === "reactivate" ? "primary" : "danger"} loading={busy}>
            {copy.action}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
