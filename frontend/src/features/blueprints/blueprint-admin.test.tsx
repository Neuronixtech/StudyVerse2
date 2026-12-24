import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { canSee } from "@/features/admin/admin-shell";
import { newRule } from "@/features/papers/paper-model";
import { IdentityError, type Principal } from "@/lib/identity-client";
import type { Admin } from "@/lib/types";
import { router, setNavigation } from "@/test/mocks/next-navigation";
import { BlueprintList } from "./blueprint-admin";
import { blueprintAbilities, type VersionDetail } from "./blueprint-model";
import { BlueprintPage } from "./blueprint-page";

/* The console: drafts are edited and checked, published versions are only read. */

type Identity = { status: string; principal: Principal | null };
const identity = vi.hoisted(() => ({ api: vi.fn(), value: { status: "visitor", principal: null } as Identity }));
vi.mock("next/navigation", () => import("@/test/mocks/next-navigation"));
vi.mock("@/lib/identity-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/identity-client")>()),
  integratedIdentity: true,
  identityApi: identity.api,
  refreshIdentity: vi.fn(async () => undefined),
  useIdentity: () => identity.value,
}));
const principal = (role: "OWNER" | "STAFF", ...permissions: string[]) => ({ id: role, roles: [role], administrative: true, permissions }) as unknown as Principal;
const signIn = (...args: Parameters<typeof principal>) => (identity.value = { status: "authenticated", principal: principal(...args) });

const person = { id: "u", displayName: "Example Author" };
const edition = { versionId: "e", edition: 1, state: "ACTIVE", name: "Syllabus", academicYear: "2026-27", board: null, level: null };
const version = (patch: Partial<VersionDetail> = {}): VersionDetail => ({
  id: "d",
  number: 2,
  state: "DRAFT",
  edit: 4,
  edition,
  createdBy: person,
  editedBy: person,
  publishedBy: null,
  retiredBy: null,
  createdAt: "2026-12-23T09:00:00Z",
  updatedAt: "2026-12-23T09:00:00Z",
  publishedAt: null,
  retiredAt: null,
  retireReason: null,
  blueprint: { id: "b", name: "Sample pattern" },
  category: { id: "c", name: "Category one", isActive: true },
  description: "",
  source: "Checked by the academic team",
  subjects: [],
  instructions: "",
  minutes: 60,
  maximum: 800,
  presented: 2,
  toAnswer: 2,
  total: 800,
  digest: null,
  labels: {},
  issues: [],
  offered: false,
  unresolved: [],
  sections: [{ title: "Part A", instructions: "", offeringId: null, format: null, marks: 400, negative: 0, answerCount: null, rules: [{ ...newRule(), count: 2 }] }],
  ...patch,
});
const published = version({ id: "p", number: 1, state: "PUBLISHED", publishedBy: person, publishedAt: "2026-12-22T09:00:00Z", offered: true });
const blueprint = (versions = [version(), published], patch = {}) => ({
  id: "b",
  name: "Sample pattern",
  isActive: true,
  category: { id: "c", name: "Category one", isActive: true },
  updatedAt: "2026-12-23T09:00:00Z",
  createdAt: "2026-12-22T09:00:00Z",
  createdBy: person,
  edit: 7,
  versions,
  ...patch,
});

let routes: Record<string, (body: never) => unknown>;
const sent = (key: string) => identity.api.mock.calls.filter(([path, method = "GET"]) => `${method} ${path}` === key).map(([, , body]) => body);
beforeEach(() => {
  router.push.mockClear();
  router.replace.mockClear();
  setNavigation({ path: "/admin/blueprints/b" });
  signIn("OWNER");
  routes = {
    "GET admin/blueprints/b": () => blueprint(),
    "GET admin/blueprints/b/history": () => ({ items: [{ action: "blueprint.publish", actor: person, number: 1, reason: null, createdAt: "2026-12-22T09:00:00Z" }] }),
    "GET admin/blueprints/versions/d": () => version(),
    "GET admin/blueprints/versions/p": () => published,
    "GET admin/blueprints/editions/e/outline": () => ({ versionId: "e", subjects: [{ id: "physics", name: "Physics", chapters: [{ id: "motion", code: "1", name: "Motion", topics: [] }] }] }),
    "GET admin/blueprints/facets?categoryId=c": () => ({ exams: [], years: [] }),
  };
  identity.api.mockReset().mockImplementation(async (path: string, method = "GET", body: never) => {
    const route = routes[`${method} ${path}`];
    if (!route) throw new IdentityError(404, `No route for ${method} ${path}`);
    return route(body);
  });
});
const open = async () => {
  render(<BlueprintPage blueprintId="b" />);
  await screen.findByRole("heading", { name: /^Version \d/ });
};
const press = (name: string | RegExp) => userEvent.click(screen.getByRole("button", { name }));
const confirm = async (name: string) => userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name }));

describe("Blueprint permissions in the console", () => {
  it("separates editing from publishing", () => {
    expect(blueprintAbilities(principal("OWNER"))).toEqual({ read: true, write: true, publish: true, check: true });
    expect(blueprintAbilities(principal("STAFF", "blueprint.manage"))).toEqual({ read: true, write: true, publish: false, check: false });
    expect(blueprintAbilities(principal("STAFF", "expert.manage"))).toMatchObject({ read: true, write: false, publish: false });
    expect(blueprintAbilities(principal("STAFF", "expert.manage", "paper.read"))).toMatchObject({ write: false, publish: true });
    expect(blueprintAbilities(principal("STAFF", "question.read")).read).toBe(false);
    expect(blueprintAbilities(null).read).toBe(false);
  });

  it("shows the entry to holders of either permission", () => {
    const item = { href: "/admin/blueprints", label: "", icon: () => null, grant: ["blueprint.manage", "expert.manage"] } as unknown as Parameters<typeof canSee>[1];
    const staff = (...grants: string[]) => ({ role: "staff", grants }) as unknown as Admin;
    expect(canSee(staff("blueprint.manage"), item)).toBe(true);
    expect(canSee(staff("expert.manage"), item)).toBe(true);
    expect(canSee(staff("question.read"), item)).toBe(false);
  });

  it("refuses staff without either permission before asking for anything", () => {
    signIn("STAFF", "question.read");
    render(<BlueprintList />);
    expect(screen.getByText("You don't have access to exam blueprints")).toBeVisible();
    expect(identity.api).not.toHaveBeenCalled();
  });

  it("lets a publisher read and publish a draft without editing it", async () => {
    signIn("STAFF", "expert.manage", "paper.read");
    await open();
    expect(screen.getByText("Checked by the academic team", { selector: "p" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Discard draft" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Rename" })).toBeNull();
    expect(screen.getByRole("button", { name: "Publish version 2" })).toBeEnabled();
  });
});

describe("Creating a blueprint", () => {
  it("closes the dialog before opening the new blueprint", async () => {
    const page = (items: unknown[]) => ({ items, total: items.length, limit: 50, offset: 0 });
    routes["GET admin/blueprints?status=ALL&offset=0"] = () => page([]);
    routes["GET taxonomy/categories?limit=50&offset=0"] = () => page([{ id: "c", name: "Category one" }]);
    routes["GET taxonomy/paths?limit=50&offset=0&categoryId=c"] = () => page([{ versionId: "e", syllabus: "Syllabus", academicYear: "2026-27", edition: 1 }]);
    routes["POST admin/blueprints"] = () => version();
    render(<BlueprintList />);
    await userEvent.click(await screen.findByRole("button", { name: "New blueprint" }));
    const dialog = screen.getByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText(/Name/), "Sample pattern");
    await waitFor(() => expect(within(dialog).getByRole("option", { name: "Category one" })).toBeInTheDocument());
    await userEvent.selectOptions(within(dialog).getByLabelText("Exam category"), "c");
    await waitFor(() => expect(within(dialog).getByRole("option", { name: /^Syllabus · 2026-27/ })).toBeInTheDocument());
    await userEvent.selectOptions(within(dialog).getByLabelText("Syllabus"), "e");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create blueprint" }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/admin/blueprints/b"));
    expect(sent("POST admin/blueprints")).toEqual([{ name: "Sample pattern", categoryId: "c", versionId: "e" }]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("Editing a draft", () => {
  it("adds a section with a rule and saves the whole draft against its edit", async () => {
    routes["PUT admin/blueprints/versions/d"] = ((body: { sections: unknown[] }) => ({ ...version({ edit: 5, maximum: 800, issues: [{ field: "maximum", message: "The sections add up to 12 marks, but the maximum is 8." }] }), ...body })) as never;
    await open();
    await press("Add section");
    await userEvent.clear(screen.getByLabelText("Section title"));
    await userEvent.type(screen.getByLabelText("Section title"), "Part B");
    await userEvent.type(screen.getByLabelText("Questions to answer"), "4");
    await press("Add a rule");
    expect(screen.getByRole("heading", { name: "Questions of Part B (10)" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Publish version 2" })).toBeDisabled();
    await press("Save draft");
    expect(await screen.findByText("Draft saved.")).toBeVisible();
    const [body] = sent("PUT admin/blueprints/versions/d");
    expect(body).toMatchObject({ expectedEdit: 4, minutes: 60, maximum: 800, source: "Checked by the academic team" });
    expect(body.sections).toHaveLength(2);
    expect(body.sections[1]).toMatchObject({ title: "Part B", answerCount: 4, rules: [{ count: 10 }] });
    expect(body.sections[1]).not.toHaveProperty("questions");
    // Still on the section, with the server's findings.
    expect(screen.getByRole("heading", { name: "Questions of Part B (10)" })).toBeVisible();
    expect(screen.getByText(/but the maximum is 8/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Publish version 2" })).toBeDisabled();
  });

  it("offers the sections' total as the maximum", async () => {
    routes["GET admin/blueprints/versions/d"] = () => version({ maximum: null });
    await open();
    await press("Use 8 marks");
    expect(screen.getByLabelText("Maximum marks")).toHaveValue(8);
  });

  it("never overwrites a colleague's draft", async () => {
    routes["PUT admin/blueprints/versions/d"] = () => {
      throw new IdentityError(409, "Changed by someone else.", "edit_conflict");
    };
    await open();
    await userEvent.type(screen.getByLabelText("Description"), "Mine");
    await press("Save draft");
    expect(await screen.findByText("Changed elsewhere. Nothing was saved.")).toBeVisible();
    expect(screen.getByLabelText("Description")).toHaveValue("Mine");
    routes["GET admin/blueprints/versions/d"] = () => version({ edit: 9, description: "Theirs" });
    await press("Discard mine and open the latest");
    await waitFor(() => expect(screen.getByLabelText("Description")).toHaveValue("Theirs"));
  });

  it("reports a shortage for the saved draft", async () => {
    routes["POST admin/blueprints/versions/d/availability"] = () => ({
      state: "INFEASIBLE",
      shortages: [{ reason: "SUPPLY", places: [{ section: 0, rule: 0, difficulty: null, count: 2 }], requested: 2, available: 0, inPassages: 0, blocked: 0, inPaper: 0 }],
    });
    await open();
    await press("Check question availability");
    expect(await screen.findByText(/Rule 1 needs 2 questions and none match\./)).toBeVisible();
    expect(screen.getByText(/It can still be published/)).toBeVisible();
  });
});

describe("Publication", () => {
  it("publishes after confirmation and then only shows the version", async () => {
    const after = version({ state: "PUBLISHED", edit: 5, publishedBy: person, publishedAt: "2026-12-24T09:00:00Z", offered: true });
    routes["POST admin/blueprints/versions/d/publish"] = () => {
      routes["GET admin/blueprints/b"] = () => blueprint([after, { ...published, state: "RETIRED" }]);
      return after;
    };
    await open();
    await press("Publish version 2");
    expect(screen.getByRole("dialog")).toHaveTextContent("It replaces version 1.");
    await confirm("Publish");
    expect(await screen.findByText("Offered to licensed institutions")).toBeVisible();
    expect(sent("POST admin/blueprints/versions/d/publish")).toEqual([{ expectedEdit: 4 }]);
    expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull();
    expect(await screen.findByRole("button", { name: "New version" })).toBeVisible();
  });

  it("asks for a recent sign-in", async () => {
    routes["POST admin/blueprints/versions/d/publish"] = () => {
      throw new IdentityError(401, "Sign in again.");
    };
    await open();
    await press("Publish version 2");
    await confirm("Publish");
    expect(await screen.findByText("Confirm your sign-in")).toBeVisible();
    expect(screen.getByRole("link", { name: "Sign in again" })).toHaveAttribute("href", "/admin/login?next=%2Fadmin%2Fblueprints%2Fb");
  });

  it("withdraws with a reason", async () => {
    routes["GET admin/blueprints/b"] = () => blueprint([published]);
    routes["POST admin/blueprints/versions/p/withdraw"] = () => ({ ...published, state: "RETIRED", offered: false, retireReason: "Pattern changed", retiredBy: person, retiredAt: "2026-12-24T09:00:00Z" });
    await open();
    await press("Withdraw");
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Withdraw" })).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText(/Reason/), "Pattern changed");
    await userEvent.click(within(dialog).getByRole("button", { name: "Withdraw" }));
    expect(await screen.findByText("No longer offered")).toBeVisible();
    expect(sent("POST admin/blueprints/versions/p/withdraw")).toEqual([{ reason: "Pattern changed", expectedEdit: 4 }]);
  });

  it("starts the next version from a published one", async () => {
    routes["GET admin/blueprints/b"] = () => blueprint([published]);
    routes["GET taxonomy/paths?limit=50&offset=0&categoryId=c"] = () => ({ items: [], total: 0, limit: 50, offset: 0 });
    routes["POST admin/blueprints/b/versions"] = () => {
      routes["GET admin/blueprints/b"] = () => blueprint();
      return version();
    };
    await open();
    expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull();
    await press("New version");
    await confirm("Start draft");
    expect(await screen.findByRole("button", { name: "Save draft" })).toBeVisible();
    expect(sent("POST admin/blueprints/b/versions")).toEqual([{ fromId: "p", expectedEdit: 7 }]);
  });

  describe("copied to another syllabus edition", () => {
    const [part] = version().sections;
    const copied = () =>
      version({
        issues: [{ field: "sections.0.rules.0", message: "Part A, rule 1: the chapter “Waves” is not in this syllabus edition." }],
        unresolved: [
          { id: 1, kind: "CHAPTER", name: "Waves", section: 0, rule: 0 },
          { id: 2, kind: "CHAPTER", name: "Optics", section: 0, rule: 1 },
        ],
        sections: [{ ...part, rules: [{ ...newRule(), count: 1 }, { ...newRule(), count: 1, offeringId: "physics", chapterIds: ["motion"] }] }],
      });
    const saves = () => sent("PUT admin/blueprints/versions/d") as { unresolved: object[]; resolved: number[]; sections: { rules: object[] }[] }[];
    beforeEach(() => {
      routes["GET admin/blueprints/versions/d"] = copied;
      routes["PUT admin/blueprints/versions/d"] = () => version({ edit: 5 });
    });

    it("shows every open choice after reopening, and cannot be published or counted", async () => {
      await open();
      expect(screen.getByText(/asked rule 1 for the chapter “Waves”/)).toBeVisible();
      expect(screen.getByText(/asked rule 2 for the chapter “Optics”/)).toBeVisible();
      expect(screen.getByRole("button", { name: "Publish version 2" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Check question availability" })).toBeDisabled();
    });

    it("keeps open choices open through other edits, wherever their rule moves", async () => {
      await open();
      await userEvent.type(screen.getByLabelText("Description"), "x");
      await press("Remove rule 1");
      await press("Save draft");
      await waitFor(() => expect(saves()).toHaveLength(1));
      expect(saves()[0]).toMatchObject({ unresolved: [{ id: 2, section: 0, rule: 0 }], resolved: [1] });
    });

    it("widens a rule only when told to, in those words", async () => {
      await open();
      // Rule 2 still has a chapter; rule 1 would have none.
      expect(screen.getByRole("button", { name: "Use the present choice for rule 2" })).toBeVisible();
      await press("Allow any chapter for rule 1");
      await press("Save draft");
      await waitFor(() => expect(saves()).toHaveLength(1));
      expect(saves()[0]).toMatchObject({ unresolved: [{ id: 2, section: 0, rule: 1 }], resolved: [1] });
      expect(saves()[0].sections[0].rules[0]).not.toHaveProperty("unresolved");
    });
  });

  it("keeps unsaved changes when the blueprint is renamed, and refuses to archive over them", async () => {
    routes["PUT admin/blueprints/b"] = () => blueprint(undefined, { name: "Better name", edit: 8 });
    await open();
    await userEvent.type(screen.getByLabelText("Description"), "Mine");
    expect(screen.getByRole("button", { name: "Archive" })).toBeDisabled();
    await press("Rename");
    const dialog = screen.getByRole("dialog");
    await userEvent.clear(within(dialog).getByLabelText(/Name/));
    await userEvent.type(within(dialog).getByLabelText(/Name/), "Better name");
    routes["GET admin/blueprints/b"] = () => blueprint(undefined, { name: "Better name", edit: 8 });
    await userEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
    expect(await screen.findByRole("heading", { name: "Better name" })).toBeVisible();
    expect(screen.getByLabelText("Description")).toHaveValue("Mine");
  });
});
