"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { History } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Callout, Card, CardHeader, PageHeader, Skeleton } from "@/components/ui/feedback";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { ConfirmDialog, Modal } from "@/components/ui/modal";
import { toast } from "@/components/ui/toast";
import { RemotePicker } from "@/features/taxonomy/remote-picker";
import { useLoad } from "@/features/taxonomy/taxonomy-shared";
import { listed } from "@/features/papers/paper-model";
import { formatInstant } from "@/lib/institution-client";
import { problemOf, taxonomySelectors, type Problem } from "@/lib/taxonomy-client";
import { cn } from "@/lib/utils";
import { BlueprintGate, VersionBadge } from "./blueprint-admin";
import { BlueprintForm, ChangeProblem } from "./blueprint-form";
import {
  blueprintAdmin,
  editionText,
  type BlueprintAbilities,
  type BlueprintDetail,
  type BlueprintEvent,
  type VersionDetail,
} from "./blueprint-model";
import { BlueprintOutline } from "./blueprint-outline";

export function BlueprintPage({ blueprintId }: { blueprintId: string }) {
  const [visit, setVisit] = useState(0);
  // The router keeps the page mounted after leaving it. Changes left behind do not come back.
  useEffect(() => () => setVisit((v) => v + 1), []);
  return <BlueprintGate>{(abilities) => <Body key={visit} blueprintId={blueprintId} abilities={abilities} />}</BlueprintGate>;
}

const EVENTS: Record<string, string> = {
  create: "Created",
  rename: "Renamed",
  archive: "Archived",
  restore: "Restored",
  edit: "Draft saved",
  start_version: "New version started",
  discard_draft: "Draft discarded",
  publish: "Published",
  withdraw: "Withdrawn",
};
const eventText = (e: BlueprintEvent) => {
  const name = e.action.replace(/^blueprint\./, "");
  return (EVENTS[name] ?? name) + (e.number ? ` · version ${e.number}` : "");
};

type Dialog = "rename" | "archive" | "version" | "withdraw" | null;
function Body({ blueprintId, abilities }: { blueprintId: string; abilities: BlueprintAbilities }) {
  const router = useRouter();
  const blueprint = useLoad(blueprintId, () => blueprintAdmin.get(blueprintId));
  const history = useLoad(blueprintId, () => blueprintAdmin.history(blueprintId));
  const [viewing, setViewing] = useState<string | null>(null);
  /** The server's answer to the last change, newer than what was loaded. */
  const [latest, setLatest] = useState<VersionDetail | null>(null);
  const [opening, setOpening] = useState(0);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [unsaved, setUnsaved] = useState(false);

  const b = blueprint.data;
  const draft = b?.versions.find((v) => v.state === "DRAFT");
  const published = b?.versions.find((v) => v.state === "PUBLISHED");
  const shownId = viewing ?? (draft ?? published ?? b?.versions[0])?.id ?? null;
  const loaded = useLoad(shownId && latest?.id !== shownId ? `${shownId}:${opening}` : null, () => blueprintAdmin.version(shownId!));
  const version = latest?.id === shownId ? latest : loaded.data;

  const refresh = () => [blueprint, history].forEach((l) => l.reload());
  function show(next: VersionDetail) {
    setLatest(next);
    setViewing(next.id);
    refresh();
  }
  function reload() {
    setLatest(null);
    setViewing(null);
    setProblem(null);
    setOpening((n) => n + 1);
    refresh();
  }
  /** On failure too the dialog closes: the reason is shown on the page behind it. */
  async function run(work: () => Promise<VersionDetail | BlueprintDetail>, done: string, reopen = false) {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const next = await work();
      if ("blueprint" in next) show(next);
      else refresh();
      // Archiving and restoring decide whether the version is offered; a new name leaves the form alone.
      if (reopen) {
        setLatest(null);
        setOpening((n) => n + 1);
      }
      toast({ title: done, tone: "success" });
    } catch (e) {
      setProblem(problemOf(e));
    } finally {
      setBusy(false);
      setDialog(null);
    }
  }

  if (!b)
    return blueprint.problem ? (
      <Callout tone="danger" title={blueprint.problem.status === 404 ? "Blueprint not found" : "The blueprint could not be loaded"}>
        {blueprint.problem.message}{" "}
        <Link href="/admin/blueprints" className="font-semibold underline">
          All blueprints
        </Link>
      </Callout>
    ) : (
      <Skeleton className="h-64 w-full" />
    );
  const editing = version?.state === "DRAFT" && b.isActive;
  return (
    <div className="space-y-6">
      <Link href="/admin/blueprints" className="text-sm font-semibold text-brand-700 dark:text-brand-300">
        ← Exam blueprints
      </Link>
      <PageHeader
        title={<span className="wrap-anywhere">{b.name}</span>}
        description={`${b.category.name}${b.category.isActive ? "" : " (archived category)"}`}
        eyebrow={!b.isActive && <Badge>Archived</Badge>}
        actions={
          abilities.write && (
            <>
              {b.isActive && !draft && (
                <Button disabled={busy} onClick={() => setDialog("version")}>
                  New version
                </Button>
              )}
              {b.isActive && (
                <Button variant="secondary" disabled={busy} onClick={() => setDialog("rename")}>
                  Rename
                </Button>
              )}
              {b.isActive ? (
                <Button variant="ghost" disabled={busy || unsaved} title={unsaved ? "Save or discard the draft first" : undefined} onClick={() => setDialog("archive")}>
                  Archive
                </Button>
              ) : (
                <Button variant="secondary" loading={busy} onClick={() => void run(() => blueprintAdmin.setActive(b.id, true, b.edit), "Restored", true)}>
                  Restore
                </Button>
              )}
            </>
          )
        }
      />
      {problem && (
        <div role="alert">
          <ChangeProblem problem={problem} blueprintId={b.id} onReload={reload} />
        </div>
      )}
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-5">
          {loaded.problem && !version ? (
            <Callout
              tone="danger"
              title="This version could not be loaded"
              action={
                <Button size="sm" variant="secondary" onClick={reload}>
                  Try again
                </Button>
              }
            >
              {loaded.problem.message}
            </Callout>
          ) : !version ? (
            <Skeleton className="h-64 w-full" />
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="flex flex-wrap items-center gap-2 text-xl font-bold">
                    Version {version.number} <VersionBadge state={version.state} />
                  </h2>
                  <p className="text-sm wrap-anywhere">{editionText(version.edition)}</p>
                </div>
                {version.state === "PUBLISHED" && abilities.publish && (
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => setDialog("withdraw")}>
                    Withdraw
                  </Button>
                )}
              </div>
              {editing ? (
                <BlueprintForm
                  key={`${version.id}:${opening}`}
                  version={version}
                  published={published?.number}
                  abilities={abilities}
                  onChanged={(next) => {
                    if (next.state === "PUBLISHED") toast({ title: `Version ${next.number} published`, tone: "success" });
                    show(next);
                  }}
                  onReload={reload}
                  onDiscarded={(removed) => {
                    toast({ title: "Draft discarded", tone: "success" });
                    if (removed) router.replace("/admin/blueprints");
                    else reload();
                  }}
                  onDirty={setUnsaved}
                >
                  <VersionContent version={version} />
                </BlueprintForm>
              ) : (
                <>
                  <VersionNote version={version} active={b.isActive} />
                  <VersionContent version={version} />
                </>
              )}
            </>
          )}
        </div>
        <div className="min-w-0 space-y-6">
          <Card>
            <CardHeader title="Versions" description="Published versions are kept for the papers made from them." />
            <ul className="divide-y divide-line">
              {b.versions.map((v) => (
                <li key={v.id}>
                  <button
                    type="button"
                    data-leaves={v.id === shownId ? undefined : ""}
                    onClick={() => setViewing(v.id)}
                    aria-current={v.id === shownId ? "true" : undefined}
                    className={cn(
                      "flex w-full items-center gap-2 px-5 py-2.5 text-left text-sm",
                      v.id === shownId ? "bg-brand-50 dark:bg-brand-500/10" : "hover:bg-slate-50 dark:hover:bg-white/5",
                    )}
                  >
                    <History className="size-4 shrink-0 text-slate-400" aria-hidden />
                    <span className="flex-1 font-semibold text-fg">Version {v.number}</span>
                    <VersionBadge state={v.state} />
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          <Card>
            <CardHeader title="History" />
            {history.problem ? (
              <p className="px-5 py-4 text-sm">The history could not be loaded.</p>
            ) : (
              <ol className="max-h-[28rem] space-y-3 overflow-y-auto px-5 py-4 text-sm">
                {history.data?.items.map((e, i) => (
                  <li key={i}>
                    <p className="font-semibold text-fg">{eventText(e)}</p>
                    <p className="text-xs text-slate-500">
                      {e.actor?.displayName ?? "System"} · {formatInstant(e.createdAt)}
                    </p>
                    {e.reason && <p className="mt-1 rounded bg-slate-50 px-2 py-1 text-xs wrap-anywhere dark:bg-white/5">{e.reason}</p>}
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>
      </div>

      {dialog === "rename" && (
        <TextDialog
          title="Rename blueprint"
          description="Papers and versions keep belonging to it; institutions see the new name."
          label="Name"
          maxLength={160}
          initial={b.name}
          confirm="Rename"
          busy={busy}
          onClose={() => setDialog(null)}
          onConfirm={(name) => void run(() => blueprintAdmin.rename(b.id, name, b.edit), "Renamed")}
        />
      )}
      {dialog === "withdraw" && version && (
        <TextDialog
          title={`Withdraw version ${version.number}?`}
          description="Institutions can no longer start papers from it. Papers already made keep working. A withdrawn version cannot be published again; start a new version from it instead."
          label="Reason"
          maxLength={1000}
          long
          confirm="Withdraw"
          danger
          busy={busy}
          onClose={() => setDialog(null)}
          onConfirm={(reason) => void run(() => blueprintAdmin.withdraw(version.id, reason, version.edit), "Withdrawn")}
        />
      )}
      <ConfirmDialog
        open={dialog === "archive"}
        tone="danger"
        title={`Archive “${b.name}”?`}
        description="Institutions stop seeing it. Its versions and the papers made from them are kept, and it can be restored."
        confirmLabel="Archive"
        onClose={() => setDialog(null)}
        onConfirm={() => void run(() => blueprintAdmin.setActive(b.id, false, b.edit), "Archived", true)}
      />
      {dialog === "version" && shownId && (
        <VersionDialog
          blueprint={b}
          from={shownId}
          busy={busy}
          onClose={() => setDialog(null)}
          onConfirm={(body) => void run(() => blueprintAdmin.startVersion(b.id, { ...body, expectedEdit: b.edit }), "New draft started")}
        />
      )}
    </div>
  );
}

function VersionContent({ version }: { version: VersionDetail }) {
  return (
    <>
      {version.unresolved.length > 0 && (
        <Callout tone="warning" title="Some choices of the copied version are not in this syllabus edition">
          Someone who may edit blueprints has to decide on them before this draft can be published: {listed(version.unresolved.map((u) => `${u.kind.toLowerCase()} “${u.name}”`))}.
        </Callout>
      )}
      {version.description.trim() && <p className="text-sm whitespace-pre-line wrap-anywhere">{version.description}</p>}
      <Card>
        <CardHeader title="Source and verification" description="Never shown to institutions." />
        <p className="px-5 py-4 text-sm whitespace-pre-line wrap-anywhere">{version.source.trim() || "Not recorded."}</p>
      </Card>
      <BlueprintOutline outline={version} />
    </>
  );
}

/** Who decided what about a version, and whether institutions can use it now. */
function VersionNote({ version: v, active }: { version: VersionDetail; active: boolean }) {
  if (v.state === "DRAFT") return <Callout tone="info">Restore the blueprint to continue with this draft.</Callout>;
  const publication = `Published by ${v.publishedBy?.displayName ?? "an administrator"} on ${formatInstant(v.publishedAt!)}, last edited by ${v.editedBy.displayName}.`;
  if (v.state === "RETIRED")
    return (
      <Callout tone="info" title="No longer offered">
        {publication} Retired{v.retiredBy ? ` by ${v.retiredBy.displayName}` : ""}
        {v.retiredAt ? ` on ${formatInstant(v.retiredAt)}` : ""}: {v.retireReason}
      </Callout>
    );
  if (v.offered)
    return (
      <Callout tone="success" title="Offered to licensed institutions">
        {publication}
      </Callout>
    );
  return (
    <Callout tone="warning" title="Published, but not offered now">
      {publication}{" "}
      {!active
        ? "The blueprint is archived."
        : v.edition.state !== "ACTIVE"
          ? "Its syllabus edition has retired. Start a new version for the current edition."
          : "Its exam category is archived."}
    </Callout>
  );
}

function TextDialog({
  title,
  description,
  label,
  initial = "",
  maxLength,
  long,
  confirm,
  danger,
  busy,
  onClose,
  onConfirm,
}: {
  title: string;
  description: string;
  label: string;
  initial?: string;
  maxLength: number;
  long?: boolean;
  confirm: string;
  danger?: boolean;
  busy: boolean;
  onClose: () => void;
  onConfirm: (text: string) => void;
}) {
  const [text, setText] = useState(initial);
  const field = { required: true, maxLength, value: text };
  return (
    <Modal open onClose={() => !busy && onClose()} title={title} description={description}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) onConfirm(text.trim());
        }}
      >
        <Field label={label} required>
          {(p) =>
            long ? (
              <Textarea {...p} {...field} rows={3} onChange={(e) => setText(e.target.value)} />
            ) : (
              <Input {...p} {...field} onChange={(e) => setText(e.target.value)} />
            )
          }
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant={danger ? "danger" : "primary"} loading={busy} disabled={!text.trim()}>
            {confirm}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function VersionDialog({
  blueprint,
  from,
  busy,
  onClose,
  onConfirm,
}: {
  blueprint: BlueprintDetail;
  from: string;
  busy: boolean;
  onClose: () => void;
  onConfirm: (body: { fromId: string; versionId?: string }) => void;
}) {
  const [fromId, setFrom] = useState(from);
  const [versionId, setVersion] = useState("");
  const source = blueprint.versions.find((v) => v.id === fromId);
  const retired = source && source.edition.state !== "ACTIVE";
  return (
    <Modal open onClose={() => !busy && onClose()} title="New version" description="A draft copied from an existing version. That version stays as it is." size="lg">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          onConfirm({ fromId, ...(versionId && { versionId }) });
        }}
      >
        <Field label="Copy from">
          {(p) => (
            <Select {...p} value={fromId} onChange={(e) => setFrom(e.target.value)}>
              {blueprint.versions.map((v) => (
                <option key={v.id} value={v.id}>
                  Version {v.number} · {editionText(v.edition)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <RemotePicker
          label="Syllabus edition"
          hint={
            retired
              ? "The edition of this version has retired, so choose an active one. Subjects, chapters and topics are matched by name and code."
              : "For another edition, subjects, chapters and topics are matched. Any without a counterpart stay listed in the draft until you decide on them."
          }
          value={versionId}
          onChange={setVersion}
          scope={blueprint.category.id}
          load={(params) =>
            taxonomySelectors
              .paths({ ...params, categoryId: blueprint.category.id })
              .then((page) => ({ ...page, items: page.items.map((p) => ({ ...p, id: p.versionId })) }))
          }
          name={(p) => [p.syllabus, p.academicYear, p.board?.name, p.level?.name, `edition ${p.edition}`].filter(Boolean).join(" · ")}
          none={retired ? "Choose…" : "Keep the same edition"}
        />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" loading={busy} disabled={retired && !versionId}>
            Start draft
          </Button>
        </div>
      </form>
    </Modal>
  );
}
