"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/feedback";
import { Field, Input, Select } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import {
  LANGUAGES,
  LANGUAGE_LABEL,
  emptyDoc,
  questionAdmin,
  type ContentDoc,
  type Language,
  type PassageDetail,
  type PassageRow,
  type PassageView,
} from "@/lib/question-bank-client";
import { problemOf } from "@/lib/taxonomy-client";
import { RemotePicker } from "@/features/taxonomy/remote-picker";
import { ContentEditor } from "./content-editor";
import { ContentView } from "./content-view";

/** Chooses a shared passage or case study of the question's category, or creates one. */
export function PassagePicker({
  categoryId,
  value,
  onChange,
}: {
  categoryId?: string;
  value: string | null;
  onChange: (id: string | null, passage: PassageView | null) => void;
}) {
  const [chosen, setChosen] = useState<PassageDetail | null>(null);
  const [creating, setCreating] = useState<"new" | "version" | null>(null);
  const [round, setRound] = useState(0);

  async function pick(id: string) {
    if (!id) {
      setChosen(null);
      return onChange(null, null);
    }
    try {
      const detail = await questionAdmin.passage(id);
      setChosen(detail);
      onChange(id, detail);
    } catch {
      onChange(id, null);
    }
  }

  if (!categoryId) return <p className="text-sm text-slate-500">Choose the exam category first.</p>;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <RemotePicker<PassageRow>
          className="min-w-0 flex-1"
          label="Passage"
          value={value ?? ""}
          scope={`${categoryId}:${round}`}
          onChange={(id) => void pick(id)}
          load={(params) => questionAdmin.passages({ ...params, categoryId })}
          name={(p) => `${p.title} (v${p.number})${p.questionCount ? ` · ${p.questionCount} questions` : ""}`}
          none="Choose…"
        />
        <Button type="button" variant="secondary" size="sm" onClick={() => setCreating("new")}>
          <Plus /> New passage
        </Button>
      </div>
      {chosen && chosen.id === value && (
        <div className="space-y-2 rounded-lg border border-line bg-slate-50 p-3 text-sm dark:bg-white/5">
          <div className="flex flex-wrap items-center gap-2">
            <p className="flex-1 font-semibold text-fg">
              {chosen.title} · version {chosen.number}
              {chosen.versions.length > chosen.number ? ` (newest is ${chosen.versions.length})` : ""}
            </p>
            <Button type="button" size="xs" variant="secondary" onClick={() => setCreating("version")}>
              New version
            </Button>
          </div>
          <ContentView doc={chosen.body} imageSrc={questionAdmin.imageUrl} lang={chosen.language} />
          {chosen.questions.length > 0 && (
            <p className="text-xs text-slate-500">
              Used by {chosen.questions.length} question {chosen.questions.length === 1 ? "revision" : "revisions"}. Published
              questions keep the version they were published with.
            </p>
          )}
        </div>
      )}
      <NewPassage
        key={creating ?? "closed"}
        open={!!creating}
        categoryId={categoryId}
        revising={creating === "version" ? chosen : null}
        onClose={() => setCreating(null)}
        onCreated={(passage) => {
          setCreating(null);
          setRound((r) => r + 1);
          setChosen(passage);
          onChange(passage.id, passage);
        }}
      />
    </div>
  );
}

function NewPassage({
  open,
  categoryId,
  revising,
  onClose,
  onCreated,
}: {
  open: boolean;
  categoryId: string;
  /** A new version of this passage; it never changes the version questions already use. */
  revising?: PassageDetail | null;
  onClose: () => void;
  onCreated: (passage: PassageDetail) => void;
}) {
  const [title, setTitle] = useState(revising?.title ?? "");
  const [language, setLanguage] = useState<Language>((revising?.language as Language | undefined) ?? "en");
  const [body, setBody] = useState<ContentDoc>(revising?.body ?? emptyDoc());
  const [valid, setValid] = useState(true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  async function save() {
    if (busy || !valid) return;
    setBusy(true);
    setProblem("");
    try {
      onCreated(
        await questionAdmin.createPassage({
          categoryId,
          ...(revising ? { familyId: revising.familyId } : {}),
          title: title.trim(),
          language,
          body,
        }),
      );
    } catch (err) {
      setProblem(problemOf(err).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open={open}
      onClose={() => !busy && onClose()}
      title={revising ? `New version of “${revising.title}”` : "New passage or case study"}
      description={revising ? "Questions keep the version they use until a new revision of each question is published with this one." : undefined}
      size="lg"
    >
      <div className="space-y-4">
        {problem && <Callout tone="danger">{problem}</Callout>}
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_12rem]">
          <Field label="Title" required>
            {(p) => <Input {...p} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />}
          </Field>
          <Field label="Language">
            {(p) => (
              <Select {...p} value={language} onChange={(e) => setLanguage(e.target.value as Language)}>
                {LANGUAGES.map((l) => (
                  <option key={l} value={l}>
                    {LANGUAGE_LABEL[l]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        <ContentEditor
          label="Passage"
          value={body}
          categoryId={categoryId}
          imageSrc={questionAdmin.imageUrl}
          onChange={(doc, ok) => {
            setBody(doc);
            setValid(ok);
          }}
        />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="button" onClick={() => void save()} loading={busy} disabled={!title.trim() || !body.blocks.length || !valid}>
            Save passage
          </Button>
        </div>
      </div>
    </Modal>
  );
}
