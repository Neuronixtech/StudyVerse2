"use client";
import { useEffect, useState, type FormEvent } from "react";
import { identityApi, useIdentity } from "@/lib/identity-client";
import { PERMISSION_LABEL } from "@/lib/access";
import { BOOK_PERMISSION_LABEL } from "@/lib/bookstore";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/feedback";

const labels = { ...PERMISSION_LABEL, ...BOOK_PERMISSION_LABEL };
type StaffMember = {
  id: string;
  displayName: string;
  email: string;
  status: string;
  permissionRevision: number;
  permissionOverrides: { effect: string; permission: { key: string } }[];
};
type Invitation = { id: string; email: string; status: string };
async function loadPages<T extends { id: string }>(route: string) {
  const all: T[] = [];
  let page: T[];
  do {
    page = await identityApi<T[]>(route + (all.length ? "?after=" + encodeURIComponent(all[all.length - 1].id) : ""));
    all.push(...page);
  } while (page.length === 50);
  return all;
}
function GrantFields({ defaults = [] }: { defaults?: string[] }) {
  return (
    <fieldset className="grid gap-2 sm:grid-cols-2">
      <legend>Staff permissions</legend>
      {Object.entries(labels).map(([key, label]) => (
        <label key={key} className="flex gap-2">
          <input type="checkbox" name="permission" value={key} defaultChecked={defaults.includes(key)} />
          {label}
        </label>
      ))}
    </fieldset>
  );
}
export function StaffManagement() {
  const { principal } = useIdentity();
  const owner = !!principal?.administrative && principal.roles.includes("OWNER");
  const [staff, setStaff] = useState<StaffMember[]>([]),
    [invites, setInvites] = useState<Invitation[]>([]),
    [error, setError] = useState(""),
    [revision, setRevision] = useState(0);
  useEffect(() => {
    let live = true;
    if (owner)
      Promise.all([loadPages<StaffMember>("admin/staff"), loadPages<Invitation>("admin/staff/invitations")])
        .then(([members, pending]) => {
          if (live) {
            setStaff(members);
            setInvites(pending);
          }
        })
        .catch((err) => {
          if (live) setError(err.message);
        });
    return () => {
      live = false;
    };
  }, [owner, principal?.id, revision]);
  if (!owner) return <Callout tone="info">Only the Owner can manage staff.</Callout>;
  async function update(path: string, body: object, method = "POST") {
    setError("");
    try {
      await identityApi("admin/staff/" + path, method, body);
      setRevision((v) => v + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed.");
    }
  }
  function save(e: FormEvent<HTMLFormElement>, member?: StaffMember) {
    e.preventDefault();
    const data = new FormData(e.currentTarget),
      permissionKeys = data.getAll("permission").map(String);
    if (member) void update(member.id + "/permissions", { permissionKeys, expectedRevision: member.permissionRevision }, "PUT");
    else void update("invitations", { email: data.get("email"), permissionKeys });
  }
  return (
    <div className="max-w-3xl space-y-6">
      <h1 className="text-3xl font-bold">Admins &amp; staff</h1>
      {error && <Callout tone="danger">{error}</Callout>}
      <form onSubmit={(e) => save(e)} className="space-y-4 rounded-xl border border-line p-4">
        <label>
          Work email <input required type="email" name="email" className="rounded border p-2" />
        </label>
        <GrantFields />
        <Button>Invite staff</Button>
      </form>
      {invites
        .filter((i) => i.status === "PENDING")
        .map((i) => (
          <div className="flex items-center gap-2" key={i.id}>
            <span>{i.email}</span>
            <Button variant="secondary" onClick={() => void update("invitations/" + i.id + "/resend", {})}>
              Resend
            </Button>
            <Button variant="secondary" onClick={() => void update("invitations/" + i.id + "/revoke", {})}>
              Revoke
            </Button>
          </div>
        ))}
      {staff.map((m) => (
        <section key={m.id} className="space-y-3 rounded-xl border border-line p-4">
          <h2 className="text-xl font-bold">{m.displayName}</h2>
          <p>
            {m.email} · {m.status}
          </p>
          <form key={m.permissionRevision} onSubmit={(e) => save(e, m)} className="space-y-3">
            <GrantFields defaults={m.permissionOverrides.filter((g) => g.effect === "ALLOW").map((g) => g.permission.key)} />
            <Button>Save permissions</Button>
          </form>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void update(m.id + (m.status === "ACTIVE" ? "/suspend" : "/reactivate"), {
                reason: new FormData(e.currentTarget).get("reason"),
              });
            }}
          >
            <label>
              Reason <input required name="reason" minLength={3} maxLength={160} />
            </label>
            <Button variant="secondary">{m.status === "ACTIVE" ? "Suspend" : "Reactivate"}</Button>
          </form>
        </section>
      ))}
    </div>
  );
}
