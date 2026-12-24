"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { LayoutTemplate, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Callout, Card, EmptyState, PageHeader, Skeleton } from "@/components/ui/feedback";
import { Field, Input, Select } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { RemotePicker } from "@/features/taxonomy/remote-picker";
import { TaxonomyPathSelector, type TaxonomyPlacement } from "@/features/taxonomy/taxonomy-path-selector";
import { AccessContext, LoadProblem, Pager, ProblemCallout, useAction, useLoad, useLostAccess } from "@/features/taxonomy/taxonomy-shared";
import { integratedIdentity, refreshIdentity, useIdentity } from "@/lib/identity-client";
import { formatInstant } from "@/lib/institution-client";
import { taxonomySelectors } from "@/lib/taxonomy-client";
import {
  BLUEPRINT_STATUSES,
  blueprintAbilities,
  blueprintAdmin,
  editionText,
  type BlueprintAbilities,
  type BlueprintStatus,
  type VersionState,
} from "./blueprint-model";
import { totalsText } from "./blueprint-outline";

const STATE = { DRAFT: ["Draft", "amber"], PUBLISHED: ["Published", "green"], RETIRED: ["Retired", "slate"] } as const;
export const VersionBadge = ({ state }: { state: VersionState }) => (
  <Badge size="xs" tone={STATE[state][1]} dot>
    {STATE[state][0]}
  </Badge>
);

/** What this screen offers. The server checks every permission again on each request. */
export function BlueprintGate({ children }: { children: (abilities: BlueprintAbilities) => ReactNode }) {
  const { status, principal } = useIdentity();
  const access = useLostAccess();
  const refused = (body: ReactNode) => (
    <div className="space-y-6">
      <PageHeader title="Exam blueprints" />
      {body}
    </div>
  );
  if (!integratedIdentity)
    return refused(
      <Callout tone="info" title="Available with server sign-in">
        Blueprints are stored by the StudyVerse API. This prototype build has no API connection.
      </Callout>,
    );
  if (status === "loading") return <Skeleton className="h-40 w-full" />;
  const abilities = blueprintAbilities(principal);
  if (access.lost)
    return refused(
      <Callout
        tone="warning"
        title="Your access changed"
        action={
          <Button variant="secondary" size="sm" onClick={() => void refreshIdentity().then(() => window.location.reload())}>
            Reload
          </Button>
        }
      >
        The server refused the last request. Your permissions may have changed. Nothing more was changed.
      </Callout>,
    );
  if (!abilities.read)
    return refused(
      <Callout tone="warning" title="You don't have access to exam blueprints">
        Ask the Owner to grant the blueprint or Photon Expert permission.
      </Callout>,
    );
  return <AccessContext.Provider value={access.report}>{children(abilities)}</AccessContext.Provider>;
}

export function BlueprintList() {
  return <BlueprintGate>{(abilities) => <ListBody abilities={abilities} />}</BlueprintGate>;
}

type Filters = { status: BlueprintStatus; categoryId?: string; q?: string; offset: number };
function ListBody({ abilities }: { abilities: BlueprintAbilities }) {
  const [text, setText] = useState("");
  const [creating, setCreating] = useState(false);
  const [filters, setFilters] = useState<Filters>({ status: "ALL", offset: 0 });
  useEffect(() => {
    const t = setTimeout(() => setFilters((f) => (f.q === (text.trim() || undefined) ? f : { ...f, q: text.trim() || undefined, offset: 0 })), 300);
    return () => clearTimeout(t);
  }, [text]);
  const set = (change: Partial<Filters>) => setFilters((f) => ({ ...f, ...change, offset: 0 }));
  const page = useLoad(JSON.stringify(filters), () => blueprintAdmin.list(filters));
  const filtered = !!(filters.q || filters.categoryId || filters.status !== "ALL");
  const create = abilities.write && (
    <Button onClick={() => setCreating(true)}>
      <Plus aria-hidden /> New blueprint
    </Button>
  );
  return (
    <div className="space-y-6">
      <PageHeader
        title="Exam blueprints"
        description="The Photon Expert templates institutions start papers from. A published version never changes."
        actions={create}
      />
      <Card>
        <div className="grid gap-3 px-5 py-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Search">
            {(p) => <Input {...p} type="search" placeholder="Name contains" maxLength={100} value={text} onChange={(e) => setText(e.target.value)} />}
          </Field>
          {/* The category selector accepts authors; a publisher without that permission filters by name and status. */}
          {(abilities.write || abilities.check) && (
            <RemotePicker
              label="Exam category"
              value={filters.categoryId ?? ""}
              onChange={(id) => set({ categoryId: id || undefined })}
              load={(params) => taxonomySelectors.categories(params)}
              name={(c) => c.name}
              none="All categories"
            />
          )}
          <Field label="Status">
            {(p) => (
              <Select {...p} value={filters.status} onChange={(e) => set({ status: e.target.value as BlueprintStatus })}>
                {Object.entries(BLUEPRINT_STATUSES).map(([value, name]) => (
                  <option key={value} value={value}>
                    {name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
      </Card>
      <LoadProblem problem={page.problem} onRetry={page.reload} what="Blueprints" />
      {!page.data ? (
        !page.problem && <Skeleton className="h-40 w-full" />
      ) : !page.data.total ? (
        <EmptyState
          icon={<LayoutTemplate />}
          title={filtered ? "No blueprint matches" : "No blueprints yet"}
          description={filtered ? "Change the search or the filters." : "Create one from a verified examination pattern, then publish it for institutions."}
        />
      ) : (
        <>
          <Card>
            <ul className="divide-y divide-line">
              {page.data.items.map((b) => (
                <li key={b.id}>
                  <Link href={`/admin/blueprints/${b.id}`} className="block space-y-1 px-5 py-4 text-sm hover:bg-slate-50 dark:hover:bg-white/5">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="min-w-0 text-base font-bold text-fg wrap-anywhere">{b.name}</span>
                      {!b.isActive && <Badge size="xs">Archived</Badge>}
                    </span>
                    <span className="block text-slate-500 wrap-anywhere">
                      {b.category.name} · changed {formatInstant(b.updatedAt)}
                    </span>
                    {b.versions.map((v) => (
                      <span key={v.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <VersionBadge state={v.state} />
                        <span className="min-w-0 wrap-anywhere">
                          Version {v.number} · {totalsText(v)} · {editionText(v.edition)}
                        </span>
                      </span>
                    ))}
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
          <Pager page={page.data} onOffset={(offset) => setFilters((f) => ({ ...f, offset }))} />
        </>
      )}
      {creating && <CreateDialog onClose={() => setCreating(false)} />}
    </div>
  );
}

function CreateDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const action = useAction();
  const [name, setName] = useState("");
  const [place, setPlace] = useState<Partial<TaxonomyPlacement>>({});
  const { categoryId, versionId } = place;
  return (
    <Modal open onClose={() => !action.pending && onClose()} title="New blueprint" description="Its first version starts as an empty draft that only the console shows." size="lg">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!categoryId || !versionId) return;
          void action
            .run(() => blueprintAdmin.create({ name: name.trim(), categoryId, versionId }), "Blueprint created")
            .then((created) => {
              if (!created) return;
              // The router keeps this page mounted: a dialog left open would block the next one.
              onClose();
              router.push(`/admin/blueprints/${created.blueprint.id}`);
            });
        }}
      >
        <Field label="Name" required hint="Institutions see this name.">
          {(p) => <Input {...p} required maxLength={160} pattern=".*\S.*" value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <TaxonomyPathSelector value={place} onChange={setPlace} depth="path" disabled={action.pending} />
        <ProblemCallout problem={action.problem} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={action.pending}>
            Cancel
          </Button>
          <Button type="submit" loading={action.pending} disabled={!categoryId || !versionId}>
            Create blueprint
          </Button>
        </div>
      </form>
    </Modal>
  );
}
