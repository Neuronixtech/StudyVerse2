import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IdentityError, type Principal } from "@/lib/identity-client";
import type { BankRow } from "@/lib/question-bank-client";
import { AS_DRAFT } from "@/test/paper";
import { router, setNavigation } from "@/test/mocks/next-navigation";
import { newDraft, newSection, type PaperRow, type Saved } from "./paper-model";
import { PaperPage } from "./paper-page";

/* From a previewed draft to a finalized and an archived paper, and finding each again. */

const identity = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("next/navigation", () => import("@/test/mocks/next-navigation"));
vi.mock("@/lib/identity-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/identity-client")>()),
  integratedIdentity: true,
  identityApi: identity.api,
  refreshIdentity: vi.fn(async () => undefined),
  useIdentity: () => ({
    status: "authenticated",
    principal: { id: "a", roles: ["INSTITUTION"], administrative: false, permissions: [] } as unknown as Principal,
  }),
}));
const content = {
  body: { v: 1, blocks: [{ kind: "paragraph", children: [{ kind: "text", text: "Define force" }] }] },
  format: "DESCRIPTIVE",
  structures: [],
  difficulty: "EASY",
  language: "en",
  options: [],
  left: [],
  right: [],
  passage: null,
  passageOrder: null,
} as unknown as BankRow;
const draft: Saved = {
  ...newDraft(),
  ...AS_DRAFT,
  id: "p-1",
  edit: 4,
  title: "Unit test",
  categoryId: "c",
  versionId: "v",
  examDate: "2027-02-14",
  minutes: 45,
  changes: [],
  institutionName: "Example School",
  passages: {},
  sections: [
    {
      ...newSection(1),
      questions: [
        { itemId: "q", revisionId: "r", offeringId: "o", format: "DESCRIPTIVE", difficulty: "EASY", passageId: null, excerpt: "", marks: null, generationId: null, content },
      ],
    },
  ],
  version: {
    state: "ACTIVE",
    edition: 1,
    offerings: [{ id: "o", label: "Physics" }],
    syllabus: { name: "S", academicYear: "2026-27", programme: { board: null, level: null } },
  },
};
const final: Saved = { ...draft, status: "FINAL", finalizedAt: "2026-12-24T09:00:00Z" };
const row = (more: Partial<PaperRow> = {}): PaperRow => ({
  id: "p-1",
  edit: 4,
  title: "Unit test",
  category: "NEET",
  subjects: [],
  updatedAt: "2026-12-23T09:00:00Z",
  method: "MANUAL",
  template: null,
  changes: [],
  setCount: 1,
  presented: 1,
  total: 100,
  status: "DRAFT",
  examDate: null,
  finalizedAt: null,
  archivedAt: null,
  ...more,
});
const page = (...items: PaperRow[]) => ({ items, total: items.length, limit: 20, offset: 0 });
const active = { state: "active", current: null, accessEndDate: "2099-01-01", accessEndsAt: "2099-01-01T00:00:00Z", next: null, last: null };
const refuse = (status: number, code: string, message = "Refused.", errors?: { field: string; messages: string[] }[]) => () => {
  throw new IdentityError(status, message, code, errors);
};

let paper: Saved;
let library: (query: URLSearchParams) => unknown;
/** Answers to changes, by the end of their path. */
let answers: Record<string, () => unknown>;
const sent = (end: string) => identity.api.mock.calls.filter(([path, method]) => method === "POST" && String(path).endsWith(end));
beforeEach(() => {
  router.push.mockClear();
  router.replace.mockClear();
  setNavigation({ path: "/institution/papers/p-1/preview" });
  paper = draft;
  library = () => page(row());
  answers = {};
  identity.api.mockReset().mockImplementation(async (path: string, method = "GET") => {
    if (method === "POST") {
      const [, answer] = Object.entries(answers).find(([end]) => path.endsWith(end)) ?? [];
      if (!answer) throw new Error("Unexpected change: " + path);
      return answer();
    }
    if (path === "institution/papers/p-1") return paper;
    if (path.startsWith("institution/papers?")) return library(new URLSearchParams(path.split("?")[1]));
    if (path === "institution/categories") return { items: [{ id: "c", name: "NEET", slug: "neet" }, { id: "j", name: "JEE", slug: "jee" }] };
    if (path === "institution/categories/c") return { category: { id: "c", name: "NEET", slug: "neet" }, syllabi: [] };
    if (path === "institution/question-bank/outline/v") return { versionId: "v", subjects: [] };
    if (path === "institution/account") return { institution: { name: "Example School" }, subscription: active, licensedCategories: [] };
    return { items: [], total: 0, limit: 20, offset: 0, counts: { difficulty: {}, format: {} }, exams: [], years: [], subjects: [] };
  });
});
const press = async (name: string | RegExp, scope: { getByRole: typeof screen.getByRole } = screen) => userEvent.click(scope.getByRole("button", { name }));
const confirmed = async () => {
  await userEvent.click(await screen.findByRole("button", { name: "Finalize paper" }));
  await press("Finalize paper", within(screen.getByRole("dialog")));
};

describe("Finalizing a paper", () => {
  it("asks first, says what it means, and sends exactly the paper that was read", async () => {
    answers["/finalize"] = () => {
      paper = final;
      return {};
    };
    render(<PaperPage id="p-1" mode="preview" />);
    await userEvent.click(await screen.findByRole("button", { name: "Finalize paper" }));
    const dialog = screen.getByRole("dialog", { name: "Finalize “Unit test”?" });
    expect(dialog).toHaveTextContent("The paper can never be edited or deleted afterwards. To make changes later, duplicate it.");
    expect(dialog).toHaveTextContent("1 question, 1 mark, 45 minutes, on 14 February 2027.");
    expect(dialog).toHaveTextContent("recorded as used by your institution");
    expect(dialog).not.toHaveTextContent("is entered");
    await press("Cancel", within(dialog));
    expect(sent("/finalize")).toHaveLength(0);
    await confirmed();
    expect(sent("/finalize")).toEqual([["institution/papers/p-1/finalize", "POST", { expectedEdit: 4, digest: draft.digest }]]);
    expect(await screen.findByText("Paper finalized.")).toBeVisible();
    expect(screen.getByText("Finalized")).toBeVisible();
    expect(screen.getByText("Define force")).toBeVisible();
    for (const name of [/Finalize/, /Edit/]) expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.queryByRole("link", { name: "Edit draft" })).toBeNull();
  });

  it("names optional details that are missing, without stopping", async () => {
    paper = { ...draft, examDate: null, minutes: null };
    render(<PaperPage id="p-1" mode="preview" />);
    await userEvent.click(await screen.findByRole("button", { name: "Finalize paper" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("No date or time allowed is entered, so the paper will not show them.");
  });

  it("does not offer it for a paper with something left to do, or of a retired edition", async () => {
    paper = { ...draft, title: "" };
    const { unmount } = render(<PaperPage id="p-1" mode="preview" />);
    expect(await screen.findByText("This paper is not ready yet")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Finalize paper" })).toBeNull();
    unmount();
    paper = { ...draft, version: { ...draft.version, state: "RETIRED" } };
    render(<PaperPage id="p-1" mode="preview" />);
    expect(await screen.findByText(/can no longer be finalized/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Finalize paper" })).toBeNull();
  });

  it.each(["stale_preview", "edit_conflict"])("shows the latest version before asking again after %s", async (code) => {
    answers["/finalize"] = refuse(409, code);
    render(<PaperPage id="p-1" mode="preview" />);
    await confirmed();
    expect(await screen.findByText("Not finalized: the paper has changed")).toBeVisible();
    // Until then there is nothing to confirm.
    expect(screen.queryByRole("button", { name: "Finalize paper" })).toBeNull();
    paper = { ...draft, edit: 5, digest: "e".repeat(64), title: "Newer" };
    await press("Show the latest version");
    expect(await screen.findByRole("heading", { name: "Newer" })).toBeVisible();
    answers["/finalize"] = () => ({});
    await confirmed();
    expect(sent("/finalize").at(-1)?.[2]).toEqual({ expectedEdit: 5, digest: "e".repeat(64) });
  });

  it("does not offer it for a paper that cannot be printed in English, and keeps the draft editable", async () => {
    paper = { ...draft, subtitle: "कक्षा XII", unprintableQuestions: [1] };
    render(<PaperPage id="p-1" mode="preview" />);
    expect(await screen.findByText("This paper is not ready yet")).toBeVisible();
    expect(screen.getByText(/in the subtitle\. Papers are printed in English only\. Change it there\./)).toBeVisible();
    expect(screen.getByText(/in the answer or solution of question 1\. .* Replace or remove the question\./)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Finalize paper" })).toBeNull();
    expect(screen.getByRole("link", { name: "Continue editing" })).toHaveAttribute("href", "/institution/papers/p-1/edit");
  });

  it("lists what the server found", async () => {
    answers["/finalize"] = refuse(409, "incomplete", "Not ready.", [
      { field: "paper", messages: ["Replace the questions that are no longer eligible: 1."] },
    ]);
    render(<PaperPage id="p-1" mode="preview" />);
    await confirmed();
    expect(await screen.findByText("Replace the questions that are no longer eligible: 1.")).toBeVisible();
    expect(screen.getByRole("link", { name: "Continue editing" })).toHaveAttribute("href", "/institution/papers/p-1/edit");
  });

  it("repeats the same request after an answer was lost", async () => {
    answers["/finalize"] = () => {
      throw new TypeError("Failed to fetch");
    };
    render(<PaperPage id="p-1" mode="preview" />);
    await confirmed();
    expect(await screen.findByText(/may or may not have been finalized/)).toBeVisible();
    answers["/finalize"] = () => {
      paper = final;
      return {};
    };
    await press("Try again");
    expect(await screen.findByText("Paper finalized.")).toBeVisible();
    expect(sent("/finalize")[1]).toEqual(sent("/finalize")[0]);
  });

  it("shows the paper as it is when someone else finalized it, and hides it when access ended", async () => {
    answers["/finalize"] = () => {
      paper = final;
      return refuse(409, "paper_finalized")();
    };
    const { unmount } = render(<PaperPage id="p-1" mode="preview" />);
    await confirmed();
    expect(await screen.findByText("Finalized")).toBeVisible();
    expect(screen.queryByText("Paper finalized.")).toBeNull();
    unmount();
    paper = draft;
    answers["/finalize"] = refuse(403, "subscription_inactive");
    render(<PaperPage id="p-1" mode="preview" />);
    await confirmed();
    expect(await screen.findByText("Your subscription is not active")).toBeVisible();
    expect(screen.queryByText("Define force")).toBeNull();
  });
});

describe("Finalized and archived papers", () => {
  it("shows the frozen template and moves between finalized and archived", async () => {
    paper = { ...final, template: { versionId: "t", name: "NEET unit", number: 2, offered: false }, changes: ["MARKS"], footer: "Printed footer" };
    answers["/archive"] = () => {
      paper = { ...paper, status: "ARCHIVED", archivedAt: "2026-12-24T10:00:00Z" };
      return {};
    };
    answers["/restore"] = () => {
      paper = { ...paper, status: "FINAL", archivedAt: null };
      return {};
    };
    render(<PaperPage id="p-1" mode="preview" />);
    expect(await screen.findByText("Photon Expert · NEET unit, version 2")).toBeVisible();
    expect(screen.getByText("Customized")).toBeVisible();
    expect(screen.getByText("Printed footer")).toBeVisible();
    await press("Archive");
    expect(await screen.findByText("Archived")).toBeVisible();
    expect(screen.getByText(/show archived papers in My Question Papers/)).toBeVisible();
    await press("Restore");
    expect(await screen.findByText("Finalized")).toBeVisible();
    expect(screen.getByText("Paper restored to your finalized papers.")).toBeVisible();
  });

  it("opens a copy at once, or first says what must be replaced", async () => {
    paper = final;
    answers["/duplicate"] = () => ({ id: "p-2", edit: 1, unavailable: 0, templateDropped: false });
    render(<PaperPage id="p-1" mode="preview" />);
    await userEvent.click(await screen.findByRole("button", { name: "Duplicate" }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/institution/papers/p-2/edit"));
    answers["/duplicate"] = () => ({ id: "p-3", edit: 1, unavailable: 2, templateDropped: true });
    await press("Duplicate");
    const dialog = await screen.findByRole("dialog", { name: "Draft copy created" });
    expect(dialog).toHaveTextContent("2 questions have been changed or withdrawn since. Replace them in the copy before finalizing it.");
    expect(dialog).toHaveTextContent("no longer offered, so the copy is an ordinary paper");
    expect(router.push).toHaveBeenCalledTimes(1);
    // It exists already, so there is nothing to cancel.
    expect(within(dialog).queryByRole("button", { name: "Cancel" })).toBeNull();
    await press("Open the copy", within(dialog));
    expect(router.push).toHaveBeenLastCalledWith("/institution/papers/p-3/edit");
  });

  it("says why a copy was refused, and what to check when no answer came", async () => {
    paper = final;
    answers["/duplicate"] = refuse(409, "syllabus_inactive", "The syllabus edition is no longer active.");
    render(<PaperPage id="p-1" mode="preview" />);
    await userEvent.click(await screen.findByRole("button", { name: "Duplicate" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Not copied. The syllabus edition is no longer active.");
    answers["/duplicate"] = () => {
      throw new TypeError("Failed to fetch");
    };
    await press("Duplicate");
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Trying again never makes a second copy."));
  });

  it("repeats an unanswered copy with its key, also after a reload, and gives the next one a new key", async () => {
    paper = final;
    const keys = () => sent("/duplicate").map(([, , body]) => (body as { requestKey: string }).requestKey);
    const lost = () => {
      throw new TypeError("Failed to fetch");
    };
    answers["/duplicate"] = lost;
    const first = render(<PaperPage id="p-1" mode="preview" />);
    await userEvent.click(await screen.findByRole("button", { name: "Duplicate" }));
    await screen.findByRole("alert");
    // Being told to wait does not settle what became of the first request.
    answers["/duplicate"] = refuse(429, "rate_limited", "Too many requests.");
    await press("Duplicate");
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Not copied. Too many requests."));
    first.unmount();
    answers["/duplicate"] = () => ({ id: "p-2", edit: 1, unavailable: 0, templateDropped: false });
    render(<PaperPage id="p-1" mode="preview" />);
    await userEvent.click(await screen.findByRole("button", { name: "Duplicate" }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/institution/papers/p-2/edit"));
    await press("Duplicate");
    await waitFor(() => expect(router.push).toHaveBeenCalledTimes(2));
    expect(keys()[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys().slice(0, 3)).toEqual([keys()[0], keys()[0], keys()[0]]);
    expect(keys()[3]).not.toBe(keys()[0]);
    // A copy discarded since is not brought back: the next request makes a new one.
    answers["/duplicate"] = refuse(409, "copy_discarded", "Duplicate the paper again.");
    await press("Duplicate");
    await screen.findByText(/Duplicate the paper again/);
    answers["/duplicate"] = lost;
    await press("Duplicate");
    await waitFor(() => expect(keys()).toHaveLength(6));
    expect(keys()[5]).not.toBe(keys()[4]);
  });

  it("offers a finalized paper's edit address a view and a copy, never the editor", async () => {
    paper = final;
    render(<PaperPage id="p-1" mode="edit" />);
    expect(await screen.findByText("“Unit test” is finalized")).toBeVisible();
    expect(screen.getByRole("link", { name: "View paper" })).toHaveAttribute("href", "/institution/papers/p-1/preview");
    expect(screen.queryByRole("button", { name: /Save/ })).toBeNull();
  });

  it("keeps an editor's changes when the paper was finalized elsewhere", async () => {
    render(<PaperPage id="p-1" mode="edit" />);
    await userEvent.click(await screen.findByRole("button", { name: /Examination details/ }));
    await userEvent.type(screen.getByLabelText("Examination title"), " mine");
    const load = identity.api.getMockImplementation()!;
    identity.api.mockImplementation(async (path: string, method?: string, body?: unknown) =>
      method === "PUT" ? refuse(409, "paper_finalized")() : load(path, method, body),
    );
    await press("Save Draft");
    expect(await screen.findByText("Not saved: this paper has been finalized")).toBeVisible();
    expect(screen.getByLabelText("Examination title")).toHaveValue("Unit test mine");
    expect(screen.getByRole("button", { name: "Save my changes as a copy" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Open the latest saved version" })).toBeNull();
  });
});

describe("My Question Papers", () => {
  beforeEach(() => setNavigation({ path: "/institution/papers" }));

  it("offers each status what can be done with it", async () => {
    library = () =>
      page(
        row({ id: "d", title: "Draft paper" }),
        row({ id: "f", title: "Final paper", status: "FINAL", finalizedAt: "2026-12-24T09:00:00Z", examDate: "2027-02-14" }),
        row({ id: "x", title: "Old paper", status: "ARCHIVED", finalizedAt: "2026-12-24T09:00:00Z", archivedAt: "2026-12-24T10:00:00Z" }),
      );
    render(<PaperPage mode="library" />);
    const items = (await screen.findAllByRole("heading", { level: 2 })).map((h) => h.closest("li")!);
    const offered = items.map((li) => [...within(li).queryAllByRole("link"), ...within(li).queryAllByRole("button")].map((e) => e.textContent));
    expect(offered).toEqual([
      ["Edit draft", "Preview", "Duplicate", "Discard"],
      ["View", "Duplicate", "Archive"],
      ["View", "Duplicate", "Restore"],
    ]);
    expect(items[1]).toHaveTextContent("Examination on 14 February 2027");
    expect(within(items[0]).getByRole("button", { name: "Discard" })).toHaveAccessibleDescription("Draft paper");
  });

  it("asks the server for the papers chosen, and says when none match", async () => {
    library = (query) => (query.get("status") === "ARCHIVED" ? page() : page(row()));
    render(<PaperPage mode="library" />);
    expect(await screen.findByText("Unit test")).toBeVisible();
    const asked = () => identity.api.mock.calls.map(([path]) => String(path)).filter((path) => path.startsWith("institution/papers?")).at(-1);
    await userEvent.type(screen.getByLabelText("Search by title"), " unit ");
    await waitFor(() => expect(asked()).toBe("institution/papers?offset=0&q=unit"));
    await userEvent.selectOptions(screen.getByLabelText("Sort by"), "Title");
    await userEvent.selectOptions(await screen.findByLabelText("Exam category"), "JEE");
    await userEvent.selectOptions(screen.getByLabelText("Questions chosen"), "Photon Expert");
    await waitFor(() => expect(Object.fromEntries(new URLSearchParams(asked()!.split("?")[1]))).toEqual({ offset: "0", q: "unit", sort: "title", categoryId: "j", method: "EXPERT" }));
    await userEvent.selectOptions(screen.getByLabelText("Show"), "Archived");
    expect(await screen.findByText("No paper matches")).toBeVisible();
    await userEvent.clear(screen.getByLabelText("Search by title"));
    expect(await screen.findByText("No archived papers")).toBeVisible();
  });

  it("goes back a page when its last paper was archived", async () => {
    library = (query) =>
      query.get("offset") === "0"
        ? { items: [row({ title: "First page" })], total: 21, limit: 20, offset: 0 }
        : { items: [row({ id: "f", title: "Last one", status: "FINAL", finalizedAt: "2026-12-24T09:00:00Z" })], total: 21, limit: 20, offset: 20 };
    answers["/archive"] = () => ({});
    render(<PaperPage mode="library" />);
    await userEvent.click(await screen.findByRole("button", { name: "Next" }));
    expect(await screen.findByText("Last one")).toBeVisible();
    await press("Archive");
    expect(await screen.findByText("First page")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Paper archived.");
  });

  it("does not discard a paper that was finalized in the meantime", async () => {
    answers["/discard"] = refuse(409, "paper_finalized");
    render(<PaperPage mode="library" />);
    await userEvent.click(await screen.findByRole("button", { name: "Discard" }));
    await press("Discard draft", within(screen.getByRole("dialog")));
    expect(await screen.findByRole("alert")).toHaveTextContent("Not discarded: the paper has been finalized");
  });
});
