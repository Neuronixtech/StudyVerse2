"use client";

import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, Image as ImageIcon, List, Sigma, Table, Trash2, Type } from "lucide-react";
import { Button, IconButton } from "@/components/ui/button";
import { Callout } from "@/components/ui/feedback";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { questionAdmin, type ContentDoc } from "@/lib/question-bank-client";
import { problemOf } from "@/lib/taxonomy-client";
import { ContentView, MathView } from "./content-view";
import { blockKey, fromDrafts, toDrafts, type BlockDraft } from "./markup";

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
export const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

/** Quick inserts for the focused text: mathematics, chemistry, Greek letters and scripts. */
const SNIPPETS: { label: string; text: string; title: string }[] = [
  { label: "a⁄b", text: "$\\frac{a}{b}$", title: "Fraction" },
  { label: "√x", text: "$\\sqrt{x}$", title: "Square root" },
  { label: "ⁿ√x", text: "$\\sqrt[n]{x}$", title: "nth root" },
  { label: "x²", text: "$x^{2}$", title: "Power (mathematics)" },
  { label: "xᵢ", text: "$x_{i}$", title: "Subscript (mathematics)" },
  { label: "×10ⁿ", text: "$6.02\\times10^{23}$", title: "Scientific notation" },
  { label: "α", text: "$\\alpha$", title: "Alpha" },
  { label: "β", text: "$\\beta$", title: "Beta" },
  { label: "θ", text: "$\\theta$", title: "Theta" },
  { label: "π", text: "$\\pi$", title: "Pi" },
  { label: "Δ", text: "$\\Delta$", title: "Delta" },
  { label: "Ω", text: "$\\Omega$", title: "Omega" },
  { label: "H₂O", text: "$\\ce{H2O}$", title: "Chemical formula" },
  { label: "→", text: "$\\ce{A -> B}$", title: "Reaction" },
  { label: "⇌", text: "$\\ce{A <=> B}$", title: "Equilibrium" },
  { label: "text²", text: "^{2}", title: "Superscript text" },
  { label: "text₂", text: "_{2}", title: "Subscript text" },
  { label: "B", text: "{b:bold}", title: "Bold" },
  { label: "I", text: "{i:italic}", title: "Italic" },
];

const readAsBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(new Error("The file could not be read."));
    reader.readAsDataURL(file);
  });

/**
 * Edits one structured content document as a list of blocks. Paragraphs, list items and
 * table cells take the inline mini-markup (see markup.ts); the preview underneath shows
 * exactly what will be stored. `onChange` receives the document and whether every block
 * could be read.
 */
export function ContentEditor({
  label,
  value,
  onChange,
  imageSrc,
  categoryId,
  blanks,
  compact,
  disabled,
  hint,
  error,
}: {
  label: string;
  value: ContentDoc | null | undefined;
  onChange: (doc: ContentDoc, valid: boolean) => void;
  imageSrc: (assetId: string) => string;
  /** Uploads are filed under this exam category; without one, images cannot be added. */
  categoryId?: string;
  blanks?: boolean;
  /** Options: one paragraph by default, no preview pane. */
  compact?: boolean;
  disabled?: boolean;
  hint?: string;
  error?: string;
}) {
  const [drafts, setDrafts] = useState<BlockDraft[]>(() => {
    const initial = toDrafts(value);
    return initial.length ? initial : [{ key: blockKey(), kind: "paragraph", text: "" }];
  });
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [uploading, setUploading] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const fields = useRef(new Map<string, HTMLTextAreaElement>());
  const parsed = fromDrafts(drafts);

  function update(next: BlockDraft[]) {
    setDrafts(next);
    const result = fromDrafts(next);
    setProblems(result.problems);
    const imagesNamed = next.every((d) => d.kind !== "image" || !d.assetId || d.alt.trim());
    onChange(result.doc, Object.keys(result.problems).length === 0 && imagesNamed);
  }
  const patch = (key: string, change: Partial<BlockDraft>) =>
    update(drafts.map((d) => (d.key === key ? ({ ...d, ...change } as BlockDraft) : d)));
  const move = (index: number, by: number) => {
    const next = [...drafts];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item);
    update(next);
  };
  const add = (kind: BlockDraft["kind"]) => {
    const key = blockKey();
    const block: BlockDraft =
      kind === "paragraph"
        ? { key, kind, text: "" }
        : kind === "math"
          ? { key, kind, latex: "" }
          : kind === "list"
            ? { key, kind, ordered: false, text: "" }
            : kind === "table"
              ? { key, kind, header: true, text: "" }
              : { key, kind, assetId: "", alt: "", caption: "", size: "medium" };
    update([...drafts, block]);
  };

  function insert(snippet: string) {
    const target = drafts.find((d) => d.key === focused);
    if (!target || target.kind === "image") return;
    const element = fields.current.get(target.key);
    const field = target.kind === "math" ? "latex" : "text";
    const current = target.kind === "math" ? target.latex : target.text;
    // In a math block the delimiters are implicit.
    const text = target.kind === "math" ? snippet.replace(/^\$|\$$/g, "") : snippet;
    const start = element?.selectionStart ?? current.length;
    const end = element?.selectionEnd ?? current.length;
    patch(target.key, { [field]: current.slice(0, start) + text + current.slice(end) });
    requestAnimationFrame(() => {
      element?.focus();
      element?.setSelectionRange(start + text.length, start + text.length);
    });
  }

  async function upload(key: string, file: File | undefined) {
    if (!file || !categoryId) return;
    if (!IMAGE_TYPES.includes(file.type)) return setProblems((p) => ({ ...p, [key]: "Choose a PNG, JPEG, WebP or GIF image." }));
    if (file.size > MAX_IMAGE_BYTES) return setProblems((p) => ({ ...p, [key]: "Images can be at most 3 MB." }));
    setUploading(key);
    try {
      const asset = await questionAdmin.upload(categoryId, file.type, await readAsBase64(file));
      const alt = file.name.replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ").slice(0, 300);
      update(drafts.map((d) => (d.key === key && d.kind === "image" ? { ...d, assetId: asset.id, alt: d.alt || alt } : d)));
    } catch (err) {
      setProblems((p) => ({ ...p, [key]: problemOf(err).message }));
    } finally {
      setUploading(null);
    }
  }

  const textArea = (draft: BlockDraft & { kind: "paragraph" | "list" | "table" }, placeholder: string, rows: number) => (
    <Textarea
      ref={(el) => {
        if (el) fields.current.set(draft.key, el);
        else fields.current.delete(draft.key);
      }}
      aria-label={`${label}: ${draft.kind}`}
      value={draft.text}
      rows={rows}
      placeholder={placeholder}
      disabled={disabled}
      onFocus={() => setFocused(draft.key)}
      onChange={(e) => patch(draft.key, { text: e.target.value })}
      className="font-mono text-sm"
    />
  );

  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="text-sm font-semibold text-fg">{label}</legend>
      {hint && <p className="text-xs text-slate-500">{hint}</p>}
      {!compact && (
        <div className="flex flex-wrap gap-1" role="toolbar" aria-label={`Insert into ${label.toLowerCase()}`}>
          {SNIPPETS.map((s) => (
            <button
              key={s.title}
              type="button"
              title={s.title}
              disabled={disabled || !focused}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insert(s.text)}
              className="rounded-md border border-line px-2 py-0.5 text-xs font-semibold text-slate-600 hover:border-brand-300 disabled:opacity-40 dark:text-slate-300"
            >
              {s.label}
            </button>
          ))}
        </div>
      )}
      <ol className="space-y-2">
        {drafts.map((draft, index) => (
          <li key={draft.key} className="rounded-lg border border-line p-2">
            <div className="mb-1 flex items-center gap-1 text-xs text-slate-500">
              <span className="flex-1 font-semibold capitalize">{draft.kind === "math" ? "Equation" : draft.kind}</span>
              {drafts.length > 1 && (
                <>
                  <IconButton type="button" size="sm" label="Move up" disabled={index === 0} onClick={() => move(index, -1)}>
                    <ArrowUp />
                  </IconButton>
                  <IconButton type="button" size="sm" label="Move down" disabled={index === drafts.length - 1} onClick={() => move(index, 1)}>
                    <ArrowDown />
                  </IconButton>
                </>
              )}
              <IconButton type="button" size="sm" label="Remove block" onClick={() => update(drafts.filter((d) => d.key !== draft.key))}>
                <Trash2 />
              </IconButton>
            </div>
            {draft.kind === "paragraph" &&
              textArea(draft, blanks ? "Text with $math$, {b:bold}, x^{2}, H_{2}O and blanks such as [[b1]]" : "Text with $math$, {b:bold}, x^{2}, H_{2}O", compact ? 2 : 3)}
            {draft.kind === "list" && (
              <>
                {textArea(draft, "One item per line", 3)}
                <label className="mt-1 flex items-center gap-2 text-xs">
                  <input type="checkbox" checked={draft.ordered} onChange={(e) => patch(draft.key, { ordered: e.target.checked })} /> Numbered
                </label>
              </>
            )}
            {draft.kind === "table" && (
              <>
                {textArea(draft, "One row per line; cells separated by |", 3)}
                <label className="mt-1 flex items-center gap-2 text-xs">
                  <input type="checkbox" checked={draft.header} onChange={(e) => patch(draft.key, { header: e.target.checked })} /> First row is a header
                </label>
              </>
            )}
            {draft.kind === "math" && (
              <>
                <Textarea
                  ref={(el) => {
                    if (el) fields.current.set(draft.key, el);
                    else fields.current.delete(draft.key);
                  }}
                  aria-label={`${label}: equation (LaTeX)`}
                  value={draft.latex}
                  rows={2}
                  placeholder="LaTeX, e.g. \int_0^1 x^2\,dx or \ce{2H2 + O2 -> 2H2O}"
                  onFocus={() => setFocused(draft.key)}
                  onChange={(e) => patch(draft.key, { latex: e.target.value })}
                  className="font-mono text-sm"
                />
                {draft.latex.trim() && <MathView latex={draft.latex} display />}
              </>
            )}
            {draft.kind === "image" && (
              <div className="grid gap-2 sm:grid-cols-2">
                {draft.assetId ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={imageSrc(draft.assetId)} alt={draft.alt} className="max-h-40 rounded border border-line bg-white object-contain" />
                ) : (
                  <Field label="Image file" hint={categoryId ? "PNG, JPEG, WebP or GIF, up to 3 MB." : "Choose the exam category first."}>
                    {(p) => (
                      <Input
                        {...p}
                        type="file"
                        accept={IMAGE_TYPES.join(",")}
                        disabled={disabled || !categoryId || uploading === draft.key}
                        onChange={(e) => void upload(draft.key, e.target.files?.[0])}
                      />
                    )}
                  </Field>
                )}
                <div className="space-y-2">
                  <Field label="Description (alt text)" required>
                    {(p) => <Input {...p} value={draft.alt} maxLength={300} onChange={(e) => patch(draft.key, { alt: e.target.value })} />}
                  </Field>
                  <Field label="Caption">
                    {(p) => <Input {...p} value={draft.caption} maxLength={300} onChange={(e) => patch(draft.key, { caption: e.target.value })} />}
                  </Field>
                  <Field label="Size">
                    {(p) => (
                      <Select {...p} value={draft.size} onChange={(e) => patch(draft.key, { size: e.target.value as "small" | "medium" | "large" })}>
                        <option value="small">Small</option>
                        <option value="medium">Medium</option>
                        <option value="large">Full width</option>
                      </Select>
                    )}
                  </Field>
                </div>
              </div>
            )}
            {uploading === draft.key && <p className="mt-1 text-xs text-slate-500">Uploading…</p>}
            {problems[draft.key] && <p className="mt-1 text-xs text-red-600">{problems[draft.key]}</p>}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-1">
        <Button type="button" size="xs" variant="secondary" onClick={() => add("paragraph")}>
          <Type /> Text
        </Button>
        <Button type="button" size="xs" variant="secondary" onClick={() => add("math")}>
          <Sigma /> Equation
        </Button>
        {!compact && (
          <>
            <Button type="button" size="xs" variant="secondary" onClick={() => add("list")}>
              <List /> List
            </Button>
            <Button type="button" size="xs" variant="secondary" onClick={() => add("table")}>
              <Table /> Table
            </Button>
          </>
        )}
        <Button type="button" size="xs" variant="secondary" onClick={() => add("image")} disabled={!categoryId}>
          <ImageIcon /> Image
        </Button>
      </div>
      {error && <Callout tone="danger">{error}</Callout>}
      {!compact && parsed.doc.blocks.length > 0 && (
        <details className="text-sm" open>
          <summary className="cursor-pointer text-xs font-semibold text-slate-500">Rendered</summary>
          <ContentView doc={parsed.doc} imageSrc={imageSrc} className="mt-2 rounded-lg bg-slate-50 p-3 dark:bg-white/5" />
        </details>
      )}
    </fieldset>
  );
}
