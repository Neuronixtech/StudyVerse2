"use client";
import type { ReactNode } from "react";
import { Button, buttonClass } from "@/components/ui/button";
import { Callout } from "@/components/ui/feedback";
import { AccessEnded, SupportLinks, type Refusal } from "@/features/institution/access-recovery";
import { counted } from "@/lib/utils";

/**
 * Takes the editor's place while access is not confirmed. It holds no question content;
 * the unsaved draft stays in this tab's memory only and returns once access is confirmed.
 */
export function AccessRecovery({
  reason,
  title,
  questions,
  unsaved,
  checking,
  trouble,
  onCheck,
}: {
  reason: Refusal;
  title: string;
  questions: number;
  unsaved: boolean;
  checking: boolean;
  trouble: string;
  onCheck: () => void;
}) {
  const kept = unsaved && (
    <p className="text-sm">
      <strong className="text-fg">Your unsaved changes are safe while this tab stays open.</strong> “{title}” ({counted(questions, "question")}) will
      reappear here, ready to save, as soon as access is confirmed. Closing or reloading the tab loses the changes.
    </p>
  );
  const check = (
    <Button size="sm" variant="secondary" loading={checking} onClick={onCheck}>
      Check again
    </Button>
  );
  const status = trouble && <p role="status">{trouble}</p>;
  if (reason === "subscription")
    return (
      <AccessEnded onRetry={onCheck}>
        {kept}
        {status}
      </AccessEnded>
    );
  const text: Record<Exclude<Refusal, "subscription">, { title: string; body: ReactNode }> = {
    "signed-out": {
      title: "Sign in again to continue",
      body: "Your session has ended, so the paper is hidden. Sign in with the same account in a new tab, then come back to this one. If sign-in is refused, your institution's access may be suspended: contact Photon Educare.",
    },
    suspended: {
      title: "Your institution's access is unavailable",
      body: "The paper is hidden because this account cannot use institution pages at the moment. Contact Photon Educare to restore access.",
    },
    category: {
      title: "This exam category is no longer available to you",
      body: "The paper is hidden because its category is not part of your subscription now. Contact Photon Educare to add the category again.",
    },
  };
  return (
    <div className="space-y-4">
      <Callout tone="warning" title={text[reason].title}>
        {text[reason].body}
      </Callout>
      {kept}
      {status}
      <div className="flex flex-wrap items-center gap-2">
        {reason === "signed-out" && (
          <a className={buttonClass({ size: "sm" })} href="/login?next=%2Finstitution" target="_blank" rel="noopener">
            Sign in in a new tab
          </a>
        )}
        {check}
      </div>
      <SupportLinks />
    </div>
  );
}
