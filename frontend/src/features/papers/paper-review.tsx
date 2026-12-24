"use client";
import { CircleCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Callout, Card, CardHeader } from "@/components/ui/feedback";
import { DIFFICULTIES, DIFFICULTY_LABEL } from "@/lib/question-bank-client";
import { EqualizeMarks, IssueList } from "./paper-issues";
import { points, type Issue, type Printable, type summary } from "./paper-model";
import { PaperPreview } from "./paper-preview";

const tally = (values: string[]) => [...new Set(values)].map((v) => `${v} ${values.filter((w) => w === v).length}`).join(" · ");

/** Step 3: what is left to do, how the marks add up, and the paper itself. */
export function PaperReview({
  paper,
  score,
  onOpen,
  onEqualize,
  onPreview,
  previewDisabled,
}: {
  paper: Printable;
  score: ReturnType<typeof summary>;
  onOpen: (issue: Issue) => void;
  onEqualize: (section: number) => void;
  onPreview: () => void;
  previewDisabled: boolean;
}) {
  const questions = paper.sections.flatMap((s) => s.questions);
  const optional = score.problems.filter((p) => p.equalize);
  const levels = [...DIFFICULTIES.map((d) => ({ key: d as string | null, label: DIFFICULTY_LABEL[d] })), { key: null, label: "Not set" }];
  const difference = paper.maximum == null ? 0 : score.total - paper.maximum;
  return (
    <div className="space-y-5">
      {score.problems.length ? (
        <section className="space-y-3" aria-labelledby="left-to-do">
          <h3 id="left-to-do" className="font-bold">
            Before this paper is ready
          </h3>
          {optional.map((p) => (
            <EqualizeMarks key={p.text} issue={p} equalize={p.equalize!} onApply={() => onEqualize(p.section!)} />
          ))}
          <IssueList issues={score.problems.filter((p) => !p.equalize)} onOpen={onOpen} />
        </section>
      ) : (
        <Callout tone="success" icon={<CircleCheck />} title="Everything adds up">
          Read the paper below once more, then save it.
        </Callout>
      )}

      <Card>
        <CardHeader title="Marks" description="Only you see this. It is not printed." />
        <div className="space-y-3 p-4 text-sm sm:p-5">
          <table className="w-full text-left">
            <thead className="text-xs text-slate-500">
              <tr>
                <th className="py-1.5 pr-2 font-semibold">Section</th>
                <th className="px-2 py-1.5 text-right font-semibold">Questions</th>
                <th className="px-2 py-1.5 text-right font-semibold">To answer</th>
                <th className="py-1.5 pl-2 text-right font-semibold">Marks</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {score.sections.map((s, i) => (
                <tr key={i} className="border-t border-line">
                  <th scope="row" className="py-2 pr-2 font-medium text-fg wrap-anywhere">
                    {s.label}
                  </th>
                  <td className="px-2 py-2 text-right">{s.presented}</td>
                  <td className="px-2 py-2 text-right">{s.answered}</td>
                  <td className="py-2 pl-2 text-right">
                    {points(s.total)}
                    {s.equalize && "*"}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="font-bold text-fg tabular-nums">
              <tr className="border-t-2 border-line-strong">
                <th scope="row" className="py-2 pr-2">
                  Calculated
                </th>
                <td className="px-2 py-2 text-right">{score.presented}</td>
                <td className="px-2 py-2 text-right">{score.answered}</td>
                <td className="py-2 pl-2 text-right">{points(score.total)}</td>
              </tr>
              {paper.maximum != null && (
                <tr>
                  <th scope="row" colSpan={3} className="py-2 pr-2">
                    Maximum marks entered{difference ? ` (${points(Math.abs(difference))} ${difference > 0 ? "less" : "more"} than calculated)` : ""}
                  </th>
                  <td className="py-2 pl-2 text-right">{points(paper.maximum)}</td>
                </tr>
              )}
            </tfoot>
          </table>
          {optional.length > 0 && <p>* Assumes equal marks for the optional questions, as suggested above.</p>}
          {questions.length > 0 && (
            <dl className="grid gap-x-6 gap-y-2 border-t border-line pt-3 sm:grid-cols-2">
              <div className="min-w-0">
                <dt className="text-slate-500">Questions by subject</dt>
                <dd className="font-medium text-fg wrap-anywhere">
                  {tally(questions.map((q) => paper.version.offerings.find((o) => o.id === q.offeringId)?.label ?? "Other"))}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Questions by difficulty</dt>
                <dd className="font-medium text-fg">
                  {levels
                    .map((l) => ({ ...l, n: questions.filter((q) => (q.difficulty ?? null) === l.key).length }))
                    .filter((l) => l.n)
                    .map((l) => `${l.label} ${l.n}`)
                    .join(" · ")}
                </dd>
              </div>
            </dl>
          )}
        </div>
      </Card>

      <section className="space-y-3" aria-labelledby="as-printed">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 id="as-printed" className="font-bold">
            As candidates will see it
          </h3>
          <Button variant="secondary" size="sm" disabled={previewDisabled} onClick={onPreview}>
            Save and Preview
          </Button>
        </div>
        <PaperPreview paper={paper} embedded />
      </section>
    </div>
  );
}
