"use client";
import { PassageBox, QuestionBody } from "@/features/question-bank/question-preview";
import { institutionPortal } from "@/lib/institution-client";
import { questionBank } from "@/lib/question-bank-client";
import { PaperLogo } from "./paper-logo";
import { duration, examDate, groups, marksText, points, sectionRule, summary, type Printable } from "./paper-model";

/**
 * The paper as candidates see it: a white sheet in both themes, without difficulty,
 * revision, source or other administrative details.
 */
export function PaperPreview({
  paper,
  embedded,
  set,
  logoUrl = institutionPortal.logoUrl,
}: {
  paper: Printable;
  embedded?: boolean;
  /** Named on the paper when it has several sets. */
  set?: string;
  /** Where the reader may load the logo from. */
  logoUrl?: (logoId: string) => string;
}) {
  // Inside the editor the page already has its own title.
  const [Title, Part, Item] = embedded ? (["h3", "h4", "h5"] as const) : (["h1", "h2", "h3"] as const);
  const score = summary(paper);
  const used = new Set(paper.sections.flatMap((s) => s.questions.map((q) => q.offeringId)));
  const subjects = paper.version.offerings
    .filter((o) => (paper.subjects.length ? paper.subjects.includes(o.id) : !used.size || used.has(o.id)))
    .map((o) => o.label);
  const facts = [
    ["Date", paper.examDate && examDate(paper.examDate)],
    ["Time allowed", paper.minutes && duration(paper.minutes)],
    ["Maximum marks", points(paper.maximum ?? score.total)],
  ].filter(([, value]) => value);
  return (
    <article className="paper-sheet mx-auto w-full max-w-4xl space-y-7 rounded-lg border border-line bg-surface p-4 text-fg shadow-card wrap-anywhere sm:p-10">
      <header className="space-y-1.5 border-b-2 border-fg pb-5 text-center">
        {paper.logo && <PaperLogo key={paper.logo.id} logo={paper.logo} name={paper.institutionName} src={logoUrl(paper.logo.id)} />}
        <p className="text-lg font-bold">{paper.institutionName}</p>
        <Title className="text-2xl font-bold sm:text-3xl">{paper.title || "Untitled paper"}</Title>
        {paper.subtitle && <p>{paper.subtitle}</p>}
        {set && <p className="text-lg font-bold">Set {set}</p>}
        <p className="font-semibold">{subjects.join(", ")}</p>
        <dl className="flex flex-wrap justify-center gap-x-8 gap-y-1 pt-2 text-sm">
          {facts.map(([name, value]) => (
            <div key={name} className="flex gap-1.5">
              <dt>{name}:</dt>
              <dd className="font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
      </header>
      {paper.instructions && (
        <section aria-label="General instructions" className="text-sm">
          <Part className="mb-1 font-bold">General instructions</Part>
          <p className="whitespace-pre-line">{paper.instructions}</p>
        </section>
      )}
      {paper.sections.map((s, i) => {
        let number = score.sections[i].first - 1;
        return (
          <section key={i} className="space-y-5">
            <header className="space-y-1 text-center">
              <Part className="text-lg font-bold">{s.title || "Section " + (i + 1)}</Part>
              {s.questions.length > 0 && <p className="text-sm">{sectionRule(s)}</p>}
              {s.instructions && <p className="text-left text-sm whitespace-pre-line">{s.instructions}</p>}
            </header>
            {groups(s.questions).map((group) => {
              const passage = group[0].passageId && (paper.passages[group[0].passageId] ?? group[0].content?.passage);
              return (
                <div key={group[0].itemId} className="space-y-5">
                  {passage && (
                    <div className="space-y-2">
                      {group.length > 1 && (
                        <p className="text-sm font-semibold">
                          Read the passage and answer questions {number + 1} to {number + group.length}.
                        </p>
                      )}
                      <PassageBox passage={passage} imageSrc={questionBank.imageUrl} />
                    </div>
                  )}
                  {group.map((q) => {
                    number++;
                    return (
                      <div key={q.itemId} className="flex gap-2 sm:gap-3">
                        <Item className="w-7 shrink-0 text-right font-bold sm:w-8" aria-label={"Question " + number}>
                          {number}.
                        </Item>
                        <div className="min-w-0 flex-1 space-y-2.5" lang={q.content?.language}>
                          <p className="float-right ml-3 text-sm font-semibold whitespace-nowrap">[{marksText(q.marks ?? s.marks)}]</p>
                          {q.content ? (
                            <>
                              <QuestionBody question={{ ...q.content, passage: null }} imageSrc={questionBank.imageUrl} look="plain" />
                              {q.content.format === "MULTIPLE" && <p className="text-sm italic">One or more options may be correct.</p>}
                            </>
                          ) : (
                            <p role="alert">Question no longer eligible. Replace it before using this paper.</p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </section>
        );
      })}
      {paper.footer && <footer className="border-t border-line pt-4 text-center text-sm">{paper.footer}</footer>}
    </article>
  );
}
