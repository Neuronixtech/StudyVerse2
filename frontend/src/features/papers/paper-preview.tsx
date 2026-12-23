"use client";
import { QuestionPreview } from "@/features/question-bank/question-preview";
import { questionBank } from "@/lib/question-bank-client";
import { points, summary, type Saved } from "./paper-model";

export function PaperPreview({ paper }: { paper: Saved }) {
  const score = summary(paper);
  let number = 0;
  const syllabus = paper.version.syllabus;
  return (
    <article className="mx-auto max-w-4xl space-y-7 rounded-xl border border-line bg-surface p-5 sm:p-10">
      <header className="space-y-2 text-center">
        <p className="font-semibold">{paper.institutionName}</p>
        <h1 className="text-3xl font-bold">{paper.title || "Untitled paper"}</h1>
        <p>{paper.subtitle}</p>
        <p>
          {[
            syllabus.name,
            syllabus.academicYear,
            syllabus.programme.board?.name,
            syllabus.programme.level?.name,
            "Edition " + paper.version.edition,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        <p>
          {paper.version.offerings
            .filter((o) => !paper.subjects.length || paper.subjects.includes(o.id))
            .map((o) => o.label)
            .join(", ")}
        </p>
        <p>
          {[paper.examDate, paper.minutes && paper.minutes + " minutes", points(paper.maximum ?? score.total) + " maximum marks"]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </header>
      {paper.version.state !== "ACTIVE" && <p role="alert">The pinned syllabus edition has retired.</p>}
      {score.issues.map((msg, i) => (
        <p key={i} role="status">
          {msg}
        </p>
      ))}
      <p className="whitespace-pre-line">{paper.instructions}</p>
      {paper.sections.map((s, i) => (
        <section key={i} className="space-y-4">
          <h2 className="text-xl font-semibold">{s.title}</h2>
          <p>
            Answer {s.answerCount ?? s.questions.length} of {s.questions.length} questions.
          </p>
          <p className="whitespace-pre-line">{s.instructions}</p>
          {s.questions.map((q, j) => (
            <div key={q.itemId}>
              <h3 className="mb-2 font-semibold">Question {++number}</h3>
              {q.content ? (
                <QuestionPreview
                  question={{
                    ...q.content,
                    passage:
                      q.passageId &&
                      !s.questions.slice(0, j).some((previous) => previous.content && previous.passageId === q.passageId)
                        ? (paper.passages[q.passageId] ?? null)
                        : null,
                  }}
                  imageSrc={questionBank.imageUrl}
                  marks={{
                    marks: points(q.marks ?? s.marks),
                    negativeMarks: points(s.negative),
                  }}
                />
              ) : (
                <p>Question no longer eligible. Review this placement.</p>
              )}
            </div>
          ))}
        </section>
      ))}
      <footer className="border-t border-line pt-4 text-center">Powered by Photon Educare</footer>
    </article>
  );
}
