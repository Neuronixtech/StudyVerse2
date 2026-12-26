"use client";
import { useRef, useState } from "react";
import { Lock, Shuffle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Callout, Card } from "@/components/ui/feedback";
import { ConfirmDialog } from "@/components/ui/modal";
import { refusalOf, unanswered } from "@/features/institution/access-recovery";
import { formatInstant } from "@/lib/institution-client";
import { useLoad } from "@/features/taxonomy/taxonomy-shared";
import { problemOf, type Problem } from "@/lib/taxonomy-client";
import { counted } from "@/lib/utils";
import { NoticeBar, StatusBadge, usePaperActions } from "./paper-actions";
import { conflictText } from "./paper-history";
import { hiddenLanguageIssues } from "./paper-language";
import { REUSE_LABEL, api, conflictsIn, duration, examDate, inSet, listed, marksText, summary, usageRequest, type Saved, type UsageRequest } from "./paper-model";
import { PaperDocumentsCard } from "./paper-documents";
import { PaperPreview } from "./paper-preview";
import { NumberTable, SetSwitch } from "./paper-sets";

type Props = { paper: Saved; onReload: () => void; onEnded: () => void };

/** A saved paper on its own page: a draft to check and finalize, or one already final. */
export function PaperView(props: Props) {
  const [finalized, setFinalized] = useState(false);
  return props.paper.status === "DRAFT" ? (
    <DraftView {...props} onFinalized={() => setFinalized(true)} />
  ) : (
    <FinalView {...props} fresh={finalized} />
  );
}

/** The paper as printed, with every set to choose from when it has several. */
function Sheets({ paper, onShuffle, busy }: { paper: Saved; onShuffle?: () => void; busy?: boolean }) {
  const [label, setLabel] = useState("A");
  if (paper.sets.length < 2) return <PaperPreview paper={paper} />;
  const set = paper.sets.find((s) => s.label === label) ?? paper.sets[0];
  return (
    <>
      <Card className="space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-3">
          <SetSwitch sets={paper.sets} value={set.label} onChange={setLabel} />
          {onShuffle && (
            <Button size="sm" variant="secondary" disabled={busy} onClick={onShuffle}>
              <Shuffle aria-hidden /> Shuffle again
            </Button>
          )}
        </div>
        <p className="text-sm">
          {onShuffle
            ? "Set A keeps your order. Check every set: finalizing keeps the orders shown here, and they change only when you edit the questions or shuffle again."
            : "Every set has the same questions and marks. Set A is the original order."}
        </p>
        <NumberTable sets={paper.sets} />
      </Card>
      <PaperPreview paper={inSet(paper, set)} set={set.label} />
    </>
  );
}

function DraftView({ paper, onReload, onEnded, onFinalized }: Props & { onFinalized: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<(Problem & { shuffling?: boolean }) | null>(null);
  const pending = useRef(false);
  const score = summary(paper);
  const request = usageRequest(paper);
  const usage = useLoad(request && JSON.stringify([request, paper.edit]), () => api.usage(request as UsageRequest));
  const conflicts = conflictsIn(paper.sections, usage.data);
  // The server checks both again when the paper is finalized.
  const obstacles = [
    ...score.problems.map((p) => p.text),
    ...hiddenLanguageIssues(paper),
    ...(usage.data?.problem ? [usage.data.problem] : []),
    ...(conflicts.length ? [conflictText(conflicts.map((c) => c.number), paper.reuse.policy)] : []),
  ];
  const retired = paper.version.state !== "ACTIVE";
  const missing = [!paper.examDate && "date", !paper.minutes && "time allowed"].filter(Boolean);
  const edit = (
    <ButtonLink size="sm" variant="secondary" href={"/institution/papers/" + paper.id + "/edit"}>
      Continue editing
    </ButtonLink>
  );

  async function run(shuffling: boolean) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setFailure(null);
    try {
      if (shuffling) await api.shuffle(paper);
      else {
        // The digest of the paper on this page: the server freezes that and nothing else.
        await api.finalize(paper);
        onFinalized();
      }
      onReload();
    } catch (e) {
      const problem = problemOf(e);
      if (refusalOf(problem) === "subscription") onEnded();
      else if (problem.status === 404 || problem.code === "paper_finalized") onReload();
      else setFailure({ ...problem, shuffling });
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  const finalize = () => run(false);
  const undone = failure?.shuffling ? "Not shuffled" : "Not finalized";
  const changed = failure?.code === "stale_preview" || failure?.code === "edit_conflict";
  return (
    <>
      {retired && <Callout tone="warning">The syllabus edition of this paper has retired. It can no longer be finalized.</Callout>}
      {obstacles.length > 0 && (
        <Callout tone="warning" title="This paper is not ready yet" action={edit}>
          <ul className="list-disc pl-4">
            {obstacles.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </Callout>
      )}
      {failure && (failure.shuffling || !obstacles.length) ? (
        <div role="alert">
          {changed ? (
            <Callout
              tone="warning"
              title={undone + ": the paper has changed"}
              action={
                <Button
                  size="sm"
                  onClick={() => {
                    setFailure(null);
                    onReload();
                  }}
                >
                  Show the latest version
                </Button>
              }
            >
              It is no longer what you see below. Read the latest version before finalizing it.
            </Callout>
          ) : failure.code === "incomplete" ? (
            <Callout tone="warning" title="Not finalized: the paper needs attention" action={edit}>
              <ul className="list-disc pl-4">
                {(failure.errors ?? []).flatMap((e) => e.messages).map((text) => (
                  <li key={text}>{text}</li>
                ))}
              </ul>
            </Callout>
          ) : (
            <Callout
              tone="danger"
              title={unanswered(failure) ? "No answer from the server" : undone}
              action={
                <Button size="sm" disabled={busy} onClick={() => void run(!!failure.shuffling)}>
                  Try again
                </Button>
              }
            >
              {unanswered(failure) && failure.shuffling ? "The sets may or may not have been shuffled again." : unanswered(failure) ? "The paper may or may not have been finalized. Trying again is safe: it is never finalized twice." : failure.message}
            </Callout>
          )}
        </div>
      ) : (
        !retired &&
        !obstacles.length && (
          <Callout
            tone="info"
            title="Read the paper, then finalize it"
            action={
              <Button size="sm" disabled={busy} onClick={() => setAsking(true)}>
                <Lock aria-hidden /> {busy ? "Finalizing…" : "Finalize paper"}
              </Button>
            }
          >
            Finalizing keeps this paper exactly as shown below. Until then it is a draft that you can change.
          </Callout>
        )
      )}
      <Sheets paper={paper} busy={busy} onShuffle={() => void run(true)} />
      <ConfirmDialog
        open={asking}
        title={`Finalize “${paper.title}”?`}
        description="The paper can never be edited or deleted afterwards. To make changes later, duplicate it."
        confirmLabel="Finalize paper"
        onClose={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false);
          void finalize();
        }}
      >
        <ul className="list-disc space-y-2 pl-4 text-sm">
          <li>
            {counted(score.presented, "question")}, {marksText(score.total)}
            {paper.minutes ? `, ${duration(paper.minutes)}` : ""}
            {paper.examDate ? `, on ${examDate(paper.examDate)}` : ""}.
          </li>
          {missing.length > 0 && <li>No {missing.join(" or ")} is entered, so the paper will not show {missing.length > 1 ? "them" : "it"}.</li>}
          {paper.sets.length > 1 && <li>Sets {listed(paper.sets.map((s) => s.label))} keep the orders shown on this page.</li>}
          <li>
            {paper.logo ? "It keeps the name and logo shown on this page" : "It keeps the name shown on this page and has no logo"}, even if your branding changes later.
          </li>
          <li>Its questions are recorded as used by your institution.</li>
        </ul>
      </ConfirmDialog>
    </>
  );
}

function FinalView({ paper, onReload, onEnded, fresh }: Props & { fresh: boolean }) {
  const actions = usePaperActions({ onChanged: onReload, onEnded });
  const archived = paper.status === "ARCHIVED";
  return (
    <>
      <NoticeBar notice={actions.notice ?? (fresh ? { text: "Paper finalized." } : null)} />
      <Card className="flex flex-col gap-3 p-4 text-sm sm:flex-row sm:items-center sm:p-5">
        <div className="min-w-0 flex-1 space-y-1">
          <p className="flex flex-wrap items-center gap-2">
            <StatusBadge status={paper.status} />
            <span>
              Finalized {formatInstant(paper.finalizedAt!)}
              {paper.archivedAt && `, archived ${formatInstant(paper.archivedAt)}`}
            </span>
          </p>
          {paper.template && (
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="min-w-0 wrap-anywhere">
                Photon Expert · {paper.template.name}, version {paper.template.number}
              </span>
              {paper.changes.length > 0 && (
                <Badge tone="violet" size="xs">
                  Customized
                </Badge>
              )}
            </p>
          )}
          {paper.reuse.policy !== "ALL" && <p>{REUSE_LABEL[paper.reuse.policy].replace(/^Leave/, "Left").replace(" I choose", "")}.</p>}
          <p>This paper is kept exactly as it was finalized. To make changes, duplicate it.</p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <Button size="sm" disabled={actions.busy} onClick={() => void actions.run("duplicate", paper.id)}>
            Duplicate
          </Button>
          <Button size="sm" variant="secondary" disabled={actions.busy} onClick={() => void actions.run(archived ? "restore" : "archive", paper.id)}>
            {archived ? "Restore" : "Archive"}
          </Button>
        </div>
      </Card>
      <PaperDocumentsCard paperId={paper.id} onEnded={onEnded} />
      <Sheets paper={paper} />
      {actions.dialog}
    </>
  );
}

/** Instead of the editor, for a paper that can no longer be edited. */
export function FinalizedNotice({ paper, onReload, onEnded }: Props) {
  const actions = usePaperActions({ onChanged: onReload, onEnded });
  return (
    <>
      <NoticeBar notice={actions.notice} />
      <Callout
        tone="info"
        title={`“${paper.title}” is finalized`}
        action={
          <div className="flex flex-wrap gap-2">
            <ButtonLink size="sm" href={"/institution/papers/" + paper.id + "/preview"}>
              View paper
            </ButtonLink>
            <Button size="sm" variant="secondary" disabled={actions.busy} onClick={() => void actions.run("duplicate", paper.id)}>
              Duplicate
            </Button>
          </div>
        }
      >
        A finalized paper cannot be edited. Duplicate it to make changes in a new draft.
      </Callout>
      {actions.dialog}
    </>
  );
}
