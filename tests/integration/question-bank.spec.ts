import { expect, test, type Browser, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mailLink } from "./mail.js";
import { OWNER_SESSION, csrf, freshRateWindow, indiaDate, publishedCategory, send } from "./owner.js";

// Photon Exam Phase 5: the central question bank across the admin UI, API, PostgreSQL and the
// institution browser. Independent of every other test: it needs only the owner-setup project,
// and continues the Owner session that project signed in (sign-in attempts per address are
// limited, as in production, and other suites use them).
test.use({ storageState: OWNER_SESSION });

/** An institution licensed for one category with a running period; returns its signed-in page and id. */
async function licensedInstitution(owner: Page, browser: Browser, categoryId: string, t: string) {
  const email = "bank-" + randomUUID() + "@example.test";
  const created = await send<{ id: string; edit: number }>(owner.request, "post", "admin/institutions", {
    name: "Bank Academy " + t + " " + randomUUID().slice(0, 4),
    contactEmail: email,
  });
  await send(owner.request, "post", `admin/institutions/${created.id}/invitation`);
  const link = await mailLink(owner.request, email, "Set up your institution's Photon Educare account");
  const password = randomUUID();
  // A clean context: never the Owner's saved session (signing in here would replace it).
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const accepted = await context.request.post("/api/v1/auth/institution-invitations/accept", {
    headers: csrf,
    data: { token: new URLSearchParams(link.hash.slice(1)).get("token"), newPassword: password },
  });
  expect(accepted.status()).toBe(204);
  await send(owner.request, "put", `admin/institutions/${created.id}/categories`, { categoryIds: [categoryId], expectedEdit: created.edit });
  await send(owner.request, "post", `admin/institutions/${created.id}/periods`, { startDate: indiaDate(-1), endDate: indiaDate(30) });
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/institution$/);
  return { id: created.id, page, context };
}

test("the Owner authors, reviews and publishes an MCQ; only a licensed, subscribed institution finds it", async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(20_000);
  // Its own request budget: waits only if an earlier suite in this run used the current window.
  await freshRateWindow(page);
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/admin$/);
  const t = randomUUID().slice(0, 6);
  const neet = "NEET " + t;
  const syllabus = "NEET syllabus " + t;
  const neetId = await publishedCategory(page.request, neet, syllabus);
  const jeeId = await publishedCategory(page.request, "JEE " + t, "JEE syllabus " + t);
  const marker = "Organelle" + t;

  // The Owner writes a single-correct question in the creation form, in the authoring order.
  await page.goto("/admin/question-bank");
  await page.getByRole("link", { name: "New question" }).click();
  // The list has its own category filter: wait for the form before choosing.
  await expect(page).toHaveURL(/\/admin\/question-bank\/new$/);
  const form = page.locator("form").filter({ has: page.getByRole("heading", { name: "Placement" }) });
  await form.getByLabel("Exam category").selectOption({ label: neet });
  await form.getByLabel("Syllabus", { exact: true }).selectOption({ label: `${syllabus} · 2026-27 · edition 1` });
  await form.getByLabel("Subject").selectOption({ index: 1 });
  await form.getByLabel("Chapter").selectOption({ label: "CH-1 · Cell biology" });
  await form.getByLabel("Question text: paragraph").fill(`${marker}: which organelle makes $\\ce{ATP}$?`);
  const labels = ["Mitochondrion", "Ribosome", "Nucleus", "Golgi body"];
  for (const [i, label] of labels.entries())
    await form.getByLabel(`Option ${String.fromCharCode(65 + i)}: paragraph`).fill(label);
  await form.getByRole("radio", { name: "Correct" }).first().check();
  await form.getByLabel("Solution: paragraph").fill("SECRET-SOLUTION: mitochondria make ATP.");
  await form.getByRole("button", { name: /Add source/ }).click();
  await form.getByLabel("Examination").fill("NEET");
  await form.getByLabel("Year").fill("2023");
  // The live preview shows the question, with mathematics rendered, and the key to the Owner.
  const preview = form.locator("aside");
  await expect(preview.getByText(marker, { exact: false })).toBeVisible();
  await expect(preview.locator(".katex").first()).toBeVisible();
  await expect(preview.getByLabel("Answer key")).toContainText("A");
  await form.getByRole("button", { name: "Create draft" }).click();
  await expect(page).toHaveURL(/\/admin\/question-bank\/[0-9a-f-]{36}$/);
  const itemId = page.url().split("/").at(-1)!;
  await expect(page.getByText("Draft", { exact: true }).first()).toBeVisible();

  // Review: the Owner confirms reviewing their own work, then publishes (recent sign-in).
  await page.getByRole("button", { name: "Submit for review" }).click();
  await page.getByRole("button", { name: "Approve" }).click();
  await page.getByRole("button", { name: "I reviewed it: approve" }).click();
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("button", { name: "Edit (new revision)" })).toBeVisible();
  await expect(page.getByText("Published", { exact: true }).first()).toBeVisible();

  // An institution licensed for NEET with a running period finds and previews it, without the key.
  const licensed = await licensedInstitution(page, browser, neetId, t);
  await licensed.page.getByRole("link", { name: "Browse questions" }).click();
  await expect(licensed.page).toHaveURL(/\/institution\/question-bank$/);
  await licensed.page.getByLabel("Search").fill(marker);
  await expect(licensed.page.getByText("1 question", { exact: true })).toBeVisible();
  await licensed.page.getByRole("button", { name: new RegExp(marker) }).click();
  const dialog = licensed.page.getByRole("dialog");
  await expect(dialog.getByText("Mitochondrion")).toBeVisible();
  await expect(dialog.getByLabel("Answer key")).toHaveCount(0);
  await expect(dialog.getByText("SECRET-SOLUTION")).toHaveCount(0);
  // Nothing in the page's HTML or serialized state carries the key or solution.
  expect(await licensed.page.content()).not.toMatch(/SECRET-SOLUTION|"answer"|"solution"/);
  const direct = await licensed.page.request.get("/api/v1/institution/question-bank/questions/" + itemId);
  expect(direct.status()).toBe(200);
  expect(await direct.text()).not.toMatch(/SECRET-SOLUTION|"answer"|"solution"/);
  // Institutions never reach administration, answers included.
  expect((await licensed.page.request.get("/api/v1/admin/question-bank/questions")).status()).toBe(403);

  // An institution licensed only for another category cannot see it, by search or by id.
  const other = await licensedInstitution(page, browser, jeeId, t);
  expect((await other.page.request.get("/api/v1/institution/question-bank/questions/" + itemId)).status()).toBe(404);
  const search = await other.page.request.get("/api/v1/institution/question-bank/questions?q=" + marker);
  expect((await search.json()).total).toBe(0);
  await other.context.close();

  // Cancelling the licensed institution's period removes access at once.
  const detail = (await (await page.request.get("/api/v1/admin/institutions/" + licensed.id)).json()) as {
    periods: { id: string; state: string }[];
  };
  const running = detail.periods.find((p) => p.state === "active");
  await send(page.request, "post", `admin/institutions/${licensed.id}/periods/${running?.id}/cancel`, { reason: "Cancelled in test" });
  expect((await licensed.page.request.get("/api/v1/institution/question-bank/questions/" + itemId)).status()).toBe(403);
  await licensed.page.reload();
  await expect(licensed.page.getByText("Your subscription is not active")).toBeVisible();
  await licensed.context.close();
});
