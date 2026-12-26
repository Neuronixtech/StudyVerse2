"use client";
import { Fragment, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { ButtonLink } from "@/components/ui/button";
import { Callout, PageHeader, Skeleton } from "@/components/ui/feedback";
import { draftFrom, templateApi, templatePolicy } from "@/features/blueprints/blueprint-model";
import { TemplateProblem } from "@/features/blueprints/photon-expert";
import { AccessEnded, useAccessWatch } from "@/features/institution/access-recovery";
import { BackLink, InstitutionGate, useInstitutionGate } from "@/features/institution/institution-portal";
import { useLoad } from "@/features/taxonomy/taxonomy-shared";
import { useIdentity } from "@/lib/identity-client";
import { institutionPortal } from "@/lib/institution-client";
import { PaperEditor } from "./paper-editor";
import { Library } from "./paper-library";
import { api, type ReusePolicy } from "./paper-model";
import { PageProblem } from "./paper-problem";
import { FinalizedNotice, PaperView } from "./paper-view";

function Workspace({
  id,
  templateId,
  used,
  preview,
  session,
  onHold,
}: {
  id?: string;
  /** Start a new paper from this published template version. */
  templateId?: string;
  /** Which used questions the new paper leaves out, as chosen beside the template. */
  used?: ReusePolicy;
  preview?: boolean;
  session: "active" | "signed-out" | "unreachable";
  onHold: (hold: boolean) => void;
}) {
  const [ended, setEnded] = useState(false);
  const paper = useLoad(ended ? null : (id ?? null), () => api.get(id!));
  const cats = useLoad(preview ? null : "categories", institutionPortal.categories);
  const branding = useLoad(!id ? "branding" : null, institutionPortal.branding);
  const template = useLoad(!id && !ended ? (templateId ?? null) : null, () => templateApi.get(templateId!));
  // The editor watches for itself, so that unsaved work survives.
  const sealed = !!paper.data && paper.data.status !== "DRAFT";
  useAccessWatch((!!preview || sealed) && !!paper.data, (refusal) => refusal === "subscription" && setEnded(true));
  const problem = paper.problem ?? cats.problem ?? branding.problem;
  const ready = (!id || paper.data) && (preview || cats.data) && (id || branding.data) && (!templateId || template.data);
  const retry = () => {
    setEnded(false);
    [paper, cats, branding, template].forEach((l) => l.reload());
  };
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <BackLink href="/institution/papers">My Question Papers</BackLink>
        {preview && paper.data?.status === "DRAFT" && (
          <ButtonLink size="sm" variant="secondary" href={"/institution/papers/" + id + "/edit"}>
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
        <PaperView paper={paper.data} onReload={paper.reload} onEnded={() => setEnded(true)} />
      ) : sealed && paper.data ? (
        <FinalizedNotice paper={paper.data} onReload={paper.reload} onEnded={() => setEnded(true)} />
      ) : (
        <PaperEditor
          key={id ?? templateId ?? "new"}
          saved={paper.data}
          start={template.data && draftFrom(template.data, used)}
          institutionName={(paper.data?.institutionName ?? branding.data?.name) || ""}
          logo={paper.data ? paper.data.logo : branding.data?.logo}
          categories={cats.data?.items ?? []}
          session={session}
          onHold={onHold}
        />
      )}
    </>
  );
}

export function PaperPage({ id, template, used: asked, mode }: { id?: string; template?: string; /** From the address, so it can be anything. */ used?: string; mode: "library" | "new" | "edit" | "preview" }) {
  const used = templatePolicy(asked);
  const [hold, setHold] = useState(false);
  const [owner, setOwner] = useState<string | null>(null);
  const [dropped, setDropped] = useState(false);
  const [visit, setVisit] = useState(0);
  const path = usePathname();
  const gate = useInstitutionGate(template ? `${path}?template=${encodeURIComponent(template)}${used !== "ALL" ? `&used=${used}` : ""}` : path, hold);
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
              used={used}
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
