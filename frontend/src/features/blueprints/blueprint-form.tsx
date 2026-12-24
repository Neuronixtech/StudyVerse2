"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CircleAlert } from "lucide-react";
import { Button, ButtonLink } from "@/components/ui/button";
import { Callout, Card, CardHeader } from "@/components/ui/feedback";
import { Field, Input, Textarea } from "@/components/ui/form";
import { ConfirmDialog } from "@/components/ui/modal";
import { Amount } from "@/features/papers/amount";
import { SubjectChoice } from "@/features/papers/paper-details";
import { RuleList } from "@/features/papers/paper-draw";
import { fitRules, listed, marksText, newSection, sectionLabel, swap, type Section } from "@/features/papers/paper-model";
import { SectionNav, SectionSettings } from "@/features/papers/paper-sections";
import { useLeaveGuard } from "@/features/papers/use-leave-guard";
import { useLoad } from "@/features/taxonomy/taxonomy-shared";
import { problemOf, type Problem } from "@/lib/taxonomy-client";
import { counted } from "@/lib/utils";
import { blueprintAdmin, planOf, planTotals, type BlueprintAbilities, type Plan, type SupplyCheck, type Unresolved, type VersionDetail } from "./blueprint-model";
import { SupplyResult, totalsText } from "./blueprint-outline";

const sectionOf = (field: string) => {
  const found = /^sections\.(\d+)/.exec(field);
  return found ? Number(found[1]) : undefined;
};

/** A change the server did not make, and what to do next. */
export function ChangeProblem({ problem, blueprintId, unsaved, onReload }: { problem: Problem; blueprintId: string; unsaved?: boolean; onReload: () => void }) {
  if (problem.status === 401)
    return (
      <Callout
        tone="warning"
        title="Confirm your sign-in"
        action={
          <ButtonLink
            size="sm"
            variant="secondary"
            href={`/admin/login?next=${encodeURIComponent(`/admin/blueprints/${blueprintId}`)}`}
            target={unsaved ? "_blank" : undefined}
          >
            Sign in again
          </ButtonLink>
        }
      >
        {unsaved
          ? "Your session ended. Sign in again in a new tab, then save here. Your changes are still on this page."
          : "Publishing and withdrawing need a sign-in within the last 10 minutes. Nothing was changed."}
      </Callout>
    );
  const stale = problem.code === "edit_conflict" || problem.code === "version_sealed";
  return (
    <Callout
      tone={stale ? "warning" : "danger"}
      title={stale ? "Changed elsewhere. Nothing was saved." : problem.code === "incomplete" ? "Not ready to publish" : "Nothing was changed"}
      action={
        stale && (
          <Button size="sm" variant="secondary" onClick={onReload}>
            {unsaved ? "Discard mine and open the latest" : "Open the latest"}
          </Button>
        )
      }
    >
      {problem.status === 0 || problem.status >= 500 ? "The server did not answer. Check your connection, then try again." : problem.message}
      {problem.errors && (
        <ul className="mt-2 list-disc pl-5">
          {problem.errors.map((e, i) => (
            <li key={i}>{e.messages.join("; ")}</li>
          ))}
        </ul>
      )}
    </Callout>
  );
}

/**
 * What the copied version asked for and this edition does not have. It stays until the
 * author says what applies instead, in words that name any widening.
 */
function Missing({ choices, what, widened, onDecide }: { choices: Unresolved[]; what: string; widened: string[]; onDecide: () => void }) {
  if (!choices.length) return null;
  return (
    <Callout
      tone="warning"
      title="Not in this syllabus edition"
      action={
        <Button size="sm" variant="secondary" aria-label={`${widened.length ? `Allow ${listed(widened)}` : "Use the present choice"} for ${what}`} onClick={onDecide}>
          {widened.length ? `Allow ${listed(widened)}` : "Use the present choice"}
        </Button>
      }
    >
      The copied version asked {what} for {listed(choices.map((c) => `the ${c.kind.toLowerCase()} “${c.name}”`))}.{" "}
      {widened.length ? "Choose a replacement, or allow a wider choice than the original." : "Confirm that the present choice is what you want, or change it first."}
    </Callout>
  );
}

/** Edits a draft version. Saving allows gaps; publishing does not. */
export function BlueprintForm({
  version: opened,
  published,
  abilities,
  onChanged,
  onReload,
  onDiscarded,
  onDirty,
  children,
}: {
  version: VersionDetail;
  /** Number of the version that publishing would replace. */
  published?: number;
  abilities: BlueprintAbilities;
  /** The server's version after a save or a publication. */
  onChanged: (version: VersionDetail) => void;
  onReload: () => void;
  onDiscarded: (removed: boolean) => void;
  onDirty: (dirty: boolean) => void;
  /** What someone who may publish but not edit reads instead of the form. */
  children: ReactNode;
}) {
  const [version, setVersion] = useState(opened);
  const [plan, setPlan] = useState<Plan>(() => planOf(opened));
  const [dirty, setDirty] = useState(false);
  const [current, setCurrent] = useState(0);
  const [settings, setSettings] = useState(false);
  const [rule, setRule] = useState<number | null>(null);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [ask, setAsk] = useState<"publish" | "discard" | "section" | null>(null);
  const [supply, setSupply] = useState<{ check?: SupplyCheck; problem?: Problem } | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const alert = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const running = useRef(false);
  const guard = useLeaveGuard(dirty, version.blueprint.name);
  useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);
  useEffect(() => {
    if (!problem) return;
    alert.current?.scrollIntoView?.({ block: "center" });
    alert.current?.focus({ preventScroll: true });
  }, [problem]);

  const outline = useLoad(version.edition.versionId, () => blueprintAdmin.outline(version.edition.versionId));
  const facets = useLoad("facets:" + version.category.id, () => blueprintAdmin.facets(version.category.id));
  const offerings = outline.data?.subjects.map((s) => ({ id: s.id, label: s.name })) ?? [];
  const inPlan = offerings.filter((o) => !plan.subjects.length || plan.subjects.includes(o.id));
  const totals = planTotals(plan.sections);
  const index = Math.min(current, plan.sections.length - 1);
  const section = plan.sections[index] as Section | undefined;
  const problems = version.issues.map((i) => ({ ...i, section: sectionOf(i.field) }));

  const missing = (ids: number[] | undefined) => version.unresolved.filter((u) => ids?.includes(u.id));

  const valid = () => form.current?.reportValidity() ?? true;
  function change(patch: Partial<Plan>) {
    setPlan((p) => ({ ...p, ...patch }));
    setDirty(true);
    setMessage("");
    setSupply(null);
  }
  const active = (patch: Partial<Section>) => change({ sections: plan.sections.map((s, i) => (i === index ? { ...s, ...patch } : s)) });
  function open(i: number, withSettings = false) {
    setCurrent(i);
    setRule(null);
    setSettings(withSettings);
  }
  async function run(what: string, work: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(what);
    setMessage("");
    setProblem(null);
    try {
      await work();
    } catch (e) {
      setProblem(problemOf(e));
    } finally {
      running.current = false;
      setBusy("");
    }
  }
  const save = () =>
    valid() &&
    void run("save", async () => {
      const next = await blueprintAdmin.save(version, plan);
      setVersion(next);
      setPlan(planOf(next));
      setDirty(false);
      setMessage("Draft saved.");
      onChanged(next);
    });
  const publish = () =>
    void run("publish", async () => {
      onChanged(await blueprintAdmin.publish(version.id, version.edit));
    });
  const discard = () =>
    void run("discard", async () => {
      const { removed } = await blueprintAdmin.discard(version.id, version.edit);
      setDirty(false);
      guard.allow();
      await guard.settle();
      onDiscarded(removed);
    });
  async function check() {
    setBusy("check");
    setSupply({});
    try {
      setSupply({ check: await blueprintAdmin.availability(version.id) });
    } catch (e) {
      setSupply({ problem: problemOf(e) });
    } finally {
      setBusy("");
    }
  }

  return (
    <form
      ref={form}
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      {problem && (
        <div ref={alert} role="alert" tabIndex={-1} className="mb-5 scroll-mt-40 rounded-xl">
          <ChangeProblem problem={problem} blueprintId={version.blueprint.id} unsaved={dirty} onReload={onReload} />
        </div>
      )}
      {!abilities.write && <div className="space-y-5">{children}</div>}
      <fieldset disabled={!!busy} hidden={!abilities.write} className="flex min-w-0 flex-col gap-5">
        {/* Last on phones, where it stays under the thumb; at the top on larger screens. */}
        <div className="sticky bottom-0 z-20 order-last -mx-4 flex items-center gap-3 border-t border-line bg-surface px-4 py-3 md:top-20 md:bottom-auto md:order-none md:mx-0 md:rounded-xl md:border md:shadow-card [@media(max-height:500px)]:static">
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-semibold text-fg tabular-nums">{totalsText({ ...totals, minutes: plan.minutes })}</p>
            <p role="status">
              {message || (busy === "save" ? "Saving…" : busy === "publish" ? "Publishing…" : busy === "check" ? "Checking…" : dirty ? "Unsaved changes" : "No unsaved changes")}
            </p>
          </div>
          <Button type="submit" className="shrink-0" variant={dirty ? "primary" : "secondary"}>
            Save draft
          </Button>
        </div>
        <Card>
          <CardHeader title="About this version" />
          <div className="space-y-4 p-4 sm:p-5">
            <Field label="Description" hint="Shown to institutions.">
              {(p) => <Textarea {...p} className="min-h-16" maxLength={2000} value={plan.description} onChange={(e) => change({ description: e.target.value })} />}
            </Field>
            <Field label="Source and verification" hint="Where the pattern comes from and who verified it. Never shown to institutions. Required to publish.">
              {(p) => <Textarea {...p} className="min-h-16" maxLength={2000} value={plan.source} onChange={(e) => change({ source: e.target.value })} />}
            </Field>
            {(outline.problem ?? facets.problem) && (
              <Callout
                tone="warning"
                action={
                  <Button size="sm" variant="secondary" onClick={() => [outline, facets].forEach((l) => l.problem && l.reload())}>
                    Try again
                  </Button>
                }
              >
                The syllabus could not be loaded, so subjects and chapters cannot be chosen.
              </Callout>
            )}
            <SubjectChoice subjects={offerings} chosen={plan.subjects} onChange={(subjects) => change({ subjects })} />
            <Missing
              choices={missing(plan.unresolved)}
              what="this blueprint"
              widened={plan.subjects.length ? [] : ["all subjects"]}
              onDecide={() => change({ unresolved: [] })}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Duration (minutes)" className="min-w-0">
                {(p) => (
                  <Input
                    {...p}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={10080}
                    value={plan.minutes ?? ""}
                    onChange={(e) => change({ minutes: e.target.value ? Number(e.target.value) : null })}
                  />
                )}
              </Field>
              <div>
                <Amount
                  label="Maximum marks"
                  hint={`The sections add up to ${marksText(totals.total)}. Both must agree to publish.`}
                  value={plan.maximum}
                  min={1}
                  max={300000000}
                  onChange={(maximum) => change({ maximum })}
                />
                {totals.total > 0 && plan.maximum !== totals.total && (
                  <Button size="sm" variant="secondary" className="mt-2" onClick={() => change({ maximum: totals.total })}>
                    Use {marksText(totals.total)}
                  </Button>
                )}
              </div>
            </div>
            <Field label="General instructions" hint="Printed on papers made from this version.">
              {(p) => <Textarea {...p} maxLength={8000} value={plan.instructions} onChange={(e) => change({ instructions: e.target.value })} />}
            </Field>
          </div>
        </Card>

        <div ref={area} className="scroll-mt-40 space-y-4">
          <SectionNav
            sections={plan.sections}
            score={{ problems, sections: totals.sections }}
            current={index}
            count={(s) => planTotals([s]).presented}
            onChoose={(i) => i !== index && valid() && open(i)}
            onAdd={() => {
              if (!valid()) return;
              change({ sections: [...plan.sections, newSection(plan.sections.length + 1)] });
              open(plan.sections.length, true);
            }}
          />
          {section ? (
            <>
              <SectionSettings
                section={section}
                index={index}
                count={plan.sections.length}
                subjects={inPlan}
                open={settings}
                onToggle={() => valid() && setSettings((o) => !o)}
                change={(patch) =>
                  active("offeringId" in patch || "format" in patch ? { ...patch, rules: fitRules(section.rules, { ...section, ...patch }) } : patch)
                }
                onMove={(delta) => {
                  change({ sections: swap(plan.sections, index, index + delta) });
                  open(index + delta, settings);
                }}
                onRemove={() => setAsk("section")}
              />
              <Missing
                choices={missing(section.unresolved)}
                what="this section"
                widened={section.offeringId ? [] : ["any subject"]}
                onDecide={() => active({ unresolved: [] })}
              />
              <Card>
                <CardHeader
                  title={`Questions of ${sectionLabel(section, index)} (${totals.sections[index].presented})`}
                  description="The rules add up to the number of questions the section has. Papers are filled by them."
                />
                <RuleList
                  key={index}
                  rules={section.rules ?? []}
                  section={section}
                  subjects={inPlan}
                  outline={outline.data?.subjects}
                  exams={facets.data?.exams ?? []}
                  years={facets.data?.years ?? []}
                  open={rule}
                  onOpen={(next) => (next === null || valid()) && setRule(next)}
                  change={(rules) => active({ rules })}
                  note={(r, n) => {
                    const choices = missing(r.unresolved);
                    const lost = (kind: Unresolved["kind"]) => choices.some((c) => c.kind === kind);
                    return (
                      <Missing
                        choices={choices}
                        what={`rule ${n + 1}`}
                        widened={[
                          ...(lost("SUBJECT") && !r.offeringId ? ["any subject"] : []),
                          ...(lost("CHAPTER") && !r.chapterIds.length ? ["any chapter"] : []),
                          ...(lost("TOPIC") && !r.topicIds.length ? ["any topic"] : []),
                        ]}
                        onDecide={() => active({ rules: section.rules!.map((other, i) => (i === n ? { ...other, unresolved: [] } : other)) })}
                      />
                    );
                  }}
                />
              </Card>
            </>
          ) : (
            <Callout>Add the first section, then the rules that say which questions it has.</Callout>
          )}
        </div>
      </fieldset>

      <section aria-labelledby="publication" className="mt-6 space-y-4">
        <h2 id="publication" className="text-lg font-bold">
          Publication
        </h2>
        {dirty && <Callout>Save the draft to check it again. The points below are from the last save.</Callout>}
        {problems.length > 0 ? (
          <ul aria-label="To correct before publishing" className="divide-y divide-line rounded-xl border border-line bg-surface">
            {problems.map((p) => (
              <li key={p.field + p.message} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-sm">
                <CircleAlert className="size-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden />
                <span className="min-w-0 flex-1 basis-48 font-semibold text-fg wrap-anywhere">{p.message}</span>
                {abilities.write && p.section !== undefined && p.section < plan.sections.length && (
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-label={"Fix: " + p.message}
                    onClick={() => {
                      if (!valid()) return;
                      open(p.section!, !p.field.includes(".rules"));
                      area.current?.scrollIntoView?.({ block: "start" });
                    }}
                  >
                    Fix
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          !dirty && <Callout tone="success">The saved draft is complete{abilities.publish ? "" : ". Someone with the Photon Expert permission can publish it"}.</Callout>
        )}
        {supply && <SupplyResult {...supply} sections={version.sections} advice="It can still be published. Institutions see the same shortage until more questions are published." onRetry={() => void check()} />}
        <div className="flex flex-wrap gap-2">
          {abilities.publish && (
            <Button disabled={dirty || !!busy || problems.length > 0} loading={busy === "publish"} onClick={() => setAsk("publish")}>
              Publish version {version.number}
            </Button>
          )}
          {abilities.check && (
            <Button variant="secondary" disabled={dirty || !!busy || !version.presented || version.unresolved.length > 0} onClick={() => void check()}>
              Check question availability
            </Button>
          )}
          {abilities.write && (
            <Button variant="ghost" className="text-red-700 dark:text-red-300" disabled={!!busy} onClick={() => setAsk("discard")}>
              Discard draft
            </Button>
          )}
        </div>
      </section>

      <ConfirmDialog
        open={ask === "publish"}
        title={`Publish version ${version.number}?`}
        description={`Institutions licensed for ${version.category.name} can use it at once. ${published ? `It replaces version ${published}. ` : ""}A published version cannot be changed; later corrections need a new version. Papers already made are not affected.`}
        confirmLabel="Publish"
        onClose={() => setAsk(null)}
        onConfirm={() => {
          setAsk(null);
          publish();
        }}
      />
      <ConfirmDialog
        open={ask === "discard"}
        tone="danger"
        title={`Discard the draft of version ${version.number}?`}
        description={published || version.number > 1 ? "The draft is deleted. Published and earlier versions stay." : "The draft is deleted, and with it this blueprint, which has no other version."}
        confirmLabel="Discard draft"
        onClose={() => setAsk(null)}
        onConfirm={() => {
          setAsk(null);
          discard();
        }}
      />
      <ConfirmDialog
        open={ask === "section" && !!section}
        tone="danger"
        title={section && `Remove ${sectionLabel(section, index)}?`}
        description={section && `Its settings and ${counted(section.rules?.length ?? 0, "rule")} leave the draft.`}
        confirmLabel="Remove section"
        onClose={() => setAsk(null)}
        onConfirm={() => {
          setAsk(null);
          change({ sections: plan.sections.filter((_, i) => i !== index) });
          open(Math.max(0, index - 1));
        }}
      />
      {guard.dialog}
    </form>
  );
}
