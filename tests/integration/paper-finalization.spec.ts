import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import {
  OWNER_SESSION,
  firstChapter,
  freshRateWindow,
  indiaDate,
  licensedInstitution,
  noteApiUse,
  publishQuestion,
  publishedCategory,
  republish,
  send,
} from "./owner.js";

// Photon Exam Phase 6D: papers chosen by hand, drawn at random and made from a Photon Expert
// template, from their draft to a finalized and an archived paper. Independent of every other
// test: it needs only the owner-setup project, and continues that Owner session.
test.use({ storageState: OWNER_SESSION });
test.afterEach(noteApiUse);

const fits = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };

test("an institution finalizes papers of every kind; they stay as confirmed, and can be copied, archived and found", async ({ page, browser }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(20_000);
  await freshRateWindow(page);
  const t = randomUUID().slice(0, 6);
  const categoryId = await publishedCategory(page.request, "Finals " + t, "Finals syllabus " + t);
  const chapter = await firstChapter(page.request, categoryId);
  const { versionId } = chapter;
  const prompt = (n: number) => `Count the cells in dish ${n} of ${t}`;
  const bank: { id: string; revisionId: string }[] = [];
  for (const n of [1, 2, 3, 4]) bank.push(await publishQuestion(page.request, chapter, prompt(n)));
  // A template of two questions, prepared through the API: the console has its own journey.
  const pattern = "Finals pattern " + t;
  const section = { title: "Part A", instructions: "", marks: 200, negative: 0, rules: [{ count: 2 }] };
  const blueprint = await send<{ id: string; edit: number }>(page.request, "post", "admin/blueprints", { name: pattern, categoryId, versionId });
  const version = await send<{ id: string; edit: number }>(page.request, "put", "admin/blueprints/versions/" + blueprint.id, {
    description: "",
    source: "Made up for an automated test.",
    subjects: [],
    minutes: 30,
    instructions: "",
    maximum: 400,
    sections: [section],
    expectedEdit: blueprint.edit,
  });
  const offered = await send<{ edit: number }>(page.request, "post", `admin/blueprints/versions/${version.id}/publish`, { expectedEdit: version.edit });

  const licensed = await licensedInstitution(page, browser, categoryId, t);
  const other = await licensedInstitution(page, browser, categoryId, t);
  const mine = licensed.page;
  mine.setDefaultTimeout(20_000);
  const papers = "institution/papers";
  const draft = {
    categoryId,
    versionId,
    subtitle: "",
    instructions: "Answer every question.",
    subjects: [],
    examDate: indiaDate(30),
    minutes: 45,
    expectedEdit: 0,
  };
  const create = (title: string, more: object) => send<{ id: string }>(mine.request, "post", papers, { ...draft, title, ...more });
  const sectionOf = (questions: object[]) => ({ ...section, rules: null, questions });
  const dialog = mine.getByRole("dialog");
  const finalize = () => mine.getByRole("button", { name: "Finalize paper" });
  const confirm = async () => {
    await finalize().click();
    await dialog.getByRole("button", { name: "Finalize paper" }).click();
  };
  const read = async (id: string) => (await (await mine.request.get(`/api/v1/${papers}/${id}`)).json()) as Record<string, unknown>;

  // ----- Chosen by hand: from the editor to the confirmation, changed in another tab meanwhile -----
  const byHand = { sections: [sectionOf(bank.slice(0, 2).map(({ revisionId }) => ({ revisionId })))] };
  const manual = await create("Cells by hand", byHand);
  await mine.goto(`/institution/papers/${manual.id}/edit`);
  await mine.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Review and preview/ }).click();
  await mine.getByRole("button", { name: "Save and Preview" }).click();
  await expect(mine).toHaveURL(/\/preview$/);
  await finalize().click();
  await expect(dialog).toContainText("The paper can never be edited or deleted afterwards.");
  await expect(dialog).toContainText("2 questions, 4 marks, 45 minutes");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await send(mine.request, "put", `${papers}/${manual.id}`, { ...draft, ...byHand, title: "Cells by hand, corrected", expectedEdit: 1 });
  await confirm();
  await expect(mine.getByText("Not finalized: the paper has changed")).toBeVisible();
  await mine.getByRole("button", { name: "Show the latest version" }).click();
  await expect(mine.getByRole("heading", { name: "Cells by hand, corrected" })).toBeVisible();
  await confirm();
  await expect(mine.getByText("Paper finalized.")).toBeVisible();
  await expect(mine.getByRole("link", { name: "Edit draft" })).toHaveCount(0);
  const confirmed = await read(manual.id);
  expect(confirmed).toMatchObject({ status: "FINAL", edit: 2 });
  expect(JSON.stringify(confirmed)).not.toMatch(/SECRET-SOLUTION|"answer"/);

  // ----- It stays as it was after a question in it was replaced in the bank -----
  await republish(page.request, bank[0].id);
  expect(await read(manual.id)).toEqual(confirmed);
  await mine.reload();
  await expect(mine.getByText(prompt(1))).toBeVisible();
  await mine.goto(`/institution/papers/${manual.id}/edit`);
  await expect(mine.getByText("“Cells by hand, corrected” is finalized")).toBeVisible();
  await expect(mine.getByRole("button", { name: "Save Draft" })).toHaveCount(0);

  // ----- A copy is a draft of its own, and says what it must replace -----
  // The first answer is lost on the way back. Trying again finds the copy already made.
  await mine.route("**/duplicate", async (route) => {
    await route.fetch();
    await route.abort();
  }, { times: 1 });
  await mine.getByRole("button", { name: "Duplicate" }).click();
  await expect(mine.getByText(/No answer arrived\./)).toBeVisible();
  await mine.getByRole("button", { name: "Duplicate" }).click();
  await expect(dialog).toContainText("1 question has been changed or withdrawn since.");
  await dialog.getByRole("button", { name: "Open the copy" }).click();
  await expect(mine).not.toHaveURL(new RegExp(manual.id));
  await expect(mine).toHaveURL(/\/edit$/);
  await expect(mine.getByRole("heading", { name: "Edit examination paper" }).filter({ visible: true })).toBeVisible();
  const copyId = mine.url().split("/").at(-2)!;
  expect(await read(copyId)).toMatchObject({ status: "DRAFT", title: "Cells by hand, corrected (copy)", edit: 1 });
  const { items } = await (await mine.request.get(`/api/v1/${papers}?q=corrected`)).json() as { items: { id: string }[] };
  expect(items.map((p) => p.id).sort()).toEqual([manual.id, copyId].sort());
  await mine.goto(`/institution/papers/${copyId}/preview`);
  await expect(mine.getByText("This paper is not ready yet")).toBeVisible();
  await expect(finalize()).toHaveCount(0);

  // ----- Drawn at random, finalized on a phone -----
  await mine.setViewportSize(PHONE);
  const rules = [{ count: 2 }];
  const drawn = await send<{ sections: { questions: { revisionId: string; generationId: string }[] }[] }>(mine.request, "post", papers + "/draws", {
    requestKey: randomUUID(),
    categoryId,
    versionId,
    subjects: [],
    sections: [{ questions: [], rules }],
  });
  const random = await create("Cells at random", {
    examDate: null,
    sections: [{ ...section, rules, questions: drawn.sections[0].questions.map(({ revisionId, generationId }) => ({ revisionId, generationId })) }],
  });
  await mine.goto(`/institution/papers/${random.id}/preview`);
  await finalize().click();
  await expect(dialog).toContainText("No date is entered, so the paper will not show it.");
  await fits(mine);
  await dialog.getByRole("button", { name: "Finalize paper" }).click();
  await expect(mine.getByText("Paper finalized.")).toBeVisible();
  await fits(mine);

  // ----- From a Photon Expert template, on the same phone -----
  await mine.goto("/institution/papers/new?template=" + version.id);
  await mine.getByLabel("Examination title").fill("Cells from a template");
  await mine.getByRole("button", { name: "Continue to questions" }).click();
  await mine.getByRole("button", { name: /^Draw / }).first().click();
  await expect(mine.getByRole("status").filter({ hasText: "2 questions drawn" })).toBeVisible();
  await mine.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Review and preview/ }).click();
  await mine.getByRole("button", { name: "Save and Preview" }).click();
  await expect(mine).toHaveURL(/\/preview$/);
  const expertId = mine.url().split("/").at(-2)!;
  await confirm();
  await expect(mine.getByText("Paper finalized.")).toBeVisible();
  await send(page.request, "post", `admin/blueprints/versions/${version.id}/withdraw`, { expectedEdit: offered.edit, reason: "Test" });
  await mine.reload();
  await expect(mine.getByText(`Photon Expert · ${pattern}, version 1`)).toBeVisible();
  await expect(mine.getByText("Customized", { exact: true })).toHaveCount(0);

  // ----- The library: found by status and title, archived and restored -----
  await mine.goto("/institution/papers");
  const entries = mine.getByRole("listitem").filter({ has: mine.getByRole("heading", { level: 2 }) });
  await expect(entries).toHaveCount(4);
  await fits(mine);
  await mine.setViewportSize(DESKTOP);
  await mine.getByLabel("Show").selectOption("Finalized");
  await expect(entries).toHaveCount(3);
  await expect(mine.getByText("Draft", { exact: true })).toHaveCount(0);
  await mine.getByLabel("Search by title").fill("random");
  await expect(entries).toHaveCount(1);
  await entries.getByRole("button", { name: "Archive" }).click();
  await expect(mine.getByText("Paper archived.")).toBeVisible();
  await expect(mine.getByText("No paper matches")).toBeVisible();
  await mine.getByLabel("Show").selectOption("Archived");
  await expect(entries).toHaveCount(1);
  await entries.getByRole("link", { name: "View" }).click();
  await expect(mine.getByText("Archived", { exact: true })).toBeVisible();
  await expect(mine.getByRole("heading", { name: "Question 2" })).toBeVisible();
  await mine.getByRole("button", { name: "Restore" }).click();
  await expect(mine.getByText("Paper restored to your finalized papers.")).toBeVisible();

  // ----- Other institutions, and the time without a subscription -----
  for (const id of [manual.id, random.id, expertId]) expect((await other.page.request.get(`/api/v1/${papers}/${id}`)).status()).toBe(404);
  await other.page.goto(`/institution/papers/${manual.id}/preview`);
  await expect(other.page.getByText("This paper is not available")).toBeVisible();
  await other.page.goto("/institution/papers");
  await expect(other.page.getByText("No question papers yet")).toBeVisible();
  const institution = (await (await page.request.get("/api/v1/admin/institutions/" + licensed.id)).json()) as { periods: { id: string; state: string }[] };
  const running = institution.periods.find((p) => p.state === "active")!;
  await send(page.request, "post", `admin/institutions/${licensed.id}/periods/${running.id}/cancel`, { reason: "Cancelled in test" });
  await mine.goto(`/institution/papers/${manual.id}/preview`);
  await expect(mine.getByText("Your subscription is not active")).toBeVisible();
  await expect(mine.getByText(prompt(1))).toHaveCount(0);
  await send(page.request, "post", `admin/institutions/${licensed.id}/periods`, { startDate: indiaDate(0), endDate: indiaDate(30) });
  await mine.reload();
  await expect(mine.getByText(prompt(1))).toBeVisible();
  expect(await read(manual.id)).toEqual(confirmed);
  await licensed.context.close();
  await other.context.close();
});
