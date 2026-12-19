import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mailLink } from "./mail.js";

/** Registers a learner through the emailed verification link and signs them in. */
async function registerLearner(page: Page, request: APIRequestContext) {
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
}

test("a learner verifies the emailed link and signs in with the chosen password", async ({ page, request }) => {
  await registerLearner(page, request);
});

test("a signed-in learner is refused taxonomy administration and institution access", async ({ page, request }) => {
  await registerLearner(page, request);
  expect((await page.request.get("/api/v1/admin/taxonomy/syllabi")).status()).toBe(403);
  expect((await page.request.get("/api/v1/taxonomy/paths")).status()).toBe(403);
  const institution = await page.request.get("/api/v1/institution/account");
  expect(institution.status()).toBe(403);
  expect((await institution.json()).code).toBe("institution_only");
  expect((await page.request.get("/api/v1/admin/institutions")).status()).toBe(403);
});
