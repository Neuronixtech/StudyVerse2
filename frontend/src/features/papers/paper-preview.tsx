"use client";
import { blankNumber } from "@/features/question-bank/content-view";
import { PassageBox, QuestionBody } from "@/features/question-bank/question-preview";
import { institutionPortal } from "@/lib/institution-client";
import { questionBank } from "@/lib/question-bank-client";
import { cn } from "@/lib/utils";
import { PaperLogo } from "./paper-logo";
import { duration, examDate, groups, marksText, ownMarks, points, sectionRule, sectionTitle, summary, type Printable } from "./paper-model";

/**
 * The paper as candidates see it, laid out like the printed document: a white sheet in
 * both themes, without difficulty, revision, source or other administrative details.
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
    ["Time", paper.minutes && duration(paper.minutes)],
    ["Maximum marks", points(paper.maximum ?? score.total)],
  ].filter(([, value]) => value);
  return (
    <article className="paper-sheet relative isolate mx-auto w-full max-w-4xl space-y-4 border border-fg bg-surface p-3 font-paper text-base text-fg shadow-card wrap-anywhere sm:p-6 [&_h1,&_h2,&_h3,&_h4,&_h5]:tracking-normal">
      {paper.logo && <PaperLogo key={paper.logo.id} watermark logo={paper.logo} name={paper.institutionName} src={logoUrl(paper.logo.id)} />}
      <header className="space-y-2 border-b-2 border-fg pb-3 text-center">
        <p className="text-2xl font-bold sm:text-3xl">{paper.institutionName}</p>
        <div className="grid gap-x-4 gap-y-1 sm:grid-cols-[1fr_minmax(auto,60%)_1fr]">
          <p className="sm:text-left">
            <b>Subjects</b> : {subjects.join(", ")}
          </p>
          <div className="space-y-1">
            <Title className="font-bold">{paper.title || "Untitled paper"}</Title>
            {paper.subtitle && <p>{paper.subtitle}</p>}
          </div>
          <p className="font-bold sm:text-right">{set && "Set " + set}</p>
        </div>
        <dl className="flex flex-wrap justify-center gap-x-6 gap-y-1 sm:justify-between">
          {facts.map(([name, value]) => (
            <div key={name} className="flex gap-1">
              <dt>
                <b>{name}</b> :
              </dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </header>
      {paper.instructions && (
        <section aria-label="General instructions">
          <Part className="font-bold">General instructions</Part>
          <p className="whitespace-pre-line">{paper.instructions}</p>
        </section>
      )}
      {paper.sections.map((s, i) => {
        let number = score.sections[i].first - 1;
        return (
          <section key={i} className="space-y-4">
            <header className={cn("space-y-1.5 border-b-2 border-fg pb-2 text-center", i > 0 && "border-t-2 pt-2")}>
              <Part className="inline-block border border-fg px-1.5 py-1 text-lg leading-tight font-bold underline">{sectionTitle(paper, s, i)}</Part>
              {s.questions.length > 0 && <p>{sectionRule(s)}</p>}
              {s.instructions && <p className="text-left whitespace-pre-line">{s.instructions}</p>}
            </header>
            {groups(s.questions).map((group) => {
              const passage = group[0].passageId && (paper.passages[group[0].passageId] ?? group[0].content?.passage);
              return (
                <div key={group[0].itemId} className="space-y-4">
                  {passage && (
                    <div className="space-y-2 border border-fg p-2">
                      {group.length > 1 && (
                        <p className="font-bold">
                          Read the passage and answer questions {number + 1} {group.length > 2 ? "to" : "and"} {number + group.length}.
                        </p>
                      )}
                      <PassageBox passage={passage} imageSrc={questionBank.imageUrl} plain />
                    </div>
                  )}
                  {group.map((q) => {
                    number++;
                    return (
                      <div key={q.itemId} className="flex gap-2 sm:gap-3">
                        <Item className="w-8 shrink-0" aria-label={"Question " + number}>
                          {number}.
                        </Item>
                        <div className="min-w-0 flex-1 space-y-2.5" lang={q.content?.language}>
                          {ownMarks(s) && <p className="float-right ml-3 font-bold whitespace-nowrap">[{marksText(q.marks ?? s.marks)}]</p>}
                          {q.content ? (
                            <>
                              <QuestionBody question={{ ...q.content, passage: null }} imageSrc={questionBank.imageUrl} look="plain" blankLabel={blankNumber(q.content.body)} />
                              {q.content.format === "MULTIPLE" && <p className="italic">One or more options may be correct.</p>}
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
      {paper.footer && <footer className="border-t border-fg pt-3 text-center text-sm">{paper.footer}</footer>}
    </article>
  );
}
