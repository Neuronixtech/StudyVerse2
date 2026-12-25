import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IdentityError, type Principal } from "@/lib/identity-client";
import { AS_DRAFT } from "@/test/paper";
import { router, setNavigation } from "@/test/mocks/next-navigation";
import { newDraft, newSection } from "./paper-model";
import { PaperPage } from "./paper-page";

/* Whose paper is on screen: signing out, another account, and access that has ended. */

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
const signedIn = (id: string): Identity => ({
  status: "authenticated",
  principal: { id, roles: ["INSTITUTION"], administrative: false, permissions: [] } as unknown as Principal,
});
const paper = {
  ...newDraft(),
  ...AS_DRAFT,
  id: "p-1",
  edit: 1,
  title: "Private paper",
  categoryId: "c",
  versionId: "v",
  sections: [newSection(1)],
  institutionName: "Example School",
  passages: {},
  version: { state: "ACTIVE", edition: 1, offerings: [], syllabus: { name: "S", academicYear: "2026-27", programme: { board: null, level: null } } },
};
const active = { state: "active", current: null, accessEndDate: "2099-01-01", accessEndsAt: "2099-01-01T00:00:00Z", next: null, last: null };
let routes: Record<string, () => unknown>;
beforeEach(() => {
  router.replace.mockClear();
  setNavigation({ path: "/institution/papers/p-1/edit" });
  identity.value = signedIn("a");
  routes = {
    "institution/papers/p-1": () => paper,
    "institution/categories": () => ({ items: [{ id: "c", name: "NEET", slug: "neet" }] }),
    "institution/categories/c": () => ({ category: { id: "c", name: "NEET", slug: "neet" }, syllabi: [] }),
    "institution/account": () => ({ institution: { name: "Example School" }, subscription: active, licensedCategories: [] }),
    "institution/question-bank/outline/v": () => ({ versionId: "v", subjects: [] }),
  };
  identity.api.mockReset().mockImplementation(async (path: string) => {
    const route = routes[path];
    if (!route) return { items: [], total: 0, limit: 20, offset: 0, counts: { difficulty: {}, format: {} }, exams: [], years: [], subjects: [] };
    return route();
  });
});
const edited = async () => {
  await userEvent.click(await screen.findByRole("button", { name: /Examination details/ }));
  await userEvent.type(screen.getByLabelText("Examination title"), " edited");
};

describe("Institution papers and accounts", () => {
  it("sends a signed-out visitor to sign in when nothing is unsaved", async () => {
    const { rerender } = render(<PaperPage id="p-1" mode="edit" />);
    await screen.findByRole("heading", { name: "Questions and sections" });
    identity.value = { status: "visitor", principal: null };
    rerender(<PaperPage id="p-1" mode="edit" />);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/login?next=" + encodeURIComponent("/institution/papers/p-1/edit")));
  });

  it("keeps unsaved work for the same account, hidden until it signs in again", async () => {
    const { rerender } = render(<PaperPage id="p-1" mode="edit" />);
    await edited();
    identity.value = { status: "visitor", principal: null };
    rerender(<PaperPage id="p-1" mode="edit" />);
    expect(await screen.findByText("Sign in again to continue")).toBeVisible();
    expect(screen.queryByLabelText("Examination title")).toBeNull();
    expect(router.replace).not.toHaveBeenCalled();
    identity.value = signedIn("a");
    rerender(<PaperPage id="p-1" mode="edit" />);
    expect(await screen.findByLabelText("Examination title")).toHaveValue("Private paper edited");
  });

  it("never shows one account's unsaved paper to another", async () => {
    const { rerender } = render(<PaperPage id="p-1" mode="edit" />);
    await edited();
    identity.value = { status: "visitor", principal: null };
    rerender(<PaperPage id="p-1" mode="edit" />);
    await screen.findByText("Sign in again to continue");
    routes["institution/papers/p-1"] = () => {
      throw new IdentityError(404, "Paper was not found.");
    };
    identity.value = signedIn("b");
    rerender(<PaperPage id="p-1" mode="edit" />);
    expect(await screen.findByText("The unsaved paper was closed")).toBeVisible();
    expect(await screen.findByText("This paper is not available")).toBeVisible();
    expect(document.body.textContent).not.toContain("Private paper");
  });

  it("names the paper before discarding it, and offers no creation once access has ended", async () => {
    setNavigation({ path: "/institution/papers" });
    const row = { id: "p-1", edit: 3, title: "Private paper", category: "NEET", subjects: [], updatedAt: "2026-12-23T09:00:00Z", method: "MANUAL", presented: 1, total: 100, status: "DRAFT" };
    routes["institution/papers?offset=0"] = () => ({ items: [row], total: 1, limit: 20, offset: 0 });
    const { unmount } = render(<PaperPage mode="library" />);
    expect(await screen.findByText("1 question · 1 mark")).toBeVisible();
    expect(screen.getByText("Draft")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Discard" }));
    const dialog = screen.getByRole("dialog", { name: "Discard “Private paper”?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(identity.api.mock.calls.some(([path]) => String(path).endsWith("/discard"))).toBe(false);
    unmount();

    routes["institution/papers?offset=0"] = () => {
      throw new IdentityError(403, "Subscription inactive.", "subscription_inactive");
    };
    render(<PaperPage mode="library" />);
    expect(await screen.findByText("Your subscription is not active")).toBeVisible();
    expect(screen.queryByRole("link", { name: /Create Question Paper/ })).toBeNull();
    expect(screen.getByRole("link", { name: /9731567830/ })).toBeVisible();
  });
});
