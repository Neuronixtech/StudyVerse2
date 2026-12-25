import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { OWNER_SESSION, firstChapter, freshRateWindow, indiaDate, licensedInstitution, noteApiUse, publishQuestion, publishedCategory, send } from "./owner.js";

// Photon Exam Phase 6E: several sets of one paper, and questions of earlier papers left out of
// new ones. Independent of every other test: it needs only the owner-setup project.
test.use({ storageState: OWNER_SESSION });
test.afterEach(noteApiUse);

const fits = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
const PHONE = { width: 390, height: 844 };
type Paper = { edit: number; digest: string; sets: { label: string; order: number[] }[]; sections: { questions: { itemId: string }[] }[] };

test("an institution prints several sets of a paper and leaves out questions of its earlier papers", async ({ page, browser }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(20_000);
  await freshRateWindow(page);
  const t = randomUUID().slice(0, 6);
  const syllabus = "Sets syllabus " + t;
  const categoryId = await publishedCategory(page.request, "Sets " + t, syllabus);
  const chapter = await firstChapter(page.request, categoryId);
  const { versionId } = chapter;
  const prompt = (n: number) => `Weigh sample ${n} of ${t}`;
  const bank: { id: string; revisionId: string }[] = [];
  for (const n of [1, 2, 3, 4, 5]) bank.push(await publishQuestion(page.request, chapter, prompt(n)));
  const licensed = await licensedInstitution(page, browser, categoryId, t);
  const other = await licensedInstitution(page, browser, categoryId, t);
  const mine = licensed.page;
  mine.setDefaultTimeout(20_000);
  const papers = "institution/papers";
  const section = { title: "Part A", instructions: "", marks: 200, negative: 0, rules: null as object[] | null };
  const draft = { categoryId, versionId, subtitle: "", instructions: "", subjects: [], examDate: indiaDate(30), minutes: 45, expectedEdit: 0 };
  const create = (title: string, numbers: number[], more: object = {}) =>
    send<{ id: string }>(mine.request, "post", papers, {
      ...draft,
      title,
      sections: [{ ...section, questions: numbers.map((n) => ({ revisionId: bank[n - 1].revisionId })) }],
      ...more,
    });
  const read = async (id: string) => (await (await mine.request.get(`/api/v1/${papers}/${id}`)).json()) as Paper;
  const step = (name: RegExp) => mine.getByRole("navigation", { name: "Steps" }).getByRole("button", { name }).click();
  const policy = mine.getByLabel("Questions used in your earlier papers");
  const status = mine.getByRole("status");
  const dialog = mine.getByRole("dialog");

  // An earlier paper used the first two questions. It is archived, which releases nothing.
  const earlier = await create("Earlier test", [1, 2]);
  const { edit, digest } = await read(earlier.id);
  await send(mine.request, "post", `${papers}/${earlier.id}/finalize`, { expectedEdit: edit, digest });
  await send(mine.request, "post", `${papers}/${earlier.id}/archive`);

  // ----- A new choice names the used question already in the paper, and leaves it there -----
  const paper = await create("Paper with sets", [1, 3, 4]);
  await mine.goto(`/institution/papers/${paper.id}/edit`);
  await step(/Examination details/);
  await expect(policy).toHaveValue("ALL");
  await policy.selectOption("Leave out questions used in the last 30 days");
  await expect(mine.getByText("1 question of this paper was used in the last 30 days")).toBeVisible();
  await expect(mine.getByText(/^Question 1\. Used in a paper on .*: Earlier test$/)).toBeVisible();
  await expect(mine.getByText("3 questions · 3 to answer")).toBeVisible();
  await mine.getByLabel("Number of sets").selectOption("3 sets: A, B and C");

  // The bank leaves both out, says so, and shows them without offering them.
  await step(/Questions and sections/);
  await expect(mine.getByText("2 matching questions are left out: used in the last 30 days.")).toBeVisible();
  const offered = mine.getByRole("checkbox", { name: /Select question/ });
  await expect(offered).toHaveCount(3);
  await mine.getByRole("button", { name: "Show them" }).click();
  await expect(offered).toHaveCount(5);
  await expect(mine.getByRole("checkbox", { name: new RegExp(prompt(2)) })).toBeDisabled();

  // Only the last unused question can take the place.
  await mine.getByRole("button", { name: "Replace question 1 with an unused one" }).click();
  await expect(status.filter({ hasText: "1 question replaced at random." })).toBeVisible();
  await expect(mine.getByText(/of this paper was used/)).toHaveCount(0);

  // ----- Every set can be read before the paper is finalized, and stays as it was read -----
  await step(/Review and preview/);
  await mine.getByRole("button", { name: "Save and Preview" }).click();
  await expect(mine).toHaveURL(/\/preview$/);
  const texts = mine.getByRole("article").getByText(/^Weigh sample/);
  const orders = async () => {
    const all: string[][] = [];
    for (const label of ["A", "B", "C"]) {
      await mine.getByRole("radio", { name: "Set " + label }).click();
      await expect(mine.getByRole("article").getByText("Set " + label, { exact: true })).toBeVisible();
      all.push(await texts.allTextContents());
    }
    return all;
  };
  const first = await orders();
  expect(first[0]).toEqual([5, 3, 4].map(prompt));
  expect(new Set(first.map((o) => o.join())).size).toBe(3);
  for (const o of first) expect([...o].sort()).toEqual([3, 4, 5].map(prompt));
  await mine.reload();
  expect(await orders()).toEqual(first);
  await mine.getByRole("button", { name: "Shuffle again" }).click();
  await expect.poll(async () => (await read(paper.id)).edit).toBe(3);
  await mine.reload();
  const chosen = await orders();
  expect(chosen[0]).toEqual(first[0]);
  await mine.getByText("Question numbers in each set").click();
  await expect(mine.getByRole("table").getByRole("row")).toHaveCount(4);
  const before = await read(paper.id);
  await mine.getByRole("button", { name: "Finalize paper" }).click();
  await expect(dialog).toContainText("Sets A, B and C keep the orders shown on this page.");
  await dialog.getByRole("button", { name: "Finalize paper" }).click();
  await expect(mine.getByText("Paper finalized.")).toBeVisible();
  await expect(mine.getByRole("button", { name: "Shuffle again" })).toHaveCount(0);
  expect(await orders()).toEqual(chosen);
  expect((await read(paper.id)).sets).toEqual(before.sets);

  // ----- On a phone: every question has been used once by now, however many sets were printed -----
  await mine.setViewportSize(PHONE);
  await fits(mine);
  const rules = [{ count: 2 }];
  const random = await create("Paper on a phone", [], { reuse: { policy: "USED", paperIds: [] }, sections: [{ ...section, rules, questions: [] }] });
  await mine.goto(`/institution/papers/${random.id}/edit`);
  await expect(mine.getByText("5 more are left out: used before.")).toBeVisible();
  await mine.getByRole("button", { name: "Draw 2 questions" }).click();
  await expect(mine.getByText("Nothing was drawn")).toBeVisible();
  await expect(mine.getByText(/none can be used\. 5 more questions match, but were used before and are left out\./)).toBeVisible();
  await fits(mine);
  // Naming only the archived paper frees the questions of the other one.
  await step(/Examination details/);
  await policy.selectOption("Leave out questions of previous papers I choose");
  await mine.getByRole("checkbox", { name: /Earlier test/ }).check();
  await fits(mine);
  await step(/Questions and sections/);
  await mine.getByRole("button", { name: "Draw 2 questions" }).click();
  await expect(status.filter({ hasText: "2 questions drawn." })).toBeVisible();
  await mine.getByRole("button", { name: "Save Draft" }).click();
  await expect(status.filter({ hasText: "Draft saved." })).toBeVisible();
  const drawn = (await read(random.id)).sections[0].questions.map((q) => q.itemId);
  for (const used of bank.slice(0, 2)) expect(drawn).not.toContain(used.id);

  // ----- The academic year is never guessed: it is offered once the Owner has entered its dates -----
  await step(/Examination details/);
  const year = "Leave out questions used in this academic year";
  await expect(policy.getByRole("option", { name: year })).toBeDisabled();
  await expect(mine.getByText(/The academic year cannot be chosen yet: Photon Educare has not entered its dates/)).toBeVisible();
  await fits(mine);
  await page.goto("/admin/taxonomy");
  await page.getByRole("tab", { name: "Syllabi" }).click();
  await page.getByText(syllabus).click();
  await page.getByRole("button", { name: "Enter dates" }).click();
  await page.getByLabel("Year starts on").fill(indiaDate(-100));
  await page.getByLabel("Year ends on").fill(indiaDate(200));
  await page.getByRole("button", { name: "Save dates" }).click();
  await expect(page.getByText(/^Academic year: /)).toBeVisible();
  await mine.reload();
  await step(/Examination details/);
  await policy.selectOption("Leave out every question used before");
  await expect(mine.getByText("2 questions of this paper were used before")).toBeVisible();
  await policy.selectOption(year);
  await expect(mine.getByText("2 questions of this paper were used in this academic year")).toBeVisible();
  await fits(mine);

  // ----- Another institution is offered everything -----
  const query = new URLSearchParams({ categoryId, versionId, reusePolicy: "USED" });
  const theirs = (await (await other.page.request.get(`/api/v1/institution/question-bank/questions?${query}`)).json()) as { total: number; excluded: number; items: { usage: unknown }[] };
  expect(theirs).toMatchObject({ total: 5, excluded: 0 });
  expect(theirs.items.every((q) => q.usage === null)).toBe(true);
  await licensed.context.close();
  await other.context.close();
});
