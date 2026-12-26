"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, BookOpenCheck, FilePlus2, KeyRound, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Callout, Card, CardHeader, PageHeader, Skeleton } from "@/components/ui/feedback";
import { StatusBadge } from "@/features/papers/paper-actions";
import { api as paperApi, marksText } from "@/features/papers/paper-model";
import { LoadProblem, useLoad } from "@/features/taxonomy/taxonomy-shared";
import { IdentityError, integratedIdentity, refreshIdentity, signOut, useIdentity } from "@/lib/identity-client";
import { counted } from "@/lib/utils";
import {
  formatInstant,
  formatLocalDate,
  institutionPortal,
  subscriptionSummary,
  subscriptionTone,
  type Branding,
  type CategoryDetail,
  type CategoryRef,
  type InstitutionOverview,
} from "@/lib/institution-client";
import { AccessEnded, SupportLinks } from "./access-recovery";
import { BrandingCard } from "./branding-card";

type Load<T> = { status: "loading" } | { status: "ready"; value: T } | { status: "error"; error: IdentityError | Error };

/**
 * Signed-in institutions only; anyone else is sent to sign in or told this page is not
 * for them. `hold` keeps the page mounted while it has unsaved work: the page itself then
 * hides its content and explains how to sign in again without losing that work.
 */
export function useInstitutionGate(next: string, hold = false) {
  const identity = useIdentity();
  const router = useRouter();
  const principal = identity.principal;
  const isInstitution = !!principal && !principal.administrative && principal.roles.includes("INSTITUTION");
  useEffect(() => {
    if (identity.status === "visitor" && !hold) router.replace("/login?next=" + encodeURIComponent(next));
  }, [identity.status, hold, next, router]);
  return { status: identity.status, isInstitution, hold };
}

export function InstitutionGate({
  status,
  isInstitution,
  hold,
  children,
}: {
  status: string;
  isInstitution: boolean;
  hold?: boolean;
  children: React.ReactNode;
}) {
  if (!integratedIdentity)
    return (
      <Callout tone="info" title="Available with server sign-in">
        Institution accounts are provided by the Photon Educare API, which this prototype build does not connect to.
      </Callout>
    );
  if (hold) return <>{children}</>;
  if (status === "error")
    return (
      <Callout tone="danger" title="Account service unavailable" action={<Button size="sm" variant="secondary" onClick={() => void refreshIdentity()}>Retry</Button>}>
        We couldn&apos;t confirm your sign-in. Try again in a moment.
      </Callout>
    );
  if (status !== "authenticated") return <Skeleton className="h-64 w-full" />;
  if (!isInstitution)
    return (
      <Callout
        tone="warning"
        title="This page is for institution accounts"
        action={
          <Button size="sm" variant="secondary" onClick={() => void signOut().catch(() => undefined)}>
            Sign out
          </Button>
        }
      >
        Sign out and sign in with your institution&apos;s account to continue.
      </Callout>
    );
  return <>{children}</>;
}

export function BackLink({ href = "/institution", children = "Your institution" }: { href?: string; children?: React.ReactNode }) {
  return (
    <Link href={href} className="inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold text-brand-700 hover:underline dark:text-brand-300">
      <ArrowLeft className="size-4" aria-hidden /> {children}
    </Link>
  );
}

/** The institution's landing page: its subscription, licensed categories and how to renew. */
export function InstitutionPortal() {
  const gate = useInstitutionGate("/institution");
  const [overview, setOverview] = useState<Load<InstitutionOverview>>({ status: "loading" });
  const [categories, setCategories] = useState<Load<CategoryRef[]>>({ status: "loading" });
  const ready = gate.status === "authenticated" && gate.isInstitution;

  useEffect(() => {
    if (!ready) return;
    let live = true;
    institutionPortal
      .overview()
      .then(async (value) => {
        if (!live) return;
        setOverview({ status: "ready", value });
        if (value.subscription.state !== "active") return setCategories({ status: "ready", value: [] });
        const list = await institutionPortal.categories();
        if (live) setCategories({ status: "ready", value: list.items });
      })
      .catch((error: Error) => {
        if (!live) return;
        setOverview((o) => (o.status === "ready" ? o : { status: "error", error }));
        setCategories({ status: "error", error });
      });
    return () => {
      live = false;
    };
  }, [ready]);

  return (
    <section className="container-page max-w-5xl space-y-6 py-8 sm:py-12">
      <InstitutionGate {...gate}>
        {overview.status === "loading" ? (
          <Skeleton className="h-64 w-full" />
        ) : overview.status === "error" ? (
          <Callout
            tone="danger"
            title="Couldn't load your institution"
            action={
              <Button size="sm" variant="secondary" onClick={() => window.location.reload()}>
                Try again
              </Button>
            }
          >
            {overview.error.message}
          </Callout>
        ) : (
          <OverviewView overview={overview.value} categories={categories} />
        )}
      </InstitutionGate>
    </section>
  );
}

function OverviewView({ overview, categories }: { overview: InstitutionOverview; categories: Load<CategoryRef[]> }) {
  const { institution, subscription } = overview;
  const active = subscription.state === "active";
  return (
    <>
      <PageHeader
        title={institution.name}
        description={
          <>
            <span className="block wrap-anywhere">{institution.contactEmail}</span>
            <Badge tone={subscriptionTone(subscription.state)} dot className="mt-2">
              {subscriptionSummary(subscription)}
            </Badge>
          </>
        }
        actions={
          active && (
            <nav aria-label="Question papers" className="flex flex-wrap gap-2">
              <ButtonLink href="/institution/papers/new">
                <FilePlus2 aria-hidden /> Create Question Paper
              </ButtonLink>
              <ButtonLink href="/institution/photon-expert" variant="secondary">
                <Sparkles aria-hidden /> Photon Expert
              </ButtonLink>
              <ButtonLink href="/institution/question-bank" variant="secondary">
                Browse questions
              </ButtonLink>
            </nav>
          )
        }
      />

      {!active && (
        <Callout tone="warning" title={subscription.state === "expired" ? "Your subscription has ended" : subscription.state === "scheduled" ? "Your subscription has not started yet" : "No active subscription"}>
          {subscription.state === "scheduled" && subscription.next
            ? `Access opens on ${formatLocalDate(subscription.next.startDate)}. `
            : "Questions and papers are available while a subscription period is active. Your saved papers are kept. "}
          Contact Photon Educare to {subscription.state === "expired" ? "renew" : "arrange access"}.
        </Callout>
      )}

      {active && <RecentPapers />}
      {active && (
        <Card>
          <CardHeader title="Your exam categories" description="Open a category to see its published syllabi." />
          {categories.status === "loading" ? (
            <div className="p-5">
              <Skeleton className="h-16 w-full" />
            </div>
          ) : categories.status === "error" ? (
            <div className="p-5">
              <Callout tone="danger">{categories.error.message}</Callout>
            </div>
          ) : categories.value.length === 0 ? (
            <p className="px-5 py-6 text-sm text-slate-500">No exam categories are assigned to your institution yet. Contact Photon Educare to add them.</p>
          ) : (
            <ul className="divide-y divide-line">
              {categories.value.map((c) => (
                <li key={c.id}>
                  <Link href={`/institution/categories/${c.id}`} className="flex items-center gap-3 px-5 py-4 font-semibold text-fg hover:bg-slate-50 dark:hover:bg-white/5">
                    <BookOpenCheck className="size-5 shrink-0 text-brand-600" aria-hidden />
                    <span className="min-w-0 flex-1 wrap-anywhere">{c.name}</span>
                    <ArrowRight className="size-4 shrink-0 text-slate-400" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
      {active && <OwnBranding />}

      <Card>
        <CardHeader title="Subscription" />
        <div className="space-y-4 px-5 py-4 text-sm">
          <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
            {subscription.current && <Fact name="Current period">{periodText(subscription.current)}</Fact>}
            {subscription.next && <Fact name="Next period">{periodText(subscription.next)}</Fact>}
            {!subscription.current && subscription.last && <Fact name="Last period">{periodText(subscription.last)}</Fact>}
            <Fact name="Licensed exam categories">
              {overview.licensedCategories.length ? overview.licensedCategories.map((c) => c.name).join(", ") : "None assigned yet"}
            </Fact>
          </dl>
          <div className="space-y-2 border-t border-line pt-4">
            <p>To renew or change your categories, contact Photon Educare.</p>
            <SupportLinks />
          </div>
        </div>
      </Card>
      <p className="text-sm">
        <Link href="/forgot-password" className="inline-flex min-h-8 items-center gap-1.5 font-semibold text-brand-700 hover:underline dark:text-brand-300">
          <KeyRound className="size-4" aria-hidden /> Reset your password
        </Link>
      </p>
    </>
  );
}

const periodText = (p: { startDate: string; endDate: string }) => `${formatLocalDate(p.startDate)} – ${formatLocalDate(p.endDate)}`;
const Fact = ({ name, children }: { name: string; children: React.ReactNode }) => (
  <div className="min-w-0">
    <dt className="text-slate-500">{name}</dt>
    <dd className="font-semibold text-fg wrap-anywhere">{children}</dd>
  </div>
);

/** The institution's own branding. The server refuses it while no subscription is running. */
function OwnBranding() {
  const loaded = useLoad("branding", institutionPortal.branding);
  const [saved, setSaved] = useState<Branding | null>(null);
  const value = saved ?? loaded.data;
  if (loaded.problem && !value)
    return (
      <Card>
        <CardHeader title="Paper branding" />
        <div className="p-5">
          <LoadProblem problem={loaded.problem} onRetry={loaded.reload} what="Your branding" />
        </div>
      </Card>
    );
  if (!value) return <Skeleton className="h-48 w-full" />;
  return (
    <BrandingCard
      value={value}
      logoUrl={institutionPortal.logoUrl}
      onUpload={async (logo, onProgress) => setSaved(await institutionPortal.uploadLogo(logo, onProgress))}
      onRemove={async (edit) => setSaved(await institutionPortal.removeLogo(edit))}
      onReload={() => {
        setSaved(null);
        loaded.reload();
      }}
    />
  );
}

/** The papers changed or finalized last. The full list has its own page. */
function RecentPapers() {
  const papers = useLoad("papers", () => paperApi.list({ offset: 0 }));
  return (
    <Card>
      <CardHeader
        title="Recent question papers"
        action={
          !!papers.data?.total && (
            <ButtonLink href="/institution/papers" size="sm" variant="secondary">
              My Question Papers
            </ButtonLink>
          )
        }
      />
      {papers.problem ? (
        <div className="p-5">
          <LoadProblem problem={papers.problem} onRetry={papers.reload} what="Your papers" />
        </div>
      ) : !papers.data ? (
        <div className="p-5">
          <Skeleton className="h-16 w-full" />
        </div>
      ) : !papers.data.items.length ? (
        <p className="px-5 py-6 text-sm">
          No papers yet. Enter the examination details, choose questions from the question bank, then review the paper as candidates will see it.
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {papers.data.items.slice(0, 3).map((p) => (
            <li key={p.id}>
              <Link href={`/institution/papers/${p.id}/${p.status === "DRAFT" ? "edit" : "preview"}`} className="flex items-center gap-3 px-5 py-4 hover:bg-slate-50 dark:hover:bg-white/5">
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="min-w-0 font-semibold text-fg wrap-anywhere">{p.title || "Untitled paper"}</span>
                    <StatusBadge status={p.status} />
                  </span>
                  <span className="block text-sm">
                    {p.category} · {counted(p.presented, "question")} · {marksText(p.total)} · {p.finalizedAt ? "Finalized" : "Changed"}{" "}
                    {formatInstant(p.finalizedAt ?? p.updatedAt)}
                  </span>
                </span>
                <ArrowRight className="size-4 shrink-0 text-slate-400" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** One licensed category's published syllabi. Unlicensed categories read as not found. */
export function InstitutionCategory({ categoryId }: { categoryId: string }) {
  const gate = useInstitutionGate(`/institution/categories/${categoryId}`);
  const [detail, setDetail] = useState<Load<CategoryDetail>>({ status: "loading" });
  const ready = gate.status === "authenticated" && gate.isInstitution;
  useEffect(() => {
    if (!ready) return;
    let live = true;
    institutionPortal
      .category(categoryId)
      .then((value) => live && setDetail({ status: "ready", value }))
      .catch((error: Error) => live && setDetail({ status: "error", error }));
    return () => {
      live = false;
    };
  }, [ready, categoryId]);

  return (
    <section className="container-page max-w-5xl space-y-6 py-8 sm:py-12">
      <BackLink />
      <InstitutionGate {...gate}>
        {detail.status === "loading" ? (
          <Skeleton className="h-64 w-full" />
        ) : detail.status === "error" && detail.error instanceof IdentityError && detail.error.code === "subscription_inactive" ? (
          <AccessEnded />
        ) : detail.status === "error" ? (
          <Callout tone={detail.error instanceof IdentityError && detail.error.status === 403 ? "warning" : "danger"} title={problemTitle(detail.error)}>
            {detail.error.message}
          </Callout>
        ) : (
          <>
            <PageHeader title={detail.value.category.name} description="Published syllabus editions for this category." />
            {detail.value.syllabi.length === 0 ? (
              <Card>
                <p className="px-5 py-6 text-sm text-slate-500">No syllabus has been published for this category yet.</p>
              </Card>
            ) : (
              detail.value.syllabi.map((s) => (
                <Card key={s.versionId}>
                  <CardHeader
                    title={s.name}
                    description={[s.academicYear, s.board, s.level, `Edition ${s.edition}`].filter(Boolean).join(" · ")}
                  />
                  <ul className="divide-y divide-line">
                    {s.subjects.map((subject) => (
                      <li key={subject.id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
                        <span className="min-w-0 font-semibold text-fg wrap-anywhere">{subject.label}</span>
                        <span className="shrink-0 text-slate-500">
                          {subject.chapterCount} {subject.chapterCount === 1 ? "chapter" : "chapters"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </Card>
              ))
            )}
          </>
        )}
      </InstitutionGate>
    </section>
  );
}

function problemTitle(error: Error) {
  if (!(error instanceof IdentityError)) return "Something went wrong";
  if (error.status === 404) return "Category not available";
  return "Access refused";
}
