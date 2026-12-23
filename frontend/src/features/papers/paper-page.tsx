"use client";
import { useState } from "react";
import { usePathname } from "next/navigation";
import { Button, ButtonLink, buttonClass } from "@/components/ui/button";
import { Callout, Card, PageHeader, Skeleton } from "@/components/ui/feedback";
import { InstitutionGate, useInstitutionGate } from "@/features/institution/institution-portal";
import { Pager, useLoad } from "@/features/taxonomy/taxonomy-shared";
import { institutionPortal, formatInstant } from "@/lib/institution-client";
import { problemOf } from "@/lib/taxonomy-client";
import { PaperEditor } from "./paper-editor";
import { PaperPreview } from "./paper-preview";
import { api, points } from "./paper-model";

function Library() {
  const [offset, setOffset] = useState(0),
    [message, setMessage] = useState("");
  const rows = useLoad(String(offset), () => api.list(offset));
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageHeader title="My Question Papers" />
        <ButtonLink href="/institution/papers/new">Create Question Paper</ButtonLink>
      </div>
      {message && <p role="status">{message}</p>}
      {rows.problem ? (
        <Callout tone="danger">{rows.problem.message}</Callout>
      ) : !rows.data ? (
        <Skeleton className="h-40" />
      ) : (
        <>
          {!rows.data.items.length && <Callout>No drafts on this page.</Callout>}
          {rows.data.items.map((p) => (
            <Card key={p.id} className="space-y-3 p-5">
              <h2 className="text-xl font-semibold">{p.title || "Untitled paper"}</h2>
              <p>
                {p.category} · {p.subjects.join(", ") || "All syllabus subjects"} · Manual · Draft
              </p>
              <p>
                {p.presented} questions · {points(p.total)} marks · Modified {formatInstant(p.updatedAt)}
              </p>
              <div className="flex flex-wrap gap-2">
                <ButtonLink href={"/institution/papers/" + p.id + "/edit"}>Edit draft</ButtonLink>
                <a className={buttonClass({ variant: "secondary" })} href={"/institution/papers/" + p.id + "/preview"}>
                  Preview
                </a>
                <Button
                  variant="ghost"
                  onClick={async () => {
                    if (!window.confirm("Discard this draft permanently?")) return;
                    try {
                      await api.discard(p.id, p.edit);
                      setMessage("Draft discarded.");
                      if (rows.data?.items.length === 1 && offset) setOffset(offset - 20);
                      else rows.reload();
                    } catch (e) {
                      setMessage(problemOf(e).message);
                      rows.reload();
                    }
                  }}
                >
                  Discard
                </Button>
              </div>
            </Card>
          ))}
          <Pager page={rows.data} onOffset={setOffset} />
        </>
      )}
    </>
  );
}
function Workspace({ id, preview, justSaved }: { id?: string; preview?: boolean; justSaved?: boolean }) {
  const paper = useLoad(id ?? null, () => api.get(id!));
  const cats = useLoad(preview ? null : "categories", institutionPortal.categories);
  const profile = useLoad(!id ? "institution" : null, institutionPortal.overview);
  const problem = paper.problem ?? cats.problem ?? profile.problem;
  if (problem) return <Callout tone="danger">{problem.message}</Callout>;
  if ((id && !paper.data) || (!preview && !cats.data) || (!id && !profile.data)) return <Skeleton className="h-48" />;
  return (
    <>
      <div className="flex flex-wrap gap-3">
        <ButtonLink size="sm" variant="secondary" href="/institution/papers">
          My Question Papers
        </ButtonLink>
        {preview && (
          <ButtonLink size="sm" href={"/institution/papers/" + id + "/edit"}>
            Edit draft
          </ButtonLink>
        )}
      </div>
      {preview && paper.data ? (
        <PaperPreview paper={paper.data} />
      ) : (
        <>
          <PageHeader title={id ? "Edit examination paper" : "Create Question Paper"} />
          {justSaved && <p role="status">Draft saved.</p>}
          <PaperEditor
            key={id ?? "new"}
            saved={paper.data}
            institutionName={paper.data?.institutionName ?? profile.data?.institution.name ?? ""}
            categories={cats.data?.items ?? []}
          />
        </>
      )}
    </>
  );
}
export function PaperPage({
  id,
  mode,
  justSaved,
}: {
  id?: string;
  mode: "library" | "new" | "edit" | "preview";
  justSaved?: boolean;
}) {
  const gate = useInstitutionGate(usePathname());
  return (
    <section className="container-page space-y-5 py-10">
      <InstitutionGate {...gate}>
        {mode === "library" ? <Library /> : <Workspace id={id} preview={mode === "preview"} justSaved={justSaved} />}
      </InstitutionGate>
    </section>
  );
}
