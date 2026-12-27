"use client";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Download, FileText, LoaderCircle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Callout, Card, CardHeader } from "@/components/ui/feedback";
import { refusalOf, unanswered } from "@/features/institution/access-recovery";
import { problemOf } from "@/lib/taxonomy-client";
import { counted } from "@/lib/utils";
import { api, type DocumentChoice, type PaperDocument, type PaperDocuments } from "./paper-model";

const KIND = {
  PAPER: { name: "Question paper", about: "For candidates. No answers and no years of earlier exams." },
  SOLUTIONS: { name: "Detailed solutions", about: "Every question with its answer and solution." },
  KEY: { name: "Answer key", about: "Question numbers and answers only." },
} as const;
const size = (bytes: number) => (bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`);
const nameOf = (d: DocumentChoice, several: boolean) => KIND[d.kind].name + (several ? ", set " + d.set : "");

/** How often to ask whether documents are ready. */
const EVERY_MS = 2000;

/** Hands a finished file to the browser, under the name the server gave it. */
function save({ blob, name }: { blob: Blob; name: string }) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // The browser needs the address until it has started to write the file.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** The PDF documents of a finalized paper: asked for, watched while they are made, and downloaded. */
export function PaperDocumentsCard({ paperId, onEnded }: { paperId: string; onEnded: () => void }) {
  const [state, setState] = useState<PaperDocuments | null>(null);
  const [problem, setProblem] = useState("");
  /** The last question about their state got no answer. */
  const [lost, setLost] = useState(false);
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const pending = useRef(false);
  /** Counts what was asked for, so that an older answer never replaces a newer one. */
  const asked = useRef(0);
  const barred = state?.problems ?? [];
  // Of a paper that cannot be printed, only what was made before: nothing to prepare or to try again.
  const items = (state?.items ?? []).filter((d) => !barred.length || d.status === "READY");
  const several = new Set(items.map((d) => d.set)).size > 1;
  const waiting = items.some((d) => d.status === "WAITING");

  const answered = useEffectEvent((at: number, next: PaperDocuments) => {
    if (at !== asked.current) return;
    setState(next);
    setLost(false);
  });
  const refused = useEffectEvent((e: unknown) => {
    if (refusalOf(problemOf(e)) === "subscription") onEnded();
    else setLost(true);
  });
  // Once at the start and on request, then again and again while something is being made.
  useEffect(() => {
    let live = true;
    const at = asked.current;
    api.documents(paperId).then(
      (next) => live && answered(at, next),
      (e: unknown) => live && refused(e),
    );
    return () => {
      live = false;
    };
  }, [paperId, round]);
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => setRound((r) => r + 1), EVERY_MS);
    return () => clearInterval(timer);
  }, [waiting]);

  async function ask(documents: DocumentChoice[]) {
    if (pending.current) return;
    pending.current = true;
    asked.current++;
    setAsking(true);
    setProblem("");
    try {
      setState(await api.requestDocuments(paperId, documents.map(({ kind, set }) => ({ kind, set }))));
    } catch (e) {
      const p = problemOf(e);
      if (refusalOf(p) === "subscription") onEnded();
      else setProblem(unanswered(p) && !p.code ? "No answer arrived. Trying again is safe: a document is made only once." : p.message);
    } finally {
      pending.current = false;
      setAsking(false);
    }
  }
  async function download(d: PaperDocument) {
    if (!d.id || saving) return;
    setSaving(d.id);
    setProblem("");
    try {
      save(await api.documentFile(paperId, d.id));
    } catch (e) {
      const p = problemOf(e);
      if (refusalOf(p) === "subscription") onEnded();
      else setProblem(unanswered(p) && !p.code ? "The download was interrupted. Check your connection and try again." : p.message);
    } finally {
      setSaving(null);
    }
  }

  const missing = items.filter((d) => d.status === "NONE" || d.status === "FAILED");
  const ready = items.filter((d) => d.status === "READY").length;
  const status = !state ? "" : waiting ? `Preparing documents: ${ready} of ${items.length - missing.length} ready.` : ready ? `${counted(ready, "document")} ready.` : "";
  return (
    <Card as="section">
      <CardHeader
        title="PDF documents"
        description="Made from the finalized paper, so they never change."
        action={
          state?.available &&
          missing.length > 1 && (
            <Button size="sm" disabled={asking} onClick={() => void ask(missing)}>
              <FileText aria-hidden /> Prepare all
            </Button>
          )
        }
      />
      <div className="space-y-4 p-4 text-sm sm:p-5">
        <p role="status" className="sr-only">
          {status}
        </p>
        {problem && (
          <Callout tone="danger">
            <span role="alert">{problem}</span>
          </Callout>
        )}
        {lost && (
          <Callout
            tone="warning"
            action={
              <Button size="sm" variant="secondary" onClick={() => setRound((r) => r + 1)}>
                Try again
              </Button>
            }
          >
            <span role="alert">{state ? "Their state could not be read. Documents are still being made." : "The documents could not be listed."}</span>
          </Callout>
        )}
        {!state && !lost && <p>Loading documents…</p>}
        {barred.length > 0 && (
          <Callout tone="warning" title="PDF documents cannot be made of this paper">
            <ul className="list-disc pl-4">
              {barred.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
            <p className="mt-2">The paper stays as it was finalized. To print it, duplicate it and correct the copy.</p>
          </Callout>
        )}
        {state && !state.available && !barred.length && <Callout tone="info">PDF documents cannot be made at the moment. Documents that are ready can still be downloaded.</Callout>}
        {[...new Set(items.map((d) => d.set))].map((set) => (
          <section key={set} aria-label={several ? "Set " + set : "Documents"} className="space-y-2">
            {several && <h3 className="font-bold text-fg">Set {set}</h3>}
            <ul className="grid gap-2 md:grid-cols-3">
              {items
                .filter((d) => d.set === set)
                .map((d) => (
                  <li key={d.kind} className="flex min-w-0 flex-col gap-2 rounded-xl border border-line p-3">
                    <p className="font-semibold text-fg">{KIND[d.kind].name}</p>
                    <p className="flex-1 text-xs text-slate-500">
                      {d.status === "READY" ? (
                        `${counted(d.pages ?? 0, "page")}, ${size(d.bytes ?? 0)}`
                      ) : d.status === "FAILED" ? (
                        <span className="text-red-700 dark:text-red-300">{d.problem}</span>
                      ) : (
                        KIND[d.kind].about
                      )}
                    </p>
                    {d.status === "READY" ? (
                      <Button size="sm" variant="secondary" loading={saving === d.id} disabled={!!saving} onClick={() => void download(d)} aria-label={`Download ${nameOf(d, several)}`}>
                        <Download aria-hidden /> Download PDF
                      </Button>
                    ) : d.status === "WAITING" ? (
                      <p className="flex min-h-9 items-center justify-center gap-2 font-semibold text-fg">
                        <LoaderCircle className="size-4 animate-spin" aria-hidden /> Preparing…
                      </p>
                    ) : (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={asking || !state?.available}
                        onClick={() => void ask([d])}
                        aria-label={`${d.status === "FAILED" ? "Try again:" : "Prepare"} ${nameOf(d, several)}`}
                      >
                        {d.status === "FAILED" ? <RotateCcw aria-hidden /> : <FileText aria-hidden />} {d.status === "FAILED" ? "Try again" : "Prepare PDF"}
                      </Button>
                    )}
                  </li>
                ))}
            </ul>
          </section>
        ))}
      </div>
    </Card>
  );
}
