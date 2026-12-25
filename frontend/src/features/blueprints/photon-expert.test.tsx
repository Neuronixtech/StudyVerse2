import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PaperPage } from "@/features/papers/paper-page";
import { newRule, type DrawRequest, type Selection } from "@/features/papers/paper-model";
import { IdentityError, type Principal } from "@/lib/identity-client";
import { AS_DRAFT } from "@/test/paper";
import { router, setNavigation } from "@/test/mocks/next-navigation";
import { TemplateGallery, TemplatePreview } from "./photon-expert";
import { draftFrom, type TemplateDetail } from "./blueprint-model";

/* Photon Expert for institutions: which templates are shown, and papers started from one. */

type Identity = { status: string; principal: Principal | null };
type Handler = (body: never) => unknown;
const identity = vi.hoisted(() => ({ api: vi.fn(), value: { status: "visitor", principal: null } as Identity }));
vi.mock("next/navigation", () => import("@/test/mocks/next-navigation"));
vi.mock("@/lib/identity-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/identity-client")>()),
  integratedIdentity: true,
  identityApi: identity.api,
  refreshIdentity: vi.fn(async () => undefined),
  useIdentity: () => identity.value,
}));

// Illustrative numbers, not any examination's real pattern.
const rule = (count: number) => ({ ...newRule(), count });
const template: TemplateDetail = {
  versionId: "t-1",
  name: "Sample pattern",
  number: 2,
  description: "For practice.",
  category: { id: "c", name: "Category one" },
  edition: { versionId: "v", edition: 1, state: "ACTIVE", name: "Syllabus", academicYear: "2026-27", board: null, level: null },
  subjects: ["physics"],
  minutes: 90,
  presented: 5,
  toAnswer: 4,
  total: 1600,
  maximum: 1600,
  instructions: "Read each question.",
  publishedAt: "2026-12-23T09:00:00Z",
  labels: { physics: "Physics", motion: "Motion" },
  yearStartsOn: "2026-04-01",
  sections: [
    { title: "Part A", instructions: "", offeringId: "physics", format: "SINGLE", marks: 400, negative: 100, answerCount: null, rules: [{ ...rule(3), chapterIds: ["motion"] }] },
    { title: "Part B", instructions: "", offeringId: null, format: null, marks: 400, negative: 0, answerCount: 1, rules: [rule(2)] },
  ],
};
const row = { ...template, subjects: ["Physics"], sections: 2 };
const question = (id: string, generationId: string | null = null): Selection => ({
  itemId: id,
  revisionId: id + "-r1",
  offeringId: "physics",
  format: "SINGLE",
  difficulty: "EASY",
  passageId: null,
  excerpt: "Question " + id,
  marks: null,
  generationId,
});
const copy = draftFrom(template);
const paper = {
  ...copy,
  ...AS_DRAFT,
  id: "p-1",
  edit: 1,
  title: "My paper",
  changes: [] as string[],
  institutionName: "Example School",
  passages: {},
  sections: [{ ...copy.sections[0], questions: [question("mine")] }, copy.sections[1]],
  version: { state: "ACTIVE", edition: 1, offerings: [{ id: "physics", label: "Physics" }], syllabus: { name: "Syllabus", academicYear: "2026-27", programme: { board: null, level: null } } },
};
const active = { state: "active", current: null, accessEndDate: "2099-01-01", accessEndsAt: "2099-01-01T00:00:00Z", next: null, last: null };
const refuse = (status: number, code?: string) => () => {
  throw new IdentityError(status, "Refused.", code);
};

let routes: Record<string, Handler>;
const calls = (path: string) => identity.api.mock.calls.filter(([p, method]) => p === path && method && method !== "GET").map(([, , body]) => body);
beforeEach(() => {
  router.replace.mockClear();
  setNavigation({ path: "/institution/photon-expert" });
  identity.value = { status: "authenticated", principal: { id: "a", roles: ["INSTITUTION"], administrative: false, permissions: [] } as unknown as Principal };
  routes = {
    "institution/blueprints?offset=0": () => ({ items: [row], total: 1, limit: 20, offset: 0 }),
    "institution/blueprints/t-1": () => template,
    "institution/blueprints/t-1/availability": () => ({ state: "SELECTED", shortages: [] }),
    "institution/papers/p-1": () => paper,
    "institution/categories": () => ({ items: [{ id: "c", name: "Category one", slug: "one" }] }),
    "institution/categories/c": () => ({
      category: { id: "c", name: "Category one", slug: "one" },
      syllabi: [{ versionId: "v", name: "Syllabus", academicYear: "2026-27", edition: 1, board: null, level: null, subjects: [{ id: "physics", label: "Physics", chapterCount: 1 }] }],
    }),
    "institution/account": () => ({ institution: { name: "Example School" }, subscription: active, licensedCategories: [] }),
    // Hand-picked questions count towards the rules when filling.
    "institution/papers/draws/availability": ((r: DrawRequest) => ({
      items: r.sections.flatMap((s, section) =>
        (s.rules ?? []).map((_, i) => ({ section, rule: i, placed: r.fill ? s.questions.length : 0, available: 9, inPassages: 0, difficulty: { EASY: 9, MEDIUM: 0, HARD: 0 }, language: { en: 9 } })),
      ),
    })) as Handler,
  };
  identity.api.mockReset().mockImplementation(async (path: string, _method: string, body: never) => {
    const route = routes[path];
    if (!route) return { items: [], total: 0, limit: 20, offset: 0, counts: { difficulty: {}, format: {} }, exams: [], years: [], subjects: [] };
    return route(body);
  });
});
const button = (name: string | RegExp) => screen.getByRole("button", { name });

describe("Photon Expert templates", () => {
  it("lists templates with what they contain and leads to the preview", async () => {
    render(<TemplateGallery />);
    expect(await screen.findByRole("heading", { name: "Sample pattern" })).toBeVisible();
    expect(screen.getByText("5 questions · 4 to answer · 16 marks · 1 hour 30 minutes")).toBeVisible();
    expect(screen.getByRole("link", { name: "Preview Sample pattern" })).toHaveAttribute("href", "/institution/photon-expert/t-1");
    await userEvent.selectOptions(screen.getByLabelText("Exam category"), "c");
    expect(await screen.findByText("No template matches")).toBeVisible();
    expect(identity.api).toHaveBeenCalledWith("institution/blueprints?offset=0&categoryId=c", "GET", undefined);
  });

  it("shows nothing once the subscription has ended", async () => {
    routes["institution/blueprints?offset=0"] = refuse(403, "subscription_inactive");
    render(<TemplateGallery />);
    expect(await screen.findByText("Your subscription is not active")).toBeVisible();
    expect(screen.queryByText("Sample pattern")).toBeNull();
  });

  it("previews every section and says that the questions are available", async () => {
    render(<TemplatePreview versionId="t-1" />);
    expect(await screen.findByRole("heading", { name: "Part B" })).toBeVisible();
    expect(screen.getByText(/Physics · Single.* · 3 questions · 4 marks each · 1 mark deducted for a wrong answer/)).toBeVisible();
    expect(screen.getByText(/Answer any 1 of 2 questions/)).toBeVisible();
    expect(screen.getByText(/Any difficulty · Physics · Motion/)).toBeVisible();
    expect(await screen.findByText("Enough questions for every section")).toBeVisible();
    expect(screen.getByRole("link", { name: "Use this template" })).toHaveAttribute("href", "/institution/papers/new?template=t-1");
  });

  it("checks a choice of used questions against the template and starts the paper with it", async () => {
    routes["institution/papers/usage"] = () => ({ since: null, problem: null, items: [] });
    const preview = render(<TemplatePreview versionId="t-1" />);
    const field = await screen.findByLabelText("Questions used in your earlier papers");
    // Particular papers can only be named in a paper.
    expect(within(field).queryByRole("option", { name: /previous papers/ })).toBeNull();
    await userEvent.selectOptions(field, "USED");
    await waitFor(() => expect(calls("institution/blueprints/t-1/availability")).toEqual([{}, { reuse: { policy: "USED", paperIds: [] } }]));
    expect(screen.getByRole("link", { name: "Use this template" })).toHaveAttribute("href", "/institution/papers/new?template=t-1&used=USED");
    preview.unmount();
    render(<PaperPage mode="new" template="t-1" used="USED" />);
    expect(await screen.findByLabelText("Questions used in your earlier papers")).toHaveValue("USED");
  });

  it("explains why the academic year cannot be chosen while its dates are missing", async () => {
    routes["institution/blueprints/t-1"] = () => ({ ...template, yearStartsOn: null });
    render(<TemplatePreview versionId="t-1" />);
    const field = await screen.findByLabelText("Questions used in your earlier papers");
    expect(within(field).getByRole("option", { name: /in this academic year/ })).toBeDisabled();
    expect(field).toHaveAccessibleDescription(/has not entered its dates for this syllabus/);
  });

  it("ignores a choice in the address that does not exist or names no papers", async () => {
    for (const used of ["PAPERS", "nonsense"]) {
      const { unmount } = render(<PaperPage mode="new" template="t-1" used={used} />);
      expect(await screen.findByLabelText("Questions used in your earlier papers")).toHaveValue("ALL");
      unmount();
    }
  });

  it("names the section and rule that are short", async () => {
    routes["institution/blueprints/t-1/availability"] = () => ({
      state: "INFEASIBLE",
      shortages: [{ reason: "SUPPLY", places: [{ section: 1, rule: 0, difficulty: null, count: 2 }], requested: 2, available: 1, inPassages: 0, blocked: 0, inPaper: 0 }],
    });
    render(<TemplatePreview versionId="t-1" />);
    expect(await screen.findByText("Not enough questions for every section now")).toBeVisible();
    expect(screen.getByText("Rule 1 of Part B needs 2 questions and 1 matches.")).toBeVisible();
  });

  it("treats a withdrawn, unlicensed or unknown template alike", async () => {
    routes["institution/blueprints/t-1"] = refuse(404, "template_unavailable");
    render(<TemplatePreview versionId="t-1" />);
    expect(await screen.findByText("This template is not available")).toBeVisible();
    expect(screen.queryByRole("link", { name: "Use this template" })).toBeNull();
  });
});

describe("Papers from a template", () => {
  it("offers three ways to create a paper", async () => {
    render(<PaperPage mode="new" />);
    expect(await screen.findByRole("button", { name: /Choose questions yourself/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("link", { name: /Start from Photon Expert/ })).toHaveAttribute("href", "/institution/photon-expert");
    await userEvent.click(button(/Draw questions at random/));
    await userEvent.selectOptions(await screen.findByRole("combobox", { name: /Programme and syllabus/ }), "v");
    await userEvent.click(button("Continue to questions"));
    expect(screen.getByRole("radio", { name: "Draw at random" })).toBeChecked();
  });

  it("starts an independent draft with everything the template sets", async () => {
    render(<PaperPage mode="new" template="t-1" />);
    expect(await screen.findByLabelText("Duration (minutes)")).toHaveValue(90);
    expect(screen.queryByText("How do you want to start?")).toBeNull();
    expect(screen.getByRole("combobox", { name: /Licensed category/ })).toBeDisabled();
    expect(screen.getByLabelText("General instructions")).toHaveValue("Read each question.");
    routes["institution/papers"] = () => ({ id: "p-9", edit: 1, issues: [], changes: [] });
    await userEvent.type(screen.getByLabelText("Examination title"), "Mock test");
    await userEvent.click(button("Save Draft"));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/institution/papers/p-9/edit"));
    const [body] = calls("institution/papers");
    expect(body).toMatchObject({ blueprintVersionId: "t-1", title: "Mock test", minutes: 90, categoryId: "c", versionId: "v" });
    // The server calculates it, so an unfinished copy does not claim the template's.
    expect(body).not.toHaveProperty("maximum");
    expect(body.sections).toEqual(template.sections.map((s) => ({ ...s, questions: [], rules: s.rules })));
    expect(body).not.toHaveProperty("template");
  });

  it("returns to the template after signing in", async () => {
    setNavigation({ path: "/institution/papers/new" });
    identity.value = { status: "visitor", principal: null };
    render(<PaperPage mode="new" template="t-1" />);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/login?next=" + encodeURIComponent("/institution/papers/new?template=t-1")));
  });

  it("draws only what is missing, for every unfinished section at once", async () => {
    routes["institution/papers/draws"] = () => ({
      id: "g",
      state: "SELECTED",
      repeated: 0,
      shortages: [],
      sections: [
        { section: 0, questions: [question("a", "g"), question("b", "g")] },
        { section: 1, questions: [question("c", "g"), question("d", "g")] },
      ],
    });
    render(<PaperPage id="p-1" mode="edit" />);
    expect(await screen.findByText(/1 of 3 filled by your own questions; 9 more match/)).toBeVisible();
    expect(screen.getByText(/The 1 question you picked stays, and counts towards these rules/)).toBeVisible();
    expect(button("Draw 2 questions")).toBeEnabled();
    await userEvent.click(button("Draw all 2 unfinished sections"));
    expect(await screen.findByRole("heading", { name: "Selected questions (3)" })).toBeVisible();
    const [request] = calls("institution/papers/draws");
    expect(request).toMatchObject({ fill: true, sections: [{ questions: ["mine-r1"] }, { questions: [] }] });
    expect(screen.getByText(/^5 questions · 4 to answer · 16 marks/)).toBeVisible();
  });

  it("says how far each section is from the template", async () => {
    render(<PaperPage id="p-1" mode="edit" />);
    await userEvent.click(await screen.findByRole("button", { name: /Review and preview/ }));
    expect(screen.getByText("Part A has 1 of 3 questions.")).toBeVisible();
    expect(screen.getByText("Part B has 0 of 2 questions.")).toBeVisible();
    await userEvent.click(button("Fix: Part B has 0 of 2 questions."));
    expect(screen.getByRole("heading", { name: "Draw questions for Part B" })).toBeVisible();
  });

  it("shows what the server found to be customized", async () => {
    routes["institution/papers/p-1"] = (body?: unknown) => (body ? { id: "p-1", edit: 2, issues: [], changes: ["DURATION", "MARKS"] } : paper);
    render(<PaperPage id="p-1" mode="edit" />);
    expect(await screen.findByText(/Your saved paper follows the template/)).toBeVisible();
    await userEvent.click(button(/Examination details/));
    await userEvent.type(screen.getByLabelText("Duration (minutes)"), "5");
    // Not decided on the page: only a save says so.
    expect(screen.queryByText("Customized")).toBeNull();
    await userEvent.click(button("Save Draft"));
    expect(await screen.findByText("Customized")).toBeVisible();
    expect(screen.getByText(/Changed from the template: duration and marks\./)).toBeVisible();
  });

  it("keeps the work when the template is withdrawn before the first save", async () => {
    let attempts = 0;
    routes["institution/papers"] = () => {
      if (!attempts++) return refuse(409, "template_withdrawn")();
      return { id: "p-9", edit: 1, issues: [], changes: [] };
    };
    render(<PaperPage mode="new" template="t-1" />);
    await userEvent.type(await screen.findByLabelText("Examination title"), "Mock test");
    await userEvent.click(button("Save Draft"));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Not saved: the template is no longer offered");
    expect(button("Save Draft")).toBeDisabled();
    await userEvent.click(within(alert).getByRole("button", { name: "Save without the template" }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/institution/papers/p-9/edit"));
    const [, second] = calls("institution/papers");
    expect(second).not.toHaveProperty("blueprintVersionId");
    expect(second).toMatchObject({ title: "Mock test", minutes: 90 });
    expect(second.sections).toHaveLength(2);
  });

  it("copies a paper without a template that is no longer offered", async () => {
    routes["institution/papers/p-1"] = (body?: unknown) => (body ? refuse(409, "edit_conflict")() : { ...paper, template: { ...paper.template, offered: false } });
    routes["institution/papers"] = () => ({ id: "p-2", edit: 1, issues: [], changes: [] });
    render(<PaperPage id="p-1" mode="edit" />);
    expect(await screen.findByText(/no longer offers this version/)).toBeVisible();
    await userEvent.click(button(/Examination details/));
    await userEvent.type(screen.getByLabelText("Examination title"), "!");
    await userEvent.click(button("Save Draft"));
    await userEvent.click(await screen.findByRole("button", { name: "Save my changes as a copy" }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/institution/papers/p-2/edit"));
    expect(calls("institution/papers")[0]).not.toHaveProperty("blueprintVersionId");
  });

  it("marks template papers in the library", async () => {
    const base = { edit: 1, category: "Category one", subjects: [], updatedAt: "2026-12-23T09:00:00Z", presented: 5, total: 1600, status: "DRAFT" };
    routes["institution/papers?offset=0"] = () => ({
      items: [
        { ...base, id: "1", title: "Changed", method: "EXPERT", template: paper.template, changes: ["MARKS"] },
        { ...base, id: "2", title: "Ordinary", method: "RANDOM", template: null, changes: [] },
      ],
      total: 2,
      limit: 20,
      offset: 0,
    });
    render(<PaperPage mode="library" />);
    const [first, second] = await screen.findAllByRole("listitem");
    expect(first).toHaveTextContent("Photon Expert · Sample pattern");
    expect(within(first).getByText("Customized")).toBeVisible();
    expect(second).toHaveTextContent("5 questions drawn at random");
    expect(second).not.toHaveTextContent("Photon Expert");
  });
});
