"use client";
import { CircleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/feedback";
import { counted } from "@/lib/utils";
import { marksText, type Equalize, type Issue } from "./paper-model";

/** Says exactly which marks one click would change, then changes them. */
export function EqualizeMarks({ issue, equalize, onApply }: { issue?: Issue; equalize: Equalize; onApply: () => void }) {
  const list = equalize.changes.map((c) => `question ${c.number} (now ${marksText(c.from)})`);
  return (
    <Callout
      tone="warning"
      title={issue?.text ?? "Optional questions must have equal marks."}
      action={
        <Button size="sm" onClick={onApply}>
          Set all to {marksText(equalize.target)}
        </Button>
      }
    >
      {issue?.hint} The paper cannot be saved until they match. One click changes {counted(list.length, "question")} to{" "}
      {marksText(equalize.target)}: {list.join(", ")}. Nothing else changes. You can also edit the marks yourself.
    </Callout>
  );
}

/** What is left to do, each item once, leading to the place where it is done. */
export function IssueList({ issues, onOpen }: { issues: Issue[]; onOpen: (issue: Issue) => void }) {
  if (!issues.length) return null;
  return (
    <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
      {issues.map((issue) => (
        <li key={issue.text} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-sm">
          <CircleAlert className={issue.blocking ? "size-4 shrink-0 text-red-600 dark:text-red-400" : "size-4 shrink-0 text-amber-700 dark:text-amber-300"} aria-hidden />
          <span className="min-w-0 flex-1 basis-48 wrap-anywhere">
            <span className="font-semibold text-fg">{issue.text}</span>
            {issue.hint && <span className="block">{issue.hint}</span>}
            {issue.blocking && <span className="block text-xs">The paper cannot be saved until this is fixed.</span>}
          </span>
          <Button size="sm" variant="secondary" aria-label={"Fix: " + issue.text} onClick={() => onOpen(issue)}>
            Fix
          </Button>
        </li>
      ))}
    </ul>
  );
}
