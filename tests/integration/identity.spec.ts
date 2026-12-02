import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

test("a learner verifies the emailed link and signs in with the chosen password", async ({ page, request }) => {
  const email = "learner-" + randomUUID() + "@example.test";
  const password = randomUUID();
  await page.goto("/signup");
  await page.getByLabel("Full name").fill("Browser Learner");
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Send verification link" }).click();
  await expect(page.getByText("Check your inbox for a link to verify your email.")).toBeVisible();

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
  const message = await (await request.get(mail + "/api/v1/message/" + messageId)).json();
  const link = new URL(message.Text.trim().split(/\s+/).at(-1));
  expect(link.origin).toBe(process.env.AUTH_PUBLIC_ORIGIN);
  expect(link.pathname).toBe("/verify-email");
  await page.goto(link.href);
  await page.getByLabel("Full name").fill("Verified Learner");
  const newPassword = page.getByLabel("New password", { exact: true });
  const confirmation = page.getByLabel("Confirm password", { exact: true });
  await newPassword.fill(password);
  await confirmation.fill(password);
  await expect(newPassword).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Show password", exact: true }).click();
  await expect(newPassword).toHaveAttribute("type", "text");
  await expect(confirmation).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Show password confirmation" }).click();
  await expect(confirmation).toHaveAttribute("type", "text");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Verify your email" }).click();
  await expect(page.getByText("Email verified. You can now sign in.")).toBeVisible();
  await page.goto("/signup");
  await page.getByLabel("Full name").fill("Browser Learner");
  await page.getByLabel("Email address").fill(email.toUpperCase());
  await page.getByRole("button", { name: "Send verification link" }).click();
  await expect(page.getByText("This email is already registered.")).toBeVisible();
  await page.getByRole("link", { name: "Already registered? Log in" }).click();
  await page.getByLabel("Email address").fill(email);
  const loginPassword = page.getByLabel("Password", { exact: true });
  await loginPassword.fill(password);
  await page.getByRole("button", { name: "Show password" }).click();
  await expect(loginPassword).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "Hide password" }).click();
  await expect(loginPassword).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  const session = await page.request.get("/api/v1/auth/session");
  expect((await session.json()).displayName).toBe("Verified Learner");
});

test("an owner enrolls a passkey and uses it again after logout", async ({ page, context }) => {
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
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
});
