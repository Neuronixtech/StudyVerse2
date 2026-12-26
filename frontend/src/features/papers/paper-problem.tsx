"use client";
import { Button, ButtonLink } from "@/components/ui/button";
import { Callout } from "@/components/ui/feedback";
import { AccessEnded, refusalOf } from "@/features/institution/access-recovery";
import type { Problem } from "@/lib/taxonomy-client";

/** A page that could not load, with the way forward for each reason. */
export function PageProblem({ problem, onRetry }: { problem: Problem; onRetry: () => void }) {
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
