"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Callout, Card, CardHeader } from "@/components/ui/feedback";
import { Input, Select, Textarea } from "@/components/ui/form";
import { institutionPortal, type CategoryRef } from "@/lib/institution-client";
import { FORMATS, FORMAT_LABEL } from "@/lib/question-bank-client";
import { problemOf } from "@/lib/taxonomy-client";
import { useLoad } from "@/features/taxonomy/taxonomy-shared";
import { PaperPicker } from "./paper-picker";
import {
  api,
  compatible,
  groups,
  newDraft,
  newSection,
  placedElsewhere,
  points,
  summary,
  swap,
  type Draft,
  type Saved,
  type Section,
  type Selection,
} from "./paper-model";

function Amount({
  label,
  value,
  change,
  min = 0,
  required = false,
  max = 1000000,
}: {
  label: string;
  value: number | null;
  change: (n: number | null) => void;
  min?: number;
  required?: boolean;
  max?: number;
}) {
  return (
    <label>
      {label}
      <Input
        type="number"
        min={points(min)}
        max={points(max)}
        step=".01"
        required={required}
        defaultValue={value == null ? "" : points(value)}
        onChange={(e) => {
          if (e.target.value === "" || !e.target.validity.valid) change(null);
          else change(Number(e.target.valueAsNumber.toFixed(2).replace(".", "")));
        }}
      />
    </label>
  );
}
const moveButton = (label: string, disabled: boolean, onClick: () => void) => (
  <Button type="button" size="xs" variant="secondary" disabled={disabled} onClick={onClick}>
    {label}
  </Button>
);

export function PaperEditor({
  saved,
  categories,
  institutionName,
}: {
  saved?: Saved;
  categories: CategoryRef[];
  institutionName: string;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft>(() => saved ?? newDraft());
  const [edit, setEdit] = useState(saved?.edit ?? 0);
  const [current, setCurrent] = useState(0);
  const [replace, setReplace] = useState<string | null>(null);
  const [busy, setBusy] = useState(false),
    [dirty, setDirty] = useState(false),
    [message, setMessage] = useState(""),
    [denied, setDenied] = useState(false),
    [conflict, setConflict] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const pending = useRef(false);
  const leavingSavedDraft = useRef(false);
  const category = useLoad(draft.categoryId || null, () => institutionPortal.category(draft.categoryId));
  const edition = category.data?.syllabi.find((v) => v.versionId === draft.versionId);
  const subjects = edition?.subjects ?? saved?.version.offerings ?? [];
  const section = draft.sections[current];
  const selected = draft.sections.flatMap((s) => s.questions);
  const elsewhere = placedElsewhere(draft.sections, current);
  const score = summary(draft);
  function change(patch: Partial<Draft>) {
    setDraft((d) => ({ ...d, ...patch }));
    setDirty(true);
    setMessage("");
  }
  function sections(next: Section[]) {
    change({ sections: next });
  }
  function active(patch: Partial<Section>) {
    sections(draft.sections.map((s, i) => (i === current ? { ...s, ...patch } : s)));
  }
  function activate(i: number) {
    setCurrent(i);
    setReplace(null);
  }
  useEffect(() => {
    if (!dirty) return;
    const unload = (e: BeforeUnloadEvent) => {
      if (leavingSavedDraft.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    const click = (e: MouseEvent) => {
      if (
        e.target instanceof Element &&
        e.target.closest("a[href]") &&
        !window.confirm("Leave this draft and lose unsaved changes?")
      ) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", click, true);
    return () => {
      window.removeEventListener("beforeunload", unload);
      document.removeEventListener("click", click, true);
    };
  }, [dirty]);
  function remove(id: string) {
    if (window.confirm("Remove this question from the paper?")) {
      // Only the current section: another section's question is removed from that section.
      active({ questions: section.questions.filter((q) => q.itemId !== id) });
      setReplace(null);
    }
  }
  function toggle(q: Selection) {
    const owner = elsewhere.get(q.itemId);
    if (owner) {
      setMessage("Already added to " + owner + ". Remove it there first.");
      return;
    }
    const existing = section.questions.find((item) => item.itemId === q.itemId);
    if (existing && replace && (replace !== q.itemId || existing.revisionId === q.revisionId)) {
      setMessage("Choose an unselected question or the current published revision of the question being replaced.");
      return;
    }
    if (existing && !replace) {
      remove(q.itemId);
      return;
    }
    if (!compatible(section, q) || (draft.subjects.length && !draft.subjects.includes(q.offeringId))) {
      setMessage("Choose a question matching the section format and subjects.");
      return;
    }
    if (!replace && selected.length >= 300) {
      setMessage("This paper already presents 300 questions.");
      return;
    }
    if (q.passageId && draft.sections.some((s, i) => i !== current && s.questions.some((a) => a.passageId === q.passageId))) {
      setMessage("Select this question in the section containing its passage.");
      return;
    }
    const next = replace
      ? section.questions.map((a) => (a.itemId === replace ? { ...q, marks: a.marks } : a))
      : [...section.questions, q];
    active({ questions: groups(next).flat() });
    setReplace(null);
  }
  function openPreview(id: string) {
    // A separate document drops the retained Next.js editor and its source-year labels.
    leavingSavedDraft.current = true;
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/institution/papers/" + id + "/preview");
  }
  async function save(preview: boolean) {
    if (pending.current || !form.current?.reportValidity()) return;
    if (preview && saved && !dirty) {
      openPreview(saved.id);
      return;
    }
    pending.current = true;
    setBusy(true);
    setMessage("");
    try {
      const result = await api.save(saved?.id, edit, draft);
      setEdit(result.edit);
      setDirty(false);
      // The list below already shows the issues the editor finds; add only what the server alone knows.
      setMessage(["Draft saved.", ...result.issues.filter((issue) => !score.issues.includes(issue))].join(" "));
      if (preview) {
        openPreview(result.id);
      } else if (!saved) {
        router.replace("/institution/papers/" + result.id + "/edit?saved=1");
      }
    } catch (e) {
      const p = problemOf(e);
      setMessage(p.message);
      setConflict(p.status === 409);
      setDenied([401, 403, 404].includes(p.status));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  if (denied || category.problem) return <Callout tone="danger">{category.problem?.message ?? message}</Callout>;
  const grouped = groups(section?.questions ?? []);
  const locked = !!saved || selected.length > 0;
  const describe = (values: string[]) =>
    [...new Set(values)].map((v) => v + " (" + values.filter((w) => w === v).length + ")").join(", ");
  return (
    <form
      ref={form}
      onSubmit={(e) => {
        e.preventDefault();
        void save(false);
      }}
      className="space-y-5"
    >
      <fieldset disabled={busy} className="space-y-5">
        <Card>
          <CardHeader title="Examination details" description={institutionName} />
          <div className="grid gap-4 p-5 sm:grid-cols-2">
            <label>
              Examination title
              <Input maxLength={200} value={draft.title} onChange={(e) => change({ title: e.target.value })} />
            </label>
            <label>
              Subtitle
              <Input maxLength={240} value={draft.subtitle} onChange={(e) => change({ subtitle: e.target.value })} />
            </label>
            <label>
              Licensed category
              <Select
                required
                disabled={locked}
                value={draft.categoryId}
                onChange={(e) =>
                  change({
                    categoryId: e.target.value,
                    versionId: "",
                    subjects: [],
                    sections: [newSection(1)],
                  })
                }
              >
                <option value="">Choose category</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              Programme and syllabus
              <Select
                required
                disabled={locked}
                value={draft.versionId}
                onChange={(e) => {
                  change({
                    versionId: e.target.value,
                    subjects: [],
                    sections: [newSection(1)],
                  });
                  activate(0);
                }}
              >
                <option value="">Choose active syllabus</option>
                {saved && !edition && (
                  <option value={saved.versionId}>
                    {saved.version.syllabus.name} · edition {saved.version.edition}
                  </option>
                )}
                {category.data?.syllabi.map((v) => (
                  <option key={v.versionId} value={v.versionId}>
                    {[v.name, v.board, v.level, v.academicYear, "Edition " + v.edition].filter(Boolean).join(" · ")}
                  </option>
                ))}
              </Select>
            </label>
            <fieldset className="sm:col-span-2">
              <legend>Subjects (all if empty)</legend>
              {subjects.map((o) => (
                <label className="mr-4" key={o.id}>
                  <input
                    type="checkbox"
                    checked={draft.subjects.includes(o.id)}
                    onChange={(e) =>
                      change({
                        subjects: e.target.checked ? [...draft.subjects, o.id] : draft.subjects.filter((id) => id !== o.id),
                      })
                    }
                  />{" "}
                  {o.label}
                </label>
              ))}
            </fieldset>
            <label>
              Examination date
              <Input type="date" value={draft.examDate ?? ""} onChange={(e) => change({ examDate: e.target.value || null })} />
            </label>
            <label>
              Duration (minutes)
              <Input
                type="number"
                min={1}
                max={10080}
                value={draft.minutes ?? ""}
                onChange={(e) =>
                  change({
                    minutes: e.target.value ? Number(e.target.value) : null,
                  })
                }
              />
            </label>
            <Amount
              label="Maximum marks"
              value={draft.maximum}
              min={1}
              max={300000000}
              change={(maximum) => change({ maximum })}
            />
            <label>
              General instructions
              <Textarea maxLength={8000} value={draft.instructions} onChange={(e) => change({ instructions: e.target.value })} />
            </label>
          </div>
        </Card>
        <div className="sticky top-16 z-10 lg:top-[72px] flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface p-3">
          <strong>
            {score.presented} presented · {score.answered} to answer · {points(score.total)} marks
          </strong>
          <Button type="submit" disabled={conflict || !draft.versionId}>
            Save Draft
          </Button>
          <Button type="button" variant="secondary" disabled={conflict || !draft.versionId} onClick={() => void save(true)}>
            Save and Preview
          </Button>
          {dirty && "Unsaved changes"}
        </div>
        {message && (
          <Callout>
            <span role="status">{message}</span>
            {conflict && (
              <Button
                type="button"
                onClick={() => {
                  if (window.confirm("Discard local changes and reload?")) window.location.reload();
                }}
              >
                Reload saved draft
              </Button>
            )}
          </Callout>
        )}
        {saved?.version.state === "RETIRED" && <Callout tone="warning">The pinned syllabus edition has retired.</Callout>}
        {score.issues.length > 0 && (
          <ul className="text-sm">
            {score.issues.map((msg, i) => (
              <li key={i}>{msg}</li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-end gap-3">
          <label>
            Current section
            <Select value={current} onChange={(e) => activate(Number(e.target.value))}>
              {draft.sections.map((s, i) => (
                <option key={i} value={i}>
                  {i + 1}. {s.title}
                </option>
              ))}
            </Select>
          </label>
          <Button
            type="button"
            variant="secondary"
            disabled={draft.sections.length >= 100}
            onClick={() => {
              sections([...draft.sections, newSection(draft.sections.length + 1)]);
              activate(draft.sections.length);
            }}
          >
            Add section
          </Button>
        </div>
        {section && (
          <div className="grid gap-4 lg:grid-cols-2">
            {saved?.version.state === "RETIRED" ? (
              <p>Question selection requires an active syllabus edition.</p>
            ) : draft.versionId ? (
              <PaperPicker
                key={[draft.versionId, current, section.offeringId, section.format, ...draft.subjects].join("-")}
                categoryId={draft.categoryId}
                versionId={draft.versionId}
                subjects={draft.subjects}
                section={section}
                selected={new Set(section.questions.map((q) => q.itemId))}
                elsewhere={elsewhere}
                toggle={toggle}
              />
            ) : (
              <p>Choose a category and syllabus to browse questions.</p>
            )}
            <Card className="self-start">
              <CardHeader title={section.title || "Section"} />
              <div key={current + "-" + draft.versionId} className="space-y-4 p-5">
                <div className="flex flex-wrap gap-2">
                  {[-1, 1].map((delta) => (
                    <span key={delta}>
                      {moveButton(delta < 0 ? "Section up" : "Section down", !draft.sections[current + delta], () => {
                        sections(swap(draft.sections, current, current + delta));
                        activate(current + delta);
                      })}
                    </span>
                  ))}
                  {moveButton("Remove section", false, () => {
                    if (window.confirm("Remove this section and all its selections?")) {
                      sections(draft.sections.filter((_, i) => i !== current));
                      activate(Math.max(0, current - 1));
                    }
                  })}
                </div>
                <label>
                  Section title
                  <Input maxLength={160} value={section.title} onChange={(e) => active({ title: e.target.value })} />
                </label>
                <label>
                  Section instructions
                  <Textarea
                    maxLength={4000}
                    value={section.instructions}
                    onChange={(e) => active({ instructions: e.target.value })}
                  />
                </label>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label>
                    Section subject
                    <Select value={section.offeringId ?? ""} onChange={(e) => active({ offeringId: e.target.value || null })}>
                      <option value="">Any paper subject</option>
                      {subjects
                        .filter((o) => !draft.subjects.length || draft.subjects.includes(o.id))
                        .map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.label}
                          </option>
                        ))}
                    </Select>
                  </label>
                  <label>
                    Question format
                    <Select value={section.format ?? ""} onChange={(e) => active({ format: e.target.value || null })}>
                      <option value="">Any format</option>
                      {FORMATS.map((f) => (
                        <option key={f} value={f}>
                          {FORMAT_LABEL[f]}
                        </option>
                      ))}
                    </Select>
                  </label>
                  <Amount
                    label="Marks per question"
                    required
                    min={1}
                    value={section.marks}
                    change={(v) => active({ marks: v ?? 0 })}
                  />
                  <Amount label="Negative marks" required value={section.negative} change={(v) => active({ negative: v ?? 0 })} />
                  <label>
                    Questions to answer
                    <Input
                      type="number"
                      min={1}
                      max={300}
                      placeholder="All"
                      value={section.answerCount ?? ""}
                      onChange={(e) =>
                        active({
                          answerCount: e.target.value ? Number(e.target.value) : null,
                        })
                      }
                    />
                  </label>
                </div>
                <h3 className="font-bold">Selected questions ({section.questions.length})</h3>
                {replace && (
                  <Callout>
                    Choose the replacement in the question bank. {moveButton("Cancel replacement", false, () => setReplace(null))}
                  </Callout>
                )}
                {!grouped.length && <p>No questions selected in this section.</p>}
                {grouped.map((group, g) => (
                  <div className="space-y-3 border-t border-line pt-3" key={group[0].passageId ?? group[0].itemId}>
                    {group[0].passageId && <strong>Shared passage group</strong>}
                    {group.map((q, index) => (
                      <div key={q.itemId} className="space-y-2">
                        <p>{q.excerpt || "Diagram question"}</p>
                        <Amount
                          label="Question marks override"
                          min={1}
                          value={q.marks}
                          change={(marks) =>
                            active({
                              questions: section.questions.map((a) => (a.itemId === q.itemId ? { ...a, marks } : a)),
                            })
                          }
                        />
                        <div className="flex flex-wrap gap-2">
                          {group.length > 1 &&
                            [-1, 1].map((delta) => (
                              <span key={delta}>
                                {moveButton(delta < 0 ? "Earlier in passage" : "Later in passage", !group[index + delta], () =>
                                  active({
                                    questions: grouped.flatMap((items, i) =>
                                      i === g ? swap(items, index, index + delta) : items,
                                    ),
                                  }),
                                )}
                              </span>
                            ))}
                          {moveButton("Replace", false, () => setReplace(q.itemId))}
                          {moveButton("Remove", false, () => remove(q.itemId))}
                        </div>
                      </div>
                    ))}
                    <div className="flex flex-wrap items-center gap-2">
                      {[-1, 1].map((delta) => (
                        <span key={delta}>
                          {moveButton(delta < 0 ? "Move up" : "Move down", !grouped[g + delta], () =>
                            active({
                              questions: swap(grouped, g, g + delta).flat(),
                            }),
                          )}
                        </span>
                      ))}
                      <Select
                        aria-label="Move to section"
                        value=""
                        onChange={(e) => {
                          const dest = Number(e.target.value);
                          sections(
                            draft.sections.map((s, i) =>
                              i === dest
                                ? {
                                    ...s,
                                    questions: [...s.questions, ...group],
                                  }
                                : i === current
                                  ? {
                                      ...s,
                                      questions: grouped.filter((_, n) => n !== g).flat(),
                                    }
                                  : s,
                            ),
                          );
                          setReplace(null);
                        }}
                      >
                        <option value="">Move to section…</option>
                        {draft.sections.map(
                          (s, i) =>
                            i !== current &&
                            group.every((q) => compatible(s, q)) && (
                              <option key={i} value={i}>
                                {s.title}
                              </option>
                            ),
                        )}
                      </Select>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        )}
        {selected.length > 0 && (
          <div className="text-sm">
            <p>Difficulty · {describe(selected.map((q) => q.difficulty ?? "Unspecified"))}</p>
            <p>Subjects · {describe(selected.map((q) => subjects.find((s) => s.id === q.offeringId)?.label ?? "Unspecified"))}</p>
          </div>
        )}
      </fieldset>
    </form>
  );
}
