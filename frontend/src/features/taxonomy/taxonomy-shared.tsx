"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/feedback";
import { ConfirmDialog } from "@/components/ui/modal";
import { toast } from "@/components/ui/toast";
import { refreshIdentity } from "@/lib/identity-client";
import { accessLost, problemOf, type Page, type Problem, type VersionState } from "@/lib/taxonomy-client";

/** Reports a refusal caused by lost access, so the page can stop offering actions. */
export const AccessContext = createContext<(problem: Problem) => void>(() => {});
/**
 * True for the Owner. Shared exam categories and subjects are global entries (courses,
 * tests and bookstore products use them), so only the Owner is offered changes to them.
 */
export const OwnerContext = createContext(false);

/**
 * Loads data for `key` (null: nothing to load). The result stays with the key it was
 * loaded for, so a slow response never shows under a newer filter. `reload` fetches
 * the same key again, keeping the current data visible until the new data arrives.
 */
export function useLoad<T>(key: string | null, load: () => Promise<T>) {
  const [state, setState] = useState<{ key: string; round: number; data?: T; problem?: Problem } | null>(null);
  const [round, setRound] = useState(0);
  const lost = useContext(AccessContext);
  useEffect(() => {
    if (key === null) return;
    let live = true;
    load().then(
      (data) => {
        if (live) setState({ key, round, data });
      },
      (err: unknown) => {
        const problem = problemOf(err);
        if (accessLost(problem)) lost(problem);
        if (live) setState({ key, round, problem });
      },
    );
    return () => {
      live = false;
    };
    // `load` is rebuilt each render from the values that make up `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, round]);
  const current = key !== null && state?.key === key ? state : null;
  return {
    data: current?.data,
    problem: current?.problem,
    loading: key !== null && (!current || current.round !== round),
    reload: useCallback(() => setRound((r) => r + 1), []),
  };
}

/**
 * Runs a change against the API. Success is reported only after the server confirms;
 * a refusal is kept for display and lost access is reported to the page.
 */
export function useAction() {
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const lost = useContext(AccessContext);
  const run = useCallback(
    async <T,>(work: () => Promise<T>, success?: string): Promise<T | undefined> => {
      setPending(true);
      setProblem(null);
      try {
        const result = await work();
        if (success) toast({ title: success, tone: "success" });
        return result;
      } catch (err) {
        const found = problemOf(err);
        if (accessLost(found)) lost(found);
        setProblem(found);
        return undefined;
      } finally {
        setPending(false);
      }
    },
    [lost],
  );
  return { pending, problem, run, clear: useCallback(() => setProblem(null), []) };
}

/** A refusal with the next step: stale data offers a reload. */
export function ProblemCallout({ problem, onReload }: { problem: Problem | null; onReload?: () => void }) {
  if (!problem || accessLost(problem)) return null;
  const stale = problem.code === "edit_conflict" || problem.code === "invalid_order";
  return (
    <Callout
      tone={stale ? "warning" : "danger"}
      title={stale ? "Changed elsewhere. Nothing was saved." : undefined}
      action={
        stale && onReload ? (
          <Button type="button" variant="secondary" size="sm" onClick={onReload}>
            Reload
          </Button>
        ) : undefined
      }
    >
      {problem.message}
    </Callout>
  );
}

export function LoadProblem({ problem, onRetry, what }: { problem?: Problem; onRetry: () => void; what: string }) {
  if (!problem || accessLost(problem)) return null;
  return (
    <Callout
      tone="danger"
      title={`${what} could not be loaded`}
      action={
        <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
          Try again
        </Button>
      }
    >
      {problem.message}
    </Callout>
  );
}

export function Pager({ page, onOffset }: { page?: Page<unknown>; onOffset: (offset: number) => void }) {
  if (!page || page.total <= page.limit) return null;
  const from = page.total ? page.offset + 1 : 0;
  const to = Math.min(page.offset + page.limit, page.total);
  return (
    <nav aria-label="Pages" className="flex items-center justify-between gap-2 text-sm text-slate-500">
      <span>
        {from}–{to} of {page.total}
      </span>
      <span className="flex gap-2">
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={page.offset === 0}
          onClick={() => onOffset(Math.max(0, page.offset - page.limit))}
        >
          Previous
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={page.offset + page.limit >= page.total}
          onClick={() => onOffset(page.offset + page.limit)}
        >
          Next
        </Button>
      </span>
    </nav>
  );
}

export function ActiveBadge({ active }: { active: boolean }) {
  return (
    <Badge size="xs" tone={active ? "green" : "slate"}>
      {active ? "Active" : "Archived"}
    </Badge>
  );
}

const STATE_TONE = { DRAFT: "amber", ACTIVE: "green", RETIRED: "slate" } as const;
export function StateBadge({ state }: { state: VersionState }) {
  return (
    <Badge size="xs" tone={STATE_TONE[state]}>
      {state === "DRAFT" ? "Draft" : state === "ACTIVE" ? "Active" : "Retired"}
    </Badge>
  );
}

/** A button that asks before a consequential change. */
export function ConfirmButton({
  label,
  title,
  description,
  confirmLabel,
  onConfirm,
  disabled,
  danger,
  children,
}: {
  label: string;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  disabled?: boolean;
  danger?: boolean;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" size="sm" variant={danger ? "danger" : "secondary"} disabled={disabled} onClick={() => setOpen(true)}>
        {children ?? label}
      </Button>
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        onConfirm={() => {
          setOpen(false);
          onConfirm();
        }}
        title={title}
        description={description}
        confirmLabel={confirmLabel}
        tone={danger ? "danger" : "default"}
        confirmVariant={danger ? "danger" : "primary"}
      />
    </>
  );
}

export function useLostAccess() {
  const [lost, setLost] = useState<Problem | null>(null);
  const report = useCallback((problem: Problem) => {
    setLost(problem);
    void refreshIdentity();
  }, []);
  return { lost, report };
}
