"use client";

import { useMemo, useRef, useState, type FormEvent } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button, IconButton } from "@/components/ui/button";
import { Callout, Card, CardHeader } from "@/components/ui/feedback";
import { ChipGroup, Field, Input, Segmented, Select } from "@/components/ui/form";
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
  emptyDoc,
  questionAdmin,
  type Answer,
  type ContentDoc,
  type Difficulty,
  type Format,
  type Language,
  type OptionView,
  type QuestionAbilities,
  type QuestionContent,
  type QuestionDetail,
  type QuestionInput,
  type Revision,
  type Secret,
  type SourceKind,
  type Structure,
} from "@/lib/question-bank-client";
import { problemOf, type Problem } from "@/lib/taxonomy-client";
import { TaxonomyPathSelector, type TaxonomyPlacement } from "@/features/taxonomy/taxonomy-path-selector";
import { ContentEditor } from "./content-editor";
import { blanksOf } from "./markup";
import { PassagePicker } from "./passage-picker";
import { QuestionPreview, optionLetter } from "./question-preview";

type Choice = { key: string; id: string; body: ContentDoc };
type SourceRow = {
  key: string;
  kind: SourceKind;
  examName: string;
  examYear: string;
  examSession: string;
  reference: string;
  originalId: string;
};
const newId = () => crypto.randomUUID();
const choice = (body: ContentDoc = emptyDoc(), id = newId()): Choice => ({ key: newId(), id, body });
const fromView = (options: OptionView[]) => options.map((o) => choice(o.body, o.id));
const CHOICE_LIMITS = { min: 2, max: 8 };
const MATCH_LIMITS = { min: 2, max: 10 };
const imageSrc = questionAdmin.imageUrl;

/**
 * Creates a question or edits a draft revision. Fields follow the authoring order:
 * placement, format, structure, difficulty, content, options, answer, solution, marks,
 * sources; images are added inside any content. The answer and solution are sent only
 * by someone who may read answers; otherwise the stored ones are kept.
 */
export function QuestionForm({
  abilities,
  revision,
  secret,
  itemCategoryId,
  onSaved,
  onCancel,
}: {
  abilities: QuestionAbilities;
  /** The draft to edit; absent to create a question. */
  revision?: Revision;
  /** The stored answer and solution, when the editor may read them. */
  secret?: Secret | null;
  /** A question's category never changes. */
  itemCategoryId?: string;
  onSaved: (detail: QuestionDetail) => void;
  onCancel?: () => void;
}) {
  const editing = !!revision;
  const answers = abilities.answers;
  const p = revision?.placement;
  const [placement, setPlacement] = useState<Partial<TaxonomyPlacement>>(() =>
    p
      ? {
          categoryId: p.category.id,
          versionId: p.syllabus.versionId,
          offeringId: p.subject.id,
          chapterId: p.chapter?.id,
          topicId: p.topic?.id,
        }
      : {},
  );
  const [format, setFormat] = useState<Format>(revision?.format ?? "SINGLE");
  const [structures, setStructures] = useState<Structure[]>(revision?.structures ?? []);
  const [difficulty, setDifficulty] = useState<Difficulty | null>(revision?.difficulty ?? "MEDIUM");
  const [language, setLanguage] = useState<Language>(revision?.language ?? "en");
  const [body, setBody] = useState<ContentDoc>(revision?.body ?? emptyDoc());
  const [options, setOptions] = useState<Choice[]>(() =>
    revision?.options.length ? fromView(revision.options) : [choice(), choice(), choice(), choice()],
  );
  const [left, setLeft] = useState<Choice[]>(() => (revision?.left.length ? fromView(revision.left) : [choice(), choice()]));
  const [right, setRight] = useState<Choice[]>(() => (revision?.right.length ? fromView(revision.right) : [choice(), choice()]));
  const stored = secret?.answer ?? null;
  const [correct, setCorrect] = useState<string[]>(
    stored?.kind === "single" ? [stored.optionId] : stored?.kind === "multiple" ? stored.optionIds : [],
  );
  const [numerical, setNumerical] = useState(
    stored?.kind === "numerical"
      ? { value: stored.value, tolerance: stored.tolerance ?? "", unit: stored.unit ?? "" }
      : { value: "", tolerance: "", unit: "" },
  );
  const [blankAnswers, setBlankAnswers] = useState<Record<string, string>>(() =>
    stored?.kind === "blank" ? Object.fromEntries(Object.entries(stored.blanks).map(([k, v]) => [k, v.join(" | ")])) : {},
  );
  const [pairs, setPairs] = useState<Record<string, string>>(stored?.kind === "match" ? stored.pairs : {});
  const [guide, setGuide] = useState<ContentDoc>(stored?.kind === "descriptive" ? (stored.guide ?? emptyDoc()) : emptyDoc());
  const [solution, setSolution] = useState<ContentDoc>(secret?.solution ?? emptyDoc());
  const [marks, setMarks] = useState(revision?.marks ?? "4");
  const [negativeMarks, setNegativeMarks] = useState(revision?.negativeMarks ?? "1");
  const [sources, setSources] = useState<SourceRow[]>(() =>
    (revision?.sources ?? []).map((s) => ({
      key: newId(),
      kind: s.kind,
      examName: s.examName ?? "",
      examYear: s.examYear?.toString() ?? "",
      examSession: s.examSession ?? "",
      reference: s.reference ?? "",
      originalId: s.originalId ?? "",
    })),
  );
  const [passageId, setPassageId] = useState<string | null>(revision?.passage?.id ?? null);
  const [passage, setPassage] = useState(revision?.passage ?? null);
  const [passageOrder, setPassageOrder] = useState(revision?.passageOrder?.toString() ?? "");
  const invalid = useRef(new Set<string>());
  const [, rerender] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  const categoryId = itemCategoryId ?? placement.categoryId;
  const choiceFormat = format === "SINGLE" || format === "MULTIPLE";
  const blankIds = format === "BLANK" ? blanksOf(body) : [];
  const needsPassage = structures.includes("PASSAGE") || structures.includes("CASE_STUDY");

  /** Tracks which editors hold markup that cannot be read yet. */
  const validity = (key: string) => (valid: boolean) => {
    const had = invalid.current.has(key);
    if (valid) invalid.current.delete(key);
    else invalid.current.add(key);
    if (had === valid) rerender((n) => n + 1);
  };

  function answer(): Answer | null {
    switch (format) {
      case "SINGLE":
        return correct[0] ? { v: 1, kind: "single", optionId: correct[0] } : null;
      case "MULTIPLE":
        return correct.length ? { v: 1, kind: "multiple", optionIds: options.filter((o) => correct.includes(o.id)).map((o) => o.id) } : null;
      case "NUMERICAL":
        return numerical.value.trim()
          ? {
              v: 1,
              kind: "numerical",
              value: numerical.value.trim(),
              ...(numerical.tolerance.trim() ? { tolerance: numerical.tolerance.trim() } : {}),
              ...(numerical.unit.trim() ? { unit: numerical.unit.trim() } : {}),
            }
          : null;
      case "BLANK": {
        const blanks = Object.fromEntries(
          blankIds.map((id) => [id, (blankAnswers[id] ?? "").split("|").map((a) => a.trim()).filter(Boolean)]),
        );
        return blankIds.length ? { v: 1, kind: "blank", blanks } : null;
      }
      case "MATCH": {
        const kept = Object.fromEntries(
          Object.entries(pairs).filter(([l, r]) => left.some((o) => o.id === l) && right.some((o) => o.id === r)),
        );
        return Object.keys(kept).length ? { v: 1, kind: "match", pairs: kept } : null;
      }
      case "DESCRIPTIVE":
        return guide.blocks.length ? { v: 1, kind: "descriptive", guide } : { v: 1, kind: "descriptive" };
    }
  }

  const input = (): QuestionInput => ({
    versionId: placement.versionId ?? "",
    offeringId: placement.offeringId ?? "",
    chapterId: placement.chapterId ?? null,
    topicId: placement.topicId ?? null,
    format,
    structures,
    difficulty,
    language,
    body,
    options: choiceFormat ? options.map(({ id, body: b }) => ({ id, body: b })) : [],
    left: format === "MATCH" ? left.map(({ id, body: b }) => ({ id, body: b })) : [],
    right: format === "MATCH" ? right.map(({ id, body: b }) => ({ id, body: b })) : [],
    marks: marks.trim() || null,
    negativeMarks: negativeMarks.trim() || null,
    sources: sources.map((s) => ({
      kind: s.kind,
      examName: s.examName.trim() || null,
      examYear: s.examYear.trim() ? Number(s.examYear) : null,
      examSession: s.examSession.trim() || null,
      reference: s.reference.trim() || null,
      originalId: s.originalId.trim() || null,
    })),
    passageId: needsPassage ? passageId : null,
    passageOrder: needsPassage && passageOrder.trim() ? Number(passageOrder) : null,
    ...(answers ? { answer: answer(), solution: solution.blocks.length ? solution : null } : {}),
  });

  const preview: QuestionContent = useMemo(
    () => ({
      format,
      structures,
      difficulty,
      language,
      body,
      options: choiceFormat ? options.map(({ id, body: b }) => ({ id, body: b })) : [],
      left: format === "MATCH" ? left.map(({ id, body: b }) => ({ id, body: b })) : [],
      right: format === "MATCH" ? right.map(({ id, body: b }) => ({ id, body: b })) : [],
      passage: needsPassage ? passage : null,
      passageOrder: null,
    }),
    [format, structures, difficulty, language, body, options, left, right, choiceFormat, needsPassage, passage],
  );

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!placement.versionId || !placement.offeringId || !categoryId)
      return setProblem({ status: 0, message: "Choose the exam category, syllabus and subject first." });
    if (invalid.current.size)
      return setProblem({ status: 0, message: "Some content could not be read. Fix the highlighted blocks first." });
    setBusy(true);
    setProblem(null);
    try {
      const saved = revision
        ? await questionAdmin.save(revision.id, input(), revision.edit)
        : await questionAdmin.create({ ...input(), categoryId });
      onSaved(saved);
    } catch (err) {
      setProblem(problemOf(err));
    } finally {
      setBusy(false);
    }
  }

  const choiceList = (
    list: Choice[],
    set: (next: Choice[]) => void,
    title: string,
    limits: { min: number; max: number },
    label: (i: number) => string,
    pick?: { multiple: boolean },
  ) => (
    <div className="space-y-3">
      <p className="text-sm font-semibold text-fg">{title}</p>
      {list.map((o, i) => (
        <div key={o.key} className="flex items-start gap-2">
          <span className="mt-1 w-6 shrink-0 font-semibold text-slate-500">{label(i)}</span>
          <div className="min-w-0 flex-1">
            <ContentEditor
              compact
              label={`${title} ${label(i)}`}
              value={o.body}
              categoryId={categoryId}
              imageSrc={imageSrc}
              onChange={(doc, valid) => {
                validity(o.key)(valid);
                set(list.map((x) => (x.key === o.key ? { ...x, body: doc } : x)));
              }}
            />
          </div>
          {pick && answers && (
            <label className="mt-1 flex items-center gap-1 text-xs font-semibold text-green-700 dark:text-green-400">
              <input
                type={pick.multiple ? "checkbox" : "radio"}
                name="correct"
                checked={correct.includes(o.id)}
                onChange={(e) =>
                  setCorrect(pick.multiple ? (e.target.checked ? [...correct, o.id] : correct.filter((c) => c !== o.id)) : [o.id])
                }
              />
              Correct
            </label>
          )}
          <IconButton
            size="sm"
            label={`Remove ${label(i)}`}
            disabled={list.length <= limits.min}
            onClick={() => {
              validity(o.key)(true);
              set(list.filter((x) => x.key !== o.key));
              setCorrect((c) => c.filter((id) => id !== o.id));
            }}
          >
            <Trash2 />
          </IconButton>
        </div>
      ))}
      <Button type="button" size="xs" variant="secondary" disabled={list.length >= limits.max} onClick={() => set([...list, choice()])}>
        <Plus /> Add
      </Button>
    </div>
  );

  return (
    <form onSubmit={submit} className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
      <div className="min-w-0 space-y-6">
        <Card>
          <CardHeader title="Placement" description="Category, syllabus edition, subject, chapter and topic. A chapter is needed before review." />
          <div className="px-5 py-4">
            <TaxonomyPathSelector
              value={placement}
              onChange={(next) => {
                // A question's exam category is fixed once it exists.
                if (itemCategoryId && next.categoryId !== itemCategoryId) return;
                setPlacement(next);
              }}
            />
          </div>
        </Card>

        <Card>
          <CardHeader title="Type" />
          <div className="grid gap-4 px-5 py-4 sm:grid-cols-2">
            <Field label="Response format" required>
              {(props) => (
                <Select {...props} value={format} onChange={(e) => setFormat(e.target.value as Format)}>
                  {FORMATS.map((f) => (
                    <option key={f} value={f}>
                      {FORMAT_LABEL[f]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Language">
              {(props) => (
                <Select {...props} value={language} onChange={(e) => setLanguage(e.target.value as Language)}>
                  {LANGUAGES.map((l) => (
                    <option key={l} value={l}>
                      {LANGUAGE_LABEL[l]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <div className="sm:col-span-2">
              <ChipGroup<Structure>
                label="Structure (any that apply)"
                options={STRUCTURES.map((s) => ({ value: s, label: STRUCTURE_LABEL[s] }))}
                value={structures}
                onChange={setStructures}
              />
            </div>
            <div className="sm:col-span-2">
              <p className="mb-1.5 text-sm font-semibold text-fg">Difficulty</p>
              <Segmented<Difficulty>
                label="Difficulty"
                options={DIFFICULTIES.map((d) => ({ value: d, label: DIFFICULTY_LABEL[d] }))}
                value={difficulty ?? "MEDIUM"}
                onChange={setDifficulty}
              />
            </div>
          </div>
        </Card>

        {needsPassage && (
          <Card>
            <CardHeader title="Passage or case study" description="Shared by the questions that refer to it. A passage never changes once saved; a revision is a new version." />
            <div className="space-y-3 px-5 py-4">
              <PassagePicker
                categoryId={categoryId}
                value={passageId}
                onChange={(id, chosen) => {
                  setPassageId(id);
                  setPassage(chosen);
                }}
              />
              <Field label="Order within the passage" hint="Optional: 1 for the first question about it.">
                {(props) => <Input {...props} type="number" min={1} max={50} value={passageOrder} onChange={(e) => setPassageOrder(e.target.value)} className="w-32" />}
              </Field>
            </div>
          </Card>
        )}

        <Card>
          <CardHeader title="Question" />
          <div className="space-y-6 px-5 py-4">
            <ContentEditor
              label="Question text"
              value={body}
              blanks={format === "BLANK"}
              categoryId={categoryId}
              imageSrc={imageSrc}
              hint={format === "BLANK" ? "Mark each blank with [[b1]], [[b2]] …" : undefined}
              onChange={(doc, valid) => {
                validity("body")(valid);
                setBody(doc);
              }}
            />
            {choiceFormat &&
              choiceList(options, setOptions, "Option", CHOICE_LIMITS, optionLetter, { multiple: format === "MULTIPLE" })}
            {format === "MATCH" && (
              <div className="grid gap-6 lg:grid-cols-2">
                {choiceList(left, setLeft, "Column I", MATCH_LIMITS, optionLetter)}
                {choiceList(right, setRight, "Column II", MATCH_LIMITS, (i) => `${i + 1}`)}
              </div>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Answer and solution"
            description={answers ? "Restricted: visible only to administrators who may read answers." : undefined}
          />
          <div className="space-y-5 px-5 py-4">
            {!answers ? (
              <Callout tone="info" title="Answer key hidden">
                You can&apos;t view or change the answer key and solution. {editing ? "Saving keeps the stored ones." : "A reviewer adds them before publication."}
              </Callout>
            ) : (
              <>
                {choiceFormat && (
                  <p className="text-sm text-slate-500">
                    {correct.length
                      ? `Correct: ${options.flatMap((o, i) => (correct.includes(o.id) ? [optionLetter(i)] : [])).join(", ")}`
                      : "Mark the correct option above."}
                  </p>
                )}
                {format === "NUMERICAL" && (
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field label="Answer" required hint="A decimal number, e.g. 9.81 or -0.5">
                      {(props) => <Input {...props} inputMode="decimal" value={numerical.value} onChange={(e) => setNumerical({ ...numerical, value: e.target.value })} />}
                    </Field>
                    <Field label="Tolerance (±)">
                      {(props) => <Input {...props} inputMode="decimal" value={numerical.tolerance} onChange={(e) => setNumerical({ ...numerical, tolerance: e.target.value })} />}
                    </Field>
                    <Field label="Unit">
                      {(props) => <Input {...props} maxLength={40} value={numerical.unit} onChange={(e) => setNumerical({ ...numerical, unit: e.target.value })} />}
                    </Field>
                  </div>
                )}
                {format === "BLANK" &&
                  (blankIds.length ? (
                    blankIds.map((id) => (
                      <Field key={id} label={`Accepted answers for ${id}`} hint="Separate alternatives with |">
                        {(props) => <Input {...props} value={blankAnswers[id] ?? ""} onChange={(e) => setBlankAnswers({ ...blankAnswers, [id]: e.target.value })} />}
                      </Field>
                    ))
                  ) : (
                    <p className="text-sm text-slate-500">Add blanks such as [[b1]] to the question text.</p>
                  ))}
                {format === "MATCH" && (
                  <div className="space-y-2">
                    {left.map((l, i) => (
                      <Field key={l.key} label={`${optionLetter(i)} matches`}>
                        {(props) => (
                          <Select {...props} value={pairs[l.id] ?? ""} onChange={(e) => setPairs({ ...pairs, [l.id]: e.target.value })}>
                            <option value="">Choose…</option>
                            {right.map((r, j) => (
                              <option key={r.key} value={r.id}>
                                {j + 1}
                              </option>
                            ))}
                          </Select>
                        )}
                      </Field>
                    ))}
                  </div>
                )}
                {format === "DESCRIPTIVE" && (
                  <ContentEditor
                    label="Marking guide (optional)"
                    value={guide}
                    categoryId={categoryId}
                    imageSrc={imageSrc}
                    onChange={(doc, valid) => {
                      validity("guide")(valid);
                      setGuide(doc);
                    }}
                  />
                )}
                <ContentEditor
                  label="Solution"
                  hint="Required before review."
                  value={solution}
                  categoryId={categoryId}
                  imageSrc={imageSrc}
                  onChange={(doc, valid) => {
                    validity("solution")(valid);
                    setSolution(doc);
                  }}
                />
              </>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader title="Marks and source" />
          <div className="space-y-4 px-5 py-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Marks" hint="Recorded with this question for reference. A paper uses the marks set for its section, unless changed there for one question.">
                {(props) => <Input {...props} inputMode="decimal" value={marks} onChange={(e) => setMarks(e.target.value)} />}
              </Field>
              <Field label="Negative marks" hint="Also for reference. Each section of a paper sets its own.">
                {(props) => <Input {...props} inputMode="decimal" value={negativeMarks} onChange={(e) => setNegativeMarks(e.target.value)} />}
              </Field>
            </div>
            {sources.map((s, i) => {
              const set = (change: Partial<SourceRow>) => setSources(sources.map((x) => (x.key === s.key ? { ...x, ...change } : x)));
              return (
                <div key={s.key} className="grid gap-3 rounded-lg border border-line p-3 sm:grid-cols-3">
                  <Field label={`Source ${i + 1}`}>
                    {(props) => (
                      <Select {...props} value={s.kind} onChange={(e) => set({ kind: e.target.value as SourceKind })}>
                        {SOURCE_KINDS.map((k) => (
                          <option key={k} value={k}>
                            {SOURCE_LABEL[k]}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>
                  {s.kind === "PYQ" ? (
                    <>
                      <Field label="Examination" required>
                        {(props) => <Input {...props} maxLength={160} placeholder="NEET" value={s.examName} onChange={(e) => set({ examName: e.target.value })} />}
                      </Field>
                      <Field label="Year" required>
                        {(props) => <Input {...props} type="number" min={1950} max={2100} value={s.examYear} onChange={(e) => set({ examYear: e.target.value })} />}
                      </Field>
                      <Field label="Session or shift">
                        {(props) => <Input {...props} maxLength={80} value={s.examSession} onChange={(e) => set({ examSession: e.target.value })} />}
                      </Field>
                      <Field label="Original question number">
                        {(props) => <Input {...props} maxLength={80} value={s.originalId} onChange={(e) => set({ originalId: e.target.value })} />}
                      </Field>
                    </>
                  ) : null}
                  <Field label="Reference" className={s.kind === "PYQ" ? undefined : "sm:col-span-2"}>
                    {(props) => <Input {...props} maxLength={300} value={s.reference} onChange={(e) => set({ reference: e.target.value })} />}
                  </Field>
                  <div className="flex items-end justify-end sm:col-span-3">
                    <Button type="button" size="xs" variant="ghost" onClick={() => setSources(sources.filter((x) => x.key !== s.key))}>
                      Remove source
                    </Button>
                  </div>
                </div>
              );
            })}
            {sources.length < 5 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  className="h-8"
                  onClick={() =>
                    setSources([...sources, { key: newId(), kind: "PYQ", examName: "", examYear: "", examSession: "", reference: "", originalId: "" }])
                  }
                >
                  <Plus /> Add source
                </Button>
                <span className="text-xs">A previous-year paper, textbook or other origin.</span>
              </div>
            )}
          </div>
        </Card>

        {problem && (
          <Callout tone={problem.code === "edit_conflict" ? "warning" : "danger"} title={problem.code === "edit_conflict" ? "Changed elsewhere. Nothing was saved." : "Not saved"}>
            {problem.message}
            {problem.errors && problem.errors.length > 0 && (
              <ul className="mt-2 list-disc pl-5">
                {problem.errors.map((e, i) => (
                  <li key={i}>
                    <code>{e.field}</code>: {e.messages.join("; ")}
                  </li>
                ))}
              </ul>
            )}
          </Callout>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {onCancel && (
            <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>
              Cancel
            </Button>
          )}
          <Button type="submit" loading={busy}>
            {editing ? "Save draft" : "Create draft"}
          </Button>
        </div>
      </div>

      <aside className="min-w-0 xl:sticky xl:top-20 xl:self-start">
        <Card>
          <CardHeader title="Live preview" description={answers ? "As candidates will see it, with the key." : "As candidates will see it."} />
          <div className="px-5 py-4">
            <QuestionPreview
              question={preview}
              imageSrc={imageSrc}
              answer={answers ? answer() : undefined}
              solution={answers ? solution : undefined}
              marks={{ marks, negativeMarks }}
              pyq={sources.filter((s) => s.kind === "PYQ").map((s) => ({ examName: s.examName, examYear: Number(s.examYear) || null, examSession: s.examSession }))}
            />
          </div>
        </Card>
      </aside>
    </form>
  );
}
