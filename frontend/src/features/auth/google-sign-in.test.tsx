import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IdentityError, returnPath, type Principal } from "@/lib/identity-client";
import { setNavigation } from "@/test/mocks/next-navigation";
import { AccountSecurity } from "./account-security";
import { goToGoogle, googleMessage, googleReturnTo } from "./google-sign-in";
import { IdentityForm } from "./identity-form";

/*
 * Google sign-in in the integrated identity forms: the button appears only when the API
 * reports Google as configured, both pages start the same flow with the current terms,
 * failures from the callback are shown as fixed friendly messages, and only safe learner
 * pages are sent as the return destination.
 */

const identity = vi.hoisted(() => ({
  api: vi.fn(),
  principal: null as Principal | null,
}));

vi.mock("next/navigation", () => import("@/test/mocks/next-navigation"));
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
vi.mock("./google-sign-in", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./google-sign-in")>()),
  goToGoogle: vi.fn(),
}));

const authorizationUrl = "https://accounts.google.com/o/oauth2/v2/auth?state=fixture";
function serve(google: boolean, start?: () => unknown) {
  identity.api.mockImplementation(async (path: string) => {
    if (path === "auth/options") return { termsVersion: "2026-12", google };
    if (path === "auth/google") return start ? start() : { authorizationUrl };
    throw new Error("Unexpected request " + path);
  });
}
const googleButton = () => screen.findByRole("button", { name: "Continue with Google" });
const googleStarts = () => identity.api.mock.calls.filter(([path]) => path === "auth/google");

beforeEach(() => {
  identity.principal = null;
  setNavigation({ path: "/login" });
});
afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("Google sign-in — login and sign-up pages", () => {
  it.each(["login", "register"] as const)("shows one Continue with Google button on the %s page when Google is enabled", async (mode) => {
    serve(true);
    render(<IdentityForm mode={mode} />);
    expect(await googleButton()).toBeEnabled();
    expect(screen.getAllByRole("button", { name: /Google/ })).toHaveLength(1);
    expect(screen.queryByText(/Accept terms/)).not.toBeInTheDocument();
    expect(screen.queryByText(/2026-12/)).not.toBeInTheDocument();
    expect(screen.getByText(/By continuing with Google, you agree to our/)).toHaveTextContent(
      "By continuing with Google, you agree to our Terms of Use.",
    );
    expect(screen.getByRole("link", { name: "Terms of Use" })).toHaveAttribute("href", "/terms");
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it.each(["login", "register"] as const)("hides the button and the consent text on the %s page when Google is disabled", async (mode) => {
    serve(false);
    render(<IdentityForm mode={mode} />);
    expect(await screen.findByRole("textbox", { name: /Email address/ })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: /Log in|Send verification link/ })).toBeEnabled());
    expect(screen.queryByRole("button", { name: /Google/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/By continuing with Google/)).not.toBeInTheDocument();
  });

  it("never offers Google on the admin console login", async () => {
    serve(true);
    setNavigation({ path: "/admin/login" });
    render(<IdentityForm mode="admin" />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Admin console" })).toBeEnabled());
    expect(screen.queryByRole("button", { name: /Google/ })).not.toBeInTheDocument();
  });

  it.each(["login", "register"] as const)("starts the same flow from the %s page with the current terms and the requested page", async (mode) => {
    serve(true);
    setNavigation({ path: mode === "login" ? "/login" : "/signup", search: "next=/courses/jee-physics?tab=notes" });
    render(<IdentityForm mode={mode} />);
    await userEvent.click(await googleButton());
    await waitFor(() => expect(goToGoogle).toHaveBeenCalledWith(authorizationUrl));
    expect(googleStarts()).toEqual([
      ["auth/google", "POST", { intent: "login", termsVersion: "2026-12", returnTo: "/courses/jee-physics?tab=notes" }],
    ]);
  });

  it.each([
    ["an external site", "https://evil.example/"],
    ["a protocol-relative URL", "//evil.example"],
    ["a path that normalises to a protocol-relative URL", "/..//evil.example"],
    ["a backslash", "/\\evil.example"],
  ])("returns to the dashboard instead of %s", async (_label, next) => {
    serve(true);
    setNavigation({ path: "/login", search: "next=" + encodeURIComponent(next) });
    render(<IdentityForm mode="login" />);
    await userEvent.click(await googleButton());
    await waitFor(() => expect(goToGoogle).toHaveBeenCalled());
    expect(googleStarts()[0][2]).toMatchObject({ returnTo: "/dashboard" });
  });

  it("does not send admin or API pages as a learner return destination", async () => {
    serve(true);
    setNavigation({ path: "/login", search: "next=/admin/staff" });
    render(<IdentityForm mode="login" />);
    await userEvent.click(await googleButton());
    await waitFor(() => expect(goToGoogle).toHaveBeenCalled());
    expect(googleStarts()[0][2]).toEqual({ intent: "login", termsVersion: "2026-12", returnTo: undefined });
  });

  it("explains a failure to start without leaving the page", async () => {
    serve(true, () => {
      throw new IdentityError(503, "An unexpected error occurred.", "google_unavailable");
    });
    render(<IdentityForm mode="register" />);
    await userEvent.click(await googleButton());
    expect(await screen.findByText(/Google sign-in is temporarily unavailable/)).toBeInTheDocument();
    expect(screen.queryByText("An unexpected error occurred.")).not.toBeInTheDocument();
    expect(goToGoogle).not.toHaveBeenCalled();
    expect(await googleButton()).toBeEnabled();
  });
});

describe("Google sign-in — callback failures", () => {
  it.each([
    ["cancelled", /Google sign-in was cancelled/],
    ["account_exists", /An account with this email already exists\. Log in with your email and password, then connect Google/],
    ["expired", /took too long and has expired/],
    ["invalid", /could not confirm that Google sign-in response/],
    ["terms", /Terms of Use have changed/],
    ["unavailable", /temporarily unavailable/],
    ["failed", /Google sign-in could not be completed/],
  ])("shows a friendly message for %s", async (code, message) => {
    serve(true);
    setNavigation({ path: "/login", search: "google=" + code });
    render(<IdentityForm mode="login" />);
    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it.each(["<script>alert(1)</script>", "constructor", "__proto__", "access_denied"])("ignores the unknown code %s", async (code) => {
    serve(true);
    setNavigation({ path: "/login", search: "google=" + encodeURIComponent(code) });
    render(<IdentityForm mode="login" />);
    await googleButton();
    expect(
      screen.queryByText(/cancelled|already exists|expired|could not confirm|have changed|temporarily unavailable|could not be completed/),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(code)).not.toBeInTheDocument();
    expect(googleMessage(code)).toBeNull();
  });
});

describe("Google sign-in — return destinations", () => {
  it.each(["//evil.example", "/..//evil.example", "/%2e%2e//evil.example", "https://evil.example", "/\\evil", "/forgot-password", "/admin/invite"])(
    "falls back to the dashboard for %s",
    (raw) => {
      expect(returnPath(raw)).toBe("/dashboard");
    },
  );

  it("keeps an internal learner page with its query and drops the fragment", () => {
    expect(returnPath("/courses/x?tab=notes#top")).toBe("/courses/x?tab=notes");
  });

  it.each(["/admin", "/admin/staff", "/ADMIN/staff", "/api/v1/auth/session", "/admin?x=1"])("never sends %s to Google sign-in", (path) => {
    expect(googleReturnTo(path)).toBeUndefined();
  });
});

describe("Google sign-in — profile linking", () => {
  const learner: Principal = {
    id: "u1",
    displayName: "Asha Learner",
    email: "asha@example.test",
    joinedAt: "2026-12-01T00:00:00.000Z",
    expiresAt: "2026-12-28T00:00:00.000Z",
    phone: null,
    city: null,
    targetExam: null,
    targetYear: null,
    administrative: false,
    hasPassword: true,
    googleEnabled: true,
    googleLinked: false,
    roles: ["LEARNER"],
    permissions: [],
  };

  it("links Google explicitly and returns to the profile page", async () => {
    identity.principal = learner;
    serve(true);
    render(<AccountSecurity />);
    await userEvent.click(screen.getByRole("button", { name: "Link Google" }));
    await waitFor(() => expect(goToGoogle).toHaveBeenCalledWith(authorizationUrl));
    expect(googleStarts()).toEqual([["auth/google", "POST", { intent: "link", returnTo: "/dashboard/profile" }]]);
  });

  it("shows a friendly message for a failed link and removes the code from the address", async () => {
    identity.principal = learner;
    window.history.replaceState(null, "", "/dashboard/profile?google=failed");
    render(<AccountSecurity />);
    expect(await screen.findByText(/Google sign-in could not be completed/)).toBeInTheDocument();
    expect(window.location.search).toBe("");
  });

  it("offers no Google actions to administrators", () => {
    identity.principal = { ...learner, administrative: true, roles: ["STAFF"] };
    render(<AccountSecurity />);
    expect(screen.queryByRole("button", { name: /Google/ })).not.toBeInTheDocument();
  });
});
