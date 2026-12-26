import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ContentDoc, QuestionContent } from "@/lib/question-bank-client";
import { AS_DRAFT } from "@/test/paper";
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
    generationId: null,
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
    ...AS_DRAFT,
    title: "Language paper",
    id: "paper",
    edit: 1,
    changes: [],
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
afterEach(() => vi.unstubAllGlobals());
describe("Institution paper preview", () => {
  it("renders one passage for two independently numbered questions and prices the optional section once", () => {
    const draft = paper();
    render(<PaperPreview paper={draft} />);
    expect(screen.getAllByText("पाठ")).toHaveLength(1);
    expect(screen.getByText("ಎರಡನೇ ಪ್ರಶ್ನೆ")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Question 2" })).toBeVisible();
    expect(screen.getByText("Maximum marks:").nextSibling).toHaveTextContent("1.25");
    expect(screen.getByText("Answer any 1 of 2 questions · 1.25 marks each")).toBeVisible();
    expect(screen.getByText("Read the passage and answer questions 1 to 2.")).toBeVisible();
    expect(summary(draft)).toMatchObject({ presented: 2, answered: 1, total: 125, issues: [] });
  });
  it("prints a date and duration in words and nothing meant for administrators", () => {
    const { container } = render(<PaperPreview paper={{ ...paper(), examDate: "2027-01-18", minutes: 90 }} />);
    expect(screen.getByText("18 January 2027")).toBeVisible();
    expect(screen.getByText("1 hour 30 minutes")).toBeVisible();
    expect(screen.getByText("Example School")).toBeVisible();
    expect(container.textContent).not.toMatch(/Easy|Descriptive|Passage$|Edition|2026-27|PYQ|Kannada/);
    expect(container.querySelector(".paper-sheet")).not.toBeNull();
  });
  it("adds no line about the platform, and keeps the one of a paper finalized with it", () => {
    const { container, rerender } = render(<PaperPreview paper={paper()} />);
    expect(container.querySelector("footer")).toBeNull();
    expect(container.textContent).not.toMatch(/Powered by|Photon/);
    rerender(<PaperPreview paper={{ ...paper(), footer: "Powered by Photon Educare" }} />);
    expect(container.querySelector("footer")).toHaveTextContent("Powered by Photon Educare");
  });
  it("shows the exact logo version in its own shape above the name, and none without one", () => {
    const { rerender } = render(<PaperPreview paper={{ ...paper(), logo: { id: "logo-1", width: 600, height: 200 } }} />);
    const logo = screen.getByRole("img", { name: "Example School logo" });
    expect(logo).toHaveAttribute("src", "/api/v1/institution/branding/logos/logo-1");
    expect(logo).toHaveAttribute("width", "600");
    expect(logo).toHaveClass("object-contain", "h-auto", "w-auto");
    expect(logo.compareDocumentPosition(screen.getByText("Example School"))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    rerender(<PaperPreview paper={paper()} />);
    expect(screen.queryByRole("img")).toBeNull();
  });
  it("says why a logo is missing instead of printing the paper as if it had none", async () => {
    const detail = "The stored logo is missing or damaged. Nothing was put in its place.";
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ detail }), { status: 409 })));
    render(<PaperPreview paper={{ ...paper(), logo: { id: "logo-1", width: 6, height: 2 } }} />);
    fireEvent.error(screen.getByRole("img"));
    expect(await screen.findByText(detail)).toHaveAttribute("role", "alert");
    expect(screen.queryByRole("img")).toBeNull();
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
