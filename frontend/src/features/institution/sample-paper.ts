import { newDraft, newSection, type Printable, type Selection } from "@/features/papers/paper-model";
import type { Branding } from "@/lib/institution-client";
import type { ContentDoc, Inline, QuestionContent } from "@/lib/question-bank-client";

const doc = (...children: Inline[]): ContentDoc => ({ v: 1, blocks: [{ kind: "paragraph", children }] });
const text = (value: string): Inline => ({ kind: "text", text: value });
const math = (latex: string): Inline => ({ kind: "math", latex });

function question(id: string, body: ContentDoc, options: ContentDoc[] = []): Selection {
  const content: QuestionContent = {
    format: options.length ? "SINGLE" : "DESCRIPTIVE",
    structures: [],
    difficulty: null,
    language: "en",
    body,
    options: options.map((o, i) => ({ id: id + i, body: o })),
    left: [],
    right: [],
    passage: null,
    passageOrder: null,
  };
  return { revisionId: id, itemId: id, offeringId: "sample", format: content.format, difficulty: null, passageId: null, excerpt: "", marks: null, generationId: null, content };
}

/** An invented paper that shows branding as a real one would. It is never sent anywhere. */
export const samplePaper = ({ name, logo }: Branding): Printable => ({
  ...newDraft(),
  title: "Sample Examination Paper",
  subtitle: "Class XII",
  minutes: 90,
  instructions: "Read every question carefully. All questions are compulsory.",
  institutionName: name,
  logo,
  passages: {},
  version: { state: "ACTIVE", offerings: [{ id: "sample", label: "Physics" }] },
  sections: [
    {
      ...newSection(1),
      title: "Section A",
      marks: 400,
      negative: 100,
      questions: [
        question("s1", doc(text("A body starts from rest and accelerates at "), math("2\\,\\text{m/s}^2"), text(" for 5 s. How far does it travel?")), [
          doc(text("10 m")),
          doc(text("25 m")),
          doc(text("50 m")),
          doc(text("100 m")),
        ]),
      ],
    },
    {
      ...newSection(2),
      title: "Section B",
      marks: 500,
      negative: 0,
      questions: [question("s2", doc(text("State Ohm’s law and derive the equivalent resistance of two resistors "), math("R_1"), text(" and "), math("R_2"), text(" in parallel.")))],
    },
  ],
});
