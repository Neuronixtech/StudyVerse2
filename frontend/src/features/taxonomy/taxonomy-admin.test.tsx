import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { Network } from "lucide-react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Principal } from "@/lib/identity-client";
import { canSee } from "@/features/admin/admin-shell";
import type { Admin } from "@/lib/types";
import { TaxonomyAdmin, canManageTaxonomy } from "./taxonomy-admin";
import { TaxonomyPathSelector, type TaxonomyPlacement } from "./taxonomy-path-selector";

/*
 * Phase 4 academic taxonomy UI. Titles use the "TAXONOMY" prefix. The API is stubbed at
 * fetch, so the real taxonomy client builds every request and parses every problem.
 */

const identity = vi.hoisted(() => ({ principal: null as Partial<Principal> | null }));
vi.mock("@/lib/identity-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/identity-client")>()),
  integratedIdentity: true,
  useIdentity: () => ({ status: "authenticated", principal: identity.principal }),
  refreshIdentity: () => Promise.resolve(),
}));

const OWNER: Partial<Principal> = { id: "owner-1", administrative: true, roles: ["OWNER"], permissions: [] };
const STAFF = (permissions: string[]): Partial<Principal> => ({
  id: "staff-1",
  administrative: true,
  roles: ["STAFF"],
  permissions,
});

const stamp = { edit: 0, createdAt: "2026-12-15T00:00:00Z", updatedAt: "2026-12-15T00:00:00Z" };
const ref = (id: string, name: string) => ({ id, name, isActive: true });
const page = <T,>(items: T[], total = items.length, offset = 0) => ({ items, total, limit: 20, offset });
const CATEGORY = { id: "cat-1", name: "JEE Main", slug: "jee-main", description: null, isActive: true, ...stamp };
const PROGRAMME = { id: "prog-1", isActive: true, category: ref("cat-1", "JEE Main"), board: null, level: null, ...stamp };
const DRAFT = { id: "ver-1", edition: 1, state: "DRAFT", edit: 0, activatedAt: null, retiredAt: null, createdAt: stamp.createdAt };
const SYLLABUS = { id: "syl-1", name: "JEE Main 2026-27", academicYear: "2026-27", startsOn: null, endsOn: null, isActive: true, programme: PROGRAMME, versions: [DRAFT], ...stamp };
const OFFERING = { id: "off-1", syllabusVersionId: "ver-1", label: "Physics", position: 0, subject: ref("sub-1", "Physics"), chapterCount: 1, ...stamp };
const VERSION = { ...DRAFT, syllabusId: "syl-1", syllabus: SYLLABUS, labels: null, offerings: [OFFERING] };
const TOPIC = { id: "top-1", code: "T1", name: "Motion in a line", position: 0, chapterId: "ch-1", ...stamp };
const NO_IMPACT = { courses: 0, tests: 0, products: 0, programmes: 0, syllabusEditions: 0 };
const OUTLINE = { ...OFFERING, chapters: [{ id: "ch-1", code: "CH-1", name: "Kinematics", position: 0, offeringId: "off-1", topicCount: 1, topics: [TOPIC], ...stamp }] };

type Call = { url: string; method: string; body: unknown };
type Handler = (url: URL, body: unknown) => Response | undefined;
let calls: Call[];
let handlers: Record<string, Handler>;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const problem = (status: number, detail: string, code?: string) =>
  json({ type: "about:blank", title: "Error", status, detail, ...(code ? { code } : {}) }, status);
/** Routes by method and path; the query string is available to the handler. */
const on = (key: string, handler: Handler | Response | (() => Response)) => {
  handlers[key] = typeof handler === "function" ? (handler as Handler) : () => handler.clone();
};
const sent = (method: string, path: string) =>
  calls.filter((c) => c.method === method && new URL(c.url, "http://x").pathname === "/api/v1/" + path);

beforeEach(() => {
  identity.principal = OWNER;
  calls = [];
  handlers = {};
  on("GET admin/taxonomy/syllabi", json(page([SYLLABUS])));
  on("GET admin/taxonomy/categories", json(page([CATEGORY])));
  on("GET admin/taxonomy/boards", json(page([])));
  on("GET admin/taxonomy/levels", json(page([])));
  on("GET admin/taxonomy/subjects", json(page([{ id: "sub-2", name: "Chemistry", slug: "chemistry", isActive: true, ...stamp }])));
  on("GET admin/taxonomy/programmes", json(page([PROGRAMME])));
  on("GET admin/taxonomy/syllabi/syl-1", json(SYLLABUS));
  on("GET admin/taxonomy/versions/ver-1", json(VERSION));
  on("GET admin/taxonomy/offerings/off-1/outline", json(OUTLINE));
  vi.stubGlobal(
    "fetch",
    vi.fn((input: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      const body: unknown = init.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url: input, method, body });
      const url = new URL(input, "http://x");
      const handler = handlers[`${method} ${url.pathname.replace("/api/v1/", "")}`];
      return Promise.resolve(handler?.(url, body) ?? problem(404, "Not found"));
    }),
  );
});

describe("TAXONOMY access", () => {
  it("TAXONOMY offers management to the Owner and to Staff with taxonomy.manage only", () => {
    expect(canManageTaxonomy(OWNER as Principal)).toBe(true);
    expect(canManageTaxonomy(STAFF(["taxonomy.manage"]) as Principal)).toBe(true);
    expect(canManageTaxonomy(STAFF(["question.read"]) as Principal)).toBe(false);
    expect(canManageTaxonomy({ ...OWNER, administrative: false } as Principal)).toBe(false);
    expect(canManageTaxonomy(null)).toBe(false);
  });

  it("TAXONOMY shows the nav entry as restricted unless the grant is held", () => {
    const item = { href: "/admin/taxonomy", label: "Academic taxonomy", icon: Network, grant: "taxonomy.manage" };
    const admin = (role: "owner" | "staff", grants: string[]): Admin => ({
      id: "a",
      name: "A",
      email: "a@example.test",
      role,
      permissions: [],
      status: "active",
      invitedAt: 0,
      bookPermissions: [],
      grants,
    });
    expect(canSee(admin("owner", []), item)).toBe(true);
    expect(canSee(admin("staff", ["taxonomy.manage"]), item)).toBe(true);
    expect(canSee(admin("staff", ["question.read"]), item)).toBe(false);
  });

  it("TAXONOMY tells Staff without the permission and makes no API request", () => {
    identity.principal = STAFF(["courses"]);
    render(<TaxonomyAdmin />);
    expect(screen.getByText("You don't have access to academic taxonomy")).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it("TAXONOMY stops offering actions when the server refuses because access was revoked", async () => {
    identity.principal = STAFF(["taxonomy.manage"]);
    on("POST admin/taxonomy/boards", problem(403, "Forbidden"));
    const user = userEvent.setup();
    render(<TaxonomyAdmin />);
    await user.click(screen.getByRole("tab", { name: "Catalogue" }));
    await user.selectOptions(screen.getByLabelText("Catalogue"), "boards");
    const form = screen.getByRole("form", { name: "Add board" });
    await user.type(within(form).getByLabelText(/Name/), "Central Board");
    await user.type(within(form).getByLabelText(/Code/), "cbse");
    await user.click(within(form).getByRole("button", { name: "Add board" }));
    expect(await screen.findByText("Your access changed")).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Add board" })).not.toBeInTheDocument();
  });
});

describe("TAXONOMY syllabi", () => {
  it("TAXONOMY loads syllabi, then shows an empty state when nothing matches", async () => {
    on("GET admin/taxonomy/syllabi", (url) =>
      json(page(url.searchParams.get("q") === "zzz" ? [] : [SYLLABUS])),
    );
    const user = userEvent.setup();
    render(<TaxonomyAdmin />);
    expect(screen.getByRole("status", { name: "Loading syllabi" })).toBeInTheDocument();
    expect(await screen.findByText("JEE Main 2026-27")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Search syllabi by name or year"), "zzz");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText("No syllabi found")).toBeInTheDocument();
  });

  it("TAXONOMY reports a load failure and retries", async () => {
    let fail = true;
    on("GET admin/taxonomy/syllabi", () => (fail ? problem(503, "The service is busy.", "database_busy") : json(page([SYLLABUS]))));
    const user = userEvent.setup();
    render(<TaxonomyAdmin />);
    expect(await screen.findByText("Syllabi could not be loaded")).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("JEE Main 2026-27")).toBeInTheDocument();
  });

  it("TAXONOMY offers programmes only after a category is chosen, and only that category's", async () => {
    const user = userEvent.setup();
    render(<TaxonomyAdmin />);
    const form = screen.getByRole("form", { name: "Create syllabus" });
    const programme = within(form).getByLabelText(/Programme/);
    expect(programme).toBeDisabled();
    await user.type(within(form).getByLabelText(/Exam category/), "JEE");
    await user.click(await within(form).findByRole("button", { name: "JEE Main" }));
    await waitFor(() => expect(programme).toBeEnabled());
    const request = sent("GET", "admin/taxonomy/programmes").at(-1);
    expect(new URL(request?.url ?? "", "http://x").searchParams.get("categoryId")).toBe("cat-1");
    expect(within(programme).getByRole("option", { name: "JEE Main · Any board · All levels" })).toBeInTheDocument();
  });

  it("lets staff find a category by keyboard and clears its programme when the name changes", async () => {
    identity.principal = STAFF(["taxonomy.manage"]);
    const user = userEvent.setup();
    render(<TaxonomyAdmin />);
    const form = within(screen.getByRole("form", { name: "Create syllabus" }));
    const category = form.getByLabelText(/Exam category/);
    await user.type(category, "JEE");
    await form.findByRole("button", { name: "JEE Main" });
    expect(form.queryByRole("button", { name: /Add “/ })).not.toBeInTheDocument();
    await user.tab();
    await user.keyboard("{Enter}");
    expect(category).toHaveValue("JEE Main");
    await user.selectOptions(form.getByLabelText(/Programme/), "prog-1");
    await user.clear(category);
    expect(form.getByLabelText(/Programme/)).toBeDisabled();
    expect(form.getByLabelText(/Programme/)).toHaveValue("");
  });

  it("creates a syllabus from an empty catalogue and retains the draft after a category conflict", async () => {
    on("GET admin/taxonomy/categories", json(page([])));
    on("GET admin/taxonomy/programmes", () => json(page(sent("POST", "admin/taxonomy/programmes").length ? [PROGRAMME] : [])));
    on("POST admin/taxonomy/categories", problem(409, "This slug already exists.", "duplicate"));
    on("POST admin/taxonomy/programmes", json(PROGRAMME, 201));
    on("POST admin/taxonomy/syllabi", json(SYLLABUS, 201));
    const user = userEvent.setup();
    render(<TaxonomyAdmin />);
    const form = within(screen.getByRole("form", { name: "Create syllabus" }));
    await user.type(form.getByLabelText(/Academic year/), "2026-27");
    await user.type(form.getByLabelText(/^Name/), "Entrance syllabus");
    await user.type(form.getByLabelText(/Exam category/), "JEE Main");
    await user.click(await form.findByRole("button", { name: "Add “JEE Main”" }));
    expect(await form.findByText("This slug already exists.")).toBeInTheDocument();
    on("POST admin/taxonomy/categories", json(CATEGORY, 201));
    await user.click(await form.findByRole("button", { name: "Add “JEE Main”" }));
    expect(sent("POST", "admin/taxonomy/categories").at(-1)?.body).toEqual({ name: "JEE Main", slug: "jee-main" });
    await user.click(await form.findByRole("button", { name: "Add programme" }));
    expect(sent("POST", "admin/taxonomy/programmes")[0]?.body).toEqual({ categoryId: "cat-1" });
    await waitFor(() => expect(form.getByLabelText(/Programme/)).toHaveValue("prog-1"));
    await user.click(form.getByRole("button", { name: "Create syllabus" }));
    expect(sent("POST", "admin/taxonomy/syllabi")[0]?.body).toEqual({
      programmeId: "prog-1", academicYear: "2026-27", name: "Entrance syllabus",
    });
    expect(await screen.findByRole("heading", { name: "Edition 1 Draft" })).toBeInTheDocument();
  });

  it("TAXONOMY validates a new syllabus before sending, then opens it once the server confirms", async () => {
    on("POST admin/taxonomy/syllabi", json(SYLLABUS, 201));
    const user = userEvent.setup();
    render(<TaxonomyAdmin />);
    const form = screen.getByRole("form", { name: "Create syllabus" });
    await user.click(within(form).getByRole("button", { name: "Create syllabus" }));
    expect(within(form).getByText("Choose a programme.")).toBeInTheDocument();
    expect(sent("POST", "admin/taxonomy/syllabi")).toHaveLength(0);

    await user.type(within(form).getByLabelText(/Exam category/), "JEE");
    await user.click(await within(form).findByRole("button", { name: "JEE Main" }));
    await waitFor(() => expect(within(form).getByLabelText(/Programme/)).toBeEnabled());
    await user.selectOptions(within(form).getByLabelText(/Programme/), "prog-1");
    await user.type(within(form).getByLabelText(/Academic year/), "2026-27");
    await user.type(within(form).getByLabelText(/^Name/), "JEE Main 2026-27");
    await user.click(within(form).getByRole("button", { name: "Create syllabus" }));
    expect(sent("POST", "admin/taxonomy/syllabi")[0]?.body).toEqual({
      programmeId: "prog-1",
      academicYear: "2026-27",
      name: "JEE Main 2026-27",
    });
    expect(await screen.findByRole("heading", { name: "Edition 1 Draft" })).toBeInTheDocument();
  });

  it("TAXONOMY enters the dates of the academic year, both or neither, without renaming the syllabus", async () => {
    let syllabus: object = SYLLABUS;
    on("GET admin/taxonomy/syllabi/syl-1", () => json(syllabus));
    on("PATCH admin/taxonomy/syllabi/syl-1", (_, body) => {
      syllabus = { ...SYLLABUS, ...(body as object), edit: 1 };
      return json(syllabus);
    });
    const user = userEvent.setup();
    render(<TaxonomyAdmin />);
    await user.click(await screen.findByText("JEE Main 2026-27"));
    // Nothing is taken from the name of the year.
    expect(await screen.findByText(/^The dates of the academic year are not entered/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Enter dates" }));
    const form = within(screen.getByRole("form", { name: "Academic year dates" }));
    await user.type(form.getByLabelText("Year starts on"), "2026-06-01");
    await user.click(form.getByRole("button", { name: "Save dates" }));
    expect(form.getByText("Enter both days, or neither.")).toBeInTheDocument();
    await user.type(form.getByLabelText("Year ends on"), "2026-05-31");
    await user.click(form.getByRole("button", { name: "Save dates" }));
    expect(form.getByText("The year must end after it starts.")).toBeInTheDocument();
    expect(sent("PATCH", "admin/taxonomy/syllabi/syl-1")).toHaveLength(0);
    await user.clear(form.getByLabelText("Year ends on"));
    await user.type(form.getByLabelText("Year ends on"), "2027-05-31");
    await user.click(form.getByRole("button", { name: "Save dates" }));
    expect(sent("PATCH", "admin/taxonomy/syllabi/syl-1")[0]?.body).toEqual({ name: "JEE Main 2026-27", startsOn: "2026-06-01", endsOn: "2027-05-31", expectedEdit: 0 });
    expect(await screen.findByText("Academic year: 1 Jun 2026 to 31 May 2027")).toBeInTheDocument();
  });

  it("TAXONOMY edits a draft edition's chapters and keeps the form when the server rejects a duplicate", async () => {
    on("POST admin/taxonomy/offerings/off-1/chapters", problem(409, "A chapter with this code already exists.", "duplicate"));
    const user = userEvent.setup();
    render(<TaxonomyAdmin />);
    await user.click(await screen.findByText("JEE Main 2026-27"));
    expect(await screen.findByText("Kinematics")).toBeInTheDocument();
    expect(screen.getByText("Motion in a line")).toBeInTheDocument();
    const add = screen.getByRole("form", { name: "Add chapter" });
    await user.type(within(add).getByLabelText("New chapter code"), "ch-1");
    await user.type(within(add).getByLabelText("New chapter name"), "Again");
    await user.click(within(add).getByRole("button", { name: "Add chapter" }));
    expect(sent("POST", "admin/taxonomy/offerings/off-1/chapters")[0]?.body).toEqual({ code: "CH-1", name: "Again" });
    expect(await screen.findByText("A chapter with this code already exists.")).toBeInTheDocument();
    expect(within(add).getByLabelText("New chapter name")).toHaveValue("Again");
  });

  it("lets the Owner create a missing subject in place, and tells Staff whom to ask", async () => {
    on("GET admin/taxonomy/subjects", json(page([])));
    const { unmount } = render(<TaxonomyAdmin />);
    const user = userEvent.setup();
    const openEdition = async () => {
      await user.click(await screen.findByRole("button", { name: new RegExp(SYLLABUS.name) }));
      return screen.findByRole("form", { name: "Add subject to edition" });
    };
    let form = await openEdition();
    expect(await within(form).findByText(/No subjects exist yet\. Create the first one below\./)).toBeInTheDocument();
    on("POST admin/taxonomy/subjects", json({ id: "sub-9", name: "Earth Science", slug: "earth-science", isActive: true, ...stamp }, 201));
    on("POST admin/taxonomy/versions/ver-1/offerings", json({ ...OFFERING, id: "off-9", label: "Earth Science", subject: ref("sub-9", "Earth Science") }, 201));
    await user.click(within(form).getByRole("button", { name: "Create a new subject" }));
    await user.type(within(form).getByLabelText(/New subject name/), "Earth Science");
    await user.click(within(form).getByRole("button", { name: "Create and add" }));
    await waitFor(() => expect(sent("POST", "admin/taxonomy/versions/ver-1/offerings")).toHaveLength(1));
    expect(sent("POST", "admin/taxonomy/subjects")[0].body).toEqual({ name: "Earth Science", slug: "earth-science" });
    expect(sent("POST", "admin/taxonomy/versions/ver-1/offerings")[0].body).toEqual({ subjectId: "sub-9" });
    unmount();

    identity.principal = STAFF(["taxonomy.manage"]);
    render(<TaxonomyAdmin />);
    form = await openEdition();
    expect(await within(form).findByText(/Ask the Owner to add the subject/)).toBeInTheDocument();
    expect(within(form).queryByRole("button", { name: "Create a new subject" })).toBeNull();
  });

  it("TAXONOMY reorders chapters by sending the complete sibling list", async () => {
    const second = { ...OUTLINE.chapters[0], id: "ch-2", code: "CH-2", name: "Laws of motion", position: 1, topics: [] };
    on("GET admin/taxonomy/offerings/off-1/outline", json({ ...OUTLINE, chapters: [...OUTLINE.chapters, second] }));
    on("PUT admin/taxonomy/offerings/off-1/chapters/order", json([]));
    const user = userEvent.setup();
    render(<TaxonomyAdmin />);
    await user.click(await screen.findByText("JEE Main 2026-27"));
    await user.click(await screen.findByRole("button", { name: "Move Laws of motion up" }));
    await waitFor(() =>
      expect(sent("PUT", "admin/taxonomy/offerings/off-1/chapters/order")[0]?.body).toEqual({ ids: ["ch-2", "ch-1"] }),
    );
  });

  it("TAXONOMY asks before activating and reports activation requirements from the server", async () => {
    on("POST admin/taxonomy/versions/ver-1/activate", problem(409, "Add at least one chapter to: Physics.", "activation_requirements"));
    const user = userEvent.setup();
    render(<TaxonomyAdmin />);
    await user.click(await screen.findByText("JEE Main 2026-27"));
    await user.click(await screen.findByRole("button", { name: "Activate" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/sealed/)).toBeInTheDocument();
    expect(sent("POST", "admin/taxonomy/versions/ver-1/activate")).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Activate" }));
    expect(sent("POST", "admin/taxonomy/versions/ver-1/activate")[0]?.body).toEqual({ expectedEdit: 0 });
    expect(await screen.findByText("Add at least one chapter to: Physics.")).toBeInTheDocument();
  });

  it("TAXONOMY shows active editions read-only", async () => {
    const active = { ...DRAFT, state: "ACTIVE", activatedAt: stamp.createdAt };
    on("GET admin/taxonomy/syllabi/syl-1", json({ ...SYLLABUS, versions: [active] }));
    on("GET admin/taxonomy/versions/ver-1", json({ ...VERSION, ...active }));
    const user = userEvent.setup();
    render(<TaxonomyAdmin />);
    await user.click(await screen.findByText("JEE Main 2026-27"));
    expect(await screen.findByText(/This edition is active and sealed/)).toBeInTheDocument();
    expect(await screen.findByText("Kinematics")).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Add chapter" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Activate" })).not.toBeInTheDocument();
  });
});

describe("TAXONOMY catalogue", () => {
  it("TAXONOMY adds a board with an upper-case code and refreshes the list after the server confirms", async () => {
    let created = false;
    const board = { id: "b-1", code: "CBSE", name: "Central Board", isActive: true, ...stamp };
    on("GET admin/taxonomy/boards", () => json(page(created ? [board] : [])));
    on("POST admin/taxonomy/boards", () => {
      created = true;
      return json(board, 201);
    });
    const user = userEvent.setup();
    render(<TaxonomyAdmin />);
    await user.click(screen.getByRole("tab", { name: "Catalogue" }));
    await user.selectOptions(screen.getByLabelText("Catalogue"), "boards");
    expect(await screen.findByText("No boards yet")).toBeInTheDocument();
    const form = screen.getByRole("form", { name: "Add board" });
    await user.type(within(form).getByLabelText(/Name/), "Central Board");
    await user.type(within(form).getByLabelText(/Code/), "cbse");
    await user.click(within(form).getByRole("button", { name: "Add board" }));
    expect(sent("POST", "admin/taxonomy/boards")[0]?.body).toEqual({ name: "Central Board", code: "CBSE" });
    expect(await screen.findByText("Central Board")).toBeInTheDocument();
  });

  it("TAXONOMY derives a category slug and rejects an invalid one before sending", async () => {
    const user = userEvent.setup();
    render(<TaxonomyAdmin />);
    await user.click(screen.getByRole("tab", { name: "Catalogue" }));
    const form = screen.getByRole("form", { name: "Add category" });
    await user.type(within(form).getByLabelText(/Name/), "NEET UG");
    expect(within(form).getByLabelText(/Slug/)).toHaveValue("neet-ug");
    await user.clear(within(form).getByLabelText(/Slug/));
    await user.type(within(form).getByLabelText(/Slug/), "Bad Slug");
    await user.click(within(form).getByRole("button", { name: "Add category" }));
    expect(within(form).getByText(/lower-case letters/)).toBeInTheDocument();
    expect(sent("POST", "admin/taxonomy/categories")).toHaveLength(0);
  });

  it("TAXONOMY archives only after confirmation and offers a reload on an edit conflict", async () => {
    on("GET admin/taxonomy/categories/cat-1/impact", json(NO_IMPACT));
    on("POST admin/taxonomy/categories/cat-1/archive", problem(409, "This record changed since you loaded it.", "edit_conflict"));
    const user = userEvent.setup();
    render(<TaxonomyAdmin />);
    await user.click(screen.getByRole("tab", { name: "Catalogue" }));
    await user.click(await screen.findByRole("button", { name: "Archive" }));
    expect(sent("POST", "admin/taxonomy/categories/cat-1/archive")).toHaveLength(0);
    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByText("No course, test or bookstore product uses it.")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Archive everywhere" }));
    expect(sent("POST", "admin/taxonomy/categories/cat-1/archive")[0]?.body).toEqual({ expectedEdit: 0 });
    expect(await screen.findByText("Changed elsewhere. Nothing was saved.")).toBeInTheDocument();
    const loads = sent("GET", "admin/taxonomy/categories").length;
    await user.click(screen.getByRole("button", { name: "Reload" }));
    await waitFor(() => expect(sent("GET", "admin/taxonomy/categories").length).toBeGreaterThan(loads));
  });
});

describe("TAXONOMY shared catalogue", () => {
  it("TAXONOMY shows shared categories and subjects read-only to Staff with taxonomy.manage", async () => {
    identity.principal = STAFF(["taxonomy.manage"]);
    const user = userEvent.setup();
    render(<TaxonomyAdmin />);
    await user.click(screen.getByRole("tab", { name: "Catalogue" }));
    expect(await screen.findByText("JEE Main")).toBeInTheDocument();
    expect(screen.getByText("Exam categories are shared")).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Add category" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Archive" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Rename" })).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Catalogue"), "subjects");
    expect(await screen.findByText("Subjects are shared")).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Add subject" })).not.toBeInTheDocument();
    // Taxonomy-owned lists stay editable.
    await user.selectOptions(screen.getByLabelText("Catalogue"), "boards");
    expect(await screen.findByRole("form", { name: "Add board" })).toBeInTheDocument();
    expect(calls.every((c) => c.method === "GET" && !c.url.includes("/impact"))).toBe(true);
  });

  it("TAXONOMY makes the Owner acknowledge the cross-module impact before archiving a shared category", async () => {
    on("GET admin/taxonomy/categories/cat-1/impact", json({ ...NO_IMPACT, courses: 2, tests: 1, products: 3 }));
    on("POST admin/taxonomy/categories/cat-1/archive", json({ ...CATEGORY, isActive: false, edit: 1 }));
    const user = userEvent.setup();
    render(<TaxonomyAdmin />);
    await user.click(screen.getByRole("tab", { name: "Catalogue" }));
    await user.click(await screen.findByRole("button", { name: "Archive" }));
    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByText("Affects other modules")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Where it is used")).toHaveTextContent("Courses2Tests1Bookstore products3");
    const confirm = within(dialog).getByRole("button", { name: "Archive everywhere" });
    expect(confirm).toBeDisabled();
    await user.click(within(dialog).getByRole("checkbox", { name: /also hides it/ }));
    const loads = sent("GET", "admin/taxonomy/categories").length;
    await user.click(confirm);
    expect(sent("POST", "admin/taxonomy/categories/cat-1/archive")[0]?.body).toEqual({
      expectedEdit: 0,
      acknowledgeImpact: true,
    });
    // The list is reloaded once the server confirmed the archive.
    await waitFor(() => expect(sent("GET", "admin/taxonomy/categories").length).toBeGreaterThan(loads));
  });
});

describe("TAXONOMY long lists", () => {
  it("TAXONOMY finds categories beyond the first page by server-side search and Show more", async () => {
    const many = Array.from({ length: 120 }, (_, n) => ({ ...CATEGORY, id: `cat-${n}`, name: `Category ${String(n).padStart(3, "0")}` }));
    on("GET admin/taxonomy/categories", (url) => {
      const q = url.searchParams.get("q");
      const offset = Number(url.searchParams.get("offset") ?? 0);
      const limit = Number(url.searchParams.get("limit") ?? 20);
      const found = q ? many.filter((c) => c.name.includes(q)) : many;
      return json({ items: found.slice(offset, offset + limit), total: found.length, limit, offset });
    });
    const user = userEvent.setup();
    render(<TaxonomyAdmin />);
    await user.click(screen.getByRole("tab", { name: "Programmes" }));
    const filter = await screen.findByLabelText("Filter by category");
    // The picker: its select, search, count and "Show more".
    const picker = within(filter.closest<HTMLElement>("[data-remote-picker]") ?? document.body);
    await waitFor(() => expect(within(filter).getAllByRole("option")).toHaveLength(51));
    expect(picker.getByText("50 of 120")).toBeInTheDocument();
    await user.click(picker.getByRole("button", { name: "Show more" }));
    await waitFor(() => expect(within(filter).getAllByRole("option")).toHaveLength(101));
    expect(picker.getByText("100 of 120")).toBeInTheDocument();
    await user.type(picker.getByLabelText("Search filter by category"), "119");
    await waitFor(() => expect(within(filter).getAllByRole("option")).toHaveLength(2));
    await user.selectOptions(filter, "cat-119");
    await waitFor(() =>
      expect(sent("GET", "admin/taxonomy/programmes").some((c) => c.url.includes("categoryId=cat-119"))).toBe(true),
    );
    expect(sent("GET", "admin/taxonomy/categories").some((c) => c.url.includes("q=119"))).toBe(true);
  });
});

describe("TAXONOMY path selector", () => {
  function Harness({ onChange }: { onChange: (v: Partial<TaxonomyPlacement>) => void }) {
    const [value, setValue] = useState<Partial<TaxonomyPlacement>>({});
    return (
      <TaxonomyPathSelector
        value={value}
        onChange={(next) => {
          setValue(next);
          onChange(next);
        }}
      />
    );
  }

  it("TAXONOMY loads each level from its parent and clears deeper choices when a parent changes", async () => {
    on("GET taxonomy/categories", json(page([{ id: "cat-1", name: "JEE Main", slug: "jee-main" }, { id: "cat-2", name: "NEET", slug: "neet" }])));
    on("GET taxonomy/paths", (url) =>
      json(
        page(
          url.searchParams.get("categoryId") === "cat-1"
            ? [{ versionId: "ver-1", edition: 1, syllabusId: "syl-1", syllabus: "JEE Main", academicYear: "2026-27", category: ref("cat-1", "JEE Main"), board: null, level: null }]
            : [],
        ),
      ),
    );
    on("GET taxonomy/versions/ver-1/offerings", json([{ id: "off-1", name: "Physics" }]));
    on("GET taxonomy/offerings/off-1/chapters", json([{ id: "ch-1", code: "CH-1", name: "Kinematics" }]));
    on("GET taxonomy/chapters/ch-1/topics", json([{ id: "top-1", code: "T1", name: "Motion" }]));
    const changes: Partial<TaxonomyPlacement>[] = [];
    const user = userEvent.setup();
    render(<Harness onChange={(v) => changes.push(v)} />);

    expect(screen.getByLabelText("Syllabus")).toBeDisabled();
    await waitFor(() => expect(screen.getByRole("option", { name: "NEET" })).toBeInTheDocument());
    await user.selectOptions(screen.getByLabelText("Exam category"), "cat-1");
    await waitFor(() => expect(screen.getByLabelText("Syllabus")).toBeEnabled());
    await user.selectOptions(screen.getByLabelText("Syllabus"), "ver-1");
    await waitFor(() => expect(screen.getByLabelText("Subject")).toBeEnabled());
    await user.selectOptions(screen.getByLabelText("Subject"), "off-1");
    await waitFor(() => expect(screen.getByLabelText("Chapter")).toBeEnabled());
    await user.selectOptions(screen.getByLabelText("Chapter"), "ch-1");
    await waitFor(() => expect(screen.getByRole("option", { name: "T1 · Motion" })).toBeInTheDocument());
    await user.selectOptions(screen.getByLabelText("Topic"), "top-1");
    expect(changes.at(-1)).toEqual({ categoryId: "cat-1", versionId: "ver-1", offeringId: "off-1", chapterId: "ch-1", topicId: "top-1" });

    await user.selectOptions(screen.getByLabelText("Exam category"), "cat-2");
    expect(changes.at(-1)).toEqual({ categoryId: "cat-2" });
    expect(screen.getByLabelText("Subject")).toBeDisabled();
    // Only the read-only selector API is used: no management routes.
    expect(calls.every((c) => c.url.startsWith("/api/v1/taxonomy/"))).toBe(true);
  });
});
