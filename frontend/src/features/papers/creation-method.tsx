"use client";
import Link from "next/link";
import { Dices, ListChecks, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Callout, Card, CardHeader } from "@/components/ui/feedback";
import { cn } from "@/lib/utils";
import { CHANGE_LABEL, listed, type PaperTemplate, type Saved } from "./paper-model";

const METHODS = [
  { value: "bank", icon: ListChecks, title: "Choose questions yourself", text: "Search the question bank and tick the ones you want." },
  { value: "random", icon: Dices, title: "Draw questions at random", text: "Say how many, and from which chapters, for each section." },
] as const;

/** Three ways to begin. The first two only decide what step 2 opens with, and can be mixed there. */
export function CreationMethod({ value, onChange }: { value: "bank" | "random"; onChange: (value: "bank" | "random") => void }) {
  const card = "flex min-w-0 gap-3 rounded-lg border p-3 text-left text-sm transition-colors";
  const text = (title: string, body: string) => (
    <span className="min-w-0">
      <span className="block font-semibold text-fg">{title}</span>
      <span className="block">{body}</span>
    </span>
  );
  return (
    <Card>
      <CardHeader title="How do you want to start?" />
      <div className="grid gap-3 p-4 sm:p-5 md:grid-cols-3">
        {METHODS.map(({ value: own, icon: Icon, title, text: body }) => (
          <button
            key={own}
            type="button"
            aria-pressed={own === value}
            onClick={() => onChange(own)}
            className={cn(card, own === value ? "border-brand-600 bg-brand-50 dark:border-brand-400 dark:bg-brand-400/10" : "border-line-strong hover:border-brand-300")}
          >
            <Icon className="mt-0.5 size-5 shrink-0 text-brand-600 dark:text-brand-300" aria-hidden />
            {text(title, body)}
          </button>
        ))}
        <Link href="/institution/photon-expert" className={cn(card, "border-line-strong hover:border-brand-300")}>
          <Sparkles className="mt-0.5 size-5 shrink-0 text-brand-600 dark:text-brand-300" aria-hidden />
          {text("Start from Photon Expert", "Pick an examination template and adjust it to your needs.")}
        </Link>
      </div>
    </Card>
  );
}

/** Which template the paper came from and, as of the last save, what was changed from it. */
export function TemplateStatus({ template, saved, dirty }: { template: PaperTemplate; saved?: Saved; dirty: boolean }) {
  const changes = saved?.changes ?? [];
  return (
    <Callout icon={<Sparkles />}>
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <strong className="min-w-0 wrap-anywhere">Photon Expert · {template.name}</strong>
        {changes.length > 0 && (
          <Badge tone="violet" size="xs">
            Customized
          </Badge>
        )}
      </span>
      {changes.length > 0
        ? `Changed from the template: ${listed(changes.map((c) => CHANGE_LABEL[c]))}${dirty ? ", when it was last saved" : ""}.`
        : saved
          ? "Your saved paper follows the template."
          : "This is your own copy. Everything except the category and syllabus can be changed, and the template itself stays as it is."}
      {!template.offered && " Photon Educare no longer offers this version. Your paper is not affected."}
    </Callout>
  );
}
