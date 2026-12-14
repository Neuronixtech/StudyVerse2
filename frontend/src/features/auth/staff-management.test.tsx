import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Principal } from "@/lib/identity-client";
import { StaffManagement } from "./staff-management";

/*
 * Integrated-mode Staff management (Phase 3B). Titles use the "STAFF (integrated)" prefix so
 * they can be traced without adding plan IDs. The API is stubbed at fetch, so the real
 * identity client builds every request and parses every problem response.
 */

const identity = vi.hoisted(() => ({ principal: null as Partial<Principal> | null }));
vi.mock("@/lib/identity-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/identity-client")>()),
  useIdentity: () => ({ status: "authenticated", principal: identity.principal }),
}));

const OWNER: Partial<Principal> = { id: "owner-1", administrative: true, roles: ["OWNER"], permissions: [] };
const def = (key: string, description: string | null = null) => ({ key, description });
const CATALOGUE = {
  maxPermissionKeys: 128,
  permissions: [
    def("courses"),
    def("document.answers", "Restricted: generate and download answer keys."),
    def("document.generate", "Generate question-only documents."),
    def("future.feature", "A key registered after this UI was built."),
    def("learners"),
    def("paper.read", "Browse saved papers."),
    def("pricing"),
    def("question.read", "Browse approved question prompts."),
    def("reports.view"),
  ],
};
type Override = { effect: "ALLOW" | "DENY"; permission: { key: string } };
const allow = (key: string): Override => ({ effect: "ALLOW", permission: { key } });
const deny = (key: string): Override => ({ effect: "DENY", permission: { key } });
const member = (overrides: Override[], effectivePermissions: string[], extra: object = {}) => ({
  id: "staff-1",
  displayName: "Asha Staff",
  email: "asha@example.test",
  status: "ACTIVE",
  permissionRevision: 4,
  permissionOverrides: overrides,
  effectivePermissions,
  ...extra,
});

type Call = { url: string; method: string; body: unknown };
let calls: Call[];
let routes: Record<string, () => Response>;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const problem = (status: number, detail: string, code?: string) =>
  json({ type: "about:blank", title: "Error", status, detail, ...(code ? { code } : {}) }, status);

function serve(staff: object[], catalogue: object = CATALOGUE) {
  routes = {
    "GET /api/v1/admin/staff": () => json(staff),
    "GET /api/v1/admin/staff/invitations": () => json([]),
    "GET /api/v1/admin/staff/permissions": () => json(catalogue),
    "PUT /api/v1/admin/staff/staff-1/permissions": () => new Response(null, { status: 204 }),
    "POST /api/v1/admin/staff/invitations": () => json({ id: "inv-1" }, 201),
    "POST /api/v1/admin/staff/staff-1/suspend": () => new Response(null, { status: 204 }),
  };
}
const puts = () => calls.filter((c) => c.method === "PUT");
const staffLoads = () => calls.filter((c) => c.method === "GET" && c.url === "/api/v1/admin/staff").length;

beforeEach(() => {
  identity.principal = OWNER;
  calls = [];
  serve([]);
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      calls.push({ url, method, body: init.body ? JSON.parse(String(init.body)) : undefined });
      const route = routes[`${method} ${url}`];
      return Promise.resolve(route ? route() : problem(404, "Not found"));
    }),
  );
});

async function renderLoaded() {
  const user = userEvent.setup();
  render(<StaffManagement />);
  await screen.findByRole("form", { name: "Invite staff" });
  return user;
}
const memberForm = () => screen.findByRole("form", { name: "Permissions for Asha Staff" });
const box = (form: HTMLElement, label: string | RegExp) => within(form).getByRole("checkbox", { name: label });

describe("STAFF (integrated) — permission preservation", () => {
  it("STAFF (integrated) — saving an unrelated change keeps grants the UI has no friendly label for", async () => {
    // Before Phase 3B the form listed only labelled legacy keys, so this save dropped question.read
    // and future.feature without the Owner seeing them.
    serve([member([allow("courses"), allow("question.read"), allow("future.feature")], ["courses", "future.feature", "question.read"])]);
    const user = await renderLoaded();
    const form = await memberForm();
    expect(box(form, "future.feature")).toBeChecked();
    expect(box(form, "Browse questions (no answers)")).toBeChecked();
    await user.click(box(form, "Learner records"));
    await user.click(within(form).getByRole("button", { name: "Save permissions" }));

    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]).toEqual({
      url: "/api/v1/admin/staff/staff-1/permissions",
      method: "PUT",
      body: { permissionKeys: ["courses", "future.feature", "learners", "question.read"], expectedRevision: 4 },
    });
  });

  it("STAFF (integrated) — an unlabelled registered key appears under Other with the server description", async () => {
    serve([member([], [])]);
    await renderLoaded();
    const form = await memberForm();
    const other = within(form).getByRole("group", { name: "Other" });
    expect(within(other).getByRole("checkbox", { name: "future.feature" })).toHaveAccessibleDescription(
      "A key registered after this UI was built.",
    );
  });

  it("STAFF (integrated) — a DENY override is read-only, shown as not effective, and never sent", async () => {
    serve([member([allow("courses"), deny("pricing")], ["courses"])]);
    const user = await renderLoaded();
    const form = await memberForm();
    const denied = box(form, "Plan pricing");
    expect(denied).toBeDisabled();
    expect(denied).not.toBeChecked();
    expect(within(form).getByText("Denied — not effective")).toBeInTheDocument();
    expect(within(form).getByText(/Saving keeps every denial in place/)).toBeInTheDocument();

    await user.click(denied);
    await user.click(within(form).getByRole("button", { name: "Save permissions" }));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0].body).toEqual({ permissionKeys: ["courses"], expectedRevision: 4 });
  });

  it("STAFF (integrated) — effective permissions come from the server, including role grants", async () => {
    serve([member([allow("courses"), deny("pricing")], ["courses", "reports.view"])]);
    await renderLoaded();
    const form = await memberForm();
    expect(within(form).getAllByText("Effective")).toHaveLength(1);
    expect(within(form).getByText("Effective via role")).toBeInTheDocument();
    // A role grant is not an ALLOW override, so it is not pre-selected and not sent.
    expect(box(form, "View reports")).not.toBeChecked();
  });

  it("STAFF (integrated) — an assigned key missing from the catalogue disables editing for that member", async () => {
    serve([member([allow("courses"), deny("retired.key")], ["courses"])]);
    await renderLoaded();
    expect(await screen.findByText("Permissions cannot be edited safely")).toBeInTheDocument();
    expect(screen.getByText(/retired\.key/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save permissions" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Suspend" })).toBeInTheDocument();
  });
});

describe("STAFF (integrated) — guidance and limits", () => {
  it("STAFF (integrated) — newly granting a restricted permission asks first; cancelling sends nothing", async () => {
    serve([member([allow("paper.read"), allow("document.generate")], ["document.generate", "paper.read"])]);
    const user = await renderLoaded();
    const form = await memberForm();
    await user.click(box(form, "Generate answer keys and solution documents"));
    await user.click(within(form).getByRole("button", { name: "Save permissions" }));

    const dialog = await screen.findByRole("dialog", { name: "Grant restricted access?" });
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(puts()).toHaveLength(0);

    await user.click(within(form).getByRole("button", { name: "Save permissions" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Grant access" }));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0].body).toEqual({
      permissionKeys: ["document.answers", "document.generate", "paper.read"],
      expectedRevision: 4,
    });
  });

  it("STAFF (integrated) — keeping an existing restricted grant needs no confirmation", async () => {
    serve([member([allow("question.read"), allow("document.answers")], ["document.answers", "question.read"])]);
    const user = await renderLoaded();
    const form = await memberForm();
    await user.click(box(form, "Learner records"));
    await user.click(within(form).getByRole("button", { name: "Save permissions" }));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("STAFF (integrated) — dependency hints warn but never select anything", async () => {
    serve([member([], [])]);
    const user = await renderLoaded();
    const form = await memberForm();
    await user.click(box(form, "Generate answer keys and solution documents"));
    expect(within(form).getByText(/Generate answer keys and solution documents also needs Browse saved papers, Generate question-only documents\./)).toBeInTheDocument();
    expect(box(form, "Browse saved papers")).not.toBeChecked();
    expect(box(form, "Generate question-only documents")).not.toBeChecked();
  });

  it("STAFF (integrated) — the server's key limit disables saving when exceeded", async () => {
    serve([member([allow("courses")], ["courses"])], { ...CATALOGUE, maxPermissionKeys: 2 });
    const user = await renderLoaded();
    const form = await memberForm();
    await user.click(box(form, "Learner records"));
    expect(within(form).getByRole("button", { name: "Save permissions" })).toBeEnabled();
    await user.click(box(form, "View reports"));
    expect(within(form).getByText("3 of at most 2 permissions selected.")).toBeInTheDocument();
    expect(within(form).getByRole("button", { name: "Save permissions" })).toBeDisabled();
  });
});

describe("STAFF (integrated) — server responses", () => {
  it("STAFF (integrated) — a revision conflict explains that nothing was saved and offers a reload", async () => {
    serve([member([allow("courses")], ["courses"])]);
    routes["PUT /api/v1/admin/staff/staff-1/permissions"] = () =>
      problem(409, "Permissions changed since they were loaded. Reload and try again.", "permission_revision_conflict");
    const user = await renderLoaded();
    const form = await memberForm();
    await user.click(box(form, "Learner records"));
    await user.click(within(form).getByRole("button", { name: "Save permissions" }));

    expect(await within(form).findByText("Permissions changed elsewhere")).toBeInTheDocument();
    expect(within(form).getByText(/Nothing was saved\./)).toBeInTheDocument();
    const before = staffLoads();
    await user.click(within(form).getByRole("button", { name: "Reload staff" }));
    await waitFor(() => expect(staffLoads()).toBe(before + 1));
  });

  it("STAFF (integrated) — a denied-override conflict shows the server's explanation", async () => {
    serve([member([allow("courses")], ["courses"])]);
    routes["PUT /api/v1/admin/staff/staff-1/permissions"] = () =>
      problem(409, "Explicitly denied permissions cannot be granted: pricing.", "permission_denied_override");
    const user = await renderLoaded();
    const form = await memberForm();
    await user.click(within(form).getByRole("button", { name: "Save permissions" }));
    expect(await within(form).findByText("Explicitly denied permissions cannot be granted: pricing.")).toBeInTheDocument();
    expect(within(form).queryByRole("button", { name: "Reload staff" })).not.toBeInTheDocument();
  });

  it("STAFF (integrated) — invitations send the selected keys and suspension submits its reason", async () => {
    serve([member([], [])]);
    const user = await renderLoaded();
    const invite = screen.getByRole("form", { name: "Invite staff" });
    await user.type(within(invite).getByLabelText("Work email"), "new@example.test");
    await user.click(box(invite, "View reports"));
    await user.click(box(invite, "Courses & lessons"));
    await user.click(within(invite).getByRole("button", { name: "Invite staff" }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith("/invitations") && c.method === "POST")).toBe(true));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      email: "new@example.test",
      permissionKeys: ["courses", "reports.view"],
    });

    const card = screen.getByRole("region", { name: "Asha Staff" });
    await user.type(within(card).getByLabelText("Reason"), "Left the team");
    await user.click(within(card).getByRole("button", { name: "Suspend" }));
    await waitFor(() =>
      expect(calls.find((c) => c.url.endsWith("/suspend"))?.body).toEqual({ reason: "Left the team" }),
    );
  });

  it("STAFF (integrated) — a failed load shows the reason and can be retried", async () => {
    routes["GET /api/v1/admin/staff/permissions"] = () => problem(503, "The service is busy. Nothing was changed. Try again shortly.");
    const user = userEvent.setup();
    render(<StaffManagement />);
    expect(await screen.findByText("Staff could not be loaded")).toBeInTheDocument();
    expect(screen.getByText("The service is busy. Nothing was changed. Try again shortly.")).toBeInTheDocument();
    routes["GET /api/v1/admin/staff/permissions"] = () => json(CATALOGUE);
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("form", { name: "Invite staff" })).toBeInTheDocument();
  });

  it("STAFF (integrated) — only the Owner sees the page and nothing is requested otherwise", () => {
    identity.principal = { id: "staff-9", administrative: true, roles: ["STAFF"], permissions: [] };
    render(<StaffManagement />);
    expect(screen.getByText("Only the Owner can manage staff.")).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });
});
