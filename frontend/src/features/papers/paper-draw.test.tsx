import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IdentityError } from "@/lib/identity-client";
import { institutionPortal } from "@/lib/institution-client";
import { questionBank } from "@/lib/question-bank-client";
import { PaperEditor } from "./paper-editor";
import { AS_DRAFT } from "@/test/paper";
import {
  api,
  drawApi,
  drawScope,
  fitRules,
  newDraft,
  newRule,
  newSection,
  sameDraft,
  shortageText,
  summary,
  withCount,
  withReplaced,
  type DrawOutcome,
  type DrawRequest,
  type Rule,
  type Saved,
  type Section,
  type Selection,
  type Shortage,
} from "./paper-model";

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ replace: vi.fn() }),
}));

const question = (id: string, generationId: string | null = null, more: Partial<Selection> = {}): Selection => ({
  itemId: id,
  revisionId: id + "-r1",
  offeringId: "physics",
  format: "SINGLE",
  difficulty: "EASY",
  passageId: null,
  excerpt: "Question " + id,
  marks: null,
  generationId,
  ...more,
});
const rule = (patch: Partial<Rule> = {}): Rule => ({ ...newRule(), count: 2, ...patch });
const section = (title: string, questions: Selection[], rules: Rule[] | null = null): Section => ({ ...newSection(1), title, questions, rules });
const paper = (...sections: Section[]): Saved => ({
  ...newDraft(),
  ...AS_DRAFT,
  title: "Physics test",
  categoryId: "category",
  versionId: "version",
  sections,
  id: "paper",
  edit: 1,
  changes: [],
  institutionName: "Example School",
  passages: {},
  version: {
    state: "ACTIVE",
    edition: 1,
    offerings: [{ id: "physics", label: "Physics" }],
    syllabus: { name: "NEET syllabus", academicYear: "2026-27", programme: { board: null, level: null } },
  },
});
const outcome = (sections: Record<number, Selection[]>, repeated = 0): DrawOutcome => ({
  id: "draw",
  state: "SELECTED",
  repeated,
  sections: Object.entries(sections).map(([i, questions]) => ({ section: Number(i), questions })),
  shortages: [],
});
const shortage = (patch: Partial<Shortage> = {}): Shortage => ({
  reason: "SUPPLY",
  places: [{ section: 0, rule: 0, difficulty: null, count: 5 }],
  requested: 5,
  available: 3,
  inPassages: 0,
  blocked: 0,
  inPaper: 0,
  usedBefore: 0,
  unprintable: 0,
  ...patch,
});

const draws = vi.fn<(key: string, request: DrawRequest) => Promise<DrawOutcome>>();
const counts = vi.fn<(request: DrawRequest) => ReturnType<typeof drawApi.availability>>();
beforeEach(() => {
  vi.restoreAllMocks();
  draws.mockReset();
  counts.mockReset().mockImplementation(async (request) => ({
    items: request.sections.flatMap((s, i) =>
      (s.rules ?? []).map((_, r) => ({ section: i, rule: r, placed: 0, available: 40, inPassages: 0, usedBefore: 0, unprintable: 0, difficulty: { EASY: 20, MEDIUM: 15, HARD: 5 }, language: { en: 40 } })),
    ),
  }));
  vi.spyOn(drawApi, "draw").mockImplementation(draws);
  vi.spyOn(drawApi, "availability").mockImplementation(counts);
  vi.spyOn(institutionPortal, "overview").mockResolvedValue({ subscription: { state: "active", accessEndsAt: null } } as never);
  vi.spyOn(institutionPortal, "category").mockResolvedValue({
    category: { id: "category", name: "NEET" },
    syllabi: [{ versionId: "version", name: "NEET syllabus", subjects: [{ id: "physics", label: "Physics", chapterCount: 2 }] }],
  } as never);
  vi.spyOn(questionBank, "facets").mockResolvedValue({ exams: ["NEET"], years: [2023] });
  vi.spyOn(questionBank, "outline").mockResolvedValue({
    subjects: [
      {
        id: "physics",
        name: "Physics",
        chapters: [
          { id: "motion", code: "1", name: "Motion", topics: [{ id: "speed", code: "1.1", name: "Speed" }] },
          { id: "heat", code: "2", name: "Heat", topics: [] },
        ],
      },
    ],
  } as never);
  vi.spyOn(questionBank, "list").mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0, counts: { difficulty: {}, format: {} }, unprintable: 0 });
});

const open = (saved: Saved) => render(<PaperEditor saved={saved} categories={[]} institutionName="Example School" />);
const press = (name: string | RegExp) => userEvent.click(screen.getByRole("button", { name }));
const confirm = async (name: string) => userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name }));
const selected = (n: number) => screen.findByRole("heading", { name: `Selected questions (${n})` });
const sent = (n = 0) => draws.mock.calls[n][1];

describe("Drawing questions at random", () => {
  it("builds a rule, shows what matches and draws beside the questions picked by hand", async () => {
    draws.mockResolvedValue(outcome({ 0: [question("a", "draw"), question("b", "draw")] }));
    open(paper(section("Section A", [question("mine")]), section("Section B", [question("theirs")])));
    await userEvent.click(screen.getByRole("radio", { name: "Draw at random" }));
    await press("Add a rule");
    await userEvent.clear(screen.getByLabelText("Number of questions"));
    await userEvent.type(screen.getByLabelText("Number of questions"), "2");
    await userEvent.selectOptions(screen.getByLabelText("Subject"), "physics");
    await userEvent.click(await screen.findByLabelText("1 · Motion"));
    await press(/^Topics, format/);
    await userEvent.click(screen.getByLabelText("1.1 · Speed"));
    await userEvent.click(screen.getByLabelText("Textbook"));
    expect(await screen.findByText("40 questions match")).toBeVisible();
    expect(screen.getByText(/The 1 question you picked stays/)).toBeVisible();
    await press("Draw 2 questions");
    await selected(3);
    expect(sent()).toEqual({
      categoryId: "category",
      versionId: "version",
      subjects: [],
      sections: [
        {
          offeringId: null,
          format: null,
          questions: ["mine-r1"],
          rules: [rule({ offeringId: "physics", chapterIds: ["motion"], topicIds: ["speed"], sources: ["TEXTBOOK"] })],
        },
        { offeringId: null, format: null, questions: ["theirs-r1"], rules: null },
      ],
      avoid: [],
    });
    expect(screen.getAllByText(/drawn at random/)).toHaveLength(2);
    expect(screen.getByRole("status")).toHaveTextContent("2 questions drawn.");
  });

  it("splits a rule by difficulty, keeping its total equal to the numbers", async () => {
    draws.mockResolvedValue(outcome({ 0: [question("a", "draw")] }));
    open(paper(section("Section A", [], [rule({ count: 10 })])));
    await press("Edit rule 1");
    await userEvent.click(screen.getByRole("radio", { name: "By difficulty" }));
    await userEvent.clear(screen.getByLabelText("Hard"));
    await userEvent.type(screen.getByLabelText("Hard"), "8");
    // Only five hard questions match.
    expect(await screen.findByText(/40 questions match, too few for this rule/)).toBeVisible();
    await press("Draw 15 questions");
    await selected(1);
    expect(sent().sections[0].rules![0]).toMatchObject({ count: 15, difficulty: { EASY: 3, MEDIUM: 4, HARD: 8 } });
  });

  it("draws again only after confirmation, replacing drawn questions and avoiding them", async () => {
    draws.mockResolvedValue(outcome({ 0: [question("c", "new"), question("b", "new")] }, 1));
    open(paper(section("Section A", [question("mine", null, { marks: 300 }), question("a", "draw"), question("b", "draw")], [rule()])));
    await press("Draw 2 questions again");
    await confirm("Cancel");
    expect(draws).not.toHaveBeenCalled();
    await press("Draw 2 questions again");
    await confirm("Draw again");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1 question came back because too few others match."));
    expect(sent().sections[0].questions).toEqual(["mine-r1"]);
    expect(sent().avoid).toEqual(["a", "b"]);
    expect(screen.getByText("Question c")).toBeVisible();
    expect(screen.getByText("Question mine")).toBeVisible();
    expect(screen.queryByText("Question a")).toBeNull();
  });

  it("draws every section that has rules in one request", async () => {
    draws.mockResolvedValue(outcome({ 0: [question("a", "draw")], 2: [question("b", "draw")] }));
    open(paper(section("A", [], [rule()]), section("B", [question("mine")]), section("C", [], [rule({ count: 1 })])));
    await press("Draw all 2 sections with rules");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("2 questions drawn for 2 sections."));
    expect(sent().sections.map((s) => s.rules?.length ?? 0)).toEqual([1, 0, 1]);
    expect(screen.getByText(/^3 questions · 3 to answer/)).toBeVisible();
  });

  it("remembers the subject of chapters chosen under the section's own subject", async () => {
    draws.mockResolvedValue(outcome({ 0: [question("a", "draw")] }));
    open(paper({ ...section("Section A", [], [rule()]), offeringId: "physics" }));
    await press("Edit rule 1");
    await userEvent.click(await screen.findByLabelText("2 · Heat"));
    await press("Section settings");
    await userEvent.selectOptions(screen.getByLabelText("Section subject"), "");
    expect(screen.getByLabelText("2 · Heat")).toBeChecked();
    await press("Draw 2 questions");
    await selected(1);
    expect(sent().sections[0]).toMatchObject({ offeringId: null, rules: [{ offeringId: "physics", chapterIds: ["heat"] }] });
  });

  it("shows the way of adding questions that the section in view uses, also after it moves", async () => {
    open(paper(section("A", [], [rule()]), section("B", [question("mine")]), section("C", [], [rule()])));
    const random = () => screen.getByRole("radio", { name: "Draw at random" });
    expect(random()).toBeChecked();
    await press("Section settings");
    await press("Section down");
    expect(random()).toBeChecked();
    await press("Section up");
    await press("Remove section");
    await confirm("Remove section");
    expect(screen.getByRole("radio", { name: "Choose yourself" })).toBeChecked();
  });

  it("explains a shortage, changes nothing, and offers the number that exists", async () => {
    draws.mockResolvedValueOnce({ ...outcome({}), state: "INFEASIBLE", shortages: [shortage({ inPaper: 1 })] });
    open(paper(section("Section A", [question("mine")], [rule({ count: 5 })])));
    await press("Draw 5 questions");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Rule 1 needs 5 questions and 3 match. 1 matching question is already in this paper.");
    await selected(1);
    await userEvent.click(within(alert).getByRole("button", { name: "Ask for 3 in rule 1 instead" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Draw 3 questions" })).toBeVisible();
  });

  it("replaces one question in place, with its marks, and a passage whole", async () => {
    const shared = { passageId: "p", generationId: "draw" };
    draws
      .mockResolvedValueOnce(outcome({ 0: [question("z", "new")] }))
      .mockResolvedValueOnce(outcome({ 0: [question("y1", "new2"), question("y2", "new2")] }));
    vi.spyOn(api, "save").mockResolvedValue({ id: "paper", edit: 2, issues: [], changes: [] });
    open(paper(section("Section A", [question("a"), question("b", "draw", { marks: 300 }), question("p1", "draw", shared), question("p2", "draw", shared)])));
    await press("Options for question 2");
    await press("Replace question 2 at random");
    expect(await screen.findByText("Question z")).toBeVisible();
    expect(sent().replace).toEqual({ section: 0, questions: [{ revisionId: "b-r1", generationId: "draw" }] });
    expect(sent().sections[0].questions).toHaveLength(4);
    await press("Options for question 4");
    await press("Replace questions 3 to 4 at random");
    expect(await screen.findByText("Question y2")).toBeVisible();
    expect(sent(1).replace!.questions.map((q) => q.revisionId)).toEqual(["p1-r1", "p2-r1"]);
    await press("Save Draft");
    await waitFor(() => expect(api.save).toHaveBeenCalled());
    expect(vi.mocked(api.save).mock.calls[0][2].sections[0].questions.map((q) => [q.itemId, q.marks, q.generationId])).toEqual([
      ["a", null, null],
      ["z", 300, "new"],
      ["y1", null, "new2"],
      ["y2", null, "new2"],
    ]);
  });

  it("asks again with the same key after no answer, and with a new one after a change", async () => {
    draws
      .mockRejectedValueOnce(new IdentityError(0, "offline"))
      .mockRejectedValueOnce(new IdentityError(0, "offline"))
      .mockResolvedValueOnce(outcome({ 0: [question("a", "draw")] }));
    open(paper(section("Section A", [], [rule()])));
    await press("Draw 2 questions");
    expect(await screen.findByRole("alert")).toHaveTextContent("The server did not answer.");
    await press("Try again");
    await waitFor(() => expect(draws).toHaveBeenCalledTimes(2));
    expect(draws.mock.calls[1][0]).toBe(draws.mock.calls[0][0]);
    await screen.findByRole("alert");
    await press("Edit rule 1");
    await userEvent.type(screen.getByLabelText("Number of questions"), "0");
    await press("Draw 20 questions");
    await selected(1);
    expect(draws.mock.calls[2][0]).not.toBe(draws.mock.calls[0][0]);
  });

  it("cannot be started twice, and hides the paper when access ends during a draw", async () => {
    let fail: (error: Error) => void = () => undefined;
    draws.mockImplementation(() => new Promise((_, reject) => (fail = reject)));
    open(paper(section("Section A", [question("mine")], [rule()])));
    const button = screen.getByRole("button", { name: "Draw 2 questions" });
    await userEvent.click(button);
    expect(screen.getByRole("status")).toHaveTextContent("Drawing questions…");
    expect(button).toBeDisabled();
    await userEvent.click(button);
    expect(draws).toHaveBeenCalledTimes(1);
    act(() => fail(new IdentityError(403, "Subscription inactive.", "subscription_inactive")));
    await waitFor(() => expect(screen.queryByText("Question mine")).toBeNull());
  });

  it("says how many questions cannot be printed, beside each count and in a shortage", async () => {
    counts.mockResolvedValue({
      items: [{ section: 0, rule: 0, placed: 0, available: 3, inPassages: 0, usedBefore: 0, unprintable: 4, difficulty: { EASY: 3, MEDIUM: 0, HARD: 0 }, language: { en: 3 } }],
    });
    open(paper(section("Section A", [question("mine")], [rule({ count: 5 })])));
    expect(await screen.findByText("4 more are left out: in another language, or with a symbol that cannot be printed. Papers are printed in English only.")).toBeVisible();
    expect(screen.getByText(/3 questions match, too few for this rule/)).toBeVisible();
    const one = { sections: [{ title: "Section A" }] };
    expect(shortageText(shortage({ unprintable: 4 }), one).text).toBe(
      "Rule 1 needs 5 questions and 3 match. 4 more questions match, but have text in another language or a symbol that cannot be printed. Papers are printed in English only.",
    );
    expect(shortageText(shortage({ available: 0, unprintable: 1 }), one).text).toMatch(/none can be used\. 1 more question matches, but has text in another language/);
  });

  it("offers no draw from a retired edition, and warns when languages would mix", async () => {
    counts.mockResolvedValue({
      items: [{ section: 0, rule: 0, placed: 0, available: 9, inPassages: 0, usedBefore: 0, unprintable: 0, difficulty: { EASY: 9, MEDIUM: 0, HARD: 0 }, language: { en: 5, kn: 4 } }],
    });
    const active = open(paper(section("Section A", [question("mine")], [rule()])));
    expect(await screen.findByText(/In English \(5\) and Kannada \(4\)/)).toBeVisible();
    active.unmount();
    const saved = paper(section("Section A", [question("mine")], [rule()]));
    open({ ...saved, version: { ...saved.version, state: "RETIRED" } });
    expect(screen.queryByRole("button", { name: /^Draw/ })).toBeNull();
    await press("Options for question 1");
    expect(screen.queryByRole("button", { name: "Replace question 1 at random" })).toBeNull();
  });
});

describe("Selection rules in the paper model", () => {
  const draft = (...sections: Section[]) => ({ ...newDraft(), title: "Paper", sections });

  it("recognises its own saved rules however the server orders their fields", () => {
    const own = rule({ chapterIds: ["b", "a"], difficulty: { EASY: 1, MEDIUM: 0, HARD: 1 } });
    const returned = Object.fromEntries(Object.entries({ ...own, chapterIds: ["a", "b"], difficulty: { HARD: 1, EASY: 1, MEDIUM: 0 } }).reverse()) as Rule;
    expect(sameDraft(draft(section("A", [], [own])), draft(section("A", [], [returned])))).toBe(true);
    expect(sameDraft(draft(section("A", [], [])), draft(section("A", [], null)))).toBe(true);
    expect(sameDraft(draft(section("A", [], [own])), draft(section("A", [], [rule()])))).toBe(false);
    expect(sameDraft(draft(section("A", [question("a")])), draft(section("A", [question("a", "draw")])))).toBe(false);
  });

  it("blocks saving a rule without a number and leads to it", () => {
    const { problems } = summary(draft(section("A", [question("a")], [rule(), rule({ count: 0 })])));
    expect(problems).toMatchObject([{ text: "Enter how many questions rule 2 of A draws.", section: 0, rule: 1, blocking: true }]);
  });

  it("drops choices the section's new subject or format rules out", () => {
    const rules = [rule({ offeringId: "physics", chapterIds: ["motion"], topicIds: ["speed"], formats: ["SINGLE"] })];
    expect(fitRules(rules, { offeringId: "biology", format: "MULTIPLE" })).toEqual([rule()]);
    expect(fitRules(rules, { offeringId: "physics", format: null })).toEqual(rules);
  });

  it("sends the whole paper, giving up only the drawn questions of the sections drawn", () => {
    const d = draft(section("A", [question("a"), question("b", "x")], [rule()]), section("B", [question("c", "x")], [rule()]));
    const questions = (targets: number[]) => drawScope(d, targets).sections.map((s) => s.questions);
    expect(questions([0])).toEqual([["a-r1"], ["c-r1"]]);
    expect(questions([0, 1])).toEqual([["a-r1"], []]);
    expect(questions([])).toEqual([["a-r1", "b-r1"], ["c-r1"]]);
  });

  it("puts replacements where the old questions were", () => {
    const list = [question("a"), question("b", "x", { marks: 200 }), question("c")];
    expect(withReplaced(list, [list[1]], [question("n", "y")]).map((q) => [q.itemId, q.marks])).toEqual([["a", null], ["n", 200], ["c", null]]);
  });

  it("names what was short in words a teacher can act on", () => {
    const d = draft(section("A", [], [rule(), rule()]), section("B", [], [rule()]));
    const places = [
      { section: 0, rule: 1, difficulty: "HARD" as const, count: 4 },
      { section: 1, rule: 0, difficulty: null, count: 4 },
    ];
    expect(shortageText(shortage({ reason: "SHARED", places, requested: 8, available: 6 }), d)).toEqual({
      text: "Rule 2 of A (hard) and rule 1 of B together need 8 questions, but only 6 different ones match them.",
      fix: null,
    });
    expect(shortageText(shortage({ available: 0, blocked: 2 }), d)).toEqual({
      text: "Rule 1 needs 5 questions and none can be used. 2 more questions match, but their passages cannot be used whole here: other questions in the passage do not match, or it is longer than the number asked for.",
      fix: null,
    });
    // One of several sections asked for at once is named, though it alone is short.
    expect(shortageText(shortage(), d, { asked: 2 }).text).toMatch(/^Rule 1 of /);
    expect(shortageText(shortage(), d).text).toMatch(/^Rule 1 needs /);
    expect(shortageText(shortage({ requested: 1, available: 0 }), d, { replacing: true }).text).toMatch(/^No other question like this one/);
    expect(withCount([rule({ count: 6, difficulty: { EASY: 1, MEDIUM: 1, HARD: 4 } })], 0, "HARD", 2)[0]).toMatchObject({
      count: 4,
      difficulty: { EASY: 1, MEDIUM: 1, HARD: 2 },
    });
  });
});
