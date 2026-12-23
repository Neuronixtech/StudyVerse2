import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { institutionPortal, type CategoryDetail } from "@/lib/institution-client";
import { questionBank, type BankPage, type BankRow } from "@/lib/question-bank-client";
import { PaperEditor } from "./paper-editor";
import { api, fromBank, newDraft, newSection, placedElsewhere, type Draft, type Saved, type Section } from "./paper-model";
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
  id: "paper",
  edit,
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
const confirm = vi.fn<(message?: string) => boolean>();
beforeEach(() => {
  vi.restoreAllMocks();
  bank = BANK;
  confirm.mockReset().mockReturnValue(true);
  vi.stubGlobal("confirm", confirm);
  vi.spyOn(questionBank, "facets").mockResolvedValue({ exams: [], years: [] } as never);
  vi.spyOn(questionBank, "outline").mockResolvedValue({ subjects: [] } as never);
  vi.spyOn(questionBank, "list").mockImplementation(async () => {
    const page: BankPage = { items: bank, total: bank.length, limit: 20, offset: 0, counts: { difficulty: {}, format: {} } };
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
        subjects: [{ id: "physics", label: "Physics", chapterCount: 1 }],
      },
    ],
  };
  vi.spyOn(institutionPortal, "category").mockResolvedValue(detail);
});

async function open(saved: Saved) {
  render(<PaperEditor saved={saved} categories={[]} institutionName="Example School" />);
  await screen.findAllByRole("checkbox", { name: "Select question" });
}
const bankRow = (q: BankRow) => screen.getByRole("button", { name: new RegExp(q.excerpt) }).closest("li")!;
const box = (q: BankRow) => within(bankRow(q)).getByRole("checkbox", { name: "Select question" });
async function show(index: number) {
  await userEvent.selectOptions(screen.getByLabelText("Current section"), String(index));
  await screen.findAllByRole("checkbox", { name: "Select question" });
}
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));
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
    expect(confirm).not.toHaveBeenCalled();
    expect(screen.getByText("1 presented · 1 to answer · 1 marks")).toBeVisible();
    await show(0);
    count(1);
    expect(box(FORCE)).toBeChecked();
  });

  it("removes a question from its own section and offers it to the others", async () => {
    await open(paper(section("Section A", FORCE, ENERGY), section("Section B")));
    confirm.mockReturnValueOnce(false);
    await userEvent.click(box(FORCE));
    expect(box(FORCE)).toBeChecked();
    await userEvent.click(box(FORCE));
    count(1);
    await show(1);
    expectFree(FORCE);
    expectOwnedBy(ENERGY, "Section A");
    await userEvent.click(box(FORCE));
    expect(box(FORCE)).toBeChecked();
    await show(0);
    expectOwnedBy(FORCE, "Section B");
    await press("Remove");
    await show(1);
    expectFree(ENERGY);
  });

  it("frees the questions of a removed section", async () => {
    await open(paper(section("Section A", FORCE), section("Section B")));
    await press("Remove section");
    expect(screen.getByRole("heading", { name: "Section B" })).toBeVisible();
    expectFree(FORCE);
  });

  it("follows ownership when sections are reordered, renamed and share a name", async () => {
    await open(paper(section("Section A", FORCE), section("Section B", ENERGY)));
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
    await press("Replace");
    expectOwnedBy(FORCE, "Section A");
    // The owning section can still move to the current revision.
    await show(0);
    await press("Replace");
    await userEvent.click(box(FORCE));
    const save = vi.spyOn(api, "save").mockResolvedValue({ id: "paper", edit: 2, issues: [] });
    await press("Save Draft");
    expect(save.mock.calls[0][2].sections.map((s) => s.questions.map((q) => q.revisionId))).toEqual([["force-r2"], ["energy-r1"]]);
  });

  it("keeps a shared passage in one section", async () => {
    await open(paper(section("Section A", FIRST), section("Section B")));
    await show(1);
    expectOwnedBy(FIRST, "Section A");
    // Not selected yet, but its passage belongs to Section A.
    await userEvent.click(box(SECOND));
    expect(screen.getByRole("status")).toHaveTextContent("Select this question in the section containing its passage.");
    count(0);
    await show(0);
    await userEvent.click(box(SECOND));
    expect(screen.getByText("Shared passage group")).toBeVisible();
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
    const save = vi.spyOn(api, "save").mockResolvedValue({ id: "paper", edit: 2, issues: [] });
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
      id: "paper",
      edit: 2,
      issues: ["Add more questions to Section 2.", "Name section 3.", "Add more questions to Section 3.", eligibility],
    });
    await press("Save Draft");
    expect(await screen.findByRole("status")).toHaveTextContent(/^Draft saved\. Review the questions that are no longer eligible\.$/);
    for (const issue of ["Add more questions to Section 2.", "Name section 3.", "Add more questions to Section 3."])
      expect(screen.getAllByText(issue, { exact: false })).toHaveLength(1);
  });
});
