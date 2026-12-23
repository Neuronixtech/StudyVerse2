"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowRight, BookOpenCheck, Building2, KeyRound, Mail, Phone } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Callout, Card, CardHeader, PageHeader, Skeleton } from "@/components/ui/feedback";
import { company } from "@/lib/brand";
import { IdentityError, integratedIdentity, refreshIdentity, signOut, useIdentity } from "@/lib/identity-client";
import {
  formatLocalDate,
  institutionPortal,
  subscriptionSummary,
  subscriptionTone,
  type CategoryDetail,
  type CategoryRef,
  type InstitutionOverview,
} from "@/lib/institution-client";

type Load<T> = { status: "loading" } | { status: "ready"; value: T } | { status: "error"; error: IdentityError | Error };

/** Signed-in institutions only; anyone else is sent to sign in or told this page is not for them. */
export function useInstitutionGate(next: string) {
  const identity = useIdentity();
  const router = useRouter();
  const principal = identity.principal;
  const isInstitution = !!principal && !principal.administrative && principal.roles.includes("INSTITUTION");
  useEffect(() => {
    if (identity.status === "visitor") router.replace("/login?next=" + encodeURIComponent(next));
  }, [identity.status, next, router]);
  return { status: identity.status, isInstitution };
}

export function InstitutionGate({ status, isInstitution, children }: { status: string; isInstitution: boolean; children: React.ReactNode }) {
  if (!integratedIdentity)
    return (
      <Callout tone="info" title="Available with server sign-in">
        Institution accounts are provided by the Photon Educare API, which this prototype build does not connect to.
      </Callout>
    );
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

function RenewalContact() {
  return (
    <Card>
      <CardHeader title="Renewals and changes" description="Photon Educare manages subscriptions and licensed categories." />
      <div className="flex flex-wrap gap-3 px-5 py-4 text-sm font-semibold">
        <a className="inline-flex items-center gap-2 rounded-full border border-line px-4 py-2 hover:border-brand-300" href={`mailto:${company.email}?subject=${encodeURIComponent("Photon Exam subscription renewal")}`}>
          <Mail className="size-4 text-brand-600" /> {company.email}
        </a>
        <a className="inline-flex items-center gap-2 rounded-full border border-line px-4 py-2 hover:border-brand-300" href={`tel:+91${company.mobile}`}>
          <Phone className="size-4 text-brand-600" /> {company.mobile}
        </a>
        <Link className="inline-flex items-center gap-2 rounded-full border border-line px-4 py-2 hover:border-brand-300" href="/contact">
          Contact page
        </Link>
      </div>
    </Card>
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
    <section className="container-page max-w-5xl space-y-6 py-10 sm:py-14">
      <InstitutionGate status={gate.status} isInstitution={gate.isInstitution}>
        {overview.status === "loading" ? (
          <Skeleton className="h-64 w-full" />
        ) : overview.status === "error" ? (
          <Callout tone="danger" title="Couldn't load your institution">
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
        eyebrow={
          <span className="inline-flex items-center gap-2 text-sm font-semibold text-brand-700 dark:text-brand-300">
            <Building2 className="size-4" /> Institution
          </span>
        }
        title={institution.name}
        description={institution.contactEmail}
        actions={
          <ButtonLink href="/forgot-password" variant="secondary" size="sm">
            <KeyRound /> Reset password
          </ButtonLink>
        }
      />
      <Card>
        <CardHeader
          title="Subscription"
          action={<Badge tone={subscriptionTone(subscription.state)} dot>{subscriptionSummary(subscription)}</Badge>}
        />
        <dl className="grid gap-4 px-5 py-4 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-slate-500">Current period</dt>
            <dd className="font-semibold text-fg">
              {subscription.current ? `${formatLocalDate(subscription.current.startDate)} – ${formatLocalDate(subscription.current.endDate)}` : "None"}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">Access until</dt>
            <dd className="font-semibold text-fg">{subscription.accessEndDate ? formatLocalDate(subscription.accessEndDate) : "—"}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Next period</dt>
            <dd className="font-semibold text-fg">
              {subscription.next ? `${formatLocalDate(subscription.next.startDate)} – ${formatLocalDate(subscription.next.endDate)}` : "None scheduled"}
            </dd>
          </div>
        </dl>
        <div className="border-t border-line px-5 py-4 text-sm">
          <p className="text-slate-500">Licensed exam categories</p>
          <p className="mt-1 font-semibold text-fg">
            {overview.licensedCategories.length ? overview.licensedCategories.map((c) => c.name).join(", ") : "None assigned yet"}
          </p>
        </div>
      </Card>

      {!active && (
        <Callout tone="warning" title={subscription.state === "expired" ? "Your subscription has ended" : subscription.state === "scheduled" ? "Your subscription has not started yet" : "No active subscription"}>
          {subscription.state === "scheduled" && subscription.next
            ? `Access opens on ${formatLocalDate(subscription.next.startDate)}. `
            : "Content is available while a subscription period is active. Your institution's records are kept. "}
          Contact Photon Educare to {subscription.state === "expired" ? "renew" : "arrange access"}.
        </Callout>
      )}

      {active && <nav aria-label="Question papers" className="flex flex-wrap gap-3">
        <ButtonLink href="/institution/papers/new">Create Question Paper</ButtonLink>
        <ButtonLink href="/institution/papers" variant="secondary">My Question Papers</ButtonLink>
      </nav>}
      {active && (
        <Card>
          <CardHeader
            title="Your exam categories"
            description="Published syllabi for each category in your subscription."
            action={
              <ButtonLink href="/institution/question-bank" size="sm" variant="secondary">
                Browse questions
              </ButtonLink>
            }
          />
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
                    <BookOpenCheck className="size-5 text-brand-600" />
                    <span className="flex-1">{c.name}</span>
                    <ArrowRight className="size-4 text-slate-400" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
      <RenewalContact />
    </>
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
    <section className="container-page max-w-5xl space-y-6 py-10 sm:py-14">
      <Link href="/institution" className="text-sm font-semibold text-brand-700 dark:text-brand-300">
        ← Back to your institution
      </Link>
      <InstitutionGate status={gate.status} isInstitution={gate.isInstitution}>
        {detail.status === "loading" ? (
          <Skeleton className="h-64 w-full" />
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
                      <li key={subject.id} className="flex items-center justify-between px-5 py-3 text-sm">
                        <span className="font-semibold text-fg">{subject.label}</span>
                        <span className="text-slate-500">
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
  if (error.code === "subscription_inactive") return "Your subscription is not active";
  return "Access refused";
}
