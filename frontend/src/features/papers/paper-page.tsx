"use client";
import { Fragment, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { FilePlus2 } from "lucide-react";
import { Button, ButtonLink, buttonClass } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Callout, Card, EmptyState, PageHeader, Skeleton } from "@/components/ui/feedback";
import { ConfirmDialog } from "@/components/ui/modal";
import { draftFrom, templateApi } from "@/features/blueprints/blueprint-model";
import { TemplateProblem } from "@/features/blueprints/photon-expert";
import { AccessEnded, refusalOf, useAccessWatch } from "@/features/institution/access-recovery";
import { BackLink, InstitutionGate, useInstitutionGate } from "@/features/institution/institution-portal";
import { Pager, useLoad } from "@/features/taxonomy/taxonomy-shared";
import { useIdentity } from "@/lib/identity-client";
import { institutionPortal, formatInstant } from "@/lib/institution-client";
import { problemOf, type Problem } from "@/lib/taxonomy-client";
import { counted } from "@/lib/utils";
import { PaperEditor } from "./paper-editor";
import { PaperPreview } from "./paper-preview";
import { api, marksText, summary, type PaperRow, type Saved } from "./paper-model";

/** A page that could not load, with the way forward for each reason. */
function PageProblem({ problem, onRetry }: { problem: Problem; onRetry: () => void }) {
  if (refusalOf(problem) === "subscription") return <AccessEnded onRetry={onRetry} />;
  if (problem.status === 404)
    return (
      <Callout
        tone="warning"
        title="This paper is not available"
        action={
          <ButtonLink size="sm" variant="secondary" href="/institution/papers">
            My Question Papers
          </ButtonLink>
        }
      >
        It may have been discarded, or its exam category is not part of your subscription now.
      </Callout>
    );
  return (
    <Callout
      tone="danger"
      title="This page could not be loaded"
      action={
        <Button size="sm" variant="secondary" onClick={onRetry}>
          Try again
        </Button>
      }
    >
      {problem.message}
    </Callout>
  );
}

function Library() {
  const [offset, setOffset] = useState(0);
  const [message, setMessage] = useState<{ text: string; failed?: boolean } | null>(null);
  const [discarding, setDiscarding] = useState<PaperRow | null>(null);
  const [ended, setEnded] = useState(false);
  const rows = useLoad(ended ? null : String(offset), () => api.list(offset));
  useAccessWatch(!!rows.data && !ended, (refusal) => refusal === "subscription" && setEnded(true));

  async function discard(paper: PaperRow) {
    try {
      await api.discard(paper.id, paper.edit);
      setMessage({ text: "Draft discarded." });
      if (rows.data?.items.length === 1 && offset) setOffset(offset - rows.data.limit);
      else rows.reload();
    } catch (e) {
      const problem = problemOf(e);
      setMessage({
        failed: true,
        text: problem.status === 409 ? "Not discarded: the paper was changed since this list was loaded. Check it, then discard again." : "Not discarded. " + problem.message,
      });
      rows.reload();
    }
  }
  const inactive = ended || (rows.problem && refusalOf(rows.problem) === "subscription");
  return (
    <>
      <BackLink />
      <PageHeader
        title="My Question Papers"
        description="Drafts stay here until you discard them."
        actions={
          !inactive && (
            <ButtonLink href="/institution/papers/new">
              <FilePlus2 aria-hidden /> Create Question Paper
            </ButtonLink>
          )
        }
      />
      {message && !inactive && (
        <Callout tone={message.failed ? "danger" : "success"}>
          <span role={message.failed ? "alert" : "status"}>{message.text}</span>
        </Callout>
      )}
      {inactive ? (
        <AccessEnded
          onRetry={() => {
            setEnded(false);
            rows.reload();
          }}
        />
      ) : rows.problem ? (
        <PageProblem problem={rows.problem} onRetry={rows.reload} />
      ) : !rows.data ? (
        <Skeleton className="h-40" />
      ) : !rows.data.total ? (
        <EmptyState
          icon={<FilePlus2 />}
          title="No question papers yet"
          description="Enter the examination details, choose questions, then review the paper as candidates will see it."
        />
      ) : (
        <>
          <Card>
            <ul className="divide-y divide-line">
              {rows.data.items.map((p) => (
                <li key={p.id} className="flex flex-col gap-3 p-4 sm:p-5 lg:flex-row lg:items-center">
                  <div className="min-w-0 flex-1 text-sm">
                    <h2 className="text-base font-bold wrap-anywhere">{p.title || "Untitled paper"}</h2>
                    {p.template && (
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="min-w-0 wrap-anywhere">Photon Expert · {p.template.name}</span>
                        {p.changes.length > 0 && (
                          <Badge tone="violet" size="xs">
                            Customized
                          </Badge>
                        )}
                      </p>
                    )}
                    <p className="wrap-anywhere">
                      {p.category} · {p.subjects.join(", ") || "All subjects"}
                    </p>
                    <p>
                      {counted(p.presented, "question")}
                      {p.method === "RANDOM" ? " drawn at random" : p.method === "MIXED" ? ", some drawn at random" : ""} · {marksText(p.total)} · Draft,
                      changed {formatInstant(p.updatedAt)}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <ButtonLink size="sm" href={"/institution/papers/" + p.id + "/edit"} aria-describedby={"paper-" + p.id}>
                      Edit draft
                    </ButtonLink>
                    <a className={buttonClass({ variant: "secondary", size: "sm" })} href={"/institution/papers/" + p.id + "/preview"} aria-describedby={"paper-" + p.id}>
                      Preview
                    </a>
                    <Button variant="ghost" size="sm" className="text-red-700 dark:text-red-300" onClick={() => setDiscarding(p)} aria-describedby={"paper-" + p.id}>
                      Discard
                    </Button>
                    <span id={"paper-" + p.id} className="sr-only">
                      {p.title || "Untitled paper"}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
          <Pager page={rows.data} onOffset={setOffset} />
        </>
      )}
      <ConfirmDialog
        open={!!discarding}
        tone="danger"
        title={`Discard “${discarding?.title || "Untitled paper"}”?`}
        description={
          discarding &&
          `This permanently deletes the draft with its ${counted(discarding.presented, "question")} and settings. It cannot be undone. The questions stay in the question bank.`
        }
        confirmLabel="Discard draft"
        onClose={() => setDiscarding(null)}
        onConfirm={() => {
          if (discarding) void discard(discarding);
          setDiscarding(null);
        }}
      />
    </>
  );
}

function Preview({ paper }: { paper: Saved }) {
  const issues = summary(paper).problems;
  return (
    <>
      {paper.version.state !== "ACTIVE" && <Callout tone="warning">The syllabus edition of this paper has retired.</Callout>}
      {issues.length > 0 && (
        <Callout
          tone="warning"
          title="This paper is not ready yet"
          action={
            <ButtonLink size="sm" variant="secondary" href={"/institution/papers/" + paper.id + "/edit"}>
              Continue editing
            </ButtonLink>
          }
        >
          <ul className="list-disc pl-4">
            {issues.map((issue) => (
              <li key={issue.text}>{issue.text}</li>
            ))}
          </ul>
        </Callout>
      )}
      <PaperPreview paper={paper} />
    </>
  );
}

function Workspace({
  id,
  templateId,
  preview,
  session,
  onHold,
}: {
  id?: string;
  /** Start a new paper from this published template version. */
  templateId?: string;
  preview?: boolean;
  session: "active" | "signed-out" | "unreachable";
  onHold: (hold: boolean) => void;
}) {
  const [ended, setEnded] = useState(false);
  const paper = useLoad(ended ? null : (id ?? null), () => api.get(id!));
  const cats = useLoad(preview ? null : "categories", institutionPortal.categories);
  const profile = useLoad(!id ? "institution" : null, institutionPortal.overview);
  const template = useLoad(!id && !ended ? (templateId ?? null) : null, () => templateApi.get(templateId!));
  // The editor watches for itself, so that unsaved work survives.
  useAccessWatch(!!preview && !!paper.data, (refusal) => refusal === "subscription" && setEnded(true));
  const problem = paper.problem ?? cats.problem ?? profile.problem;
  const ready = (!id || paper.data) && (preview || cats.data) && (id || profile.data) && (!templateId || template.data);
  const retry = () => {
    setEnded(false);
    [paper, cats, profile, template].forEach((l) => l.reload());
  };
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <BackLink href="/institution/papers">My Question Papers</BackLink>
        {preview && paper.data && (
          <ButtonLink size="sm" href={"/institution/papers/" + id + "/edit"}>
            Edit draft
          </ButtonLink>
        )}
      </div>
      {!preview && <PageHeader title={id ? "Edit examination paper" : "Create Question Paper"} />}
      {ended ? (
        <AccessEnded onRetry={retry} />
      ) : template.problem && !ready ? (
        <TemplateProblem problem={template.problem} onRetry={retry} />
      ) : problem && !ready ? (
        <PageProblem problem={problem} onRetry={retry} />
      ) : !ready ? (
        <Skeleton className="h-48" />
      ) : preview && paper.data ? (
        <Preview paper={paper.data} />
      ) : (
        <PaperEditor
          key={id ?? templateId ?? "new"}
          saved={paper.data}
          start={template.data && draftFrom(template.data)}
          institutionName={paper.data?.institutionName ?? profile.data?.institution.name ?? ""}
          categories={cats.data?.items ?? []}
          session={session}
          onHold={onHold}
        />
      )}
    </>
  );
}

export function PaperPage({ id, template, mode }: { id?: string; template?: string; mode: "library" | "new" | "edit" | "preview" }) {
  const [hold, setHold] = useState(false);
  const [owner, setOwner] = useState<string | null>(null);
  const [dropped, setDropped] = useState(false);
  const [visit, setVisit] = useState(0);
  const path = usePathname();
  const gate = useInstitutionGate(template ? `${path}?template=${encodeURIComponent(template)}` : path, hold);
  const principal = useIdentity().principal?.id ?? null;
  // One account's unsaved paper is never shown to the next account that signs in here.
  if (principal && principal !== owner) {
    setOwner(principal);
    setDropped(hold);
    setHold(false);
  }
  // The router keeps pages mounted but hidden after leaving them. Starting afresh drops
  // their questions from the document and loads current data on return.
  useEffect(
    () => () => {
      setVisit((v) => v + 1);
      setHold(false);
    },
    [],
  );
  return (
    <section className="container-page space-y-5 py-6 sm:py-10">
      {dropped && (
        <Callout tone="warning" title="The unsaved paper was closed">
          You signed in with a different account. The unsaved changes belonged to the previous account and were removed from this tab.
        </Callout>
      )}
      <InstitutionGate {...gate}>
        <Fragment key={`${owner}:${visit}`}>
          {mode === "library" ? (
            <Library />
          ) : (
            <Workspace
              id={id}
              templateId={template}
              preview={mode === "preview"}
              session={gate.status === "visitor" ? "signed-out" : gate.status === "error" ? "unreachable" : "active"}
              onHold={setHold}
            />
          )}
        </Fragment>
      </InstitutionGate>
    </section>
  );
}
