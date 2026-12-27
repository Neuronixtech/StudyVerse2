"use client";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, ButtonLink } from "@/components/ui/button";
import { Callout } from "@/components/ui/feedback";
import { Segmented } from "@/components/ui/form";
import { ConfirmDialog } from "@/components/ui/modal";
import { refusalOf, unanswered, useAccessWatch, type Refusal } from "@/features/institution/access-recovery";
import { useBankFilters } from "@/features/question-bank/question-bank-browser";
import { AccessContext, useLoad } from "@/features/taxonomy/taxonomy-shared";
import { refreshIdentity } from "@/lib/identity-client";
import { institutionPortal, type CategoryRef, type Logo } from "@/lib/institution-client";
import type { PassageView } from "@/lib/question-bank-client";
import { problemOf, type Problem } from "@/lib/taxonomy-client";
import { counted, cn } from "@/lib/utils";
import { CreationMethod, TemplateStatus } from "./creation-method";
import { PaperDetails } from "./paper-details";
import { DrawProblem, PaperDraw, type DrawFailure } from "./paper-draw";
import { ReuseConflicts, useUsage } from "./paper-history";
import { EqualizeMarks } from "./paper-issues";
import {
  api,
  compatible,
  conflictsIn,
  drawApi,
  drawScope,
  drawnIn,
  equalized,
  findOwnSave,
  fitRules,
  groupKey,
  groups,
  listed,
  marksText,
  newDraft,
  newSection,
  placedElsewhere,
  sameDraft,
  scoreText,
  sectionLabel,
  summary,
  swap,
  withCount,
  withDrawn,
  withReplaced,
  type Conflict,
  type Draft,
  type DrawOutcome,
  type DrawRequest,
  type Issue,
  type Saved,
  type Section,
  type Selection,
} from "./paper-model";
import { PaperPicker } from "./paper-picker";
import { AccessRecovery } from "./paper-recovery";
import { PaperReview } from "./paper-review";
import { SectionNav, SectionSettings, SelectedQuestions } from "./paper-sections";
import { useLeaveGuard } from "./use-leave-guard";

const STEPS = [
  { id: "details", title: "Examination details", next: "Continue to questions" },
  { id: "questions", title: "Questions and sections", next: "Continue to review" },
  { id: "review", title: "Review and preview", next: "" },
] as const;
type Step = (typeof STEPS)[number]["id"];

/** Where to continue when a first save or a copy opens the paper at its own address. */
type Resume = { id: string; step: Step; current: number; message: string };
let resume: Resume | null = null;
const resumeAt = (next: Resume | null) => {
  resume = next;
};

type Action = "save" | "preview" | "copy";
type Failure = { kind: "conflict" | "finalized" | "withdrawn" | "unanswered" | "busy" | "missing" | "refused"; problem: Problem; action: Action };
/** Asks for something else in the place of a question, or of its whole passage. */
function replacement(d: Draft, at: number, chosen: Selection) {
  const old = d.sections[at].questions.filter((q) => groupKey(q) === groupKey(chosen));
  const request: DrawRequest = {
    ...drawScope(d, []),
    replace: { section: at, questions: old.map(({ revisionId, generationId }) => ({ revisionId, generationId })) },
  };
  return { old, request };
}

type Question = { title: string; description: string; label: string; tone?: "default"; run: () => void };

export function PaperEditor({
  saved: opened,
  start: prepared,
  categories,
  institutionName,
  logo = null,
  session = "active",
  onHold,
}: {
  saved?: Saved;
  /** A new paper already filled in, from a Photon Expert template. */
  start?: Draft;
  categories: CategoryRef[];
  institutionName: string;
  logo?: Logo | null;
  /** Whether the server still recognises the person; "unreachable" is a network problem, not a refusal. */
  session?: "active" | "signed-out" | "unreachable";
  /** Told while there is unsaved work, so the page is not taken away from under it. */
  onHold?: (hold: boolean) => void;
}) {
  const router = useRouter();
  const [start] = useState(() => (resume && resume.id === opened?.id ? resume : null));
  const [saved, setSaved] = useState(opened);
  const [draft, setDraft] = useState<Draft>(() => opened ?? prepared ?? { ...newDraft(), categoryId: categories.length === 1 ? categories[0].id : "" });
  const [step, setStep] = useState<Step>(start?.step ?? (opened ? "questions" : "details"));
  const [arrivals, setArrivals] = useState(0);
  const [current, setCurrent] = useState(start?.current ?? 0);
  const [settings, setSettings] = useState(!opened && !prepared);
  const [pane, setPane] = useState<"bank" | "selected">("bank");
  /** How the person means to fill a new paper: where a section without rules or questions opens. */
  const [method, setMethod] = useState<"bank" | "random">("bank");
  const [source, setSource] = useState<"bank" | "random">(() => ((opened ?? prepared)?.sections[start?.current ?? 0]?.rules?.length ? "random" : "bank"));
  const [rule, setRule] = useState<number | null>(null);
  const [replace, setReplace] = useState<string | null>(null);
  const [busy, setBusy] = useState<"" | "save" | "draw">("");
  const [undrawn, setUndrawn] = useState<DrawFailure | null>(null);
  const [dirty, setDirty] = useState(false);
  const [message, setMessage] = useState(start?.message ?? "");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [ask, setAsk] = useState<Question | null>(null);
  const [block, setBlock] = useState<Refusal | null>(null);
  const [checking, setChecking] = useState(false);
  const [trouble, setTrouble] = useState("");

  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const alert = useRef<HTMLDivElement>(null);
  const undrawnAlert = useRef<HTMLDivElement>(null);
  const pending = useRef(false);
  const target = useRef<{ id?: string; edit: number }>({ id: opened?.id, edit: opened?.edit ?? 0 });
  /** A save that got no answer: it may have been carried out. */
  const unsure = useRef<{ id?: string; sent: Draft } | null>(null);
  /** A draw that got no answer: asking again with its key returns the same questions. */
  const undecided = useRef<{ key: string; request: string } | null>(null);

  const guard = useLeaveGuard(dirty, draft.title.trim() || "Untitled paper");
  const bank = useBankFilters();
  const category = useLoad(draft.categoryId && !block ? draft.categoryId : null, () => institutionPortal.category(draft.categoryId));
  const reloadCategory = category.reload;
  const edition = category.data?.syllabi.find((v) => v.versionId === draft.versionId);
  const offerings = edition?.subjects ?? saved?.version.offerings ?? [];
  const inPaper = offerings.filter((o) => !draft.subjects.length || draft.subjects.includes(o.id));
  const index = Math.min(current, draft.sections.length - 1);
  const section = draft.sections[index] as Section | undefined;
  const label = section ? sectionLabel(section, index) : "";
  const elsewhere = useMemo(() => placedElsewhere(draft.sections, index), [draft.sections, index]);
  const passages = useMemo(() => {
    const all: Record<string, PassageView> = { ...saved?.passages };
    for (const s of draft.sections) for (const q of s.questions) if (q.content?.passage) all[q.content.passage.id] = q.content.passage;
    return all;
  }, [saved, draft.sections]);
  const score = useMemo(() => summary({ ...draft, passages }), [draft, passages]);
  const retired = saved?.version.state === "RETIRED";
  const total = score.presented;
  const equalize = section && score.sections[index].equalize;
  const usage = useUsage(draft, !block);
  const conflicts = useMemo(() => conflictsIn(draft.sections, usage.data), [draft.sections, usage.data]);

  // ----- Access: what the server no longer allows is not shown, and nothing is lost -----

  if (session === "signed-out" && block !== "signed-out") setBlock("signed-out");
  if (category.problem && !category.loading && !block) {
    const refusal = refusalOf(category.problem) ?? (category.problem.status === 404 ? "category" : null);
    if (refusal) setBlock(refusal);
  }
  const refused = useCallback((problem: Problem) => {
    const refusal = refusalOf(problem);
    if (refusal) setBlock(refusal);
  }, []);
  useAccessWatch(!block && session === "active", setBlock);
  /** Content returns only after the server confirms the session, the subscription and the category. */
  const recheck = useCallback(async () => {
    setChecking(true);
    setTrouble("");
    try {
      await (draft.categoryId ? institutionPortal.category(draft.categoryId) : institutionPortal.categories());
      setBlock(null);
      reloadCategory();
    } catch (e) {
      const problem = problemOf(e);
      const refusal = refusalOf(problem) ?? (problem.status === 404 ? "category" : null);
      if (refusal) setBlock(refusal);
      setTrouble(refusal ? "Access is not available yet." : "Access could not be checked just now. Wait a moment, check your connection and try again.");
    } finally {
      setChecking(false);
    }
  }, [draft.categoryId, reloadCategory]);
  useEffect(() => {
    // Signed in again, here or in another tab.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (session === "active" && block === "signed-out") void recheck();
  }, [session, block, recheck]);

  useEffect(() => {
    resumeAt(null);
  }, []);
  useLayoutEffect(() => onHold?.(dirty), [dirty, onHold]);
  // Controls are disabled during a draw, which drops the keyboard's place.
  const returnTo = useRef<Element | null>(null);
  useEffect(() => {
    if (busy || !returnTo.current) return;
    if (document.activeElement === document.body && returnTo.current instanceof HTMLElement && returnTo.current.isConnected) returnTo.current.focus({ preventScroll: true });
    returnTo.current = null;
  }, [busy]);
  // Whoever moved to a step starts at its heading, with the keyboard and a screen reader too.
  useEffect(() => {
    if (!arrivals) return;
    heading.current?.scrollIntoView?.({ block: "center" });
    heading.current?.focus({ preventScroll: true });
  }, [arrivals]);
  useEffect(() => {
    if (!failure) return;
    alert.current?.scrollIntoView?.({ block: "center" });
    alert.current?.focus({ preventScroll: true });
  }, [failure]);
  useEffect(() => {
    if (!undrawn) return;
    undrawnAlert.current?.scrollIntoView?.({ block: "center" });
    undrawnAlert.current?.focus({ preventScroll: true });
  }, [undrawn]);

  // ----- Editing -----

  function change(patch: Partial<Draft>) {
    setDraft((d) => ({ ...d, ...patch }));
    setDirty(true);
    setMessage("");
    setUndrawn(null);
    if (patch.versionId !== undefined) {
      bank.clear();
      setCurrent(0);
    }
  }
  const active = (patch: Partial<Section>) => change({ sections: draft.sections.map((s, i) => (i === index ? { ...s, ...patch } : s)) });
  /** Fields leave the page with their step or panel, so an entry the browser rejects is corrected first. */
  const valid = () => form.current?.reportValidity() ?? true;
  function activate(i: number, sections = draft.sections) {
    setCurrent(i);
    setReplace(null);
    setRule(null);
    setUndrawn(null);
    setSource(sections[i]?.rules?.length ? "random" : sections[i]?.questions.length ? "bank" : method);
  }
  function choose(i: number) {
    if (i === index || !valid()) return;
    activate(i);
    setSettings(!draft.sections[i].questions.length && !draft.sections[i].rules?.length);
    setMessage("");
  }
  function go(next: Step) {
    if (!valid()) return false;
    setStep(next);
    setReplace(null);
    setArrivals((n) => n + 1);
    return true;
  }
  function openIssue(issue: Issue) {
    if (!go(issue.section === undefined ? "details" : "questions") || issue.section === undefined) return;
    activate(Math.min(issue.section, draft.sections.length - 1));
    if (issue.rule !== undefined) {
      setSource("random");
      setRule(issue.rule);
    }
    setSettings(issue.rule === undefined && /^(Name|Enter|Choose)/.test(issue.text));
    setPane(issue.rule !== undefined || issue.unfilled ? "bank" : "selected");
  }
  function equalizeSection(i: number) {
    const plan = score.sections[i].equalize;
    if (!plan) return;
    change({ sections: draft.sections.map((s, n) => (n === i ? { ...s, questions: equalized(s, plan.target) } : s)) });
    setMessage(`Marks changed for ${counted(plan.changes.length, "question")}. Every question in ${score.sections[i].label} now carries ${marksText(plan.target)}.`);
  }
  function remove(itemId: string) {
    const at = section!.questions.findIndex((q) => q.itemId === itemId);
    setAsk({
      title: `Remove question ${score.sections[index].first + at}?`,
      description: `It leaves ${label} and stays available in the question bank.`,
      label: "Remove question",
      run: () => {
        // Only the current section: another section's question is removed from that section.
        active({ questions: section!.questions.filter((q) => q.itemId !== itemId) });
        setReplace(null);
      },
    });
  }
  function toggle(q: Selection) {
    if (!section) return;
    const owner = elsewhere.get(q.itemId);
    if (owner) return setMessage("Already added to " + owner + ". Remove it there first.");
    const existing = section.questions.find((item) => item.itemId === q.itemId);
    if (existing && replace && (replace !== q.itemId || existing.revisionId === q.revisionId))
      return setMessage("Choose an unselected question or the current published revision of the question being replaced.");
    if (existing && !replace) return remove(q.itemId);
    if (!compatible(section, q) || (draft.subjects.length && !draft.subjects.includes(q.offeringId)))
      return setMessage("Choose a question matching the section format and subjects.");
    if (!replace && total >= 300) return setMessage("This paper already presents 300 questions.");
    if (q.passageId && draft.sections.some((s, i) => i !== index && s.questions.some((a) => a.passageId === q.passageId)))
      return setMessage("Select this question in the section containing its passage.");
    const next = replace ? section.questions.map((a) => (a.itemId === replace ? { ...q, marks: a.marks } : a)) : [...section.questions, q];
    active({ questions: groups(next).flat() });
    if (replace) setMessage("Question replaced.");
    setReplace(null);
  }

  // ----- Drawing at random -----

  /** One request at a time. A repeat of an unanswered one keeps its key, so nothing is drawn twice. */
  async function requestDraw(what: Pick<DrawFailure, "sections" | "itemId">, request: DrawRequest, apply: (outcome: DrawOutcome) => void) {
    if (pending.current) return;
    pending.current = true;
    const trigger = document.activeElement;
    setBusy("draw");
    setMessage("");
    setUndrawn(null);
    const text = JSON.stringify(request);
    const key = undecided.current?.request === text ? undecided.current.key : crypto.randomUUID();
    undecided.current = null;
    try {
      const outcome = await drawApi.draw(key, request);
      if (outcome.state === "SELECTED") {
        apply(outcome);
        returnTo.current = trigger;
      } else setUndrawn({ ...what, shortages: outcome.shortages });
    } catch (e) {
      const problem = problemOf(e);
      if (unanswered(problem)) undecided.current = { key, request: text };
      const refusal = refusalOf(problem) ?? (problem.status === 404 ? "category" : null);
      if (refusal) setBlock(refusal);
      else
        setUndrawn({
          ...what,
          problem,
          kind: problem.status === 409 ? "changed" : problem.status === 429 ? "busy" : unanswered(problem) ? "unanswered" : "refused",
        });
    } finally {
      pending.current = false;
      setBusy("");
    }
  }
  /** Says when questions had to come back, because nothing else matched. */
  const again = ({ repeated }: DrawOutcome) =>
    repeated ? ` ${counted(repeated, "question")} came back because too few others match.` : "";
  function draw(targets: number[], confirmed = false) {
    if (!valid()) return;
    const wrong = score.problems.find((p) => p.rule !== undefined && targets.includes(p.section!));
    if (wrong) {
      openIssue(wrong);
      setMessage(wrong.text);
      return;
    }
    const old = targets.flatMap((i) => drawnIn(draft.sections[i]));
    if (old.length && !confirmed)
      return setAsk({
        title: targets.length > 1 ? "Draw these sections again?" : `Draw ${label} again?`,
        description: `The ${counted(old.length, "question")} drawn before, with any marks set for them, will be replaced. Questions you picked yourself stay.`,
        label: "Draw again",
        tone: "default",
        run: () => draw(targets, true),
      });
    const request = { ...drawScope(draft, targets), avoid: old.map((q) => q.itemId) };
    void requestDraw({ sections: targets }, request, (outcome) => {
      const n = outcome.sections.reduce((sum, s) => sum + s.questions.length, 0);
      change({ sections: withDrawn(draft, targets, outcome) });
      setRule(null);
      setPane("selected");
      setMessage(`${counted(n, "question")} drawn${targets.length > 1 ? ` for ${targets.length} sections` : ""}.${again(outcome)}`);
    });
  }
  /** Draws another question, or another set for a whole passage, into the same place. */
  function redraw(itemId: string) {
    const chosen = section?.questions.find((q) => q.itemId === itemId);
    if (!section || !chosen || !valid()) return;
    const { old, request } = replacement(draft, index, chosen);
    void requestDraw({ sections: [index], itemId }, request, (outcome) => {
      active({ questions: withReplaced(section.questions, old, outcome.sections.flatMap((s) => s.questions)) });
      setReplace(null);
      const first = score.sections[index].first + section.questions.indexOf(old[0]);
      setMessage(
        old.length > 1 ? `Questions ${first} to ${first + old.length - 1} replaced at random.` : `Question ${first} replaced at random.`,
      );
    });
  }
  /** One after the other, each knowing what the ones before it drew. Those that nothing can replace stay. */
  async function replaceUsed(chosen: Conflict[]) {
    if (pending.current || !valid()) return;
    pending.current = true;
    setBusy("draw");
    setMessage("");
    setUndrawn(null);
    let next = draft;
    let replaced = 0;
    const left: number[] = [];
    let stopped: Problem | null = null;
    try {
      for (const { section: at, number, question } of chosen) {
        // Its passage may have been replaced whole already.
        if (!next.sections[at].questions.some((q) => q.itemId === question.itemId)) continue;
        const { old, request } = replacement(next, at, question);
        const outcome = await drawApi.draw(crypto.randomUUID(), request);
        if (outcome.state !== "SELECTED") {
          left.push(number);
          continue;
        }
        const drawn = outcome.sections.flatMap((s) => s.questions);
        next = { ...next, sections: next.sections.map((s, i) => (i === at ? { ...s, questions: withReplaced(s.questions, old, drawn) } : s)) };
        replaced += old.length;
      }
    } catch (e) {
      stopped = problemOf(e);
    } finally {
      pending.current = false;
      setBusy("");
    }
    if (next !== draft) change({ sections: next.sections });
    setReplace(null);
    const refusal = stopped && (refusalOf(stopped) ?? (stopped.status === 404 ? "category" : null));
    if (refusal) return setBlock(refusal);
    setMessage(
      [
        replaced ? `${counted(replaced, "question")} replaced at random.` : "Nothing was replaced.",
        left.length > 0 &&
          `No unused question like ${left.length === 1 ? "question" : "questions"} ${listed(left.map(String))} is available. Choose a replacement yourself, or remove ${left.length === 1 ? "it" : "them"}.`,
        stopped && (unanswered(stopped) ? "The server did not answer. Check your connection, then try again." : stopped.message),
      ]
        .filter(Boolean)
        .join(" "),
    );
  }
  function removeUsed(chosen: Conflict[]) {
    const gone = new Set(chosen.map((c) => c.question.itemId));
    setAsk({
      title: chosen.length === 1 ? `Remove question ${chosen[0].number}?` : `Remove ${chosen.length} used questions?`,
      description: `${chosen.length === 1 ? "It leaves" : "They leave"} this paper and ${chosen.length === 1 ? "stays" : "stay"} in the question bank.`,
      label: chosen.length === 1 ? "Remove question" : "Remove questions",
      run: () => {
        change({ sections: draft.sections.map((s) => ({ ...s, questions: s.questions.filter((q) => !gone.has(q.itemId)) })) });
        setReplace(null);
        setMessage(`${counted(chosen.length, "question")} removed.`);
      },
    });
  }
  const problem = undrawn && (
    <div ref={undrawnAlert} role="alert" tabIndex={-1} className="scroll-mt-40 rounded-xl">
      <DrawProblem
        failure={undrawn}
        draft={draft}
        onRetry={() => (undrawn.itemId ? redraw(undrawn.itemId) : draw(undrawn.sections, true))}
        onFix={(place) => {
          change({
            sections: draft.sections.map((s, i) =>
              i === place.section ? { ...s, rules: withCount(s.rules ?? [], place.rule, place.difficulty, place.count) } : s,
            ),
          });
          setMessage(`Rule ${place.rule + 1} now asks for ${counted(place.count, place.difficulty ? place.difficulty.toLowerCase() + " question" : "question")}. Draw again to use it.`);
        }}
      />
    </div>
  );

  // ----- Saving -----

  /** Saves once, even when the answer to an earlier attempt never arrived. */
  async function store(id: string | undefined, edit: number, sent: Draft) {
    const earlier = unsure.current;
    if (earlier && earlier.id === id) {
      const kept = await findOwnSave(id, earlier.sent);
      unsure.current = null;
      if (kept) {
        if (sameDraft(earlier.sent, sent)) return { ...kept, issues: [] };
        ({ id, edit } = kept);
        if (target.current.id === undefined || target.current.id === id) target.current = kept;
      }
    }
    try {
      return await api.save(id, edit, sent);
    } catch (e) {
      if (unanswered(problemOf(e))) unsure.current = { id, sent };
      throw e;
    }
  }
  /** Runs one save at a time and sorts its refusals: lost access, or something to resolve here. */
  async function attempt(action: Action, work: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy("save");
    setMessage("");
    try {
      await work();
      setFailure(null);
    } catch (e) {
      const problem = problemOf(e);
      const refusal = refusalOf(problem);
      if (refusal) setBlock(refusal);
      else if (problem.status === 404) {
        // Either the paper was discarded elsewhere, or its category is no longer licensed.
        const licensed = await institutionPortal.category(draft.categoryId).then(
          () => true,
          (err: unknown) => problemOf(err).status !== 404,
        );
        if (licensed) setFailure({ kind: "missing", problem, action });
        else setBlock("category");
      } else
        setFailure({
          kind:
            problem.code === "template_withdrawn" ? "withdrawn" : problem.code === "paper_finalized" ? "finalized" : problem.status === 409 ? "conflict" : problem.status === 429 ? "busy" : unanswered(problem) ? "unanswered" : "refused",
          problem,
          action,
        });
    } finally {
      pending.current = false;
      setBusy("");
    }
  }
  function openPreview(id: string) {
    // A separate document drops the retained Next.js editor and its source-year labels.
    guard.allow();
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/institution/papers/" + id + "/preview");
  }
  async function openEditor(id: string, message: string) {
    resumeAt({ id, step, current: index, message });
    setDirty(false);
    guard.allow();
    await guard.settle();
    router.replace("/institution/papers/" + id + "/edit");
  }
  /** This paper cannot be saved over the version on the server; only a copy or the latest version remains. */
  const stuck = failure?.kind === "conflict" || failure?.kind === "finalized" || failure?.kind === "missing" || failure?.kind === "withdrawn" || failure?.action === "copy";
  async function save(preview = false, sent = draft) {
    // Leaving the template behind is the answer to its withdrawal, not another try.
    if ((stuck && sent === draft) || !valid()) return;
    if (!draft.versionId) {
      go("details");
      setMessage("Not saved yet: choose a category and a syllabus first.");
      return;
    }
    const stop = score.problems.find((p) => p.blocking);
    if (stop) {
      openIssue(stop);
      setMessage("Not saved yet: " + stop.text);
      return;
    }
    if (preview && saved && !dirty) return openPreview(saved.id);
    await attempt(preview ? "preview" : "save", async () => {
      const result = await store(target.current.id, target.current.edit, sent);
      target.current = { id: result.id, edit: result.edit };
      // The page already shows the issues the editor finds; add only what the server alone knows.
      const text = ["Draft saved.", ...result.issues.filter((issue) => !score.issues.includes(issue))].join(" ");
      if (preview) openPreview(result.id);
      else if (!saved) await openEditor(result.id, text);
      else {
        setDirty(false);
        setSaved({ ...saved, changes: result.changes });
        setMessage(text);
      }
    });
  }
  const saveCopy = (from = draft) =>
    attempt("copy", async () => {
      // A new paper can only start from a template that is still offered.
      const template = from.template?.offered ? from.template : null;
      const copy = { ...from, template, title: (draft.title.trim() || "Untitled paper").slice(0, 193) + " (copy)" };
      // An ordinary new draft: the server checks the pinned revisions and licence again.
      const result = await store(undefined, 0, copy);
      await openEditor(result.id, "Saved as a separate paper with your changes. The other version was not changed.");
    });
  /** The withdrawn template is left behind; everything taken from it stays. */
  const saveWithoutTemplate = () => {
    const plain = { ...draft, template: null };
    setDraft(plain);
    if (failure?.action === "copy") void saveCopy(plain);
    else void save(failure?.action === "preview", plain);
  };
  const openLatest = () =>
    setAsk({
      title: "Open the latest saved version?",
      description: "Your unsaved changes on this page will be discarded. To keep them, save them as a copy first.",
      label: "Discard mine and open latest",
      run: () =>
        void attempt("save", async () => {
          const latest = await api.get(saved!.id);
          target.current = { id: latest.id, edit: latest.edit };
          unsure.current = null;
          setSaved(latest);
          setDraft(latest);
          setCurrent(0);
          setReplace(null);
          setRule(null);
          setUndrawn(null);
          setSource(latest.sections[0]?.rules?.length ? "random" : "bank");
          setDirty(false);
          setMessage("This is the latest saved version.");
        }),
    });

  // ----- Page -----

  const dialogs = (
    <>
      <ConfirmDialog
        open={!!ask}
        tone={ask?.tone ?? "danger"}
        title={ask?.title}
        description={ask?.description}
        confirmLabel={ask?.label}
        onClose={() => setAsk(null)}
        onConfirm={() => {
          setAsk(null);
          ask?.run();
        }}
      />
      {guard.dialog}
    </>
  );
  if (block)
    return (
      <>
        <AccessRecovery
          reason={block}
          title={draft.title.trim() || "Untitled paper"}
          questions={total}
          unsaved={dirty}
          checking={checking}
          trouble={trouble}
          onCheck={() => {
            if (block === "signed-out") void refreshIdentity();
            void recheck();
          }}
        />
        {guard.dialog}
      </>
    );

  const at = STEPS.findIndex((s) => s.id === step);
  return (
    <AccessContext.Provider value={refused}>
      <form
        ref={form}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <fieldset disabled={!!busy} className="flex min-w-0 flex-col gap-5">
          <nav aria-label="Steps">
            <ol className="grid grid-cols-3 gap-2">
              {STEPS.map((s, i) => (
                <li key={s.id} className="min-w-0">
                  <button
                    type="button"
                    aria-current={s.id === step ? "step" : undefined}
                    onClick={() => s.id !== step && go(s.id)}
                    className={cn(
                      "flex size-full min-h-11 flex-col items-start gap-0.5 border-t-4 pt-2 text-left text-xs sm:flex-row sm:items-center sm:gap-2 sm:text-sm",
                      s.id === step ? "border-brand-600 font-bold text-fg" : "border-line-strong font-medium hover:border-brand-300 hover:text-fg",
                    )}
                  >
                    <span className="shrink-0 tabular-nums">{i + 1}.</span>
                    <span className="min-w-0">{s.title}</span>
                  </button>
                </li>
              ))}
            </ol>
          </nav>

          {/* Last on phones, where it stays under the thumb; at the top on larger screens. */}
          <div className="sticky bottom-0 z-20 order-last -mx-4 flex items-center gap-3 border-t border-line bg-surface px-4 py-3 sm:mx-0 md:top-[72px] md:bottom-auto md:order-none md:rounded-xl md:border md:shadow-card [@media(max-height:500px)]:static">
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-semibold text-fg tabular-nums">
                {scoreText(score)}
              </p>
              <p role="status" className="wrap-anywhere">
                {message || (busy === "draw" ? "Drawing questions…" : busy ? "Saving…" : dirty ? "Unsaved changes" : saved ? "No unsaved changes" : "Not saved yet")}
              </p>
            </div>
            <Button type="submit" className="shrink-0" disabled={stuck}>
              Save Draft
            </Button>
          </div>

          {failure && (
            <div ref={alert} role="alert" tabIndex={-1} className="scroll-mt-40 rounded-xl">
              <SaveFailure failure={failure} onRetry={() => void (failure.action === "copy" ? saveCopy() : save(failure.action === "preview"))} onCopy={() => void saveCopy()} onLatest={openLatest} onPlain={saveWithoutTemplate} />
            </div>
          )}
          {session === "unreachable" && (
            <Callout tone="warning" title="You seem to be offline">
              You can keep editing. Your changes stay in this tab: save them when the connection is back.
            </Callout>
          )}
          {retired && (
            <Callout tone="warning" title="This syllabus edition has retired">
              You can still edit, reorder and save the questions already selected. New questions can only come from an active edition.
            </Callout>
          )}

          <h2 ref={heading} tabIndex={-1} className="scroll-mt-40 text-xl font-bold outline-none">
            {STEPS[at].title}
          </h2>

          {draft.template && <TemplateStatus template={draft.template} saved={saved} dirty={dirty} />}
          {step === "details" && !saved && !draft.template && (
            <CreationMethod
              value={method}
              onChange={(next) => {
                setMethod(next);
                if (section && !section.rules?.length && !section.questions.length) setSource(next);
              }}
            />
          )}
          {step === "details" && (
            <PaperDetails
              draft={draft}
              saved={saved}
              institutionName={institutionName}
              categories={categories}
              category={category}
              subjects={offerings}
              selected={total}
              total={score.total}
              usage={usage}
              change={change}
            />
          )}

          <ReuseConflicts
            conflicts={conflicts}
            sections={draft.sections}
            policy={draft.reuse.policy}
            onReplace={retired ? undefined : (chosen) => void replaceUsed(chosen)}
            onRemove={removeUsed}
            onOpen={(c) => {
              if (step !== "questions" && !go("questions")) return;
              activate(c.section);
              setPane("selected");
            }}
          />

          {step === "questions" && (
            <div className="space-y-4">
              <SectionNav
                sections={draft.sections}
                score={score}
                current={index}
                onChoose={choose}
                onAdd={() => {
                  if (!valid()) return;
                  change({ sections: [...draft.sections, newSection(draft.sections.length + 1)] });
                  activate(draft.sections.length);
                  setSettings(true);
                }}
              />
              {section && (
                <>
                  <SectionSettings
                    section={section}
                    index={index}
                    count={draft.sections.length}
                    subjects={inPaper}
                    open={settings}
                    onToggle={() => valid() && setSettings((o) => !o)}
                    change={(patch) =>
                      active("offeringId" in patch || "format" in patch ? { ...patch, rules: fitRules(section.rules, { ...section, ...patch }) } : patch)
                    }
                    onMove={(delta) => {
                      const sections = swap(draft.sections, index, index + delta);
                      change({ sections });
                      activate(index + delta, sections);
                    }}
                    onRemove={() => {
                      const run = () => {
                        const sections = draft.sections.filter((_, i) => i !== index);
                        change({ sections });
                        activate(Math.max(0, index - 1), sections);
                      };
                      if (!section.questions.length && !section.rules?.length) return run();
                      setAsk({
                        title: `Remove ${label}?`,
                        description: `Its settings${section.rules?.length ? ", selection rules" : ""} and ${counted(section.questions.length, "selected question")} leave the paper. The questions stay in the question bank.`,
                        label: "Remove section",
                        run,
                      });
                    }}
                  />
                  {equalize && (
                    <EqualizeMarks
                      issue={score.problems.find((p) => p.section === index && p.equalize)}
                      equalize={equalize}
                      onApply={() => equalizeSection(index)}
                    />
                  )}
                  <Segmented
                    className="flex w-full lg:hidden"
                    label="Show"
                    value={pane}
                    onChange={setPane}
                    options={[
                      { value: "bank", label: "Add questions" },
                      { value: "selected", label: `Selected (${section.questions.length})` },
                    ]}
                  />
                  <div className="grid items-start gap-4 lg:grid-cols-2">
                    <div className={cn("min-w-0", pane !== "bank" && "max-lg:hidden")}>
                      {retired ? (
                        <Callout>Question selection requires an active syllabus edition.</Callout>
                      ) : draft.versionId ? (
                        <div className="space-y-4">
                          <Segmented
                            className="flex w-full"
                            label="How to add questions"
                            value={source}
                            onChange={(v) => {
                              if (v === source || !valid()) return;
                              setSource(v);
                              setReplace(null);
                            }}
                            options={[
                              { value: "bank", label: "Choose yourself" },
                              { value: "random", label: "Draw at random" },
                            ]}
                          />
                          {source === "random" ? (
                            <PaperDraw
                              key={index}
                              draft={draft}
                              index={index}
                              label={label}
                              subjects={inPaper}
                              open={rule}
                              onOpen={(next) => (next === null || valid()) && setRule(next)}
                              change={(rules) => active({ rules })}
                              onDraw={draw}
                            >
                              {!undrawn?.itemId && problem}
                            </PaperDraw>
                          ) : (
                        <PaperPicker
                          draft={draft}
                          section={section}
                          label={label}
                          bank={bank}
                          selected={new Set(section.questions.map((q) => q.itemId))}
                          elsewhere={elsewhere}
                          toggle={toggle}
                          onOpenOwner={(id) => {
                            choose(draft.sections.findIndex((s) => s.questions.some((q) => q.itemId === id)));
                            setPane("selected");
                          }}
                        />
                          )}
                        </div>
                      ) : (
                        <Callout
                          title="Choose a category and syllabus first"
                          action={
                            <Button size="sm" variant="secondary" onClick={() => go("details")}>
                              Go to examination details
                            </Button>
                          }
                        >
                          They decide which questions are offered here.
                        </Callout>
                      )}
                    </div>
                    <div className={cn("min-w-0 self-stretch", pane !== "selected" && "max-lg:hidden")}>
                      <SelectedQuestions
                        key={index}
                        sections={draft.sections}
                        current={index}
                        score={score.sections[index]}
                        passages={passages}
                        replacing={replace}
                        subjects={offerings}
                        problem={undrawn?.itemId ? problem : null}
                        change={(questions) => active({ questions })}
                        onRedraw={retired ? undefined : redraw}
                        onReplace={(id) => {
                          setReplace(id);
                          if (id) {
                            setPane("bank");
                            setSource("bank");
                            setUndrawn(null);
                            setMessage("Choose the replacement in the question bank.");
                          } else setMessage("");
                        }}
                        onRemove={remove}
                        onMoveTo={(group, destination) => {
                          const moved = new Set(group.map((q) => q.itemId));
                          change({
                            sections: draft.sections.map((s, i) =>
                              i === destination
                                ? { ...s, questions: groups([...s.questions, ...group]).flat() }
                                : i === index
                                  ? { ...s, questions: s.questions.filter((q) => !moved.has(q.itemId)) }
                                  : s,
                            ),
                          });
                          setReplace(null);
                          setMessage(`Moved to ${sectionLabel(draft.sections[destination], destination)}.`);
                        }}
                      />
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {step === "review" && (
            <PaperReview
              paper={{
                ...draft,
                maximum: score.total,
                institutionName,
                logo,
                passages,
                version: { state: saved?.version.state ?? "ACTIVE", offerings: offerings.map((o) => ({ id: o.id, label: o.label })) },
              }}
              score={score}
              onOpen={openIssue}
              onEqualize={equalizeSection}
              onPreview={() => void save(true)}
              previewDisabled={stuck}
            />
          )}

          <div className="flex flex-wrap justify-between gap-3">
            {at > 0 ? (
              <Button variant="secondary" onClick={() => go(STEPS[at - 1].id)}>
                Back
              </Button>
            ) : (
              <span />
            )}
            {STEPS[at].next && (
              <Button variant="outline" onClick={() => go(STEPS[at + 1].id)}>
                {STEPS[at].next}
              </Button>
            )}
          </div>
        </fieldset>
      </form>
      {dialogs}
    </AccessContext.Provider>
  );
}

/** Why the draft was not saved and what to do now. The draft itself is always still on the page. */
function SaveFailure({
  failure: { kind, problem, action },
  onRetry,
  onCopy,
  onLatest,
  onPlain,
}: {
  failure: Failure;
  onRetry: () => void;
  onCopy: () => void;
  onLatest: () => void;
  onPlain: () => void;
}) {
  const retry = (
    <Button size="sm" onClick={onRetry}>
      Try saving again
    </Button>
  );
  const copy = (
    <Button size="sm" onClick={onCopy}>
      Save my changes as a copy
    </Button>
  );
  const latest = (
    <Button size="sm" variant="secondary" onClick={onLatest}>
      Open the latest saved version
    </Button>
  );
  if (kind === "conflict")
    return (
      <Callout
        tone="warning"
        title="Not saved: this paper was changed elsewhere"
        action={
          <div className="flex flex-wrap gap-2">
            {copy}
            {latest}
          </div>
        }
      >
        Another tab or person saved a newer version while you were editing. That version was not overwritten, and your changes are still on this
        page.
      </Callout>
    );
  if (kind === "finalized")
    return (
      <Callout tone="warning" title="Not saved: this paper has been finalized" action={copy}>
        It was finalized in another tab or by another person, and cannot change any more. Your changes are still on this page and can be saved as a
        new draft.
      </Callout>
    );
  if (kind === "withdrawn")
    return (
      <Callout
        tone="warning"
        title="Not saved: the template is no longer offered"
        action={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={onPlain}>
              Save without the template
            </Button>
            <ButtonLink size="sm" variant="secondary" href="/institution/photon-expert">
              See current templates
            </ButtonLink>
          </div>
        }
      >
        Photon Educare replaced or withdrew it while you were working. Your questions, sections and rules are still on this page and can be saved
        as an ordinary paper.
      </Callout>
    );
  if (kind === "missing")
    return (
      <Callout tone="warning" title="Not saved: this paper no longer exists" action={copy}>
        It was discarded in another tab or by another person. Your version is still on this page and can be saved as a new paper.
      </Callout>
    );
  if (kind === "refused" && action === "copy")
    return (
      <Callout
        tone="danger"
        title="The copy was not saved"
        action={
          <div className="flex flex-wrap gap-2">
            {copy}
            {latest}
          </div>
        }
      >
        {problem.message} A copy is a new paper, so it needs an active syllabus edition and the current version of every question. Replace the
        questions that were revised or withdrawn, then save the copy again. Your changes are still on this page.
      </Callout>
    );
  if (kind === "refused")
    return (
      <Callout tone="danger" title="Not saved: the paper needs a correction">
        {problem.message}{" "}
        {/no longer eligible/.test(problem.message)
          ? "One of the questions was withdrawn or replaced by a newer revision since you added it. Remove the questions added since the last save, then add them again from the question bank."
          : "Correct it and save again."}{" "}
        Your changes are still on this page.
      </Callout>
    );
  return (
    <Callout tone="danger" title={kind === "busy" ? "Not saved: too many requests" : "Not saved: the server did not answer"} action={retry}>
      {kind === "busy" ? "Wait a minute, then try again." : "Check your internet connection, then try again."} Your changes are still on this page.
      Trying again first checks whether the last attempt was saved after all, so it will not add a second paper.
    </Callout>
  );
}
