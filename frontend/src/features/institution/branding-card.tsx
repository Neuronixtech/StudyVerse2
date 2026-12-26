"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Eye, ImageUp, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Callout, Card, CardHeader, ProgressBar } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/form";
import { ConfirmDialog, Modal } from "@/components/ui/modal";
import { PaperLogo } from "@/features/papers/paper-logo";
import { PaperPreview } from "@/features/papers/paper-preview";
import { LOGO_BYTES, LOGO_TYPES, type Branding } from "@/lib/institution-client";
import { problemOf } from "@/lib/taxonomy-client";
import { readAsBase64 } from "@/lib/utils";
import { samplePaper } from "./sample-paper";

type Props = {
  value: Branding;
  logoUrl: (logoId: string) => string;
  /** Each resolves once the server's answer is what `value` shows. */
  onUpload: (logo: { mimeType: string; data: string; expectedEdit: number }, onProgress: (sent: number) => void) => Promise<void>;
  onRemove: (expectedEdit: number) => Promise<void>;
  /** Only the Owner changes the name. */
  onRename?: (name: string, expectedEdit: number) => Promise<void>;
  /** Shows the current branding again, after someone else changed it. */
  onReload: () => void;
};

/** What an institution's papers carry: its name, its logo, and how both look on a paper. */
export function BrandingCard({ value, logoUrl, onUpload, onRemove, onRename, onReload }: Props) {
  const { name, logo, edit } = value;
  const [busy, setBusy] = useState<"upload" | "remove" | "rename" | null>(null);
  const [sent, setSent] = useState(0);
  const [problem, setProblem] = useState("");
  const [done, setDone] = useState("");
  const [open, setOpen] = useState<"preview" | "remove" | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const choose = useRef<HTMLButtonElement>(null);
  // The button that opened the removal goes away with the logo: the keyboard continues beside it.
  const refocus = useRef(false);
  useEffect(() => {
    if (busy || !refocus.current) return;
    refocus.current = false;
    choose.current?.focus();
  }, [busy]);

  async function run(what: typeof busy, work: () => Promise<void>, saved: string) {
    if (busy) return;
    setBusy(what);
    setSent(0);
    setProblem("");
    setDone("");
    try {
      await work();
      setDone(saved);
    } catch (e) {
      const { message, code } = problemOf(e);
      setProblem(message);
      if (code === "edit_conflict") onReload();
    } finally {
      setBusy(null);
    }
  }
  function upload(file: File | undefined) {
    if (!file) return;
    setDone("");
    if (!LOGO_TYPES.includes(file.type)) return setProblem("Choose a PNG, JPEG or WebP image.");
    if (file.size > LOGO_BYTES) return setProblem("A logo can be at most 2 MB.");
    void run(
      "upload",
      async () => onUpload({ mimeType: file.type, data: await readAsBase64(file), expectedEdit: edit }, setSent),
      logo ? "Logo replaced. Drafts and new papers show it." : "Logo saved. Drafts and new papers show it.",
    );
  }
  const percent = Math.round(sent * 100);
  return (
    <Card as="section">
      <CardHeader
        title="Paper branding"
        description="The name and logo at the top of question papers."
        action={
          <Button size="sm" variant="secondary" onClick={() => setOpen("preview")}>
            <Eye aria-hidden /> Preview on a paper
          </Button>
        }
      />
      <div className="space-y-4 px-5 py-4 text-sm">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <div className="paper-sheet grid min-h-28 w-full shrink-0 place-items-center rounded-lg border border-line bg-surface p-3 text-center text-fg sm:w-64">
            {logo ? <PaperLogo key={logo.id} logo={logo} name={name} src={logoUrl(logo.id)} /> : <span className="text-slate-500">No logo</span>}
          </div>
          <div className="min-w-0 flex-1 space-y-3">
            <div className="flex flex-wrap gap-2">
              <Button ref={choose} size="sm" loading={busy === "upload"} disabled={!!busy} onClick={() => picker.current?.click()}>
                <ImageUp aria-hidden /> {logo ? "Replace logo" : "Upload logo"}
              </Button>
              {logo && (
                <Button size="sm" variant="secondary" loading={busy === "remove"} disabled={!!busy} onClick={() => setOpen("remove")}>
                  <Trash2 aria-hidden /> Remove logo
                </Button>
              )}
              <input
                ref={picker}
                type="file"
                hidden
                aria-label="Logo file"
                accept={LOGO_TYPES.join(",")}
                onChange={(e) => {
                  upload(e.target.files?.[0]);
                  // Choosing the same file again must count as a choice.
                  e.target.value = "";
                }}
              />
            </div>
            <p>
              Optional. PNG, JPEG or WebP, up to 2 MB and at least 32 pixels a side. About 1000 pixels wide prints best. Transparent backgrounds are kept.
            </p>
            {busy === "upload" && (
              <div className="space-y-1.5">
                <ProgressBar value={percent} label="Logo upload" />
                <p>{percent < 100 ? `Uploading… ${percent}%` : "Checking the image…"}</p>
              </div>
            )}
          </div>
        </div>
        {problem && (
          <div role="alert">
            <Callout tone="danger" title="Not changed">
              {problem}
            </Callout>
          </div>
        )}
        <p role="status" className={done ? "font-semibold text-emerald-700 dark:text-emerald-300" : "sr-only"}>
          {done}
        </p>
        {onRename ? (
          <NameForm
            key={name}
            name={name}
            busy={busy === "rename"}
            disabled={!!busy}
            onSave={(next) => void run("rename", () => onRename(next, edit), "Name saved. Drafts and new papers show it.")}
          />
        ) : (
          <p>
            Papers show the name <strong className="text-fg wrap-anywhere">{name}</strong>. Contact Photon Educare to change it.
          </p>
        )}
        <p className="border-t border-line pt-4">
          Papers that are already finalized never change: they keep the name and logo they were finalized with.
        </p>
      </div>

      <Modal open={open === "preview"} onClose={() => setOpen(null)} size="xl" title="Your branding on a paper" description="A sample with invented questions. Nothing is saved.">
        {/* Focusable, so that the arrow keys scroll the paper. */}
        <div role="region" aria-label="Sample paper" tabIndex={0} className="rounded-xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-500">
          <PaperPreview paper={samplePaper(value)} embedded logoUrl={logoUrl} />
        </div>
      </Modal>
      <ConfirmDialog
        open={open === "remove"}
        onClose={() => setOpen(null)}
        onConfirm={() => {
          setOpen(null);
          refocus.current = true;
          void run("remove", () => onRemove(edit), "Logo removed. Drafts and new papers show the name alone.");
        }}
        tone="danger"
        title="Remove the logo?"
        description="Drafts and new papers will show the name alone. Papers that are already finalized keep their logo."
        confirmLabel="Remove logo"
      />
    </Card>
  );
}

function NameForm({ name, busy, disabled, onSave }: { name: string; busy: boolean; disabled: boolean; onSave: (name: string) => void }) {
  const [value, setValue] = useState(name);
  const next = value.trim();
  function submit(event: FormEvent) {
    event.preventDefault();
    if (next !== name) onSave(next);
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-3 border-t border-line pt-4 sm:flex-row sm:items-end">
      <Field label="Institution name" required className="min-w-0 flex-1">
        {(p) => <Input {...p} required minLength={2} maxLength={200} value={value} onChange={(e) => setValue(e.target.value)} />}
      </Field>
      <Button type="submit" variant="secondary" loading={busy} disabled={disabled || next === name || next.length < 2}>
        Save name
      </Button>
    </form>
  );
}
