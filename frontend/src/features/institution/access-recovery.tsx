"use client";
import { useEffect, useEffectEvent, type ReactNode } from "react";
import { Mail, Phone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/feedback";
import { useLoad } from "@/features/taxonomy/taxonomy-shared";
import { company } from "@/lib/brand";
import { formatLocalDate, institutionPortal } from "@/lib/institution-client";
import { problemOf, type Problem } from "@/lib/taxonomy-client";

/** Why the server stopped showing content. Everything else keeps the page as it is. */
export type Refusal = "signed-out" | "subscription" | "suspended" | "category";
export function refusalOf(problem: Problem): Refusal | null {
  if (problem.status === 401) return "signed-out";
  if (problem.status !== 403) return null;
  if (problem.code === "subscription_inactive") return "subscription";
  return problem.code === "institution_only" ? "suspended" : null;
}
/** No usable answer: the request may or may not have been carried out. */
export const unanswered = (problem: Problem) => problem.status === 0 || problem.status >= 500;

export function SupportLinks() {
  const link = "inline-flex min-h-10 max-w-full items-center gap-2 rounded-full border border-line-strong bg-surface px-4 py-2 text-sm font-semibold text-fg hover:border-brand-300";
  return (
    <div className="flex flex-wrap gap-2">
      <a className={link} href={`tel:+91${company.mobile}`}>
        <Phone className="size-4 shrink-0 text-brand-600" aria-hidden /> {company.mobile}
      </a>
      <a className={link} href={`mailto:${company.email}?subject=${encodeURIComponent("Photon Exam subscription renewal")}`}>
        <Mail className="size-4 shrink-0 text-brand-600" aria-hidden /> <span className="min-w-0 break-all">{company.email}</span>
      </a>
    </div>
  );
}

/** Shown instead of question content while no subscription period is running. */
export function AccessEnded({ onRetry, children }: { onRetry?: () => void; children?: ReactNode }) {
  const overview = useLoad("overview", institutionPortal.overview);
  const s = overview.data?.subscription;
  return (
    <div className="space-y-4">
      <Callout
        tone="warning"
        title="Your subscription is not active"
        action={
          onRetry && (
            <Button size="sm" variant="secondary" onClick={onRetry}>
              Check access again
            </Button>
          )
        }
      >
        {s?.state === "expired" && s.last ? `It ended on ${formatLocalDate(s.last.endDate)}. ` : ""}
        {s?.state === "scheduled" && s.next ? `The next period starts on ${formatLocalDate(s.next.startDate)}. ` : ""}
        Questions and papers are hidden until a subscription period is running. Your saved papers are kept. Contact Photon Educare to renew.
      </Callout>
      {children}
      <SupportLinks />
    </div>
  );
}

/**
 * Notices access that ends while a page stays open: at the end of the last subscribed
 * day, and when the person returns to the tab. Only a clear refusal is reported.
 */
export function useAccessWatch(enabled: boolean, onRefused: (refusal: Refusal) => void) {
  const refused = useEffectEvent(onRefused);
  useEffect(() => {
    if (!enabled) return;
    let live = true,
      last = 0,
      timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      last = Date.now();
      institutionPortal.overview().then(
        ({ subscription }) => {
          if (!live) return;
          clearTimeout(timer);
          if (subscription.state !== "active") return refused("subscription");
          const end = subscription.accessEndsAt ? Date.parse(subscription.accessEndsAt) - Date.now() : NaN;
          // Longer than setTimeout can hold: returning to the tab checks again anyway.
          if (end > 0 && end < 2 ** 31 - 2000) timer = setTimeout(check, end + 1000);
        },
        (error: unknown) => {
          const refusal = refusalOf(problemOf(error));
          if (live && refusal) refused(refusal);
        },
      );
    };
    const returned = () => {
      if (document.visibilityState === "visible" && Date.now() - last > 60_000) check();
    };
    check();
    window.addEventListener("focus", returned);
    document.addEventListener("visibilitychange", returned);
    return () => {
      live = false;
      clearTimeout(timer);
      window.removeEventListener("focus", returned);
      document.removeEventListener("visibilitychange", returned);
    };
  }, [enabled]);
}
