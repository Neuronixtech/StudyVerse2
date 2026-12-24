import { expect, test, type Browser, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mailLink } from "./mail.js";
import { OWNER_SESSION, csrf, freshRateWindow, indiaDate, noteApiUse, publishedCategory, send } from "./owner.js";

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
  await send(owner.request, "put", `admin/institutions/${created.id}/categories`, {
    categoryIds: [categoryId],
    expectedEdit: created.edit,
  });
  await send(owner.request, "post", `admin/institutions/${created.id}/periods`, { startDate: indiaDate(-1), endDate: indiaDate(30) });
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/institution$/);
  return { id: created.id, page, context };
}

test("the Owner authors, reviews and publishes an MCQ; only a licensed, subscribed institution finds it", async ({ page, browser }) => {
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
  for (const [i, label] of labels.entries()) await form.getByLabel(`Option ${String.fromCharCode(65 + i)}: paragraph`).fill(label);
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
  // Publish two additional questions in the same independent fixture for manual selection.
  const placement = (await direct.json()).placement;
  const image = await send<{ id: string }>(page.request, "post", "admin/question-bank/media", {
    categoryId: neetId,
    mimeType: "image/png",
    data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  });
  const passage = await send<{ id: string }>(page.request, "post", "admin/question-bank/passages", {
    categoryId: neetId,
    title: "Cell observations",
    body: { v: 1, blocks: [{ kind: "paragraph", children: [{ kind: "text", text: "Observe the cell culture." }] }] },
  });
  type Detail = { edit: number; head: { id: string; edit: number } };
  const passagePins: { revisionId: string }[] = [];
  for (const n of [2, 3]) {
    const content = {
      v: 1,
      blocks: [
        { kind: "paragraph", children: [{ kind: "text", text: "Compute the cell count " + n }] },
        { kind: "math", latex: "x^2" },
        { kind: "image", assetId: image.id, alt: "Cell diagram" },
        { kind: "table", rows: [[[{ kind: "text", text: "Cell count" }]], [[{ kind: "text", text: String(n) }]]], header: true },
      ],
    };
    let q = await send<Detail>(page.request, "post", "admin/question-bank/questions", {
      categoryId: neetId,
      versionId: placement.syllabus.versionId,
      offeringId: placement.subject.id,
      chapterId: placement.chapter.id,
      format: "NUMERICAL",
      difficulty: "MEDIUM",
      body: content,
      structures: ["PASSAGE"],
      passageId: passage.id,
      passageOrder: n - 1,
      solution: { v: 1, blocks: [{ kind: "paragraph", children: [{ kind: "text", text: "SECRET-SOLUTION: count each cell once." }] }] },
      answer: { v: 1, kind: "numerical", value: String(n) },
    });
    for (const action of ["submit", "approve", "publish"])
      q = await send<Detail>(page.request, "post", `admin/question-bank/revisions/${q.head.id}/${action}`, {
        expectedEdit: q.head.edit,
        ...(action === "approve" ? { acknowledgeSelfReview: true } : {}),
      });
    passagePins.push({ revisionId: q.head.id });
  }
  const editor = licensed.page;
  // The three steps and the per-question options of the paper editor.
  const step = (name: string) =>
    editor.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: new RegExp(name) }).click();
  const options = (n: number) => editor.getByRole("button", { name: `Options for question ${n}`, exact: true }).click();
  const tabs = editor.getByRole("navigation", { name: "Sections" }).getByRole("button");
  const confirm = (name: string) => editor.getByRole("dialog").getByRole("button", { name, exact: true }).click();
  const saveAndPreview = async () => {
    await step("Review and preview");
    await editor.getByRole("button", { name: "Save and Preview" }).click();
    await expect(editor).toHaveURL(/\/preview$/);
  };
  await editor.goto("/institution/papers/new");
  await editor.getByLabel("Examination title").fill("Biology assessment");
  await editor.getByLabel("Licensed category").selectOption(neetId);
  await editor.getByLabel("Programme and syllabus").selectOption(placement.syllabus.versionId);
  await step("Questions and sections");
  await expect(editor.getByText("No questions selected in this section.")).toBeVisible();
  await editor.setViewportSize({ width: 390, height: 844 });
  expect(await editor.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await editor.getByLabel("Search").fill(marker);
  const checks = editor.getByRole("checkbox", { name: /^Select question: / });
  await expect(checks).toHaveCount(1);
  await checks.first().check();
  await editor.getByLabel("Search").fill("");
  await expect(checks).toHaveCount(3);
  await editor.setViewportSize({ width: 1280, height: 900 });
  await editor.getByRole("button", { name: "Filters", exact: true }).click();
  await expect(editor.getByLabel("Subject", { exact: true })).toBeVisible();
  await editor.getByRole("button", { name: "Filters", exact: true }).click();
  await editor.getByRole("checkbox", { name: /^Select question/, checked: false }).first().check();
  // Keep the previously filtered selection and add one numerical question.
  await expect(editor.getByRole("checkbox", { name: /^Select question/, checked: true })).toHaveCount(2);
  await editor.getByLabel("Marks per question").fill("2.50");
  await editor.getByRole("button", { name: "Add section", exact: true }).click();
  await editor.getByLabel("Section title").fill("Short answers");
  await editor.getByRole("button", { name: "Section up", exact: true }).click();
  await editor.getByRole("button", { name: "Save Draft", exact: true }).click();
  await expect(editor).toHaveURL(/\/papers\/[^/]+\/edit/);
  await editor.reload();
  await editor.getByRole("link", { name: "My Question Papers" }).click();
  await editor.getByRole("link", { name: "Edit draft" }).click();
  await expect(editor.getByText("2 questions · 2 to answer · 5 marks")).toBeVisible();
  await expect(tabs.first()).toHaveText(/^Short answers/);
  await expect(tabs.first()).toHaveAttribute("aria-current", "true");
  await editor.getByRole("button", { name: "Section settings" }).click();
  await expect(editor.getByLabel("Section title")).toHaveValue("Short answers");
  await tabs.nth(1).click();
  await editor.getByRole("button", { name: "Move question 1 down", exact: true }).click();
  await options(1);
  await editor.getByRole("button", { name: "Replace question 1", exact: true }).click();
  await editor.getByRole("checkbox", { name: /^Select question/, checked: false }).first().check();
  await expect(editor.getByRole("status").filter({ hasText: "Question replaced." })).toBeVisible();
  await options(1);
  await editor.getByLabel("Move to section").selectOption("0");
  await saveAndPreview();
  await expect(editor.getByRole("heading", { name: "Biology assessment" })).toBeVisible();
  await expect(editor.getByText("Powered by Photon Educare", { exact: true }).first()).toBeVisible();
  await expect(editor.getByRole("heading", { name: "Question 2" })).toBeVisible();
  expect(await editor.content()).not.toMatch(/SECRET-SOLUTION|NEET 2023/);
  const paper = editor
    .locator("article")
    .filter({ has: editor.getByRole("heading", { name: "Biology assessment" }) })
    .first();
  await expect(paper.locator(".katex").first()).toBeVisible();
  await expect(paper.getByRole("columnheader", { name: "Cell count" }).first()).toBeVisible();
  const diagram = paper.getByRole("img", { name: "Cell diagram" }).first();
  await diagram.scrollIntoViewIfNeeded();
  await expect.poll(() => diagram.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBe(1);
  await editor.setViewportSize({ width: 390, height: 844 });
  expect(await editor.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const previewUrl = editor.url(),
    paperId = previewUrl.split("/").at(-2);
  expect((await other.page.request.get("/api/v1/institution/papers/" + paperId)).status()).toBe(404);
  await other.context.close();

  // Cancelling the licensed institution's period removes access at once.
  const detail = (await (await page.request.get("/api/v1/admin/institutions/" + licensed.id)).json()) as {
    periods: { id: string; state: string }[];
  };
  const running = detail.periods.find((p) => p.state === "active");
  await send(page.request, "post", `admin/institutions/${licensed.id}/periods/${running?.id}/cancel`, { reason: "Cancelled in test" });
  expect((await licensed.page.request.get("/api/v1/institution/question-bank/questions/" + itemId)).status()).toBe(403);
  await licensed.page.goto("/institution/question-bank");
  await expect(licensed.page.getByText("Your subscription is not active")).toBeVisible();
  await editor.goto(previewUrl);
  await expect(editor.getByRole("heading", { name: "Biology assessment" })).toHaveCount(0);
  expect((await editor.request.get("/api/v1/institution/papers/" + paperId)).status()).toBe(403);
  await send(page.request, "post", `admin/institutions/${licensed.id}/periods`, { startDate: indiaDate(0), endDate: indiaDate(30) });
  await editor.reload();
  await expect(editor.getByRole("heading", { name: "Biology assessment" })).toBeVisible();
  await editor.getByRole("link", { name: "Edit draft" }).click();
  await step("Examination details");
  await editor.getByLabel("Examination title").fill("Revised biology assessment");
  await editor.getByRole("link", { name: "My Question Papers" }).click();
  await expect(editor.getByRole("dialog")).toContainText("Leave without saving?");
  await confirm("Cancel");
  await expect(editor).toHaveURL(/\/edit$/);
  await expect(editor.getByLabel("Examination title")).toHaveValue("Revised biology assessment");
  await step("Questions and sections");
  await editor.getByText(/^Selected \(\d+\)$/).click();
  await options(1);
  await editor.getByRole("button", { name: "Remove question 1", exact: true }).click();
  await confirm("Remove question");
  await editor.getByRole("button", { name: "Save Draft", exact: true }).click();
  await expect(editor.getByRole("status").filter({ hasText: "Draft saved." }).first()).toBeVisible();
  await editor.getByRole("link", { name: "My Question Papers" }).click();
  await expect(editor.getByRole("heading", { name: "Revised biology assessment" })).toBeVisible();
  await editor.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(editor.getByRole("dialog")).toContainText("Revised biology assessment");
  await confirm("Discard draft");
  await expect(editor.getByText("Draft discarded.", { exact: true })).toBeVisible();
  expect((await editor.request.get("/api/v1/institution/papers/" + paperId)).status()).toBe(404);
  // Save an unfinished layout, then publish a successor to its pinned question.
  const source: Detail = await (await page.request.get("/api/v1/admin/question-bank/questions/" + itemId)).json();
  const section = {
    title: "Unfinished",
    instructions: "",
    marks: 150,
    negative: 0,
    answerCount: 2,
    questions: [{ revisionId: source.head.id }],
  };
  const draft = {
    categoryId: neetId,
    versionId: placement.syllabus.versionId,
    expectedEdit: 0,
    title: "",
    subtitle: "",
    instructions: "",
    subjects: [],
    sections: [section],
  };
  const unfinished = await send<{ id: string; issues: string[] }>(editor.request, "post", "institution/papers", draft);
  expect(unfinished.issues.length).toBeGreaterThan(0);
  const draftPath = "institution/papers/" + unfinished.id;
  let next = await send<Detail>(page.request, "post", "admin/question-bank/questions/" + itemId + "/revisions", {
    expectedEdit: source.edit,
  });
  for (const action of ["submit", "approve", "publish"])
    next = await send<Detail>(page.request, "post", "admin/question-bank/revisions/" + next.head.id + "/" + action, {
      expectedEdit: next.head.edit,
      ...(action === "approve" ? { acknowledgeSelfReview: true } : {}),
    });
  const reopened = await editor.request.get("/api/v1/" + draftPath);
  expect(await reopened.json()).toMatchObject({ edit: 1, sections: [{ questions: [{ revisionId: source.head.id, content: null }] }] });
  const successor = { ...section, questions: [{ revisionId: next.head.id }] };
  expect(
    (
      await editor.request.put("/api/v1/" + draftPath, {
        headers: csrf,
        data: {
          ...draft,
          expectedEdit: 1,
          sections: [section, successor],
        },
      })
    ).status(),
  ).toBe(400);
  await send(editor.request, "put", draftPath, { ...draft, title: "Compose restart specimen", expectedEdit: 1, sections: [successor] });
  const reading = { ...section, questions: passagePins };
  const grouped = await send<{ id: string }>(editor.request, "post", "institution/papers", {
    ...draft,
    title: "Passage practice",
    sections: [reading, { ...reading, title: "Reading", questions: [] }],
  });
  await editor.goto("/institution/papers/" + grouped.id + "/edit");
  await editor.getByText("Selected (2)", { exact: true }).click();
  await editor.getByRole("button", { name: "Move question 1 later in its passage" }).click();
  expect(await editor.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await options(1);
  await editor.getByLabel("Move to section").selectOption("1");
  await saveAndPreview();
  await expect(editor.getByRole("heading", { name: "Question 2" })).toBeVisible();
  await expect(editor.getByText("Observe the cell culture.", { exact: true })).toHaveCount(1);
  const moved = await editor.request.get("/api/v1/institution/papers/" + grouped.id);
  expect(await moved.json()).toMatchObject({ sections: [{ questions: [] }, { questions: [passagePins[1], passagePins[0]] }] });

  // Each question belongs to one section: only that section's picker can remove it.
  await editor.setViewportSize({ width: 1280, height: 900 });
  const physics = "Section A – Physics";
  const empty = { ...section, answerCount: null, questions: [] };
  const shared = await send<{ id: string }>(editor.request, "post", "institution/papers", {
    ...draft,
    title: "Section ownership",
    sections: [{ ...empty, title: physics }, { ...empty, title: "Section B" }],
  });
  const sharedPath = "/api/v1/institution/papers/" + shared.id;
  const editUrl = "/institution/papers/" + shared.id + "/edit";
  const rowOf = (text: string) => editor.getByRole("listitem").filter({ has: editor.getByRole("button", { name: new RegExp(text) }) });
  const boxOf = (text: string) => rowOf(text).getByRole("checkbox", { name: /^Select question/ });
  const openSection = (index: number) => tabs.nth(index).click();
  const chosen = (n: number) => expect(editor.getByRole("heading", { name: `Selected questions (${n})`, exact: true })).toBeVisible();
  const ownedBy = async (text: string, owner: string) => {
    await expect(boxOf(text)).toBeDisabled();
    await expect(boxOf(text)).not.toBeChecked();
    await expect(rowOf(text).getByText("Already added to " + owner, { exact: true })).toBeVisible();
  };
  const saveDraft = async () => {
    await editor.getByRole("button", { name: "Save Draft", exact: true }).click();
    await expect(editor.getByRole("status").filter({ hasText: "Draft saved." })).toBeVisible();
  };
  const cell = "Compute the cell count ";
  await editor.goto(editUrl);
  await boxOf(marker).check();
  await openSection(1);
  await chosen(0);
  await ownedBy(marker, physics);
  // The unfinished section is reported once, in the list and not again in the notification.
  await saveDraft();
  await step("Review and preview");
  await expect(editor.getByText("Add more questions to Section B.")).toHaveCount(1);
  await step("Questions and sections");
  await boxOf(cell + 2).check();
  await boxOf(cell + 3).check();
  await chosen(2);
  await openSection(0);
  await expect(boxOf(marker)).toBeChecked();
  await ownedBy(cell + 2, "Section B");
  await ownedBy(cell + 3, "Section B");
  // Ownership follows the section when it moves, and survives saving and reloading.
  await editor.getByRole("button", { name: "Section settings" }).click();
  await editor.getByRole("button", { name: "Section down", exact: true }).click();
  await expect(tabs.nth(1)).toHaveAttribute("aria-current", "true");
  await expect(boxOf(marker)).toBeChecked();
  await saveDraft();
  await editor.reload();
  await expect(boxOf(cell + 2)).toBeChecked();
  await expect(boxOf(cell + 3)).toBeChecked();
  await ownedBy(marker, physics);
  // The same on a phone: the owner is named, the question stays locked and nothing overflows.
  await editor.setViewportSize({ width: 390, height: 844 });
  await expect(editor.getByLabel("Current section")).toHaveValue("0");
  await ownedBy(marker, physics);
  await expect(boxOf(cell + 2)).toBeChecked();
  expect(await editor.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await editor.setViewportSize({ width: 1280, height: 900 });
  // Removing the question where it belongs offers it to the other section.
  await openSection(1);
  // Not uncheck(): the box changes only after the confirmation.
  await boxOf(marker).click();
  await confirm("Remove question");
  await chosen(0);
  await openSection(0);
  await expect(boxOf(marker)).toBeEnabled();
  await boxOf(marker).check();
  await chosen(3);
  await openSection(1);
  await ownedBy(marker, "Section B");
  await openSection(0);
  await saveAndPreview();
  await expect(editor.getByRole("heading", { name: "Section ownership" })).toBeVisible();
  await expect(editor.getByRole("heading", { name: "Question 3" })).toBeVisible();
  await expect(editor.getByText(marker, { exact: false })).toHaveCount(1);
  await expect(editor.getByText("Observe the cell culture.", { exact: true })).toHaveCount(1);
  expect(await (await editor.request.get(sharedPath)).json()).toMatchObject({
    sections: [
      { title: "Section B", questions: [...passagePins, { revisionId: next.head.id }] },
      { title: physics, questions: [] },
    ],
  });

  // Random selection: rules beside a question picked by hand, kept with the paper.
  // The journey so far uses most of one request window, so this part starts with its own.
  await noteApiUse();
  await freshRateWindow(page);
  const random = await send<{ id: string }>(editor.request, "post", "institution/papers", {
    ...draft,
    title: "Random selection",
    sections: [{ ...empty, title: "Mixed" }],
  });
  const randomPath = "/api/v1/institution/papers/" + random.id;
  const status = (text: string) => expect(editor.getByRole("status").filter({ hasText: text })).toBeVisible();
  const refusal = editor.getByRole("alert").filter({ hasText: /^Nothing was/ });
  await editor.goto("/institution/papers/" + random.id + "/edit");
  await boxOf(marker).check();
  await editor.getByRole("radio", { name: "Draw at random" }).click();
  await editor.getByRole("button", { name: "Add a rule", exact: true }).click();
  await expect(editor.getByText("2 questions match, too few for this rule")).toBeVisible();
  await editor.getByLabel("Number of questions").fill("3");
  await editor.getByRole("button", { name: "Draw 3 questions", exact: true }).click();
  await expect(refusal).toContainText("Rule 1 needs 3 questions and 2 match. 1 matching question is already in this paper.");
  await chosen(1);
  // One place cannot take half of a shared passage.
  await editor.getByLabel("Number of questions").fill("1");
  await editor.getByRole("button", { name: "Draw 1 question", exact: true }).click();
  await expect(refusal).toContainText("whole passages do not add up to that number");
  await editor.getByLabel("Number of questions").fill("2");
  const answered = editor.waitForResponse((r) => r.url().endsWith("/institution/papers/draws") && r.ok());
  await editor.getByRole("button", { name: "Draw 2 questions", exact: true }).click();
  expect(await (await answered).text()).not.toMatch(/SECRET-SOLUTION|"answer"|"solution"|"reference"/);
  await status("2 questions drawn.");
  await chosen(3);
  await expect(editor.getByText("drawn at random")).toHaveCount(2);
  // Nothing else is published here: the same passage returns, and the hand-picked question stays.
  await editor.getByRole("button", { name: "Draw 2 questions again", exact: true }).click();
  await confirm("Draw again");
  await status("2 questions came back because too few others match.");
  await options(1);
  await editor.getByRole("button", { name: "Replace question 1 at random", exact: true }).click();
  await expect(refusal).toContainText("No other question like this one is available.");
  await saveDraft();
  await editor.reload();
  await chosen(3);
  await expect(editor.getByText("Rule 1 · 2 questions")).toBeVisible();
  await expect(editor.getByText("drawn at random")).toHaveCount(2);
  await editor.setViewportSize({ width: 390, height: 844 });
  await editor.getByRole("button", { name: "Edit rule 1", exact: true }).click();
  await editor.getByRole("radio", { name: "By difficulty" }).click();
  await editor.getByRole("button", { name: /^Topics, format/ }).click();
  expect(await editor.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const drawn = await (await editor.request.get(randomPath)).json();
  expect(drawn).toMatchObject({
    sections: [
      {
        rules: [{ count: 2 }],
        questions: [
          { revisionId: next.head.id, generationId: null },
          { ...passagePins[0], generationId: expect.any(String) },
          { ...passagePins[1], generationId: expect.any(String) },
        ],
      },
    ],
  });
  await editor.setViewportSize({ width: 1280, height: 900 });
  await editor.goto("/institution/papers");
  await expect(editor.getByText(/3 questions, some drawn at random/)).toBeVisible();
  await licensed.context.close();
});
