"use client";
import { useEffect, useState, type ReactNode } from "react";
import { ChevronDown, Dices, Plus, Trash2, TriangleAlert } from "lucide-react";
import { Button, IconButton } from "@/components/ui/button";
import { Callout, Card, CardHeader } from "@/components/ui/feedback";
import { Checkbox, Field, Input, Segmented, Select } from "@/components/ui/form";
import { useLoad } from "@/features/taxonomy/taxonomy-shared";
import {
  DIFFICULTIES,
  DIFFICULTY_LABEL,
  FORMATS,
  FORMAT_LABEL,
  LANGUAGES,
  LANGUAGE_LABEL,
  SOURCE_KINDS,
  SOURCE_LABEL,
  STRUCTURES,
  STRUCTURE_LABEL,
  questionBank,
  type BankOutline,
  type Format,
  type Language,
} from "@/lib/question-bank-client";
import type { Problem } from "@/lib/taxonomy-client";
import { counted, cn } from "@/lib/utils";
import {
  REUSE_WHEN,
  RULE_LIMIT,
  drawApi,
  drawScope,
  drawnIn,
  newRule,
  pickedIn,
  ruleTotal,
  ruleValid,
  sectionLabel,
  shortageText,
  withDifficulty,
  type Draft,
  type DrawRequest,
  type Rule,
  type RuleCount,
  type Section,
  type Shortage,
} from "./paper-model";

type Outline = BankOutline["subjects"];

/** The section's selection rules, what each could choose from now, and the draw itself. */
export function PaperDraw({
  draft,
  index,
  label,
  subjects,
  open,
  onOpen,
  change,
  onDraw,
  children,
}: {
  draft: Draft;
  index: number;
  label: string;
  /** Subjects of this paper. */
  subjects: { id: string; label: string }[];
  /** The rule being edited. */
  open: number | null;
  onOpen: (rule: number | null) => void;
  change: (rules: Rule[]) => void;
  onDraw: (sections: number[]) => void;
  /** Why the last draw chose nothing. */
  children?: ReactNode;
}) {
  const section = draft.sections[index];
  const rules = section.rules ?? [];
  const outline = useLoad(draft.versionId || null, () => questionBank.outline(draft.versionId));
  const facets = useLoad(`facets:${draft.categoryId}`, () => questionBank.facets(draft.categoryId));
  const counts = useCounts(draft, index);
  const filling = !!draft.template;
  const drawn = drawnIn(section).length;
  const picked = pickedIn(section).length;
  const total = ruleTotal(rules);
  const placed = filling ? counts.placed : 0;
  const needed = Math.max(0, total - (placed ?? 0));
  const withRules = draft.sections.flatMap((s, i) => (s.rules?.length ? [i] : []));
  // A template paper is finished section by section, so what is already full is left alone.
  const short = filling ? withRules.filter((i) => draft.sections[i].questions.length < ruleTotal(draft.sections[i].rules)) : [];
  const together = short.length ? short : withRules;
  return (
    <Card className="min-w-0 self-start">
      <CardHeader
        title={"Draw questions for " + label}
        description="Each rule says how many questions to draw and what they must match. No question appears twice in a paper."
      />
      {(outline.problem ?? facets.problem) && (
        <Callout
          tone="warning"
          className="m-4"
          action={
            <Button size="sm" variant="secondary" onClick={() => [outline, facets].forEach((l) => l.problem && l.reload())}>
              Try again
            </Button>
          }
        >
          Some choices could not be loaded.
        </Callout>
      )}
      <RuleList
        rules={rules}
        section={section}
        subjects={subjects}
        outline={outline.data?.subjects}
        exams={facets.data?.exams ?? []}
        years={facets.data?.years ?? []}
        open={open}
        onOpen={onOpen}
        change={change}
        count={counts.of}
        matches={(rule, i) => <Matches rule={rule} count={counts.of(i)} counts={counts} when={REUSE_WHEN[draft.reuse.policy]} />}
      />
      <div className="space-y-4 border-t border-line p-4 empty:hidden sm:p-5">
        {children}
        {rules.length > 0 && (
          <div className="space-y-3">
            <p className="text-sm empty:hidden">
              {picked > 0 &&
                (filling
                  ? `The ${counted(picked, "question")} you picked ${picked === 1 ? "stays" : "stay"}${placed === undefined ? "" : `, and ${placed === picked ? (picked === 1 ? "counts" : "all count") : `${placed} of them ${placed === 1 ? "counts" : "count"}`} towards these rules`}. `
                  : `The ${counted(picked, "question")} you picked ${picked === 1 ? "stays" : "stay"}, in addition to these rules. `)}
              {drawn > 0 && `A new draw replaces the ${counted(drawn, "drawn question")}.`}
            </p>
            <div className="flex flex-wrap gap-2">
              {/* Nothing to draw where the questions picked already fill every rule. */}
              <Button disabled={!needed} onClick={() => onDraw([index])}>
                <Dices aria-hidden /> {total && !needed ? "Every rule is filled" : `Draw ${counted(needed, "question")}${drawn ? " again" : ""}`}
              </Button>
              {together.length > 1 && (
                <Button variant="secondary" onClick={() => onDraw(together)}>
                  {short.length ? `Draw all ${short.length} unfinished sections` : `Draw all ${withRules.length} sections with rules`}
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}

/** A section's rules, each in words with its settings on request. */
export function RuleList({
  rules,
  section,
  subjects,
  outline,
  exams,
  years,
  open,
  onOpen,
  change,
  count,
  matches,
  note,
}: {
  rules: Rule[];
  section: Pick<Section, "offeringId" | "format">;
  subjects: { id: string; label: string }[];
  outline: Outline | undefined;
  exams: string[];
  years: number[];
  open: number | null;
  onOpen: (rule: number | null) => void;
  change: (rules: Rule[]) => void;
  /** What a rule could choose from now, where that is known. */
  count?: (rule: number) => RuleCount | undefined;
  matches?: (rule: Rule, at: number) => ReactNode;
  /** What someone must know or decide about a rule. */
  note?: (rule: Rule, at: number) => ReactNode;
}) {
  return (
    <>
      {!rules.length && (
        <p className="px-5 pt-8 text-center text-sm">
          <span className="font-semibold text-fg">No rules for this section yet.</span> Add one to {matches ? "draw" : "ask for"}, for example, 10 questions
          of two chapters.
        </p>
      )}
      <ol className="divide-y divide-line">
        {rules.map((rule, i) => (
          <li key={i} className="space-y-3 px-4 py-4 sm:px-5">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1 text-sm">
                <h4 className="font-bold text-fg">
                  Rule {i + 1} · {ruleValid(rule) ? counted(rule.count, "question") : "enter a number"}
                </h4>
                <p className="wrap-anywhere">{ruleText(rule, namesIn(outline, subjects), section.offeringId, section.format)}</p>
                {matches?.(rule, i)}
              </div>
              <Button
                size="sm"
                variant="ghost"
                aria-expanded={open === i}
                aria-label={`${open === i ? "Close" : "Edit"} rule ${i + 1}`}
                onClick={() => onOpen(open === i ? null : i)}
              >
                {open === i ? "Close" : "Edit"} <ChevronDown className={cn("transition-transform", open === i && "rotate-180")} aria-hidden />
              </Button>
              <IconButton
                size="md"
                variant="ghost"
                label={`Remove rule ${i + 1}`}
                onClick={() => {
                  change(rules.filter((_, n) => n !== i));
                  onOpen(null);
                }}
              >
                <Trash2 aria-hidden />
              </IconButton>
            </div>
            {note?.(rule, i)}
            {open === i && (
              <RuleFields
                rule={rule}
                count={count?.(i)}
                outline={outline ?? []}
                subjects={subjects}
                exams={exams}
                years={years}
                fixedSubject={section.offeringId}
                fixedFormat={section.format}
                change={(next) => change(rules.map((r, n) => (n === i ? next : r)))}
              />
            )}
          </li>
        ))}
      </ol>
      <div className="px-4 pb-4 sm:px-5">
        <Button
          size="sm"
          variant={rules.length ? "secondary" : "primary"}
          disabled={rules.length >= RULE_LIMIT}
          onClick={() => {
            change([...rules, newRule()]);
            onOpen(rules.length);
          }}
        >
          <Plus aria-hidden /> {rules.length ? "Add another rule" : "Add a rule"}
        </Button>
      </div>
    </>
  );
}

/** Counts follow the rules after a pause in editing. The numbers asked for do not affect them,
 * except where picked questions count towards the rules. */
function useCounts(draft: Draft, index: number) {
  const scope = drawScope(draft, [index]);
  const place = scope.sections[index];
  if (!scope.fill) place.rules = place.rules?.map((r) => ({ ...r, count: 1, difficulty: null })) ?? null;
  const wanted = place.rules?.every(ruleValid) ? JSON.stringify(scope) : null;
  const [key, setKey] = useState(wanted);
  useEffect(() => {
    const t = setTimeout(() => setKey(wanted), 400);
    return () => clearTimeout(t);
  }, [wanted]);
  const load = useLoad(key, () => drawApi.availability(JSON.parse(key!) as DrawRequest));
  const current = key === wanted ? load.data : undefined;
  return {
    of: (rule: number) => current?.items.find((c) => c.rule === rule),
    placed: current?.items.reduce((n, c) => n + c.placed, 0),
    waiting: wanted !== null,
    problem: key === wanted ? load.problem : undefined,
    reload: load.reload,
  };
}

function Matches({ rule, count, counts, when }: { rule: Rule; count?: RuleCount; /** Completes "used …". */ when: string; counts: { problem?: Problem; waiting: boolean; reload: () => void } }) {
  if (counts.problem)
    return (
      <p>
        Matching questions could not be counted.{" "}
        <button type="button" className="font-semibold text-brand-700 underline dark:text-brand-300" onClick={counts.reload}>
          Count again
        </button>
      </p>
    );
  if (!count) return <p>{counts.waiting ? "Counting matches…" : "Matches are counted once every rule has a number."}</p>;
  const { difficulty } = rule;
  const { placed } = count;
  const missing = difficulty ? DIFFICULTIES.reduce((n, d) => n + Math.max(0, difficulty[d] - count.difficulty[d]), 0) : rule.count - count.available;
  const short = missing > placed;
  const languages = LANGUAGES.filter((l) => count.language[l]);
  return (
    <>
      <p className={cn("font-semibold", short ? "text-amber-800 dark:text-amber-200" : "text-emerald-700 dark:text-emerald-300")}>
        {short && <TriangleAlert className="mr-1 inline size-4" aria-hidden />}
        {placed > 0 && `${placed} of ${rule.count} filled by your own questions; `}
        {count.available
          ? `${counted(count.available, placed ? "more" : "question", placed ? "more" : undefined)} ${count.available === 1 ? "matches" : "match"}`
          : placed
            ? "no other matches"
            : "No question matches"}
        {short && count.available > 0 && ", too few for this rule"}
      </p>
      {count.unprintable > 0 && (
        <p>
          {count.unprintable} more {count.unprintable === 1 ? "is" : "are"} left out: in another language, or with a symbol that cannot be printed. Papers are printed in English only.
        </p>
      )}
      {count.usedBefore > 0 && (
        <p>
          {count.usedBefore} more {count.usedBefore === 1 ? "is" : "are"} left out: used {when}.
        </p>
      )}
      {!rule.language && languages.length > 1 && (
        <p className="text-amber-800 dark:text-amber-200">
          In {languages.map((l) => `${LANGUAGE_LABEL[l]} (${count.language[l]})`).join(" and ")}. Choose a language to avoid mixing them.
        </p>
      )}
    </>
  );
}

const toggled = <T,>(list: T[], value: T) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);

function RuleFields({
  rule,
  count,
  outline,
  subjects,
  exams,
  years,
  fixedSubject,
  fixedFormat,
  change,
}: {
  rule: Rule;
  count?: RuleCount;
  outline: Outline;
  subjects: { id: string; label: string }[];
  exams: string[];
  years: number[];
  fixedSubject: string | null;
  fixedFormat: string | null;
  change: (rule: Rule) => void;
}) {
  const [more, setMore] = useState(
    () => !!(rule.topicIds.length || rule.formats.length || rule.structures.length || rule.sources.length || rule.pyqExam || rule.pyqYear) || rule.pyq !== null,
  );
  const set = (patch: Partial<Rule>) => change({ ...rule, ...patch });
  const chapters = outline.find((s) => s.id === (fixedSubject ?? rule.offeringId))?.chapters;
  const topics = rule.chapterIds.length === 1 ? chapters?.find((c) => c.id === rule.chapterIds[0])?.topics : undefined;
  const { difficulty } = rule;
  const whole = (value: string) => Math.max(0, Math.trunc(Number(value)) || 0);
  return (
    <div className="@container space-y-4 rounded-lg border border-line bg-slate-50 p-3 sm:p-4 dark:bg-white/5">
      <div className="space-y-3">
        <Segmented
          className="flex w-full max-w-sm"
          label="Difficulty"
          value={difficulty ? "exact" : "any"}
          onChange={(v) => {
            if ((v === "exact") === !!difficulty) return;
            const third = Math.floor(rule.count / 3);
            change(withDifficulty(rule, v === "exact" ? { EASY: third, MEDIUM: rule.count - 2 * third, HARD: third } : null));
          }}
          options={[
            { value: "any", label: "Any difficulty" },
            { value: "exact", label: "By difficulty" },
          ]}
        />
        {difficulty ? (
          <div className="grid grid-cols-3 gap-3">
            {DIFFICULTIES.map((d) => (
              <Field key={d} label={DIFFICULTY_LABEL[d]} hint={count && `${count.difficulty[d]} match`} className="min-w-0">
                {(p) => (
                  <Input
                    {...p}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={300}
                    value={difficulty[d] || ""}
                    placeholder="0"
                    onChange={(e) => change(withDifficulty(rule, { ...difficulty, [d]: whole(e.target.value) }))}
                  />
                )}
              </Field>
            ))}
          </div>
        ) : (
          <Field label="Number of questions" className="max-w-40 min-w-0">
            {(p) => (
              <Input
                {...p}
                type="number"
                inputMode="numeric"
                min={1}
                max={300}
                required
                value={rule.count || ""}
                onChange={(e) => set({ count: whole(e.target.value) })}
              />
            )}
          </Field>
        )}
      </div>
      <div className="grid gap-3 @sm:grid-cols-2">
        {fixedSubject ? (
          <p className="self-center text-sm">
            <span className="font-semibold text-fg">Subject</span> · {subjects.find((s) => s.id === fixedSubject)?.label}, set by this section
          </p>
        ) : (
          <Field label="Subject" className="min-w-0">
            {(p) => (
              <Select
                {...p}
                value={rule.offeringId ?? ""}
                onChange={(e) => set({ offeringId: e.target.value || null, chapterIds: [], topicIds: [] })}
              >
                <option value="">Any paper subject</option>
                {rule.offeringId && !subjects.some((s) => s.id === rule.offeringId) && (
                  <option value={rule.offeringId}>{outline.find((s) => s.id === rule.offeringId)?.name ?? "Subject"} (not in this paper)</option>
                )}
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        <Field label="Language" className="min-w-0">
          {(p) => (
            <Select {...p} value={rule.language ?? ""} onChange={(e) => set({ language: LANGUAGES.find((l) => l === e.target.value) ?? null })}>
              <option value="">Any language</option>
              {LANGUAGES.map((l) => (
                <option key={l} value={l}>
                  {LANGUAGE_LABEL[l]}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      {chapters && (
        <Choices
          legend="Chapters"
          none="All chapters"
          items={chapters.map((c) => ({ id: c.id, name: `${c.code} · ${c.name}` }))}
          chosen={rule.chapterIds}
          // With its subject, so the chapters go when the section turns to another one.
          onChange={(chapterIds) => set({ offeringId: fixedSubject ?? rule.offeringId, chapterIds, topicIds: [] })}
        />
      )}
      <Button size="sm" variant="ghost" aria-expanded={more} onClick={() => setMore((m) => !m)}>
        Topics, format, structure and source <ChevronDown className={cn("transition-transform", more && "rotate-180")} aria-hidden />
      </Button>
      {more && (
        <div className="space-y-4">
          {topics?.length ? (
            <Choices
              legend="Topics"
              none="All topics"
              items={topics.map((t) => ({ id: t.id, name: `${t.code} · ${t.name}` }))}
              chosen={rule.topicIds}
              onChange={(topicIds) => set({ topicIds })}
            />
          ) : (
            <p className="text-sm">
              <span className="font-semibold text-fg">Topics</span> · {topics ? "this chapter has none" : "choose one chapter to pick its topics"}
            </p>
          )}
          {fixedFormat ? (
            <p className="text-sm">
              <span className="font-semibold text-fg">Format</span> · {FORMAT_LABEL[fixedFormat as Format]}, set by this section
            </p>
          ) : (
            <Choices
              legend="Format"
              none="Any format"
              items={FORMATS.map((f) => ({ id: f, name: FORMAT_LABEL[f] }))}
              chosen={rule.formats}
              onChange={(formats) => set({ formats })}
            />
          )}
          <Choices
            legend="Structure (all selected)"
            none="Any structure"
            items={STRUCTURES.map((s) => ({ id: s, name: STRUCTURE_LABEL[s] }))}
            chosen={rule.structures}
            onChange={(structures) => set({ structures })}
          />
          <Choices
            legend="Source"
            none="Any source"
            items={SOURCE_KINDS.map((s) => ({ id: s, name: SOURCE_LABEL[s] }))}
            chosen={rule.sources}
            onChange={(sources) => set({ sources })}
          />
          <div className="grid gap-3 @sm:grid-cols-3">
            <Field label="Previous-year questions" className="min-w-0">
              {(p) => (
                <Select
                  {...p}
                  value={rule.pyq === null ? "" : String(rule.pyq)}
                  onChange={(e) => {
                    const pyq = e.target.value === "" ? null : e.target.value === "true";
                    set({ pyq, ...(pyq === false && { pyqExam: null, pyqYear: null }) });
                  }}
                >
                  <option value="">Included</option>
                  <option value="true">Only previous-year</option>
                  <option value="false">None</option>
                </Select>
              )}
            </Field>
            <Field label="PYQ examination" className="min-w-0">
              {(p) => (
                <Select {...p} disabled={rule.pyq === false} value={rule.pyqExam ?? ""} onChange={(e) => set({ pyqExam: e.target.value || null })}>
                  <option value="">Any examination</option>
                  {exams.map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="PYQ year" className="min-w-0">
              {(p) => (
                <Select
                  {...p}
                  disabled={rule.pyq === false}
                  value={rule.pyqYear ?? ""}
                  onChange={(e) => set({ pyqYear: e.target.value ? Number(e.target.value) : null })}
                >
                  <option value="">Any year</option>
                  {years.map((y) => (
                    <option key={y}>{y}</option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
        </div>
      )}
    </div>
  );
}

/** Any number of a list, which scrolls on its own when it is long. */
function Choices<T extends string>({
  legend,
  none,
  items,
  chosen,
  onChange,
}: {
  legend: string;
  none: string;
  items: { id: T; name: string }[];
  chosen: T[];
  onChange: (chosen: T[]) => void;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 text-sm">
        <span className="font-semibold text-fg">{legend}</span> · {chosen.length ? `${chosen.length} chosen` : none}
      </legend>
      <div className={cn("grid gap-x-4 gap-y-1", items.length > 8 ? "max-h-56 overflow-y-auto rounded-lg border border-line bg-surface p-3" : "@sm:grid-cols-2")}>
        {items.map((item) => (
          <Checkbox key={item.id} className="py-1" label={item.name} checked={chosen.includes(item.id)} onChange={() => onChange(toggled(chosen, item.id))} />
        ))}
      </div>
    </fieldset>
  );
}

const namesIn = (outline: Outline | undefined, subjects: { id: string; label: string }[]): Record<string, string> =>
  Object.fromEntries([
    ...(outline ?? []).flatMap((s) => [
      [s.id, s.name],
      ...s.chapters.flatMap((c) => [[c.id, c.name], ...c.topics.map((t) => [t.id, t.name])]),
    ]),
    ...subjects.map((s) => [s.id, s.label]),
  ]);

/** What a rule asks for, in one line, so a closed rule can still be checked. */
export function ruleText(r: Rule, names: Readonly<Record<string, string>>, sectionSubject: string | null, sectionFormat: string | null) {
  const subject = sectionSubject ?? r.offeringId;
  const some = (ids: string[], many: string) => {
    const known = ids.flatMap((id) => names[id] ?? []);
    return known.length > 2 ? counted(known.length, many) : known.join(" and ");
  };
  return [
    r.difficulty ? DIFFICULTIES.flatMap((d) => (r.difficulty![d] ? [`${r.difficulty![d]} ${DIFFICULTY_LABEL[d].toLowerCase()}`] : [])).join(", ") : "Any difficulty",
    (subject && names[subject]) || "any subject",
    some(r.chapterIds, "chapter"),
    some(r.topicIds, "topic"),
    (sectionFormat ? [sectionFormat as Format] : r.formats).map((f) => FORMAT_LABEL[f]).join(" or "),
    r.structures.map((s) => STRUCTURE_LABEL[s]).join(" and "),
    r.language && LANGUAGE_LABEL[r.language as Language],
    r.sources.length > 0 && "source " + r.sources.map((s) => SOURCE_LABEL[s].toLowerCase()).join(" or "),
    r.pyq === false ? "no previous-year" : (r.pyq || r.pyqExam || r.pyqYear) && ["previous-year", r.pyqExam, r.pyqYear].filter(Boolean).join(" "),
  ]
    .filter(Boolean)
    .join(" · ");
}

export type DrawFailure = {
  /** Sections asked for, or the question to replace. */
  sections: number[];
  itemId?: string;
  shortages?: Shortage[];
  problem?: Problem;
  kind?: "unanswered" | "busy" | "changed" | "refused";
};
/** Why nothing was drawn, with the paper unchanged, and what would help. */
export function DrawProblem({
  failure,
  draft,
  onRetry,
  onFix,
}: {
  failure: DrawFailure;
  draft: Draft;
  onRetry: () => void;
  onFix: (place: { section: number; rule: number; difficulty: Shortage["places"][number]["difficulty"]; count: number }) => void;
}) {
  const { shortages, problem, kind, itemId } = failure;
  if (shortages) {
    const lines = shortages.map((s) => shortageText(s, draft, { replacing: !!itemId, asked: failure.sections.length }));
    return (
      <Callout tone="warning" title={itemId ? "Nothing was replaced" : "Nothing was drawn"}>
        <ul className="space-y-2">
          {lines.map(({ text, fix }) => (
            <li key={text}>
              {text}
              {fix && (
                <Button size="sm" variant="secondary" className="mt-1.5 flex" onClick={() => onFix(fix)}>
                  Ask for {fix.count} in rule {fix.rule + 1}
                  {failure.sections.length > 1 && ` of ${sectionLabel(draft.sections[fix.section], fix.section)}`} instead
                </Button>
              )}
            </li>
          ))}
        </ul>
        <p className="mt-2">
          {itemId ? "You can choose a replacement yourself from the question bank." : `The paper was not changed. Lower the numbers, widen the rules, or pick questions yourself.${shortages.some((s) => s.usedBefore) ? " You can also allow used questions in the examination details." : ""}`}
        </p>
      </Callout>
    );
  }
  return (
    <Callout
      tone="danger"
      title={itemId ? "Nothing was replaced" : "Nothing was drawn"}
      action={
        kind !== "refused" && (
          <Button size="sm" onClick={onRetry}>
            Try again
          </Button>
        )
      }
    >
      {kind === "unanswered"
        ? "The server did not answer. Check your internet connection, then try again."
        : kind === "busy"
          ? "There were too many requests. Wait a minute, then try again."
          : problem?.message}{" "}
      The paper was not changed.
    </Callout>
  );
}
