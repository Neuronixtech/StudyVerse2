"use client";
import { CircleCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Callout, Card, CardHeader, Skeleton } from "@/components/ui/feedback";
import { ruleText } from "@/features/papers/paper-draw";
import { duration, marksText, sectionLabel, shortageText } from "@/features/papers/paper-model";
import type { Problem } from "@/lib/taxonomy-client";
import { FORMAT_LABEL, type Format } from "@/lib/question-bank-client";
import { counted } from "@/lib/utils";
import { planTotals, type Outline, type SupplyCheck, type Totals } from "./blueprint-model";

/** "90 questions · 75 to answer · 300 marks · 3 hours". */
export const totalsText = (t: Totals) =>
  [
    counted(t.presented, "question"),
    t.toAnswer < t.presented && `${t.toAnswer} to answer`,
    marksText(t.total),
    t.minutes && duration(t.minutes),
  ]
    .filter(Boolean)
    .join(" · ");

/** Everything a paper made from this version starts with, section by section. */
export function BlueprintOutline({ outline }: { outline: Outline }) {
  const { labels, sections } = outline;
  const totals = planTotals(sections).sections;
  return (
    <Card>
      <CardHeader title="What it contains" description={totalsText(outline)} />
      <div className="space-y-4 px-4 py-4 text-sm sm:px-5">
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
          <div className="min-w-0">
            <dt className="text-slate-500">Subjects</dt>
            <dd className="font-medium text-fg wrap-anywhere">{outline.subjects.map((id) => labels[id]).join(", ") || "All subjects of the syllabus"}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Maximum marks</dt>
            <dd className="font-medium text-fg">{outline.maximum == null ? "Not set" : marksText(outline.maximum)}</dd>
          </div>
        </dl>
        {outline.instructions.trim() && (
          <div>
            <h3 className="text-slate-500">General instructions</h3>
            <p className="whitespace-pre-line text-fg wrap-anywhere">{outline.instructions}</p>
          </div>
        )}
      </div>
      <ol className="divide-y divide-line border-t border-line">
        {sections.map((s, i) => (
          <li key={i} className="space-y-2 px-4 py-4 text-sm sm:px-5">
            <h3 className="text-base font-bold wrap-anywhere">{sectionLabel(s, i)}</h3>
            <p>
              {[
                (s.offeringId && labels[s.offeringId]) || "Any subject",
                s.format ? FORMAT_LABEL[s.format as Format] : "Any format",
                s.answerCount && s.answerCount < totals[i].presented
                  ? `Answer any ${s.answerCount} of ${counted(totals[i].presented, "question")}`
                  : counted(totals[i].presented, "question"),
                `${marksText(s.marks)} each`,
                s.negative ? `${marksText(s.negative)} deducted for a wrong answer` : "no negative marks",
              ].join(" · ")}
            </p>
            {s.instructions.trim() && <p className="whitespace-pre-line wrap-anywhere">{s.instructions}</p>}
            {s.rules.length > 0 && (
              <ul className="list-disc space-y-1 pl-5">
                {s.rules.map((r, n) => (
                  <li key={n} className="wrap-anywhere">
                    <strong className="text-fg">{counted(r.count, "question")}</strong> · {ruleText(r, labels, s.offeringId, s.format)}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
        {!sections.length && <li className="px-5 py-6 text-sm">No sections yet.</li>}
      </ol>
    </Card>
  );
}

/** Whether the question bank can fill every section now, and what is short if it cannot. */
export function SupplyResult({
  check,
  problem,
  sections,
  advice,
  onRetry,
}: {
  check?: SupplyCheck;
  problem?: Problem;
  sections: { title: string }[];
  /** What the reader can do about a shortage. */
  advice: string;
  onRetry: () => void;
}) {
  const again = (
    <Button size="sm" variant="secondary" onClick={onRetry}>
      Check again
    </Button>
  );
  if (problem)
    return (
      <Callout tone="danger" title="Question availability could not be checked" action={again}>
        {problem.status === 429 ? "There were too many requests. Wait a minute, then check again." : problem.message}
      </Callout>
    );
  if (!check) return <Skeleton className="h-16 w-full" />;
  if (check.state === "SELECTED")
    return (
      <Callout tone="success" icon={<CircleCheck />} title="Enough questions for every section">
        The question bank can fill all sections now, without repeating a question.
      </Callout>
    );
  return (
    <Callout tone="warning" title={check.state === "INFEASIBLE" ? "Not enough questions for every section now" : "Availability could not be confirmed"} action={again}>
      <ul className="space-y-1">
        {check.shortages.map((s) => {
          const { text } = shortageText(s, { sections }, { asked: sections.length });
          return <li key={text}>{text}</li>;
        })}
      </ul>
      <p className="mt-2">{advice}</p>
    </Callout>
  );
}
