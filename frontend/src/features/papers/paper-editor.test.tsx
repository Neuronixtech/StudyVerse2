import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { institutionPortal, type CategoryDetail } from "@/lib/institution-client";
import { questionBank, type BankPage, type BankRow } from "@/lib/question-bank-client";
import { PaperEditor } from "./paper-editor";
import { IdentityError } from "@/lib/identity-client";
import { AS_DRAFT } from "@/test/paper";
import {
  api,
  fromBank,
  newDraft,
  newSection,
  placedElsewhere,
  scoreText,
  summary,
  unequalMarks,
  type Draft,
  type PaperRow,
  type Saved,
  type Section,
} from "./paper-model";
import { sectionFilters } from "./paper-picker";
import { PaperPreview } from "./paper-preview";

const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => router,
}));

const PASSAGE = {
  id: "passage",
  familyId: "family",
  number: 1,
  language: "en",
  title: "Shared reading",
  body: { v: 1 as const, blocks: [{ kind: "paragraph" as const, children: [{ kind: "text" as const, text: "Shared passage body" }] }] },
};
function row(id: string, excerpt: string, passage: BankRow["passage"] = null, revision = 1): BankRow {
  return {
    id,
    revisionId: `${id}-r${revision}`,
    excerpt,
    publishedAt: "2026-12-20T00:00:00Z",
    placement: {
      category: { id: "category", name: "NEET" },
      syllabus: { versionId: "version", name: "NEET syllabus", academicYear: "2026-27", edition: 1, state: "ACTIVE" },
      subject: { id: "physics", name: "Physics" },
      chapter: null,
      topic: null,
    },
    pyq: [],
    body: { v: 1, blocks: [{ kind: "paragraph", children: [{ kind: "text", text: excerpt }] }] },
    format: "DESCRIPTIVE",
    structures: [],
    difficulty: "EASY",
    language: "en",
    options: [],
    left: [],
    right: [],
    passage,
    passageOrder: null,
    printable: true,
  };
}
const FORCE = row("force", "Define force");
const ENERGY = row("energy", "Define energy");
const FIRST = row("first", "First passage question", PASSAGE);
const SECOND = row("second", "Second passage question", PASSAGE);
const BANK = [FORCE, ENERGY, FIRST, SECOND];

const section = (title: string, ...questions: BankRow[]): Section => ({ ...newSection(1), title, questions: questions.map(fromBank) });
/** What the detail endpoint returns for a layout: the same placements with their content. */
const stored = (draft: Draft, edit = 1): Saved => ({
  ...draft,
  ...AS_DRAFT,
  id: "paper",
  edit,
  changes: [],
  institutionName: "Example School",
  passages: { passage: PASSAGE },
  version: {
    state: "ACTIVE",
    edition: 1,
    offerings: [{ id: "physics", label: "Physics" }],
    syllabus: { name: "NEET syllabus", academicYear: "2026-27", programme: { board: null, level: null } },
  },
  sections: draft.sections.map((s) => ({
    ...s,
    questions: s.questions.map((q) => ({ ...q, content: { ...BANK.find((b) => b.id === q.itemId)!, passage: null } })),
  })),
});
const paper = (...sections: Section[]) =>
  stored({ ...newDraft(), title: "Physics test", categoryId: "category", versionId: "version", sections });

let bank: BankRow[];
beforeEach(() => {
  vi.restoreAllMocks();
  bank = BANK;
  router.replace.mockClear();
  vi.spyOn(institutionPortal, "overview").mockResolvedValue({
    institution: { id: "i", name: "Example School", contactEmail: "office@example.test" },
    subscription: { state: "active", current: null, accessEndDate: "2099-01-01", accessEndsAt: "2099-01-01T18:30:00Z", next: null, last: null },
    licensedCategories: [],
  });
  vi.spyOn(questionBank, "facets").mockResolvedValue({ exams: [], years: [] } as never);
  vi.spyOn(questionBank, "outline").mockResolvedValue({ subjects: [] } as never);
  vi.spyOn(questionBank, "list").mockImplementation(async () => {
    const page: BankPage = { items: bank, total: bank.length, limit: 20, offset: 0, counts: { difficulty: {}, format: {} }, unprintable: bank.filter((q) => !q.printable).length };
    return page;
  });
  const detail: CategoryDetail = {
    category: { id: "category", name: "NEET" } as CategoryDetail["category"],
    syllabi: [
      {
        versionId: "version",
        name: "NEET syllabus",
        academicYear: "2026-27",
        edition: 1,
        board: null,
        level: null,
        yearStartsOn: null,
        subjects: [{ id: "physics", label: "Physics", chapterCount: 1 }],
      },
    ],
  };
  vi.spyOn(institutionPortal, "category").mockResolvedValue(detail);
});

const SELECT = /^Select question: /;
async function open(saved: Saved) {
  const view = render(<PaperEditor saved={saved} categories={[]} institutionName="Example School" />);
  await screen.findAllByRole("checkbox", { name: SELECT });
  return view;
}
const bankRow = (q: BankRow) => screen.getByRole("button", { name: "Preview question: " + q.excerpt }).closest("li")!;
const box = (q: BankRow) => within(bankRow(q)).getByRole("checkbox", { name: SELECT });
async function show(index: number) {
  await userEvent.selectOptions(screen.getByLabelText("Current section"), String(index));
  await screen.findAllByRole("checkbox", { name: SELECT });
}
const press = (name: string | RegExp) => userEvent.click(screen.getByRole("button", { name }));
/** Answers the page's own confirmation. */
async function answer(name: string) {
  await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name }));
  expect(screen.queryByRole("dialog")).toBeNull();
}
const settings = () => press("Section settings");
async function option(number: number, name: string) {
  await press("Options for question " + number);
  await press(`${name} question ${number}`);
}
const status = () => screen.getByRole("status");
const count = (n: number) => expect(screen.getByRole("heading", { name: `Selected questions (${n})` })).toBeVisible();

function expectOwnedBy(q: BankRow, owner: string) {
  expect(box(q)).toBeDisabled();
  expect(box(q)).not.toBeChecked();
  expect(box(q)).toHaveAccessibleDescription("Already added to " + owner);
}
function expectFree(q: BankRow) {
  expect(box(q)).toBeEnabled();
  expect(box(q)).not.toBeChecked();
  expect(within(bankRow(q)).queryByText(/Already added/)).toBeNull();
}

describe("Paper question selection across sections", () => {
  it("checks the current section's questions and names the owner of the others", async () => {
    await open(paper(section("Section A – Physics"), section("Section B")));
    await userEvent.click(box(FORCE));
    expect(box(FORCE)).toBeChecked();
    expect(box(FORCE)).toBeEnabled();
    await show(1);
    count(0);
    expectOwnedBy(FORCE, "Section A – Physics");
    await userEvent.click(box(ENERGY));
    expect(box(ENERGY)).toBeChecked();
    count(1);
    await show(0);
    expect(box(FORCE)).toBeChecked();
    expectOwnedBy(ENERGY, "Section B");
  });

  it("never removes another section's question from the current section's picker", async () => {
    await open(paper(section("Section A", FORCE), section("Section B")));
    await show(1);
    await userEvent.click(box(FORCE));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("1 question · 1 to answer · 1 mark")).toBeVisible();
    await show(0);
    count(1);
    expect(box(FORCE)).toBeChecked();
  });

  it("lists a question that papers cannot be printed with, but says why it cannot be added", async () => {
    const hindi: BankRow = { ...row("hindi", "Hindi question"), language: "hi", printable: false };
    const earlier = { ...ENERGY, printable: false };
    bank = [FORCE, hindi, earlier];
    await open(paper(section("Section A", earlier), section("Section B")));
    expect(screen.getByText("2 matching questions cannot be added, and are marked in the list: papers are printed in English only.")).toBeVisible();
    expectFree(FORCE);
    expect(box(hindi)).toBeDisabled();
    expect(box(hindi)).toHaveAccessibleDescription(/^Cannot be added\. Papers are printed in English only, and this question, its answer or its solution has text in another language/);
    // It can still be read, and one that is in the paper already can be removed.
    expect(within(bankRow(hindi)).getByRole("button", { name: "Preview question: Hindi question" })).toBeEnabled();
    expect(box(earlier)).toBeChecked();
    await userEvent.click(box(earlier));
    await answer("Remove question");
    count(0);
    expect(box(earlier)).toBeDisabled();
  });

  it("removes a question from its own section and offers it to the others", async () => {
    await open(paper(section("Section A", FORCE, ENERGY), section("Section B")));
    await userEvent.click(box(FORCE));
    await answer("Cancel");
    expect(box(FORCE)).toBeChecked();
    await userEvent.click(box(FORCE));
    await answer("Remove question");
    count(1);
    await show(1);
    expectFree(FORCE);
    expectOwnedBy(ENERGY, "Section A");
    await userEvent.click(box(FORCE));
    expect(box(FORCE)).toBeChecked();
    await show(0);
    expectOwnedBy(FORCE, "Section B");
    await option(1, "Remove");
    await answer("Remove question");
    await show(1);
    expectFree(ENERGY);
  });

  it("frees the questions of a removed section", async () => {
    await open(paper(section("Section A", FORCE), section("Section B")));
    await settings();
    await press("Remove section and its 1 question");
    await answer("Remove section");
    expect(screen.getByRole("heading", { name: "Section B" })).toBeVisible();
    expectFree(FORCE);
  });

  it("follows ownership when sections are reordered, renamed and share a name", async () => {
    await open(paper(section("Section A", FORCE), section("Section B", ENERGY)));
    await settings();
    await press("Section down");
    expect(screen.getByLabelText("Current section")).toHaveValue("1");
    await waitFor(() => expect(box(FORCE)).toBeChecked());
    expectOwnedBy(ENERGY, "Section B");
    await userEvent.clear(screen.getByLabelText("Section title"));
    await show(0);
    expect(box(ENERGY)).toBeChecked();
    expectOwnedBy(FORCE, "Section 2");

    const twins = [section("Section 3", FORCE), section("Section 3", ENERGY), section("Section 4")];
    expect([...placedElsewhere(twins, 2).values()]).toEqual([
      "Section 3 (section 1 of the paper)",
      "Section 3 (section 2 of the paper)",
    ]);
  });

  it("treats a newer revision as the same question", async () => {
    bank = [row("force", "Define force", null, 2), ENERGY];
    await open(paper(section("Section A", FORCE), section("Section B", ENERGY)));
    await show(1);
    expectOwnedBy(FORCE, "Section A");
    // Replacing a question of this section cannot take one from another section either.
    await option(2, "Replace");
    expectOwnedBy(FORCE, "Section A");
    // The owning section can still move to the current revision.
    await show(0);
    await option(1, "Replace");
    await userEvent.click(box(FORCE));
    const save = vi.spyOn(api, "save").mockResolvedValue({ id: "paper", edit: 2, issues: [], changes: [] });
    await press("Save Draft");
    expect(save.mock.calls[0][2].sections.map((s) => s.questions.map((q) => q.revisionId))).toEqual([["force-r2"], ["energy-r1"]]);
  });

  it("keeps a shared passage in one section", async () => {
    await open(paper(section("Section A", FIRST), section("Section B")));
    await show(1);
    expectOwnedBy(FIRST, "Section A");
    // Not selected yet, but its passage belongs to Section A.
    await userEvent.click(box(SECOND));
    expect(status()).toHaveTextContent("Select this question in the section containing its passage.");
    count(0);
    await show(0);
    await userEvent.click(box(SECOND));
    expect(screen.getByText("Shared passage group")).toBeVisible();
    await press("Options for question 1");
    await userEvent.selectOptions(screen.getByLabelText("Move to section"), "1");
    expectOwnedBy(FIRST, "Section B");
    expectOwnedBy(SECOND, "Section B");
    await show(1);
    count(2);
    expect(box(FIRST)).toBeChecked();
    expect(box(SECOND)).toBeChecked();
  });

  it("saves, reopens and previews the same ownership", async () => {
    await open(paper(section("Section A", FORCE), section("Section B")));
    await show(1);
    await userEvent.click(box(ENERGY));
    const save = vi.spyOn(api, "save").mockResolvedValue({ id: "paper", edit: 2, issues: [], changes: [] });
    await press("Save Draft");
    const draft = save.mock.calls[0][2];
    expect(draft.sections.map((s) => s.questions.map((q) => q.itemId))).toEqual([["force"], ["energy"]]);
    cleanup();

    const reopened = stored(draft, 2);
    await open(reopened);
    expect(box(FORCE)).toBeChecked();
    expectOwnedBy(ENERGY, "Section B");
    await show(1);
    expect(box(ENERGY)).toBeChecked();
    expectOwnedBy(FORCE, "Section A");
    cleanup();

    render(<PaperPreview paper={reopened} />);
    expect(screen.getAllByText("Define force")).toHaveLength(1);
    expect(screen.getAllByText("Define energy")).toHaveLength(1);
    expect(screen.getByText("Define force").compareDocumentPosition(screen.getByText("Define energy"))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });
});

describe("Paper save notification", () => {
  it("lists each issue once and still reports what only the server knows", async () => {
    await open(paper(section("Section 1", FORCE), section("Section 2"), section("")));
    const eligibility = "Review the questions that are no longer eligible.";
    vi.spyOn(api, "save").mockResolvedValue({
      changes: [],
      id: "paper",
      edit: 2,
      issues: ["Add more questions to Section 2.", "Name section 3.", "Add more questions to Section 3.", eligibility],
    });
    await press("Save Draft");
    await waitFor(() => expect(status()).toHaveTextContent(/^Draft saved\. Review the questions that are no longer eligible\.$/));
    await press(/Review and preview/);
    for (const issue of ["Add more questions to Section 2.", "Name section 3.", "Add more questions to Section 3."])
      expect(screen.getAllByText(issue, { exact: false })).toHaveLength(1);
  });
});

const failWith = (status: number, message: string, code?: string) => new IdentityError(status, message, code);
const title = () => screen.getByLabelText("Examination title");
/** Opens a saved paper with one unsaved change. */
async function withUnsavedTitle(value = "Edited title") {
  const view = await open(paper(section("Section A", FORCE)));
  await press(/Examination details/);
  await userEvent.clear(title());
  await userEvent.type(title(), value);
  return view;
}

describe("Three steps", () => {
  it("opens a saved draft on its questions and keeps every entry while moving between steps", async () => {
    await withUnsavedTitle();
    await press(/Review and preview/);
    expect(screen.getByRole("heading", { name: "Edited title" })).toBeVisible();
    await press("Back");
    expect(await screen.findByRole("heading", { name: "Selected questions (1)" })).toBeVisible();
    await press(/Examination details/);
    expect(title()).toHaveValue("Edited title");
    for (const step of [/Examination details/, /Questions and sections/, /Review and preview/]) {
      await press(step);
      expect(screen.getAllByRole("button", { name: "Save Draft" })).toHaveLength(1);
    }
  });

  it("starts a new paper on the details and names what is missing instead of failing silently", async () => {
    const save = vi.spyOn(api, "save");
    render(<PaperEditor categories={[{ id: "category", name: "NEET", slug: "neet" }]} institutionName="Example School" />);
    expect(screen.getByRole("button", { name: /Examination details/ })).toHaveAttribute("aria-current", "step");
    expect(screen.getByLabelText(/Licensed category/)).toHaveValue("category");
    await press("Save Draft");
    expect(status()).toHaveTextContent("Not saved yet: choose a category and a syllabus first.");
    expect(save).not.toHaveBeenCalled();
  });

  it("does not leave a step with a number the browser rejects", async () => {
    await open(paper(section("Section A", FORCE)));
    await press(/Examination details/);
    await userEvent.type(screen.getByLabelText("Duration (minutes)"), "0");
    await press(/Review and preview/);
    expect(screen.getByRole("heading", { name: "Examination details" })).toBeVisible();
  });

  it("keeps the draft out of browser storage", async () => {
    await withUnsavedTitle();
    expect(localStorage).toHaveLength(0);
    expect(sessionStorage).toHaveLength(0);
  });
});

describe("Failed saves", () => {
  it("keeps the paper after a network failure and saves it on retry", async () => {
    await withUnsavedTitle();
    const save = vi
      .spyOn(api, "save")
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValue({ id: "paper", edit: 2, issues: [], changes: [] });
    vi.spyOn(api, "get").mockResolvedValue(paper(section("Section A", FORCE)));
    await press("Save Draft");
    expect(await screen.findByRole("alert")).toHaveTextContent("the server did not answer");
    expect(title()).toHaveValue("Edited title");
    await press("Try saving again");
    await waitFor(() => expect(status()).toHaveTextContent("Draft saved."));
    expect(save).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("recognises its own save when only the answer was lost", async () => {
    await withUnsavedTitle();
    const save = vi.spyOn(api, "save").mockRejectedValue(failWith(502, "Bad gateway"));
    vi.spyOn(api, "get").mockImplementation(async () => ({ ...stored(save.mock.calls[0][2], 2) }));
    await press("Save Draft");
    await press("Try saving again");
    await waitFor(() => expect(status()).toHaveTextContent("Draft saved."));
    // Not sent again, and not mistaken for somebody else's version.
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("does not add a second paper when the first save of a new paper lost its answer", async () => {
    render(<PaperEditor categories={[{ id: "category", name: "NEET", slug: "neet" }]} institutionName="Example School" />);
    await screen.findByRole("option", { name: /NEET syllabus/ });
    await userEvent.type(title(), " Unit test ");
    await userEvent.selectOptions(screen.getByLabelText(/Programme and syllabus/), "version");
    const save = vi.spyOn(api, "save").mockRejectedValue(failWith(504, "Gateway timeout"));
    vi.spyOn(api, "list").mockResolvedValue({
      items: [{ id: "kept", edit: 1, title: "Unit test", presented: 0, updatedAt: new Date().toISOString() } as PaperRow],
      total: 1,
      limit: 20,
      offset: 0,
    });
    vi.spyOn(api, "get").mockImplementation(async () => ({ ...stored({ ...save.mock.calls[0][2], title: "Unit test" }), id: "kept" }));
    await press("Save Draft");
    await press("Try saving again");
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/institution/papers/kept/edit"));
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("never overwrites another saved version: offers a copy or the latest", async () => {
    await withUnsavedTitle();
    const save = vi.spyOn(api, "save").mockRejectedValueOnce(failWith(409, "Changed elsewhere", "edit_conflict"));
    await press("Save Draft");
    expect(await screen.findByRole("alert")).toHaveTextContent("That version was not overwritten");
    expect(screen.getByRole("button", { name: "Save Draft" })).toBeDisabled();
    expect(title()).toHaveValue("Edited title");

    save.mockResolvedValueOnce({ id: "copy", edit: 1, issues: [], changes: [] });
    await press("Save my changes as a copy");
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/institution/papers/copy/edit"));
    const [id, edit, sent] = save.mock.calls[1];
    expect([id, edit, sent.title]).toEqual([undefined, 0, "Edited title (copy)"]);
    expect(sent.sections[0].questions[0].revisionId).toBe("force-r1");
  });

  it("keeps the work and every way out when a copy is refused", async () => {
    await withUnsavedTitle();
    const save = vi
      .spyOn(api, "save")
      .mockRejectedValueOnce(failWith(409, "Changed elsewhere", "edit_conflict"))
      .mockRejectedValueOnce(failWith(400, "A selected question is no longer eligible."));
    await press("Save Draft");
    await press("Save my changes as a copy");
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("The copy was not saved"));
    expect(screen.getByRole("alert")).toHaveTextContent("the current version of every question");
    expect(title()).toHaveValue("Edited title");
    // The other version still cannot be overwritten, and both ways out remain.
    expect(screen.getByRole("button", { name: "Save Draft" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Open the latest saved version" })).toBeEnabled();
    save.mockResolvedValueOnce({ id: "copy", edit: 1, issues: [], changes: [] });
    await press("Save my changes as a copy");
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/institution/papers/copy/edit"));
  });

  it("opens the latest version only after confirming, and saves against it", async () => {
    await withUnsavedTitle();
    const save = vi.spyOn(api, "save").mockRejectedValueOnce(failWith(409, "Changed elsewhere", "edit_conflict"));
    vi.spyOn(api, "get").mockResolvedValue({ ...paper(section("Section A", ENERGY)), title: "Colleague's title", edit: 5 });
    await press("Save Draft");
    await press("Open the latest saved version");
    await answer("Cancel");
    expect(title()).toHaveValue("Edited title");
    await press("Open the latest saved version");
    await answer("Discard mine and open latest");
    await waitFor(() => expect(title()).toHaveValue("Colleague's title"));
    save.mockResolvedValueOnce({ id: "paper", edit: 6, issues: [], changes: [] });
    await userEvent.type(title(), "!");
    await press("Save Draft");
    await waitFor(() => expect(save.mock.calls[1].slice(0, 2)).toEqual(["paper", 5]));
  });

  it("asks before a link leaves unsaved work", async () => {
    await withUnsavedTitle();
    const followed = vi.fn((e: Event) => e.preventDefault());
    const link = document.body.appendChild(Object.assign(document.createElement("a"), { href: "/institution", textContent: "Leave" }));
    link.addEventListener("click", followed);
    fireEvent.click(link);
    await answer("Cancel");
    expect(followed).not.toHaveBeenCalled();
    fireEvent.click(link);
    await answer("Leave without saving");
    await waitFor(() => expect(followed).toHaveBeenCalledTimes(1));
    link.remove();
  });
});

describe("Lost access", () => {
  it("hides the questions when the subscription ends and restores the unsaved work once the server allows it", async () => {
    await open(paper(section("Section A", FORCE)));
    await userEvent.click(box(ENERGY));
    vi.spyOn(api, "save").mockRejectedValueOnce(failWith(403, "Subscription inactive.", "subscription_inactive"));
    vi.mocked(institutionPortal.category).mockRejectedValueOnce(failWith(403, "Subscription inactive.", "subscription_inactive"));
    await press("Save Draft");
    expect(await screen.findByText("Your subscription is not active")).toBeVisible();
    expect(screen.getByText(/Your unsaved changes are safe while this tab stays open/)).toBeVisible();
    expect(document.body.textContent).not.toMatch(/Define (force|energy)/);
    await press("Check access again");
    expect(await screen.findByText("Access is not available yet.")).toBeVisible();
    expect(document.body.textContent).not.toMatch(/Define (force|energy)/);
    await press("Check access again");
    expect(await screen.findByRole("heading", { name: "Selected questions (2)" })).toBeVisible();
    expect(status()).toHaveTextContent("Unsaved changes");
  });

  it("hides the questions after sign-out and checks access before showing them again", async () => {
    const props = { saved: paper(section("Section A", FORCE)), categories: [], institutionName: "Example School" };
    const { rerender } = render(<PaperEditor {...props} />);
    await screen.findAllByRole("checkbox", { name: SELECT });
    rerender(<PaperEditor {...props} session="signed-out" />);
    expect(screen.getByRole("link", { name: "Sign in in a new tab" })).toHaveAttribute("target", "_blank");
    expect(document.body.textContent).not.toContain("Define force");
    let allow: (detail: CategoryDetail) => void = () => {};
    vi.mocked(institutionPortal.category).mockImplementationOnce(() => new Promise((resolve) => (allow = resolve)));
    rerender(<PaperEditor {...props} session="active" />);
    await screen.findByRole("button", { name: "Check again" });
    expect(document.body.textContent).not.toContain("Define force");
    allow({ category: { id: "category", name: "NEET", slug: "neet" }, syllabi: [] });
    expect(await screen.findByRole("heading", { name: "Selected questions (1)" })).toBeVisible();
  });

  it("notices a subscription that has ended while the page was open", async () => {
    vi.mocked(institutionPortal.overview).mockResolvedValue({
      institution: { id: "i", name: "Example School", contactEmail: "office@example.test" },
      subscription: {
        state: "expired",
        current: null,
        accessEndDate: null,
        accessEndsAt: null,
        next: null,
        last: { id: "p", startsAt: "", endsAt: "", startDate: "2026-12-01", endDate: "2026-12-22" },
      },
      licensedCategories: [],
    });
    render(<PaperEditor saved={paper(section("Section A", FORCE))} categories={[]} institutionName="Example School" />);
    expect(await screen.findByText(/It ended on 22 Dec 2026/)).toBeVisible();
    expect(document.body.textContent).not.toContain("Define force");
  });
});

describe("Scoring", () => {
  const optional = () => ({ ...section("Section A", FORCE, ENERGY, FIRST), answerCount: 2, marks: 300 });

  it("explains unequal optional marks and changes them only when asked", async () => {
    const uneven = optional();
    uneven.questions[1].marks = 500;
    await open(paper(uneven));
    const save = vi.spyOn(api, "save").mockResolvedValue({ id: "paper", edit: 2, issues: [], changes: [] });
    await press("Save Draft");
    expect(status()).toHaveTextContent("Not saved yet: Optional questions must have equal marks in Section A.");
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByText(/One click changes 1 question to 3 marks: question 2 \(now 5 marks\)/)).toBeVisible();
    expect(screen.getByText("set for this question", { exact: false })).toHaveTextContent("5 marks set for this question");
    await press("Set all to 3 marks");
    expect(status()).toHaveTextContent("Marks changed for 1 question.");
    await press("Save Draft");
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][2].sections[0].questions.map((q) => q.marks)).toEqual([null, null, null]);
  });

  it("suggests the marks most questions already carry, or the section's on a tie", () => {
    const s = optional();
    s.questions[0].marks = s.questions[1].marks = 400;
    expect(unequalMarks(s, 5)).toEqual({ target: 400, changes: [{ itemId: "first", number: 7, from: 300 }] });
    s.questions[2].marks = 500;
    s.questions[1].marks = null;
    expect(unequalMarks(s)?.target).toBe(300);
    expect(unequalMarks({ ...s, answerCount: null })).toBeNull();
  });

  it("states the calculated marks, with singular forms", () => {
    const draft: Draft = { ...newDraft(), sections: [section("Section A", FORCE)] };
    expect(scoreText(summary(draft))).toBe("1 question · 1 to answer · 1 mark");
  });
});

describe("Question filters per section", () => {
  const draft = { categoryId: "category", versionId: "version", subjects: [] };
  const filters = { offeringId: "physics", chapterId: "optics", topicId: "lenses", difficulty: ["HARD" as const], format: ["SINGLE" as const] };
  it("keeps what fits the section and drops a chapter of another subject", () => {
    expect(sectionFilters(filters, draft, section("A"))).toMatchObject(filters);
    expect(sectionFilters(filters, draft, { ...section("B"), offeringId: "physics" })).toMatchObject(filters);
    expect(sectionFilters(filters, draft, { ...section("C"), offeringId: "chemistry", format: "NUMERICAL" })).toMatchObject({
      offeringId: "chemistry",
      chapterId: undefined,
      topicId: undefined,
      difficulty: ["HARD"],
      format: ["NUMERICAL"],
    });
    expect(sectionFilters(filters, { ...draft, subjects: ["chemistry"] }, section("D"))).toMatchObject({ offeringId: undefined, chapterId: undefined });
  });
});
