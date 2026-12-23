import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ContentDoc, QuestionContent } from "@/lib/question-bank-client";
import { newDraft, newSection, summary, type Saved, type Selection } from "./paper-model";
import { PaperPreview } from "./paper-preview";

const text = (value: string): ContentDoc => ({
  v: 1,
  blocks: [{ kind: "paragraph", children: [{ kind: "text", text: value }] }],
});
function placement(itemId: string, prompt: string): Selection {
  const content: QuestionContent = {
    body: text(prompt),
    format: "DESCRIPTIVE",
    structures: ["PASSAGE"],
    difficulty: "EASY",
    language: "kn",
    options: [],
    left: [],
    right: [],
    passage: null,
    passageOrder: null,
  };
  return {
    itemId,
    revisionId: itemId + "-r1",
    passageId: "p",
    marks: null,
    excerpt: prompt,
    format: content.format,
    difficulty: content.difficulty,
    offeringId: "subject",
    content,
  };
}
function paper(): Saved {
  return {
    ...newDraft(),
    title: "Language paper",
    id: "paper",
    edit: 1,
    institutionName: "Example School",
    version: {
      state: "ACTIVE",
      edition: 2,
      offerings: [{ id: "subject", label: "Languages" }],
      syllabus: { name: "Languages", academicYear: "2026-27", programme: { board: null, level: null } },
    },
    passages: { p: { id: "p", familyId: "family", number: 1, language: "hi", title: "Shared reading", body: text("पाठ") } },
    sections: [
      { ...newSection(1), marks: 125, answerCount: 1, questions: [placement("a", "ಮೊದಲ ಪ್ರಶ್ನೆ"), placement("b", "ಎರಡನೇ ಪ್ರಶ್ನೆ")] },
    ],
  };
}
describe("Institution paper preview", () => {
  it("renders one passage for two independently numbered questions and prices the optional section once", () => {
    const draft = paper();
    render(<PaperPreview paper={draft} />);
    expect(screen.getAllByText("पाठ")).toHaveLength(1);
    expect(screen.getByText("ಎರಡನೇ ಪ್ರಶ್ನೆ")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Question 2" })).toBeVisible();
    expect(screen.getByText("1.25 maximum marks")).toBeVisible();
    expect(screen.getByText("Powered by Photon Educare")).toBeVisible();
    expect(summary(draft)).toMatchObject({ presented: 2, answered: 1, total: 125, issues: [] });
  });
  it("keeps the passage visible when its first placement becomes ineligible", () => {
    const draft = paper();
    draft.sections[0].questions[0].content = null;
    render(<PaperPreview paper={draft} />);
    expect(screen.getByText(/Question no longer eligible/)).toBeVisible();
    expect(screen.queryByText("ಮೊದಲ ಪ್ರಶ್ನೆ")).toBeNull();
    expect(screen.getByText("पाठ")).toBeVisible();
  });
});
