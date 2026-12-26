import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IdentityError, type Principal } from "@/lib/identity-client";
import type { BankRow } from "@/lib/question-bank-client";
import { AS_DRAFT } from "@/test/paper";
import { router, setNavigation } from "@/test/mocks/next-navigation";
import {
  conflictsIn,
  drawScope,
  inSet,
  newDraft,
  newSection,
  possibleSets,
  shortageText,
  summary,
  type DrawRequest,
  type PaperRow,
  type Reuse,
  type Saved,
  type Section,
  type Selection,
  type UsageRequest,
} from "./paper-model";
import { PaperPage } from "./paper-page";

/* Several sets of one paper, and questions of the institution's earlier papers. */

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

const content = (text: string) =>
  ({
    body: { v: 1, blocks: [{ kind: "paragraph", children: [{ kind: "text", text }] }] },
    format: "SINGLE",
    structures: [],
    difficulty: "EASY",
    language: "en",
    options: [],
    left: [],
    right: [],
    passage: null,
    passageOrder: null,
  }) as unknown as BankRow;
const question = (id: string, passageId: string | null = null): Selection => ({
  itemId: id,
  revisionId: id + "-r1",
  offeringId: "o",
  format: "SINGLE",
  difficulty: "EASY",
  passageId,
  excerpt: "Question " + id,
  marks: null,
  generationId: null,
  content: content("Text of " + id),
});
const section = (title: string, ...questions: Selection[]): Section => ({ ...newSection(1), title, questions });
const saved = (more: Partial<Saved> = {}): Saved => ({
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
  sections: [section("Part A", question("a"), question("b")), section("Part B", question("c"))],
  version: { state: "ACTIVE", edition: 1, offerings: [{ id: "o", label: "Physics" }], syllabus: { name: "S", academicYear: "2026-27", programme: { board: null, level: null } } },
  ...more,
});
const row = (more: Partial<PaperRow> = {}): PaperRow => ({
  id: "old-1",
  edit: 2,
  title: "Weekly test 3",
  category: "NEET",
  subjects: [],
  updatedAt: "2026-12-10T09:00:00Z",
  method: "MANUAL",
  template: null,
  changes: [],
  setCount: 1,
  presented: 30,
  total: 3000,
  status: "FINAL",
  examDate: null,
  finalizedAt: "2026-12-10T20:00:00Z",
  archivedAt: null,
  ...more,
});
const usageOf = (id: string, excluded = true) => ({
  itemId: id,
  revisionId: id + "-r1",
  uses: 2,
  lastUsedAt: "2026-12-10T20:00:00Z",
  excluded,
  papers: [{ id: "old-1", title: "Weekly test 3", status: "FINAL", usedAt: "2026-12-10T20:00:00Z" }],
});
const DAYS_30: Reuse = { policy: "DAYS_30", paperIds: [] };
const active = { state: "active", current: null, accessEndDate: "2099-01-01", accessEndsAt: "2099-01-01T00:00:00Z", next: null, last: null };
const page = <T,>(...items: T[]) => ({ items, total: items.length, limit: 20, offset: 0 });
const refuse = (status: number, code: string, message = "Refused.") => () => {
  throw new IdentityError(status, message, code);
};

let paper: Saved;
/** Questions the institution used, whatever the choice. */
let used: string[];
let problem: string | null;
/** First day of the running academic year; null while nobody has entered its dates. */
let yearStartsOn: string | null;
let bank: (query: URLSearchParams) => unknown;
let library: (query: URLSearchParams) => unknown;
/** Answers to other changes, by the end of their path. */
let answers: Record<string, (body: never) => unknown>;
const sent = (end: string, how = "POST") => identity.api.mock.calls.filter(([path, method]) => method === how && String(path).endsWith(end)).map(([, , body]) => body);
beforeEach(() => {
  router.push.mockClear();
  setNavigation({ path: "/institution/papers/p-1/edit" });
  paper = saved();
  used = [];
  problem = null;
  yearStartsOn = "2026-04-01";
  bank = () => ({ ...page(), counts: { difficulty: {}, format: {} }, excluded: 0, unprintable: 0 });
  library = () => page(row());
  answers = {
    "/usage": ({ questions, reuse }: UsageRequest) => ({
      since: reuse.policy === "DAYS_30" ? "2026-11-25" : null,
      problem,
      items: problem ? [] : used.filter((id) => questions.includes(id + "-r1")).map((id) => usageOf(id)),
    }),
  };
  identity.api.mockReset().mockImplementation(async (path: string, method = "GET", body?: never) => {
    if (method !== "GET") {
      const [, answer] = Object.entries(answers).find(([end]) => path.endsWith(end)) ?? [];
      if (!answer) throw new Error("Unexpected change: " + path);
      return answer(body as never);
    }
    const query = new URLSearchParams(path.split("?")[1]);
    if (path === "institution/papers/p-1") return paper;
    if (path.startsWith("institution/papers?")) return library(query);
    if (path.startsWith("institution/question-bank/questions?")) return bank(query);
    if (path === "institution/categories") return { items: [{ id: "c", name: "NEET", slug: "neet" }] };
    if (path === "institution/categories/c")
      return {
        category: { id: "c", name: "NEET", slug: "neet" },
        syllabi: [{ versionId: "v", name: "S", academicYear: "2026-27", edition: 1, board: null, level: null, yearStartsOn, subjects: [{ id: "o", label: "Physics", chapterCount: 1 }] }],
      };
    if (path === "institution/question-bank/outline/v") return { versionId: "v", subjects: [] };
    if (path === "institution/account") return { institution: { name: "Example School" }, subscription: active, licensedCategories: [] };
    return { ...page(), exams: [], years: [], subjects: [] };
  });
});
const press = async (name: string | RegExp, scope: { getByRole: typeof screen.getByRole } = screen) => userEvent.click(scope.getByRole("button", { name }));
const edit = async () => {
  render(<PaperPage id="p-1" mode="edit" />);
  await screen.findByRole("button", { name: "Save Draft" });
};
const step = (name: RegExp) => press(name, within(screen.getByRole("navigation", { name: "Steps" })));
const save = async () => {
  answers["/p-1"] = () => ({ id: "p-1", edit: 5, issues: [], changes: [] });
  await press("Save Draft");
  await waitFor(() => expect(sent("/p-1", "PUT")).toHaveLength(1));
  return sent("/p-1", "PUT")[0] as { setCount: number; reuse: Reuse; sections: { questions: { revisionId: string }[] }[] };
};
const placed = (body: { sections: { questions: { revisionId: string }[] }[] }) => body.sections.map((s) => s.questions.map((q) => q.revisionId));

describe("Sets of one paper", () => {
  it("counts the different orders by section, moving a shared passage as one", () => {
    const sets = (...sections: Section[]) => possibleSets(sections);
    expect(sets(section("A", question("a")), section("B", question("b")))).toBe(1);
    expect(sets(section("A", question("a", "p"), question("b", "p"), question("c", "p")))).toBe(1);
    expect(sets(section("A", question("a", "p"), question("b", "p"), question("c")))).toBe(2);
    expect(sets(section("A", question("a"), question("b")), section("B", question("c"), question("d")))).toBe(4);
    expect(sets(section("A", ...Array.from({ length: 300 }, (_, i) => question("q" + i))))).toBe(4);
  });

  it("puts each question where the numbering says, within its own section", () => {
    const [first, second] = inSet(saved(), { label: "B", order: [2, 1, 3] }).sections;
    expect(first.questions.map((q) => q.itemId)).toEqual(["b", "a"]);
    expect(second.questions.map((q) => q.itemId)).toEqual(["c"]);
  });

  it("explains a number of sets the questions cannot make", () => {
    expect(summary(saved({ setCount: 2 })).issues).toEqual([]);
    expect(summary(saved({ setCount: 3 })).issues).toEqual([
      "This paper can have at most 2 different sets, not 3. Choose 2 sets or fewer, or add questions.",
    ]);
    expect(summary(saved({ setCount: 2, sections: [section("Part A", question("a"))] })).issues).toEqual([
      "This paper can have only one set: no section has two questions or passages that could change places. Choose one set, or add questions.",
    ]);
  });

  it("starts with one set and saves the number chosen", async () => {
    await edit();
    await step(/Examination details/);
    const field = screen.getByLabelText("Number of sets");
    expect(field).toHaveValue("1");
    await userEvent.selectOptions(field, "4");
    expect(screen.getByText("These questions can make only 2 different sets.")).toBeVisible();
    await userEvent.selectOptions(field, "2");
    expect(screen.getByText(/^Sets A and B have the same questions/)).toBeVisible();
    expect((await save()).setCount).toBe(2);
  });

  const TWO = { setCount: 2, sets: [{ label: "A", order: [1, 2, 3] }, { label: "B", order: [2, 1, 3] }] };
  const texts = () => screen.getAllByText(/^Text of /).map((e) => e.textContent);
  it("previews every set, and shuffles only when asked", async () => {
    paper = saved(TWO);
    render(<PaperPage id="p-1" mode="preview" />);
    expect(await screen.findByRole("radio", { name: "Set A" })).toBeChecked();
    expect(texts()).toEqual(["Text of a", "Text of b", "Text of c"]);
    await userEvent.click(screen.getByRole("radio", { name: "Set B" }));
    expect(texts()).toEqual(["Text of b", "Text of a", "Text of c"]);
    expect(within(screen.getByRole("article")).getByText("Set B")).toBeVisible();
    const numbers = within(screen.getByRole("table", { hidden: true })).getAllByRole("row", { hidden: true });
    expect(numbers.map((r) => r.textContent)).toEqual(["Set ASet B", "12", "21", "33"]);
    expect(sent("/shuffle")).toHaveLength(0);

    answers["/shuffle"] = () => {
      paper = saved({ ...TWO, edit: 5, sets: [TWO.sets[0], { label: "B", order: [1, 2, 3] }] });
      return { id: "p-1", edit: 5 };
    };
    await press("Shuffle again");
    expect(sent("/shuffle")).toEqual([{ expectedEdit: 4 }]);
    await waitFor(() => expect(texts()).toEqual(["Text of a", "Text of b", "Text of c"]));
    expect(screen.getByRole("radio", { name: "Set B" })).toBeChecked();
    await press("Finalize paper");
    expect(screen.getByRole("dialog")).toHaveTextContent("Sets A and B keep the orders shown on this page.");
  });

  it("does not shuffle a paper that changed meanwhile", async () => {
    paper = saved(TWO);
    answers["/shuffle"] = refuse(409, "edit_conflict");
    render(<PaperPage id="p-1" mode="preview" />);
    await userEvent.click(await screen.findByRole("button", { name: "Shuffle again" }));
    expect(await screen.findByText("Not shuffled: the paper has changed")).toBeVisible();
    await press("Show the latest version");
    expect(screen.queryByText(/Not shuffled/)).toBeNull();
  });

  it("shows the sets of a finalized paper without a way to change them", async () => {
    paper = saved({ ...TWO, status: "FINAL", finalizedAt: "2026-12-24T09:00:00Z", reuse: DAYS_30 });
    render(<PaperPage id="p-1" mode="preview" />);
    await userEvent.click(await screen.findByRole("radio", { name: "Set B" }));
    expect(texts()).toEqual(["Text of b", "Text of a", "Text of c"]);
    expect(screen.queryByRole("button", { name: "Shuffle again" })).toBeNull();
    expect(screen.getByText("Left out questions used in the last 30 days.")).toBeVisible();
    expect(sent("/usage")).toHaveLength(0);
  });

  it("offers no sets, and names none, for a paper that has one", async () => {
    render(<PaperPage id="p-1" mode="preview" />);
    expect(await screen.findByRole("article")).toBeVisible();
    expect(screen.queryByRole("radiogroup", { name: "Set shown" })).toBeNull();
    expect(screen.queryByText("Set A")).toBeNull();
  });
});

describe("Questions of earlier papers", () => {
  it("sends the choice with every draw and says how many it left out", () => {
    expect(drawScope(saved(), [0])).not.toHaveProperty("reuse");
    expect(drawScope(saved({ reuse: DAYS_30 }), [0]).reuse).toEqual(DAYS_30);
    const short = { reason: "SUPPLY" as const, places: [{ section: 0, rule: 0, difficulty: null, count: 5 }], requested: 5, available: 0, inPassages: 0, blocked: 0, inPaper: 0, usedBefore: 7, unprintable: 0 };
    expect(shortageText(short, saved()).text).toBe("Rule 1 needs 5 questions and none can be used. 7 more questions match, but were used before and are left out.");
  });

  it("numbers conflicts through the whole paper", () => {
    const usage = { since: null, problem: null, items: [usageOf("b"), usageOf("c"), usageOf("a", false)] };
    expect(conflictsIn(saved().sections, usage).map((c) => [c.section, c.number])).toEqual([
      [0, 2],
      [1, 3],
    ]);
  });

  it("allows every question by default, and then asks nothing", async () => {
    await edit();
    await step(/Examination details/);
    expect(screen.getByLabelText("Questions used in your earlier papers")).toHaveValue("ALL");
    expect((await save()).reuse).toEqual({ policy: "ALL", paperIds: [] });
    expect(sent("/usage")).toHaveLength(0);
  });

  it("offers the academic year only once its dates are entered, and says why", async () => {
    yearStartsOn = null;
    await edit();
    await step(/Examination details/);
    const field = screen.getByLabelText("Questions used in your earlier papers");
    const year = () => within(field).getByRole("option", { name: "Leave out questions used in this academic year" });
    await waitFor(() => expect(year()).toBeDisabled());
    expect(field).toHaveAccessibleDescription(/The academic year cannot be chosen yet: Photon Educare has not entered its dates/);
    for (const option of within(field).getAllByRole("option")) if (option !== year()) expect(option).toBeEnabled();
  });

  it("offers the academic year when its dates are entered", async () => {
    await edit();
    await step(/Examination details/);
    const field = screen.getByLabelText("Questions used in your earlier papers");
    await userEvent.selectOptions(field, "YEAR");
    expect(field).toHaveValue("YEAR");
    expect(screen.queryByText(/cannot be chosen yet/)).toBeNull();
  });

  it("lists questions a new choice rules out, and changes nothing until somebody decides", async () => {
    used = ["b", "c"];
    await edit();
    await step(/Examination details/);
    await userEvent.selectOptions(screen.getByLabelText("Questions used in your earlier papers"), "DAYS_30");
    expect(await screen.findByText("2 questions of this paper were used in the last 30 days")).toBeVisible();
    expect(screen.getByText("Counts papers finalized since 25 Nov 2026.")).toBeVisible();
    // The India day, although it was still the day before in UTC.
    expect(screen.getAllByText(/Used in 2 papers, last on 11 Dec 2026: Weekly test 3/)).toHaveLength(2);
    const body = await save();
    expect(placed(body)).toEqual([["a-r1", "b-r1"], ["c-r1"]]);
    expect(body.reuse).toEqual(DAYS_30);
  });

  it("replaces every used question it can, and names the one it cannot", async () => {
    used = ["b", "c"];
    paper = saved({ reuse: DAYS_30 });
    answers["/draws"] = ({ replace }: DrawRequest) =>
      replace!.section === 0
        ? { id: "g", state: "SELECTED", repeated: 0, sections: [{ section: 0, questions: [{ ...question("new"), generationId: "g" }] }], shortages: [] }
        : { id: "g", state: "INFEASIBLE", repeated: 0, sections: [], shortages: [] };
    await edit();
    await userEvent.click(await screen.findByRole("button", { name: "Replace all 2 at random" }));
    expect(
      await screen.findByText("1 question replaced at random. No unused question like question 3 is available. Choose a replacement yourself, or remove it."),
    ).toBeVisible();
    const [first, second] = sent("/draws") as DrawRequest[];
    expect(first).toMatchObject({ reuse: DAYS_30, replace: { section: 0, questions: [{ revisionId: "b-r1" }] } });
    // The second draw knows what the first one chose.
    expect(second.sections[0].questions).toEqual(["a-r1", "new-r1"]);
    expect(await screen.findByText("1 question of this paper was used in the last 30 days")).toBeVisible();
    expect(placed(await save())).toEqual([["a-r1", "new-r1"], ["c-r1"]]);
  });

  it("keeps what was replaced when a later request fails", async () => {
    used = ["b", "c"];
    paper = saved({ reuse: DAYS_30 });
    let n = 0;
    answers["/draws"] = () => {
      if (n++) throw new IdentityError(429, "Too many requests.", "rate_limited");
      return { id: "g", state: "SELECTED", repeated: 0, sections: [{ section: 0, questions: [question("new")] }], shortages: [] };
    };
    await edit();
    await userEvent.click(await screen.findByRole("button", { name: "Replace all 2 at random" }));
    expect(await screen.findByText("1 question replaced at random. Too many requests.")).toBeVisible();
    expect(placed(await save())).toEqual([["a-r1", "new-r1"], ["c-r1"]]);
  });

  it("removes used questions only after confirming", async () => {
    used = ["b", "c"];
    paper = saved({ reuse: DAYS_30 });
    await edit();
    await userEvent.click(await screen.findByRole("button", { name: "Remove used question 2" }));
    await press("Cancel", within(screen.getByRole("dialog")));
    await press("Remove all 2");
    await press("Remove questions", within(screen.getByRole("dialog", { name: "Remove 2 used questions?" })));
    expect(await screen.findByText("2 questions removed.")).toBeVisible();
    expect(placed(await save())).toEqual([["a-r1"], []]);
  });

  it("leaves used questions out of the bank, says how many, and shows them marked when asked", async () => {
    paper = saved({ reuse: DAYS_30 });
    const bankRow = (id: string, excluded: boolean) => ({
      ...content("Text of " + id),
      id,
      revisionId: id + "-r1",
      excerpt: id,
      pyq: [],
      placement: { category: { id: "c", name: "NEET" }, subject: { id: "o", name: "Physics" }, chapter: null, topic: null },
      usage: usageOf(id, excluded),
      printable: true,
    });
    bank = (query) => ({
      ...page(...[bankRow("older", false), ...(query.get("showUsed") ? [bankRow("recent", true)] : [])]),
      counts: { difficulty: {}, format: {} },
      excluded: 1,
      unprintable: 0,
    });
    await edit();
    expect(await screen.findByText("1 matching question is left out: used in the last 30 days.")).toBeVisible();
    // Used, but too long ago to matter for this paper.
    expect(await screen.findByRole("checkbox", { name: /older/ })).toBeEnabled();
    expect(screen.queryByRole("checkbox", { name: /recent/ })).toBeNull();
    await press("Show them");
    const box = await screen.findByRole("checkbox", { name: /recent/ });
    expect(box).toBeDisabled();
    expect(box).toHaveAccessibleDescription("Left out of this paper");
    expect(screen.queryByRole("button", { name: "Go to that section" })).toBeNull();
    const asked = identity.api.mock.calls.map(([path]) => String(path)).filter((p) => p.includes("question-bank/questions?"));
    expect(asked.every((p) => p.includes("reusePolicy=DAYS_30"))).toBe(true);
  });

  it("needs the previous papers to be named, and finds archived ones too", async () => {
    const asked: string[] = [];
    library = (query) => {
      asked.push(query.toString());
      return page(row(), row({ id: "old-2", title: "Term test", status: "ARCHIVED", archivedAt: "2026-12-12T00:00:00Z" }));
    };
    await edit();
    await step(/Examination details/);
    await userEvent.selectOptions(screen.getByLabelText("Questions used in your earlier papers"), "PAPERS");
    await press("Save Draft");
    expect(await screen.findByText("Not saved yet: Choose the previous papers whose questions to leave out.")).toBeVisible();
    await userEvent.click(await screen.findByRole("checkbox", { name: /Term test/ }));
    expect(screen.getByText("1 paper chosen")).toBeVisible();
    expect(asked[0]).toContain("status=USED");
    expect(asked[0]).toContain("categoryId=c");
    expect((await save()).reuse).toEqual({ policy: "PAPERS", paperIds: ["old-2"] });
  });

  it("says why a choice cannot be applied instead of ignoring it", async () => {
    problem = "The dates of the current academic year are not entered for this syllabus.";
    paper = saved({ reuse: { policy: "YEAR", paperIds: [] } });
    render(<PaperPage id="p-1" mode="preview" />);
    expect(await screen.findByText(problem)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Finalize paper" })).toBeNull();
  });

  it("does not offer to finalize a paper with used questions", async () => {
    used = ["c"];
    paper = saved({ reuse: DAYS_30 });
    render(<PaperPage id="p-1" mode="preview" />);
    expect(await screen.findByText(/^Question 3 was used in the last 30 days\./)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Finalize paper" })).toBeNull();
  });

  it("says that a copy holds questions its own choice leaves out", async () => {
    library = () => page(row({ setCount: 3 }));
    answers["/duplicate"] = () => ({ id: "p-2", edit: 1, unavailable: 0, templateDropped: false, usedBefore: 30 });
    render(<PaperPage mode="library" />);
    expect(await screen.findByText("30 questions · 30 marks · 3 sets")).toBeVisible();
    await press("Duplicate");
    expect(await screen.findByRole("dialog", { name: "Draft copy created" })).toHaveTextContent("30 questions were used in papers that this one leaves out.");
    expect(router.push).not.toHaveBeenCalled();
  });
});
