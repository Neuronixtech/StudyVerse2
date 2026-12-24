"use client";
import { useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronDown, Dices, Plus, Settings2, TriangleAlert } from "lucide-react";
import { Button, IconButton } from "@/components/ui/button";
import { Callout, Card, CardHeader } from "@/components/ui/feedback";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { QuestionSummary } from "@/features/question-bank/question-preview";
import { FORMATS, FORMAT_LABEL, type PassageView } from "@/lib/question-bank-client";
import { counted, cn } from "@/lib/utils";
import { Amount } from "./amount";
import { compatible, groups, marksText, sectionLabel, swap, type Section, type Selection, type summary } from "./paper-model";

type Score = ReturnType<typeof summary>;

/** Tabs where they fit; a list on phones and for papers with many sections. */
export function SectionNav({
  sections,
  score,
  current,
  onChoose,
  onAdd,
  count = (s) => s.questions.length,
}: {
  sections: Section[];
  score: { problems: { section?: number }[]; sections: { total: number }[] };
  current: number;
  onChoose: (index: number) => void;
  onAdd: () => void;
  /** How many questions a section shows as having. */
  count?: (section: Section) => number;
}) {
  const tabs = sections.length <= 6;
  const attention = (i: number) => score.problems.some((p) => p.section === i);
  return (
    <div className="flex items-end gap-2 md:flex-wrap md:gap-3">
      <Field label="Current section" className={cn("min-w-0 flex-1", tabs && "md:hidden")}>
        {(p) => (
          <Select {...p} value={current} onChange={(e) => onChoose(Number(e.target.value))}>
            {sections.map((s, i) => (
              <option key={i} value={i}>
                {i + 1}. {sectionLabel(s, i)} ({count(s)})
              </option>
            ))}
          </Select>
        )}
      </Field>
      {tabs && (
        <nav aria-label="Sections" className="hidden min-w-0 flex-1 flex-wrap gap-2 md:flex">
          {sections.map((s, i) => (
            <button
              key={i}
              type="button"
              aria-current={i === current ? "true" : undefined}
              onClick={() => onChoose(i)}
              className={cn(
                "max-w-64 rounded-lg border px-3.5 py-2 text-left text-sm transition-colors",
                i === current
                  ? "border-brand-600 bg-brand-50 text-brand-800 dark:border-brand-400 dark:bg-brand-400/10 dark:text-brand-200"
                  : "border-line-strong bg-surface hover:border-brand-300",
              )}
            >
              <span className={cn("block truncate font-semibold", i !== current && "text-fg")} title={sectionLabel(s, i)}>
                {sectionLabel(s, i)}
              </span>
              <span className="flex items-center gap-1.5 text-xs">
                {counted(count(s), "question")} · {marksText(score.sections[i].total)}
                {attention(i) && <TriangleAlert className="size-3.5 text-amber-700 dark:text-amber-300" aria-label="needs attention" />}
              </span>
            </button>
          ))}
        </nav>
      )}
      <Button variant="secondary" className="shrink-0" disabled={sections.length >= 100} onClick={onAdd}>
        <Plus aria-hidden /> Add section
      </Button>
    </div>
  );
}

/** The section's name, how it is answered and scored, and its settings on request. */
export function SectionSettings({
  section,
  index,
  count,
  subjects,
  open,
  onToggle,
  change,
  onMove,
  onRemove,
}: {
  section: Section;
  index: number;
  count: number;
  subjects: { id: string; label: string }[];
  open: boolean;
  onToggle: () => void;
  change: (patch: Partial<Section>) => void;
  onMove: (delta: number) => void;
  onRemove: () => void;
}) {
  const n = section.questions.length;
  const own = section.questions.filter((q) => q.marks != null && q.marks !== section.marks).length;
  const label = sectionLabel(section, index);
  const facts = [
    subjects.find((s) => s.id === section.offeringId)?.label ?? "Any subject",
    section.format ? FORMAT_LABEL[section.format as keyof typeof FORMAT_LABEL] : "Any format",
    `${marksText(section.marks)} each`,
    section.negative ? `−${marksText(section.negative)} if wrong` : "no negative marks",
    section.answerCount ? `answer any ${section.answerCount}` : "answer all",
  ];
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
        <div className="min-w-0 flex-1 basis-60">
          <h3 className="font-bold wrap-anywhere">{label}</h3>
          <p className="text-sm">{facts.join(" · ")}</p>
        </div>
        <Button variant="secondary" size="sm" aria-expanded={open} onClick={onToggle}>
          <Settings2 aria-hidden /> Section settings <ChevronDown className={cn("transition-transform", open && "rotate-180")} aria-hidden />
        </Button>
      </div>
      {open && (
        <div className="space-y-4 border-t border-line p-4 sm:p-5">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Section title" className="min-w-0">
              {(p) => <Input {...p} maxLength={160} value={section.title} onChange={(e) => change({ title: e.target.value })} />}
            </Field>
            <Field label="Section subject" className="min-w-0">
              {(p) => (
                <Select {...p} value={section.offeringId ?? ""} onChange={(e) => change({ offeringId: e.target.value || null })}>
                  <option value="">Any paper subject</option>
                  {subjects.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Question format" className="min-w-0">
              {(p) => (
                <Select {...p} value={section.format ?? ""} onChange={(e) => change({ format: e.target.value || null })}>
                  <option value="">Any format</option>
                  {FORMATS.map((f) => (
                    <option key={f} value={f}>
                      {FORMAT_LABEL[f]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Amount
              label="Marks per question"
              hint={
                own
                  ? `${counted(own, "question")} ${own === 1 ? "has its" : "have their"} own marks and ${own === 1 ? "does" : "do"} not follow this.`
                  : "Used for every question unless you give one its own marks."
              }
              required
              min={1}
              empty={0}
              value={section.marks}
              onChange={(v) => change({ marks: v ?? 0 })}
            />
            <Amount
              label="Negative marks"
              hint="Deducted for a wrong answer. 0 for none."
              required
              empty={0}
              value={section.negative}
              onChange={(v) => change({ negative: v ?? 0 })}
            />
            <Field
              label="Questions to answer"
              hint={section.answerCount ? "Candidates choose. These questions must carry equal marks." : "Leave empty if candidates answer every question."}
              className="min-w-0"
            >
              {(p) => (
                <Input
                  {...p}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={300}
                  placeholder="All"
                  value={section.answerCount ?? ""}
                  onChange={(e) => change({ answerCount: e.target.value ? Number(e.target.value) : null })}
                />
              )}
            </Field>
            <Field label="Section instructions" className="min-w-0 sm:col-span-2 lg:col-span-3">
              {(p) => (
                <Textarea
                  {...p}
                  className="min-h-16"
                  maxLength={4000}
                  placeholder="Optional. How many to answer and the marks are printed for you."
                  value={section.instructions}
                  onChange={(e) => change({ instructions: e.target.value })}
                />
              )}
            </Field>
          </div>
          <div className="flex flex-wrap gap-2 border-t border-line pt-4">
            <Button size="sm" variant="secondary" disabled={!index} onClick={() => onMove(-1)}>
              Section up
            </Button>
            <Button size="sm" variant="secondary" disabled={index === count - 1} onClick={() => onMove(1)}>
              Section down
            </Button>
            <Button size="sm" variant="ghost" className="text-red-700 dark:text-red-300" onClick={onRemove}>
              Remove section{n ? ` and its ${counted(n, "question")}` : ""}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

/** The section's questions in paper order, numbered as they will be printed. */
export function SelectedQuestions({
  sections,
  current,
  score,
  passages,
  replacing,
  subjects,
  problem,
  change,
  onReplace,
  onRedraw,
  onRemove,
  onMoveTo,
}: {
  sections: Section[];
  current: number;
  score: Score["sections"][number];
  passages: Record<string, PassageView>;
  replacing: string | null;
  subjects: { id: string; label: string }[];
  /** Why a question could not be replaced at random. */
  problem?: ReactNode;
  change: (questions: Selection[]) => void;
  onReplace: (itemId: string | null) => void;
  /** Absent where nothing new can be drawn. */
  onRedraw?: (itemId: string) => void;
  onRemove: (itemId: string, number: number) => void;
  onMoveTo: (group: Selection[], destination: number) => void;
}) {
  const section = sections[current];
  const [open, setOpen] = useState<string | null>(null);
  const grouped = groups(section.questions);
  let number = score.first - 1;
  const arrow = (up: boolean, name: string, disabled: boolean, onClick: () => void) => (
    <IconButton size="md" variant="ghost" label={name} disabled={disabled} onClick={onClick}>
      {up ? <ArrowUp aria-hidden /> : <ArrowDown aria-hidden />}
    </IconButton>
  );
  return (
    // Stays beside a long question list, scrolling on its own.
    <Card className="min-w-0 self-start lg:sticky lg:top-40 lg:max-h-[calc(100dvh-11rem)] lg:overflow-y-auto [@media(max-height:500px)]:static [@media(max-height:500px)]:max-h-none">
      <CardHeader
        title={`Selected questions (${section.questions.length})`}
        description={section.questions.length ? `${score.answered} to answer · ${marksText(score.total)}${score.equalize ? " once the marks are equal" : ""}` : undefined}
      />
      {replacing && (
        <Callout
          className="m-4"
          action={
            <Button size="sm" variant="secondary" onClick={() => onReplace(null)}>
              Cancel replacement
            </Button>
          }
        >
          Choose the replacement in the question bank. It takes this question&apos;s place and marks.
        </Callout>
      )}
      {problem && <div className="p-4">{problem}</div>}
      {!grouped.length && (
        <p className="px-5 py-10 text-center text-sm">
          <span className="font-semibold text-fg">No questions selected in this section.</span> Tick questions in the question bank or draw them at random.
        </p>
      )}
      <ol className="divide-y divide-line">
        {grouped.map((group, g) => {
          const shared = group.length > 1;
          const passageId = group[0].passageId;
          const from = number + 1,
            to = number + group.length;
          const moveGroup = (delta: number) => change(swap(grouped, g, g + delta).flat());
          const span = shared ? `questions ${from} to ${to}` : `question ${from}`;
          return (
            <li key={passageId ?? group[0].itemId} className={cn(passageId && "border-l-4 border-l-brand-300 dark:border-l-brand-400/50")}>
              {passageId && (
                <div className="flex items-center gap-1 pt-3 pr-2 pl-4 text-xs">
                  <p className="min-w-0 flex-1 wrap-anywhere">
                    <strong className="text-fg">Shared passage group</strong> · {passages[passageId]?.title ?? "Passage"}
                  </p>
                  {shared && arrow(true, `Move ${span} up`, !g, () => moveGroup(-1))}
                  {shared && arrow(false, `Move ${span} down`, g === grouped.length - 1, () => moveGroup(1))}
                </div>
              )}
              {group.map((q, index) => {
                const n = ++number;
                const within = (delta: number) =>
                  change(grouped.flatMap((items, i) => (i === g ? swap(items, index, index + delta) : items)));
                const own = q.marks != null && q.marks !== section.marks;
                const destinations = sections.flatMap((s, i) =>
                  i !== current && group.every((x) => compatible(s, x)) ? [{ i, label: sectionLabel(s, i) }] : [],
                );
                return (
                  <div key={q.itemId} className={cn("space-y-1.5 py-3 pr-2 pl-4", replacing === q.itemId && "bg-sky-50 dark:bg-sky-500/10")}>
                    <div className="flex gap-2">
                      <span className="min-w-6 shrink-0 text-sm font-bold text-fg">{n}.</span>
                      <div className="min-w-0 flex-1 pr-2">
                        {q.content ? (
                          <QuestionSummary question={q.content} stemOnly />
                        ) : q.content === null ? (
                          <p className="text-sm font-semibold text-red-700 dark:text-red-300">
                            This question is no longer available. Replace or remove it.
                          </p>
                        ) : (
                          <p className="text-sm">{q.excerpt}</p>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-1 pl-8">
                      <p className="mr-auto min-w-0 text-xs">
                        <strong className="text-fg">{marksText(q.marks ?? section.marks)}</strong> {own ? "set for this question" : "from the section"}
                        {" · "}
                        {subjects.find((s) => s.id === q.offeringId)?.label ?? ""}
                        {q.generationId && (
                          <>
                            {" · "}
                            <Dices className="inline size-3.5" aria-hidden /> drawn at random
                          </>
                        )}
                      </p>
                      {arrow(true, shared ? `Move question ${n} earlier in its passage` : `Move question ${n} up`, shared ? !index : !g, () =>
                        shared ? within(-1) : moveGroup(-1),
                      )}
                      {arrow(
                        false,
                        shared ? `Move question ${n} later in its passage` : `Move question ${n} down`,
                        shared ? index === group.length - 1 : g === grouped.length - 1,
                        () => (shared ? within(1) : moveGroup(1)),
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-expanded={open === q.itemId}
                        aria-label={"Options for question " + n}
                        onClick={() => setOpen(open === q.itemId ? null : q.itemId)}
                      >
                        Options <ChevronDown className={cn("transition-transform", open === q.itemId && "rotate-180")} aria-hidden />
                      </Button>
                    </div>
                    {open === q.itemId && (
                      <div className="ml-0 space-y-3 rounded-lg border border-line bg-slate-50 p-3 sm:ml-8 dark:bg-white/5">
                        <div className="grid gap-3 sm:grid-cols-2">
                          <Amount
                            label={"Marks for question " + n}
                            hint={`Empty uses the section's ${marksText(section.marks)}.`}
                            placeholder={marksText(section.marks)}
                            min={1}
                            value={q.marks}
                            onChange={(marks) => change(section.questions.map((a) => (a.itemId === q.itemId ? { ...a, marks } : a)))}
                          />
                          {sections.length > 1 && (
                            <Field
                              label="Move to section"
                              className="min-w-0"
                              hint={
                                !destinations.length
                                  ? "No other section accepts this subject and format."
                                  : shared
                                    ? `All ${group.length} questions of this passage move together.`
                                    : undefined
                              }
                            >
                              {(p) => (
                                <Select {...p} value="" disabled={!destinations.length} onChange={(e) => onMoveTo(group, Number(e.target.value))}>
                                  <option value="">Choose a section…</option>
                                  {destinations.map((d) => (
                                    <option key={d.i} value={d.i}>
                                      {d.label}
                                    </option>
                                  ))}
                                </Select>
                              )}
                            </Field>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <Button size="sm" variant="secondary" aria-label={"Replace question " + n} onClick={() => onReplace(q.itemId)}>
                            Replace
                          </Button>
                          {onRedraw && (
                            <Button
                              size="sm"
                              variant="secondary"
                              aria-label={shared ? `Replace ${span} at random` : `Replace question ${n} at random`}
                              onClick={() => onRedraw(q.itemId)}
                            >
                              <Dices aria-hidden /> {shared ? `Replace all ${group.length} at random` : "Replace at random"}
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-red-700 dark:text-red-300"
                            aria-label={"Remove question " + n}
                            onClick={() => onRemove(q.itemId, n)}
                          >
                            Remove
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </li>
          );
        })}
      </ol>
    </Card>
  );
}
