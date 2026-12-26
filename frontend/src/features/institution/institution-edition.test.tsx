import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SiteHeader } from "@/components/layout/site-header";
import { IdentityForm } from "@/features/auth/identity-form";
import { IdentityError, returnPath, type Principal } from "@/lib/identity-client";
import type { InstitutionDetail, InstitutionOverview, SubscriptionStatus } from "@/lib/institution-client";
import { router, setNavigation } from "@/test/mocks/next-navigation";
import { renderWithStore } from "@/test/render";
import { InstitutionDetailView, InstitutionList } from "./institution-admin";
import { InstitutionCategory, InstitutionPortal } from "./institution-portal";

/*
 * The institutional edition (Photon Exam Phase 4.1) in the browser: institution sign-in
 * and invitation acceptance, the institution's own pages driven only by the server's
 * answers, the public header without learner features, and the Owner's institution page.
 * The server decides access; these tests check that the UI shows what it was told.
 */

const identity = vi.hoisted(() => ({ api: vi.fn(), principal: null as Principal | null }));

vi.mock("next/navigation", () => import("@/test/mocks/next-navigation"));
vi.mock("@/lib/edition", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/edition")>()),
  institutionEdition: true,
}));
vi.mock("@/lib/identity-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/identity-client")>();
  return {
    ...actual,
    integratedIdentity: true,
    identityApi: identity.api,
    refreshIdentity: vi.fn(),
    useIdentity: () => ({ status: identity.principal ? "authenticated" : "visitor", principal: identity.principal }),
  };
});

const principal = (roles: string[], administrative = false): Principal => ({
  id: "u-1",
  displayName: "Sunrise Academy",
  email: "office@sunrise.example",
  joinedAt: "2026-12-01T00:00:00Z",
  expiresAt: "2099-01-01T00:00:00Z",
  phone: null,
  city: null,
  targetExam: null,
  targetYear: null,
  administrative,
  hasPassword: true,
  googleEnabled: false,
  googleLinked: false,
  roles,
  permissions: [],
});
const none: SubscriptionStatus = { state: "none", current: null, accessEndDate: null, accessEndsAt: null, next: null, last: null };
const period = (startDate: string, endDate: string) => ({ id: "p-1", startsAt: "", endsAt: "", startDate, endDate });
const neet = { id: "c-neet", name: "NEET", slug: "neet" };
const jee = { id: "c-jee", name: "JEE", slug: "jee" };

type Routes = Record<string, (body?: unknown) => unknown>;
function serve(routes: Routes) {
  identity.api.mockImplementation(async (path: string, _method?: string, body?: unknown) => {
    const handler = routes[path];
    if (!handler) throw new Error("Unexpected request " + path);
    return handler(body);
  });
}
const options = { "auth/options": () => ({ termsVersion: "v1", google: true }) };

beforeEach(() => {
  identity.principal = null;
  identity.api.mockReset();
  router.replace.mockClear();
  router.push.mockClear();
  setNavigation({ path: "/login" });
});
afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("Institution edition — sign-in", () => {
  it("signs in with the institution audience, offers no sign-up or Google, and lands on the institution page", async () => {
    let sent: unknown;
    serve({ ...options, "auth/login": (body) => ((sent = body), { id: "u-1" }) });
    render(<IdentityForm mode="login" />);
    await userEvent.type(await screen.findByRole("textbox", { name: /Email address/ }), "office@sunrise.example");
    await userEvent.type(screen.getByLabelText(/^Password/), "a long astronomy passphrase");
    expect(screen.queryByRole("link", { name: "Create an account" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Need access? Contact us" })).toHaveAttribute("href", "/contact");
    expect(screen.queryByRole("button", { name: /Google/ })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Log in" })).toBeEnabled());
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/institution"));
    expect(sent).toMatchObject({ email: "office@sunrise.example", audience: "institution" });
  });

  it("accepts an invitation with the token from the link fragment, and never keeps it in the address bar", async () => {
    window.history.replaceState(null, "", "/institution/accept#token=" + "t".repeat(43));
    setNavigation({ path: "/institution/accept" });
    let sent: unknown;
    serve({ ...options, "auth/institution-invitations/accept": (body) => ((sent = body), undefined) });
    render(<IdentityForm mode="institution" />);
    expect(window.location.hash).toBe("");
    await userEvent.type(await screen.findByLabelText(/^New password/), "a long astronomy passphrase");
    await userEvent.type(screen.getByLabelText(/^Confirm password/), "a long astronomy passphrase");
    await waitFor(() => expect(screen.getByRole("button", { name: "Set up your institution account" })).toBeEnabled());
    await userEvent.click(screen.getByRole("button", { name: "Set up your institution account" }));
    expect(await screen.findByText("Your institution account is ready. You can now sign in.")).toBeInTheDocument();
    expect(sent).toEqual({ token: "t".repeat(43), newPassword: "a long astronomy passphrase" });
    expect(screen.getByRole("link", { name: "Go to login" })).toHaveAttribute("href", "/login?next=%2Finstitution");
  });

  it("shows the server's reason when the email already has an account", async () => {
    window.history.replaceState(null, "", "/institution/accept#token=" + "t".repeat(43));
    serve({
      ...options,
      "auth/institution-invitations/accept": () => {
        throw new IdentityError(409, "This email already has an account. Contact Photon Educare.", "account_collision");
      },
    });
    render(<IdentityForm mode="institution" />);
    await userEvent.type(await screen.findByLabelText(/^New password/), "a long astronomy passphrase");
    await userEvent.type(screen.getByLabelText(/^Confirm password/), "a long astronomy passphrase");
    await waitFor(() => expect(screen.getByRole("button", { name: "Set up your institution account" })).toBeEnabled());
    await userEvent.click(screen.getByRole("button", { name: "Set up your institution account" }));
    expect(await screen.findByText(/already has an account/)).toBeInTheDocument();
  });
});

describe("Institution edition — existing learner accounts", () => {
  it("never returns anyone to a learner page after sign-in", () => {
    expect(returnPath("/dashboard")).toBe("/institution");
    expect(returnPath("/courses/jee-physics?tab=notes")).toBe("/institution");
    expect(returnPath("/books/cart")).toBe("/institution");
    expect(returnPath(null)).toBe("/institution");
    expect(returnPath("/institution/categories/c-neet")).toBe("/institution/categories/c-neet");
    expect(returnPath("/about")).toBe("/about");
  });

  it("explains on the sign-in form that it is for institutions, with the admin console for staff", async () => {
    serve(options);
    render(<IdentityForm mode="login" />);
    expect(await screen.findByText(/For institution accounts/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "admin console" })).toHaveAttribute("href", "/admin/login");
  });

  it("lets a learner still signed in from before sign out, from the header and from the institution page", async () => {
    identity.principal = principal(["LEARNER"]);
    setNavigation({ path: "/" });
    renderWithStore(<SiteHeader />);
    expect(screen.getAllByRole("button", { name: /Log out/ }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: "My institution" })).not.toBeInTheDocument();
    render(<InstitutionPortal />);
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    expect(identity.api).not.toHaveBeenCalled();
  });
});

describe("Institution edition — public header", () => {
  it("has no courses, tests, bookstore, subscription, cart or sign-up", () => {
    setNavigation({ path: "/" });
    renderWithStore(<SiteHeader />);
    const links = within(screen.getByRole("navigation", { name: "Main" })).getAllByRole("link");
    expect(links.map((l) => [l.textContent, l.getAttribute("href")])).toEqual([
      ["Home", "/"],
      ["About", "/about"],
      ["Contact", "/contact"],
    ]);
    expect(screen.getAllByRole("link", { name: "Institution sign-in" })[0]).toHaveAttribute("href", "/login?next=%2F");
    expect(screen.queryByText(/Sign up/)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /cart/i })).not.toBeInTheDocument();
  });

  it("links a signed-in institution to its page", () => {
    identity.principal = principal(["INSTITUTION"]);
    setNavigation({ path: "/" });
    renderWithStore(<SiteHeader />);
    expect(within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", { name: "My institution" })).toHaveAttribute(
      "href",
      "/institution",
    );
  });
});

describe("Institution edition — the institution's page", () => {
  const overview = (subscription: SubscriptionStatus, licensedCategories = [neet]): InstitutionOverview => ({
    institution: { id: "i-1", name: "Sunrise Academy", contactEmail: "office@sunrise.example" },
    subscription,
    licensedCategories,
  });

  it("lists exactly the categories the server returns while the subscription is active", async () => {
    identity.principal = principal(["INSTITUTION"]);
    serve({
      "institution/account": () =>
        overview({ ...none, state: "active", current: period("2026-12-01", "2027-03-31"), accessEndDate: "2027-03-31" }),
      "institution/categories": () => ({ items: [neet] }),
      "institution/branding": () => ({ name: "Sunrise Academy", logo: null, edit: 0 }),
    });
    render(<InstitutionPortal />);
    expect(await screen.findByRole("heading", { name: "Sunrise Academy" })).toBeInTheDocument();
    expect(screen.getAllByText("Active until 31 Mar 2027").length).toBeGreaterThan(0);
    expect(await screen.findByRole("link", { name: "NEET" })).toHaveAttribute("href", "/institution/categories/c-neet");
    expect(screen.queryByRole("link", { name: "JEE" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /support@photoneducare\.com/ })).toBeInTheDocument();
  });

  it("after expiry shows the subscription and how to renew, and asks for no content", async () => {
    identity.principal = principal(["INSTITUTION"]);
    serve({ "institution/account": () => overview({ ...none, state: "expired", last: period("2026-12-01", "2026-12-18") }) });
    render(<InstitutionPortal />);
    expect(await screen.findByText("Your subscription has ended")).toBeInTheDocument();
    expect(screen.getAllByText("Ended 18 Dec 2026").length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: "NEET" })).not.toBeInTheDocument();
    expect(identity.api.mock.calls.map(([path]) => path)).toEqual(["institution/account"]);
  });

  it("is not shown to learners or administrators", async () => {
    identity.principal = principal(["LEARNER"]);
    render(<InstitutionPortal />);
    expect(screen.getByText("This page is for institution accounts")).toBeInTheDocument();
    identity.principal = principal(["OWNER"], true);
    render(<InstitutionPortal />);
    expect(screen.getAllByText("This page is for institution accounts")).toHaveLength(2);
    expect(identity.api).not.toHaveBeenCalled();
  });

  it("sends visitors to sign in", async () => {
    render(<InstitutionPortal />);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/login?next=%2Finstitution"));
  });

  it("reports an unlicensed category as not available", async () => {
    identity.principal = principal(["INSTITUTION"]);
    serve({
      "institution/categories/c-jee": () => {
        throw new IdentityError(404, "This category is not part of your subscription.");
      },
    });
    render(<InstitutionCategory categoryId="c-jee" />);
    expect(await screen.findByText("Category not available")).toBeInTheDocument();
  });
});

describe("Institution edition — the Owner's institution page", () => {
  const detail = (change: Partial<InstitutionDetail> = {}): InstitutionDetail => ({
    id: "i-1",
    name: "Sunrise Academy",
    contactEmail: "office@sunrise.example",
    status: "ACTIVE",
    suspendedAt: null,
    suspensionReason: null,
    edit: 3,
    logo: null,
    createdAt: "2026-12-01T00:00:00Z",
    account: null,
    invitation: null,
    subscription: none,
    periods: [],
    categories: [{ grantId: "g-1", id: neet.id, name: neet.name, isActive: true, grantedAt: "2026-12-01T00:00:00Z", revokedAt: null }],
    categoryHistory: [],
    ...change,
  });

  it("sends the invitation once, and saves categories with the edit counter it was shown", async () => {
    identity.principal = principal(["OWNER"], true);
    const calls: [string, unknown][] = [];
    let release: () => void = () => {};
    serve({
      "admin/institutions/i-1": () => detail(),
      "admin/taxonomy/categories?status=active&limit=100": () => ({ items: [neet, jee].map((c) => ({ ...c, isActive: true })), total: 2 }),
      "admin/institutions/i-1/invitation": (body) => {
        calls.push(["invite", body]);
        return new Promise((resolve) => {
          release = () => resolve(detail({ invitation: { id: "v-1", status: "PENDING", expiresAt: "2026-12-22T00:00:00Z", createdAt: "2026-12-19T00:00:00Z", acceptedAt: null } }));
        });
      },
      "admin/institutions/i-1/categories": (body) => {
        calls.push(["categories", body]);
        return detail({ edit: 4 });
      },
    });
    renderWithStore(<InstitutionDetailView institutionId="i-1" />);
    const send = await screen.findByRole("button", { name: /Send invitation/ });
    await userEvent.click(send);
    await userEvent.click(send);
    release();
    expect(await screen.findByText(/the link expires/)).toBeInTheDocument();
    expect(calls.filter(([kind]) => kind === "invite")).toHaveLength(1);

    const jeeBox = await screen.findByRole("checkbox", { name: "JEE" });
    expect(screen.getByRole("checkbox", { name: "NEET" })).toBeChecked();
    await userEvent.click(jeeBox);
    await userEvent.click(screen.getByRole("checkbox", { name: "NEET" }));
    await userEvent.click(screen.getByRole("button", { name: "Save categories" }));
    await waitFor(() => expect(calls.at(-1)).toEqual(["categories", { categoryIds: [jee.id], expectedEdit: 3 }]));
  });

  it("closes the create dialog before opening the new institution (the list page stays mounted, hidden)", async () => {
    identity.principal = principal(["OWNER"], true);
    let sent: unknown;
    serve({
      "admin/institutions?status=all": () => ({ items: [], total: 0, limit: 50, offset: 0 }),
      "admin/institutions": (body) => ((sent = body), detail()),
    });
    renderWithStore(<InstitutionList />);
    expect(await screen.findByText("No institutions yet.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "New institution" }));
    const dialog = screen.getByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText(/Institution name/), "Sunrise Academy");
    await userEvent.type(within(dialog).getByLabelText(/Contact email/), "office@sunrise.example");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create institution" }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/admin/institutions/i-1"));
    expect(sent).toEqual({ name: "Sunrise Academy", contactEmail: "office@sunrise.example" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
