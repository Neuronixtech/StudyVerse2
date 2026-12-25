"use client";
import { useRef, useState } from "react";
import { Lock } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Callout, Card } from "@/components/ui/feedback";
import { ConfirmDialog } from "@/components/ui/modal";
import { refusalOf, unanswered } from "@/features/institution/access-recovery";
import { formatInstant } from "@/lib/institution-client";
import { problemOf, type Problem } from "@/lib/taxonomy-client";
import { counted } from "@/lib/utils";
import { NoticeBar, StatusBadge, usePaperActions } from "./paper-actions";
import { api, duration, examDate, marksText, summary, type Saved } from "./paper-model";
import { PaperPreview } from "./paper-preview";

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

function DraftView({ paper, onReload, onEnded, onFinalized }: Props & { onFinalized: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Problem | null>(null);
  const pending = useRef(false);
  const score = summary(paper);
  const retired = paper.version.state !== "ACTIVE";
  const missing = [!paper.examDate && "date", !paper.minutes && "time allowed"].filter(Boolean);
  const edit = (
    <ButtonLink size="sm" variant="secondary" href={"/institution/papers/" + paper.id + "/edit"}>
      Continue editing
    </ButtonLink>
  );

  async function finalize() {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setFailure(null);
    try {
      // The digest of the paper on this page: the server freezes that and nothing else.
      await api.finalize(paper);
      onFinalized();
      onReload();
    } catch (e) {
      const problem = problemOf(e);
      if (refusalOf(problem) === "subscription") onEnded();
      else if (problem.status === 404 || problem.code === "paper_finalized") onReload();
      else setFailure(problem);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  const changed = failure?.code === "stale_preview" || failure?.code === "edit_conflict";
  return (
    <>
      {retired && <Callout tone="warning">The syllabus edition of this paper has retired. It can no longer be finalized.</Callout>}
      {score.problems.length > 0 ? (
        <Callout tone="warning" title="This paper is not ready yet" action={edit}>
          <ul className="list-disc pl-4">
            {score.problems.map((issue) => (
              <li key={issue.text}>{issue.text}</li>
            ))}
          </ul>
        </Callout>
      ) : failure ? (
        <div role="alert">
          {changed ? (
            <Callout
              tone="warning"
              title="Not finalized: the paper has changed"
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
              title={unanswered(failure) ? "No answer from the server" : "Not finalized"}
              action={
                <Button size="sm" disabled={busy} onClick={() => void finalize()}>
                  Try again
                </Button>
              }
            >
              {unanswered(failure) ? "The paper may or may not have been finalized. Trying again is safe: it is never finalized twice." : failure.message}
            </Callout>
          )}
        </div>
      ) : (
        !retired && (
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
      <PaperPreview paper={paper} />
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
      <PaperPreview paper={paper} />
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
