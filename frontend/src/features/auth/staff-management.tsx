"use client";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { IdentityError, identityApi, useIdentity } from "@/lib/identity-client";
import {
  dependencyGaps,
  groupCatalogue,
  labelFor,
  missingFromCatalogue,
  newlyRestricted,
  splitOverrides,
  type PermissionCatalogue,
  type PermissionDefinition,
  type PermissionOverride,
} from "@/lib/staff-permissions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/form";
import { ConfirmDialog } from "@/components/ui/modal";

type StaffMember = {
  id: string;
  displayName: string;
  email: string;
  status: string;
  permissionRevision: number;
  permissionOverrides: PermissionOverride[];
  /** Role grants plus ALLOW overrides, minus DENY overrides, as the server evaluates them now. */
  effectivePermissions: string[];
};
type Invitation = { id: string; email: string; status: string };
type Problem = { message: string; code?: string };
type Submit = (path: string, body: object, method?: string) => Promise<Problem | null>;

async function loadPages<T extends { id: string }>(route: string) {
  const all: T[] = [];
  let page: T[];
  do {
    page = await identityApi<T[]>(route + (all.length ? "?after=" + encodeURIComponent(all[all.length - 1].id) : ""));
    all.push(...page);
  } while (page.length === 50);
  return all;
}
const problemOf = (err: unknown): Problem =>
  err instanceof IdentityError
    ? { message: err.message, code: err.code }
    : { message: err instanceof Error ? err.message : "Request failed." };
const sorted = (keys: Iterable<string>) => [...keys].sort();

function PermissionEditor({
  catalogue,
  selected,
  onToggle,
  denied = [],
  effective,
  viaRole = new Set(),
  idPrefix,
}: {
  catalogue: PermissionCatalogue;
  selected: Set<string>;
  onToggle: (key: string) => void;
  denied?: string[];
  effective?: Set<string>;
  viaRole?: Set<string>;
  idPrefix: string;
}) {
  const groups = useMemo(() => groupCatalogue(catalogue.permissions), [catalogue]);
  const gaps = dependencyGaps(selected, viaRole);
  const over = selected.size > catalogue.maxPermissionKeys;
  return (
    <div className="space-y-4">
      {groups.map((group) => (
        <fieldset key={group.name} className="space-y-2">
          <legend className="text-sm font-semibold text-fg">{group.name}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {group.permissions.map((p) => {
              const isDenied = denied.includes(p.key);
              const id = `${idPrefix}-${p.key}`;
              return (
                <div key={p.key} className="flex gap-2 text-sm">
                  <input
                    id={id}
                    type="checkbox"
                    className="mt-1"
                    checked={!isDenied && selected.has(p.key)}
                    disabled={isDenied}
                    onChange={() => onToggle(p.key)}
                    aria-describedby={p.hint ? `${id}-hint` : undefined}
                  />
                  <div className="min-w-0">
                    <label htmlFor={id} className="font-medium">
                      {p.label}
                    </label>
                    <div className="mt-0.5 flex flex-wrap gap-1">
                      {p.restricted && (
                        <Badge size="xs" tone="amber">
                          Restricted
                        </Badge>
                      )}
                      {isDenied && (
                        <Badge size="xs" tone="red">
                          Denied — not effective
                        </Badge>
                      )}
                      {effective?.has(p.key) && (
                        <Badge size="xs" tone="green">
                          {viaRole.has(p.key) ? "Effective via role" : "Effective"}
                        </Badge>
                      )}
                    </div>
                    {p.hint && (
                      <p id={`${id}-hint`} className="text-xs text-slate-500">
                        {p.hint}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </fieldset>
      ))}
      {denied.length > 0 && (
        <p className="text-xs text-slate-500">
          Denied permissions are read-only here. Saving keeps every denial in place.
        </p>
      )}
      {gaps.length > 0 && (
        <Callout tone="warning" title="Some permissions are usually combined with others">
          <ul className="list-disc pl-4">
            {gaps.map((gap) => (
              <li key={gap.key}>
                {labelFor(gap.key, catalogue.permissions)} also needs{" "}
                {gap.missing.map((key) => labelFor(key, catalogue.permissions)).join(", ")}.
              </li>
            ))}
          </ul>
        </Callout>
      )}
      <p className={over ? "text-sm font-semibold text-red-600" : "text-xs text-slate-500"}>
        {selected.size} of at most {catalogue.maxPermissionKeys} permissions selected.
      </p>
    </div>
  );
}

/** Asks before newly granting a restricted (answer-bearing) permission. */
function useRestrictedConfirmation(catalogue: PermissionDefinition[]) {
  const [pending, setPending] = useState<{ keys: string[]; run: () => void } | null>(null);
  return {
    request(before: Iterable<string>, next: Iterable<string>, run: () => void) {
      const keys = newlyRestricted(before, next);
      if (keys.length) setPending({ keys, run });
      else run();
    },
    dialog: (
      <ConfirmDialog
        open={!!pending}
        onClose={() => setPending(null)}
        onConfirm={() => {
          pending?.run();
          setPending(null);
        }}
        title="Grant restricted access?"
        description="These permissions expose answer keys, solutions or answer-bearing documents."
        confirmLabel="Grant access"
        tone="danger"
        confirmVariant="danger"
      >
        <ul className="list-disc pl-4 text-sm">
          {pending?.keys.map((key) => <li key={key}>{labelFor(key, catalogue)}</li>)}
        </ul>
      </ConfirmDialog>
    ),
  };
}

function InviteForm({ catalogue, submit }: { catalogue: PermissionCatalogue; submit: Submit }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [problem, setProblem] = useState<Problem | null>(null);
  const confirm = useRestrictedConfirmation(catalogue.permissions);
  const toggle = (key: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = new FormData(e.currentTarget).get("email");
    confirm.request([], selected, () => {
      void submit("invitations", { email, permissionKeys: sorted(selected) }).then((result) => {
        setProblem(result);
        if (!result) setSelected(new Set());
      });
    });
  }
  return (
    <form onSubmit={onSubmit} aria-label="Invite staff" className="space-y-4 rounded-xl border border-line p-4">
      <Field label="Work email" className="max-w-md">
        {(p) => <Input {...p} required type="email" name="email" />}
      </Field>
      <PermissionEditor catalogue={catalogue} selected={selected} onToggle={toggle} idPrefix="invite" />
      {problem && <Callout tone="danger">{problem.message}</Callout>}
      <Button type="submit" disabled={selected.size > catalogue.maxPermissionKeys}>
        Invite staff
      </Button>
      {confirm.dialog}
    </form>
  );
}

function MemberCard({
  member,
  catalogue,
  submit,
  reload,
}: {
  member: StaffMember;
  catalogue: PermissionCatalogue;
  submit: Submit;
  reload: () => void;
}) {
  const { allow, deny } = splitOverrides(member.permissionOverrides);
  // Start from every ALLOW override the server reports, labelled or not, so nothing is dropped on save.
  const [selected, setSelected] = useState<Set<string>>(() => new Set(allow));
  const [problem, setProblem] = useState<Problem | null>(null);
  const confirm = useRestrictedConfirmation(catalogue.permissions);
  const effective = new Set(member.effectivePermissions);
  const allowed = new Set(allow);
  const viaRole = new Set(member.effectivePermissions.filter((key) => !allowed.has(key)));
  const unknown = missingFromCatalogue([...allow, ...deny], catalogue.permissions);
  const toggle = (key: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  function onSave(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (unknown.length) return;
    confirm.request(allow, selected, () => {
      // DENY overrides are never sent: the server keeps them and replaces ALLOW grants only.
      const permissionKeys = sorted([...selected].filter((key) => !deny.includes(key)));
      void submit(member.id + "/permissions", { permissionKeys, expectedRevision: member.permissionRevision }, "PUT").then(
        setProblem,
      );
    });
  }
  return (
    <section aria-label={member.displayName} className="space-y-3 rounded-xl border border-line p-4">
      <h2 className="text-xl font-bold">{member.displayName}</h2>
      <p className="wrap-anywhere">
        {member.email} · {member.status === "ACTIVE" ? "Active" : member.status === "SUSPENDED" ? "Suspended" : member.status}
      </p>
      {unknown.length > 0 ? (
        <Callout tone="danger" title="Permissions cannot be edited safely">
          This member holds permissions the server catalogue does not list ({unknown.join(", ")}). Saving is disabled so
          they are not removed. Reload the page, and contact the administrator if this persists.
        </Callout>
      ) : (
        <form onSubmit={onSave} aria-label={`Permissions for ${member.displayName}`} className="space-y-3">
          <PermissionEditor
            catalogue={catalogue}
            selected={selected}
            onToggle={toggle}
            denied={deny}
            effective={effective}
            viaRole={viaRole}
            idPrefix={member.id}
          />
          {problem?.code === "permission_revision_conflict" ? (
            <Callout
              tone="warning"
              title="Permissions changed elsewhere"
              action={
                <Button type="button" variant="secondary" size="sm" onClick={reload}>
                  Reload staff
                </Button>
              }
            >
              {problem.message} Nothing was saved.
            </Callout>
          ) : (
            problem && <Callout tone="danger">{problem.message}</Callout>
          )}
          <Button type="submit" disabled={selected.size > catalogue.maxPermissionKeys}>
            Save permissions
          </Button>
          {confirm.dialog}
        </form>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit(member.id + (member.status === "ACTIVE" ? "/suspend" : "/reactivate"), {
            reason: new FormData(e.currentTarget).get("reason"),
          }).then(setProblem);
        }}
        className="flex flex-wrap items-end gap-3 border-t border-line pt-3"
      >
        <Field label="Reason" className="min-w-0 flex-1 basis-60">
          {(p) => <Input {...p} required name="reason" minLength={3} maxLength={160} />}
        </Field>
        <Button type="submit" variant="secondary">
          {member.status === "ACTIVE" ? "Suspend" : "Reactivate"}
        </Button>
      </form>
    </section>
  );
}

export function StaffManagement() {
  const { principal } = useIdentity();
  const owner = !!principal?.administrative && principal.roles.includes("OWNER");
  const [staff, setStaff] = useState<StaffMember[]>([]),
    [invites, setInvites] = useState<Invitation[]>([]),
    [catalogue, setCatalogue] = useState<PermissionCatalogue | null>(null),
    [loadError, setLoadError] = useState(""),
    [error, setError] = useState(""),
    [revision, setRevision] = useState(0);
  useEffect(() => {
    let live = true;
    if (owner)
      Promise.all([
        loadPages<StaffMember>("admin/staff"),
        loadPages<Invitation>("admin/staff/invitations"),
        identityApi<PermissionCatalogue>("admin/staff/permissions"),
      ])
        .then(([members, pending, permissions]) => {
          if (live) {
            setStaff(members);
            setInvites(pending);
            setCatalogue(permissions);
            setLoadError("");
          }
        })
        .catch((err: unknown) => {
          if (live) setLoadError(problemOf(err).message);
        });
    return () => {
      live = false;
    };
  }, [owner, principal?.id, revision]);
  if (!owner) return <Callout tone="info">Only the Owner can manage staff.</Callout>;
  const reload = () => setRevision((v) => v + 1);
  const submit: Submit = async (path, body, method = "POST") => {
    try {
      await identityApi("admin/staff/" + path, method, body);
      reload();
      return null;
    } catch (err) {
      return problemOf(err);
    }
  };
  async function update(path: string) {
    setError((await submit(path, {}))?.message ?? "");
  }
  return (
    <div className="max-w-3xl space-y-6">
      <h1 className="text-3xl font-bold">Admins &amp; staff</h1>
      {loadError && (
        <Callout
          tone="danger"
          title="Staff could not be loaded"
          action={
            <Button variant="secondary" size="sm" onClick={reload}>
              Try again
            </Button>
          }
        >
          {loadError}
        </Callout>
      )}
      {error && <Callout tone="danger">{error}</Callout>}
      {!catalogue ? (
        !loadError && <p role="status">Loading staff and permissions…</p>
      ) : (
        <>
          <InviteForm catalogue={catalogue} submit={submit} />
          {invites
            .filter((i) => i.status === "PENDING")
            .map((i) => (
              <div className="flex flex-wrap items-center gap-2" key={i.id}>
                <span className="min-w-0 flex-1 wrap-anywhere">{i.email} · Invited</span>
                <Button variant="secondary" onClick={() => void update("invitations/" + i.id + "/resend")}>
                  Resend
                </Button>
                <Button variant="secondary" onClick={() => void update("invitations/" + i.id + "/revoke")}>
                  Revoke
                </Button>
              </div>
            ))}
          {staff.map((m) => (
            // A new revision from the server resets the editor to the server's state.
            <MemberCard key={m.id + ":" + m.permissionRevision} member={m} catalogue={catalogue} submit={submit} reload={reload} />
          ))}
        </>
      )}
    </div>
  );
}
