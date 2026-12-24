import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { OWNER_SESSION, freshRateWindow, licensedInstitution, noteApiUse, publishedCategory, send } from "./owner.js";

// Photon Exam Phase 6C: a blueprint from the console to an institution's paper. Independent of
// every other test: it needs only the owner-setup project, and continues that Owner session.
// The pattern below is made up for this test; it is no real examination's.
test.use({ storageState: OWNER_SESSION });
test.afterEach(noteApiUse);

const fits = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);

test("the Owner publishes a blueprint; a licensed institution makes, changes and keeps its own paper from it", async ({ page, browser }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(20_000);
  await freshRateWindow(page);
  const t = randomUUID().slice(0, 6);
  const category = "Practice " + t;
  const pattern = "Sample pattern " + t;
  const categoryId = await publishedCategory(page.request, category, "Practice syllabus " + t);
  const read = async <T>(path: string) => (await (await page.request.get("/api/v1/" + path)).json()) as T;
  const versionId = (await read<{ items: { versionId: string }[] }>("taxonomy/paths?categoryId=" + categoryId)).items[0].versionId;
  const outline = await read<{ subjects: { id: string; name: string; chapters: { id: string }[] }[] }>(`admin/blueprints/editions/${versionId}/outline`);
  const [subject] = outline.subjects;
  type Detail = { head: { id: string; edit: number } };
  const text = (value: string) => ({ v: 1, blocks: [{ kind: "paragraph", children: [{ kind: "text", text: value }] }] });
  async function publishQuestion(n: number) {
    let q = await send<Detail>(page.request, "post", "admin/question-bank/questions", {
      categoryId,
      versionId,
      offeringId: subject.id,
      chapterId: subject.chapters[0].id,
      format: "NUMERICAL",
      difficulty: "EASY",
      body: text(`Count the cells in dish ${n} of ${t}`),
      structures: [],
      solution: text("SECRET-SOLUTION: count each cell once."),
      answer: { v: 1, kind: "numerical", value: String(n) },
    });
    for (const action of ["submit", "approve", "publish"])
      q = await send<Detail>(page.request, "post", `admin/question-bank/revisions/${q.head.id}/${action}`, {
        expectedEdit: q.head.edit,
        ...(action === "approve" ? { acknowledgeSelfReview: true } : {}),
      });
  }
  for (const n of [1, 2, 3, 4]) await publishQuestion(n);

  // ----- The console: an empty draft, two sections with rules, and publication -----
  await page.goto("/admin/blueprints");
  await page.getByRole("button", { name: "New blueprint" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill(pattern);
  await dialog.getByLabel("Exam category").selectOption({ label: category });
  await dialog.getByLabel("Syllabus", { exact: true }).selectOption({ index: 1 });
  await dialog.getByRole("button", { name: "Create blueprint" }).click();
  await expect(page).toHaveURL(/\/admin\/blueprints\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("button", { name: "Publish version 1" })).toBeDisabled();
  await page.getByLabel("Description").fill("Made up for an automated test.");
  await page.getByLabel("Source and verification").fill("PRIVATE-SOURCE: test fixture.");
  await page.getByLabel("Duration (minutes)").fill("45");
  await page.getByRole("button", { name: "Add section", exact: true }).click();
  await page.getByLabel("Section title").fill("Part A");
  await page.getByLabel("Marks per question").fill("4");
  await page.getByLabel("Negative marks").fill("1");
  await page.getByRole("button", { name: "Add a rule", exact: true }).click();
  await page.getByLabel("Number of questions").fill("2");
  await page.getByRole("button", { name: "Add section", exact: true }).click();
  await page.getByLabel("Section title").fill("Part B");
  await page.getByLabel("Questions to answer").fill("1");
  await page.getByLabel("Marks per question").fill("2");
  await page.getByRole("button", { name: "Add a rule", exact: true }).click();
  await page.getByLabel("Number of questions").fill("3");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft saved.")).toBeVisible();
  await expect(page.getByText("Enter the maximum marks.")).toBeVisible();
  // Five questions are asked for, and four exist.
  await page.getByRole("button", { name: "Check question availability" }).click();
  await expect(page.getByText("Not enough questions for every section now")).toBeVisible();
  await page.getByLabel("Number of questions").fill("2");
  await page.getByRole("button", { name: "Use 10 marks" }).click();
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("The saved draft is complete.")).toBeVisible();
  await page.getByRole("button", { name: "Check question availability" }).click();
  await expect(page.getByText("Enough questions for every section")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await fits(page);
  await page.setViewportSize({ width: 1280, height: 900 });

  const licensed = await licensedInstitution(page, browser, categoryId, t);
  const mine = licensed.page;
  mine.setDefaultTimeout(20_000);
  await mine.goto("/institution/photon-expert");
  await expect(mine.getByText("No templates yet")).toBeVisible();
  await page.getByRole("button", { name: "Publish version 1" }).click();
  await dialog.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByText("Offered to licensed institutions")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save draft" })).toHaveCount(0);

  // ----- The institution, on a phone: preview, copy, draw and save -----
  await mine.setViewportSize({ width: 390, height: 844 });
  await mine.reload();
  await mine.getByRole("link", { name: "Preview " + pattern }).click();
  await expect(mine.getByRole("heading", { name: "What it contains" })).toBeVisible();
  // The list left behind stays in the document, hidden.
  await expect(mine.getByText("4 questions · 3 to answer · 10 marks · 45 minutes").filter({ visible: true })).toHaveCount(1);
  await expect(mine.getByText("Enough questions for every section")).toBeVisible();
  await expect(mine.getByText("PRIVATE-SOURCE")).toHaveCount(0);
  const templateUrl = mine.url();
  const templateId = templateUrl.split("/").at(-1)!;
  expect(await (await mine.request.get("/api/v1/institution/blueprints/" + templateId)).text()).not.toMatch(/PRIVATE-SOURCE|createdBy|publishedBy/);
  await fits(mine);
  await mine.getByRole("link", { name: "Use this template" }).click();
  await expect(mine.getByLabel("Duration (minutes)")).toHaveValue("45");
  await expect(mine.getByLabel("Licensed category")).toBeDisabled();
  await mine.getByLabel("Examination title").fill("Practice test");
  await fits(mine);
  await mine.getByRole("button", { name: "Continue to questions" }).click();
  const status = (value: string) => expect(mine.getByRole("status").filter({ hasText: value })).toBeVisible();
  await mine.getByRole("button", { name: "Draw all 2 unfinished sections" }).click();
  await status("4 questions drawn for 2 sections.");
  await expect(mine.getByText("4 questions · 3 to answer · 10 of 10 marks")).toBeVisible();
  await fits(mine);
  await mine.getByRole("button", { name: "Save Draft" }).click();
  await expect(mine).toHaveURL(/\/papers\/[^/]+\/edit$/);
  await expect(mine.getByText("Your saved paper follows the template.")).toBeVisible();
  const paperId = mine.url().split("/").at(-2)!;
  const paperPath = "/api/v1/institution/papers/" + paperId;
  const saved = async () => (await (await mine.request.get(paperPath)).json()) as { changes: string[]; template: { offered: boolean }; sections: { questions: { revisionId: string }[] }[] };
  const first = await saved();
  expect(first.changes).toEqual([]);

  // ----- Customized: decided by the server, and never written back to the blueprint -----
  await mine.setViewportSize({ width: 1280, height: 900 });
  await mine.getByRole("button", { name: /Examination details/ }).click();
  await mine.getByLabel("Duration (minutes)").fill("60");
  await mine.getByRole("button", { name: "Save Draft" }).click();
  await expect(mine.getByText("Customized", { exact: true })).toBeVisible();
  await expect(mine.getByText("Changed from the template: duration.")).toBeVisible();
  await page.reload();
  await expect(page.getByText("4 questions · 3 to answer · 10 marks · 45 minutes")).toBeVisible();

  // ----- A second version replaces the first; the paper is not affected -----
  await page.getByRole("button", { name: "New version" }).click();
  await dialog.getByRole("button", { name: "Start draft" }).click();
  await expect(page.getByRole("heading", { name: /^Version 2/ })).toBeVisible();
  await page.getByLabel("Duration (minutes)").fill("50");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("The saved draft is complete.")).toBeVisible();
  // Someone who opened the first version just before it is replaced keeps their work.
  await mine.goto("/institution/papers/new?template=" + templateId);
  await mine.getByLabel("Examination title").fill("Started too late");
  await page.getByRole("button", { name: "Publish version 2" }).click();
  await expect(dialog).toContainText("It replaces version 1.");
  await dialog.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByText("Offered to licensed institutions")).toBeVisible();
  await page.getByRole("button", { name: /Version 1/ }).click();
  await expect(page.getByText("Replaced by version 2.")).toBeVisible();
  await mine.getByRole("button", { name: "Save Draft" }).click();
  await expect(mine.getByText("Not saved: the template is no longer offered")).toBeVisible();
  await mine.getByRole("button", { name: "Save without the template" }).click();
  await expect(mine).toHaveURL(/\/papers\/[^/]+\/edit$/);
  await expect(mine.getByText(/^Photon Expert ·/)).toHaveCount(0);
  await mine.goto(templateUrl);
  await expect(mine.getByText("This template is not available")).toBeVisible();
  const later = await saved();
  expect(later.sections).toEqual(first.sections);
  expect(later.template.offered).toBe(false);

  await mine.goto("/institution/papers");
  const entry = mine.getByRole("listitem").filter({ hasText: "Practice test" });
  await expect(entry).toContainText("Photon Expert · " + pattern);
  await expect(entry.getByText("Customized", { exact: true })).toBeVisible();

  // ----- Access: a revoked category, then an ended subscription -----
  const institution = await read<{ edit: number; periods: { id: string; state: string }[] }>("admin/institutions/" + licensed.id);
  const { edit } = await send<{ edit: number }>(page.request, "put", `admin/institutions/${licensed.id}/categories`, { categoryIds: [], expectedEdit: institution.edit });
  await mine.goto("/institution/photon-expert");
  await expect(mine.getByText("No templates yet")).toBeVisible();
  expect((await mine.request.get(paperPath)).status()).toBe(404);
  await send(page.request, "put", `admin/institutions/${licensed.id}/categories`, { categoryIds: [categoryId], expectedEdit: edit });
  await mine.reload();
  await expect(mine.getByRole("heading", { name: pattern })).toBeVisible();
  const running = institution.periods.find((p) => p.state === "active")!;
  await send(page.request, "post", `admin/institutions/${licensed.id}/periods/${running.id}/cancel`, { reason: "Cancelled in test" });
  await mine.reload();
  await expect(mine.getByText("Your subscription is not active")).toBeVisible();
  await expect(mine.getByText(pattern)).toHaveCount(0);
  await licensed.context.close();
});
