"use client";
import { useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { ArrowRight, Sparkles } from "lucide-react";
import { Button, ButtonLink } from "@/components/ui/button";
import { Callout, Card, EmptyState, PageHeader, Skeleton } from "@/components/ui/feedback";
import { Field, Input, Select } from "@/components/ui/form";
import { AccessEnded, refusalOf, useAccessWatch } from "@/features/institution/access-recovery";
import { BackLink, InstitutionGate, useInstitutionGate } from "@/features/institution/institution-portal";
import { Pager, useLoad } from "@/features/taxonomy/taxonomy-shared";
import { institutionPortal } from "@/lib/institution-client";
import { ReuseField } from "@/features/papers/paper-history";
import type { ReusePolicy } from "@/features/papers/paper-model";
import type { Problem } from "@/lib/taxonomy-client";
import { BlueprintOutline, SupplyResult, totalsText } from "./blueprint-outline";
import { TEMPLATE_POLICIES, editionText, templateApi } from "./blueprint-model";

const HOME = "/institution/photon-expert";

/** For a template that cannot be shown or used, with the way forward for each reason. */
export function TemplateProblem({ problem, onRetry }: { problem: Problem; onRetry: () => void }) {
  if (refusalOf(problem) === "subscription") return <AccessEnded onRetry={onRetry} />;
  // An id that is not one reads the same as an unknown template.
  const gone = problem.status === 404 || problem.status === 400;
  return (
    <Callout
      tone={gone ? "warning" : "danger"}
      title={gone ? "This template is not available" : "This page could not be loaded"}
      action={
        gone ? (
          <ButtonLink size="sm" variant="secondary" href={HOME}>
            See current templates
          </ButtonLink>
        ) : (
          <Button size="sm" variant="secondary" onClick={onRetry}>
            Try again
          </Button>
        )
      }
    >
      {gone ? "It may have been replaced or withdrawn, or its exam category is not part of your subscription now." : problem.message}
    </Callout>
  );
}

function Page({ children }: { children: ReactNode }) {
  const gate = useInstitutionGate(usePathname());
  return (
    <section className="container-page space-y-5 py-6 sm:py-10">
      <InstitutionGate {...gate}>{children}</InstitutionGate>
    </section>
  );
}

/** Ends the page's content as soon as the subscription does. */
function useEnded(shown: boolean) {
  const [ended, setEnded] = useState(false);
  useAccessWatch(shown && !ended, (refusal) => refusal === "subscription" && setEnded(true));
  return [ended, setEnded] as const;
}

export function TemplateGallery() {
  return (
    <Page>
      <Gallery />
    </Page>
  );
}
function Gallery() {
  const [text, setText] = useState("");
  const [filters, setFilters] = useState<{ q?: string; categoryId?: string; offset: number }>({ offset: 0 });
  useEffect(() => {
    const t = setTimeout(() => setFilters((f) => (f.q === (text.trim() || undefined) ? f : { ...f, q: text.trim() || undefined, offset: 0 })), 300);
    return () => clearTimeout(t);
  }, [text]);
  const [shown, setShown] = useState(false);
  const [ended, setEnded] = useEnded(shown);
  const categories = useLoad(ended ? null : "categories", institutionPortal.categories);
  const page = useLoad(ended ? null : JSON.stringify(filters), () => templateApi.list(filters));
  if (page.data && !shown) setShown(true);
  const retry = () => {
    setEnded(false);
    [categories, page].forEach((l) => l.reload());
  };
  const filtered = !!(filters.q || filters.categoryId);
  return (
    <>
      <BackLink />
      <PageHeader
        title="Photon Expert"
        description="Examination templates prepared by Photon Educare. Each paper you start from one is your own copy, and you can change it."
      />
      {ended ? (
        <AccessEnded onRetry={retry} />
      ) : page.problem ? (
        <TemplateProblem problem={page.problem} onRetry={retry} />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Search templates">
              {(p) => <Input {...p} type="search" maxLength={100} placeholder="Name of the examination" value={text} onChange={(e) => setText(e.target.value)} />}
            </Field>
            <Field label="Exam category">
              {(p) => (
                <Select
                  {...p}
                  value={filters.categoryId ?? ""}
                  onChange={(e) => setFilters((f) => ({ ...f, categoryId: e.target.value || undefined, offset: 0 }))}
                >
                  <option value="">All your categories</option>
                  {categories.data?.items.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
          {!page.data ? (
            <Skeleton className="h-40" />
          ) : !page.data.total ? (
            <EmptyState
              icon={<Sparkles />}
              title={filtered ? "No template matches" : "No templates yet"}
              description={
                filtered
                  ? "Try another name or category."
                  : "Photon Educare has not published a template for your exam categories yet. You can still choose or draw questions yourself."
              }
              action={
                !filtered && (
                  <ButtonLink href="/institution/papers/new" variant="secondary">
                    Create Question Paper
                  </ButtonLink>
                )
              }
            />
          ) : (
            <>
              <Card>
                <ul className="divide-y divide-line">
                  {page.data.items.map((t) => (
                    <li key={t.versionId} className="flex flex-col gap-3 p-4 sm:p-5 lg:flex-row lg:items-center">
                      <div className="min-w-0 flex-1 text-sm">
                        <h2 className="text-base font-bold wrap-anywhere">{t.name}</h2>
                        <p className="font-medium text-fg">{totalsText(t)}</p>
                        <p className="wrap-anywhere">
                          {t.category.name} · {editionText(t.edition)}
                        </p>
                        <p className="wrap-anywhere">{t.subjects.join(", ") || "All subjects"}</p>
                        {t.description.trim() && <p className="mt-1 line-clamp-2 wrap-anywhere">{t.description}</p>}
                      </div>
                      <ButtonLink size="sm" variant="secondary" className="self-start lg:self-center" href={`${HOME}/${t.versionId}`} aria-label={"Preview " + t.name}>
                        Preview <ArrowRight aria-hidden />
                      </ButtonLink>
                    </li>
                  ))}
                </ul>
              </Card>
              <Pager page={page.data} onOffset={(offset) => setFilters((f) => ({ ...f, offset }))} />
            </>
          )}
        </>
      )}
    </>
  );
}

export function TemplatePreview({ versionId }: { versionId: string }) {
  return (
    <Page>
      <Preview versionId={versionId} />
    </Page>
  );
}
function Preview({ versionId }: { versionId: string }) {
  const [shown, setShown] = useState(false);
  const [ended, setEnded] = useEnded(shown);
  const template = useLoad(ended ? null : versionId, () => templateApi.get(versionId));
  const [policy, setPolicy] = useState<ReusePolicy>("ALL");
  const supply = useLoad(template.data ? `${versionId}:${policy}` : null, () => templateApi.availability(versionId, policy));
  if (template.data && !shown) setShown(true);
  // The template or the access to it can end between the two requests.
  const lost = supply.problem && (supply.problem.code === "template_unavailable" || refusalOf(supply.problem)) ? supply.problem : undefined;
  const problem = template.problem ?? lost;
  const retry = () => {
    setEnded(false);
    [template, supply].forEach((l) => l.reload());
  };
  const t = template.data;
  const use = t && (
    <ButtonLink href={`/institution/papers/new?template=${t.versionId}${policy === "ALL" ? "" : `&used=${policy}`}`}>
      <Sparkles aria-hidden /> Use this template
    </ButtonLink>
  );
  return (
    <>
      <BackLink href={HOME}>Photon Expert</BackLink>
      {ended ? (
        <AccessEnded onRetry={retry} />
      ) : problem ? (
        <TemplateProblem problem={problem} onRetry={retry} />
      ) : !t ? (
        <Skeleton className="h-64" />
      ) : (
        <>
          <PageHeader title={t.name} description={`${t.category.name} · ${editionText(t.edition)} · Version ${t.number}`} actions={use} />
          {t.description.trim() && <p className="max-w-3xl text-sm whitespace-pre-line wrap-anywhere">{t.description}</p>}
          <ReuseField
            className="max-w-xl"
            value={policy}
            onChange={setPolicy}
            policies={TEMPLATE_POLICIES}
            yearStartsOn={t.yearStartsOn}
            hint="Your paper starts with this choice. You can change it there, or name particular papers."
          />
          <SupplyResult
            check={supply.data}
            problem={supply.problem}
            sections={t.sections}
            advice="You can still use this template: change the rules or numbers that are short, or choose those questions yourself."
            onRetry={supply.reload}
          />
          <BlueprintOutline outline={t} />
        </>
      )}
    </>
  );
}
