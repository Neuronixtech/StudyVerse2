import { expect, test, type CDPSession, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

// The Owner's one-time setup code is spent by the passkey test, so later tests in this file reuse
// its virtual passkey. Tests run in order in one worker (playwright.config.ts: workers 1).
test.describe.configure({ mode: "serial" });
// A WebAuthn.Credential from the Chrome DevTools Protocol, replayed as-is.
let ownerPasskey: object | undefined;
const authenticatorOptions = {
  protocol: "ctap2",
  transport: "internal",
  hasResidentKey: true,
  hasUserVerification: true,
  isUserVerified: true,
  automaticPresenceSimulation: true,
} as const;

type MailpitMessage = { Subject: string; Text: string; HTML: string; From: { Name: string; Address: string } };

/** Waits for the identity email to `email`, checks its branding and returns its one-time link. */
async function mailLink(request: Page["request"], email: string, subject: string) {
  const mail = process.env.TEST_MAILPIT!;
  let messageId: string | undefined;
  await expect
    .poll(
      async () => {
        const response = await request.get(mail + "/api/v1/messages");
        const { messages } = (await response.json()) as { messages: { ID: string; To: { Address: string }[] }[] };
        messageId = messages.find((entry) => entry.To.some((to) => to.Address === email))?.ID;
        return Boolean(messageId);
      },
      { timeout: 20_000 },
    )
    .toBe(true);
  const message = (await (await request.get(mail + "/api/v1/message/" + messageId)).json()) as MailpitMessage;
  expect(message.Subject).toBe(subject);
  // The runner sees the sender settings only when it is given the backend's environment.
  if (process.env.AUTH_MAIL_FROM) expect(message.From.Address).toBe(process.env.AUTH_MAIL_FROM);
  if (process.env.AUTH_MAIL_FROM_NAME) expect(message.From.Name).toBe(process.env.AUTH_MAIL_FROM_NAME);
  const href = /https?:\/\/\S+#token=\S+/.exec(message.Text)?.[0];
  if (!href) throw new Error("The email has no one-time link");
  // The HTML part offers the same link as its button and as a copyable fallback.
  expect(message.HTML.split(`href="${href}"`)).toHaveLength(3);
  return new URL(href);
}

test("a learner verifies the emailed link and signs in with the chosen password", async ({ page, request }) => {
  const email = "learner-" + randomUUID() + "@example.test";
  const password = randomUUID();
  await page.goto("/signup");
  await page.getByLabel("Full name").fill("Browser Learner");
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Send verification link" }).click();
  await expect(page.getByText("If this email is eligible", { exact: false })).toBeVisible();

  const link = await mailLink(request, email, "Verify your Photon Educare account");
  expect(link.origin).toBe(process.env.AUTH_PUBLIC_ORIGIN);
  expect(link.pathname).toBe("/verify-email");
  await page.goto(link.href);
  await page.getByLabel("Full name").fill("Verified Learner");
  await page.getByLabel("New password").fill(password);
  await page.getByLabel("Confirm password").fill(password);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Verify your email" }).click();
  await expect(page.getByText("Email verified. You can now sign in.")).toBeVisible();
  await page.getByRole("link", { name: "Go to login" }).click();
  await page.getByLabel("Email address").fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  const session = await page.request.get("/api/v1/auth/session");
  expect((await session.json()).displayName).toBe("Verified Learner");
});

test("an owner enrolls a passkey and uses it again after logout", async ({ page, context }) => {
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: authenticatorOptions });
  for (const first of [true, false]) {
    await page.goto("/admin/login");
    await page.getByLabel("Email address").fill(process.env.TEST_OWNER_EMAIL!);
    await page.locator('input[name="password"]').fill(process.env.TEST_OWNER_PASSWORD!);
    if (first) {
      const setup = await readFile(process.env.TEST_OWNER_SETUP_FILE!, "utf8");
      await page.getByLabel("Setup or recovery code", { exact: false }).fill(setup.trim());
    }
    await page.getByRole("button", { name: "Admin console" }).click();
    if (first) {
      await expect(page.getByText("Passkey registered.", { exact: false })).toBeVisible();
      await page.getByRole("link", { name: "Continue to admin console" }).click();
    }
    await expect(page).toHaveURL(/\/admin$/);
    const principal = await (await page.request.get("/api/v1/auth/session")).json();
    expect(principal.administrative).toBe(true);
    expect(principal.roles).toContain("OWNER");
    const logout = await page.request.post("/api/v1/auth/logout", {
      headers: { Origin: process.env.AUTH_PUBLIC_ORIGIN!, "X-StudyVerse-Request": "1" },
      data: {},
    });
    expect(logout.ok()).toBe(true);
    expect((await page.request.get("/api/v1/auth/session")).status()).toBe(401);
  }
  ownerPasskey = (await cdp.send("WebAuthn.getCredentials", { authenticatorId })).credentials[0];
});

async function ownerLogin(page: Page, cdp: CDPSession) {
  expect(ownerPasskey, "the passkey test must run first").toBeDefined();
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: authenticatorOptions });
  await cdp.send("WebAuthn.addCredential", { authenticatorId, credential: ownerPasskey as never });
  await page.goto("/admin/login");
  await page.getByLabel("Email address").fill(process.env.TEST_OWNER_EMAIL!);
  await page.locator('input[name="password"]').fill(process.env.TEST_OWNER_PASSWORD!);
  await page.getByRole("button", { name: "Admin console" }).click();
  await expect(page).toHaveURL(/\/admin$/);
}

test("saving an unrelated Staff permission change keeps Photon Exam grants (Phase 3B)", async ({ page, context, browser }) => {
  // Before Phase 3B the Staff form listed only legacy keys, so this save silently removed question.read.
  await ownerLogin(page, await context.newCDPSession(page));
  const email = "staff-" + randomUUID() + "@example.test";
  await page.goto("/admin/staff");
  const invite = page.getByRole("form", { name: "Invite staff" });
  await invite.getByLabel("Work email").fill(email);
  await invite.getByRole("checkbox", { name: "Courses & lessons" }).check();
  await invite.getByRole("checkbox", { name: "Browse questions (no answers)" }).check();
  await invite.getByRole("button", { name: "Invite staff" }).click();

  const link = await mailLink(page.request, email, "You're invited to join Photon Educare");
  expect(link.pathname).toBe("/admin/invite");
  const staffContext = await browser.newContext();
  const staffPage = await staffContext.newPage();
  await staffPage.goto(link.href);
  const password = randomUUID();
  await staffPage.getByLabel("Full name").fill("Photon Staff");
  await staffPage.getByLabel("New password").fill(password);
  await staffPage.getByLabel("Confirm password").fill(password);
  await staffPage.getByRole("button", { name: "Accept your staff invitation" }).click();
  await expect(staffPage.getByText("Invitation accepted.", { exact: false })).toBeVisible();
  await staffContext.close();

  await page.reload();
  const form = page.getByRole("form", { name: "Permissions for Photon Staff" });
  await expect(form.getByRole("checkbox", { name: "Browse questions (no answers)" })).toBeChecked();
  await form.getByRole("checkbox", { name: "Learner records" }).check();
  const saved = page.waitForResponse((r) => r.request().method() === "PUT" && r.url().endsWith("/permissions"));
  await form.getByRole("button", { name: "Save permissions" }).click();
  expect((await saved).ok()).toBe(true);

  const staff = (await (await page.request.get("/api/v1/admin/staff")).json()) as {
    email: string;
    permissionOverrides: { effect: string; permission: { key: string } }[];
    effectivePermissions: string[];
  }[];
  const member = staff.find((entry) => entry.email === email);
  const allowed = member?.permissionOverrides.filter((o) => o.effect === "ALLOW").map((o) => o.permission.key);
  expect(allowed?.sort()).toEqual(["courses", "learners", "question.read"]);
  expect(member?.effectivePermissions).toEqual(expect.arrayContaining(["courses", "learners", "question.read"]));
});
