import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { documentsJourney } from "./documents.js";
import { png } from "./image.js";
import { OWNER_SESSION, firstChapter, freshRateWindow, licensedInstitution, noteApiUse, publishQuestion, publishedCategory, send } from "./owner.js";

// Institution branding: logos chosen by an institution and by the Owner, how they look on a
// paper on a phone, a desktop and in the dark theme, and what finalized papers keep.
// The same institution then prepares PDF documents (documents.ts).
// Independent of every other test: it needs only the owner-setup project.
// One institution only: the journeys share the Owner's session, which may license ten in 15
// minutes. The API suite and the restore rehearsal cover access by other institutions.
test.use({ storageState: OWNER_SESSION });
test.afterEach(noteApiUse);

const PHONE = { width: 390, height: 844 };
const TABLET = { width: 820, height: 1180 };
const DESKTOP = { width: 1280, height: 900 };
const fits = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);

const upload = (page: Page, buffer: Buffer, name = "logo.png", mimeType = "image/png") =>
  page.getByLabel("Logo file").setInputFiles({ name, mimeType, buffer });
/** The logo is decoded and keeps the proportions of the stored image. */
async function drawn(page: Page, ratio: number, within = page.locator("body")) {
  const logo = within.getByRole("img", { name: / logo$/ }).first();
  await expect(logo).toBeVisible();
  await expect.poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  const box = (await logo.boundingBox())!;
  expect(Math.abs(box.width / box.height - ratio)).toBeLessThan(0.1);
  return (await logo.getAttribute("src"))!;
}

test("an institution brands its papers; finalized papers keep the branding they were confirmed with, and print", async ({ page, browser }, info) => {
  test.setTimeout(360_000);
  page.setDefaultTimeout(20_000);
  await freshRateWindow(page);
  const t = randomUUID().slice(0, 6);
  const categoryId = await publishedCategory(page.request, "Branding " + t, "Branding syllabus " + t);
  const chapter = await firstChapter(page.request, categoryId);
  const { revisionId } = await publishQuestion(page.request, chapter, "Name the parts of a cell " + t);
  const { revisionId: second } = await publishQuestion(page.request, chapter, "Name the parts of a leaf " + t);
  const licensed = await licensedInstitution(page, browser, categoryId, t);
  const mine = licensed.page;
  mine.setDefaultTimeout(20_000);
  // Listening from the start: the browser can open its picker before a listener added later counts.
  mine.on("filechooser", () => {});
  const papers = "institution/papers";
  const { id } = await send<{ id: string }>(mine.request, "post", papers, {
    categoryId,
    versionId: chapter.versionId,
    title: "Branded test",
    subtitle: "",
    instructions: "",
    subjects: [],
    examDate: null,
    minutes: 30,
    expectedEdit: 0,
    setCount: 2,
    sections: [{ title: "Part A", instructions: "", marks: 200, negative: 0, rules: null, questions: [{ revisionId }, { revisionId: second }] }],
  });
  const saved = mine.getByRole("status").filter({ hasText: "Drafts and new papers" });
  const dialog = mine.getByRole("dialog");
  const preview = `/institution/papers/${id}/preview`;

  // ----- Upload: refusals first, then a wide logo, on a phone and with the keyboard -----
  await mine.setViewportSize(PHONE);
  await mine.goto("/institution");
  await expect(mine.getByText("No logo")).toBeVisible();
  await upload(mine, Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"), "logo.svg", "image/svg+xml");
  await expect(mine.getByText("Choose a PNG, JPEG or WebP image.")).toBeVisible();
  await upload(mine, Buffer.from("not an image"));
  await expect(mine.getByText(/^Upload a PNG, JPEG or WebP image/)).toBeVisible();
  await mine.getByRole("button", { name: "Upload logo" }).focus();
  const chooser = mine.waitForEvent("filechooser");
  await mine.keyboard.press("Enter");
  await (await chooser).setFiles({ name: "logo.png", mimeType: "image/png", buffer: png(600, 150, [14, 103, 94]) });
  await expect(saved).toHaveText("Logo saved. Drafts and new papers show it.");
  const first = await drawn(mine, 4);
  await fits(mine);

  // ----- The sample paper: white in the dark theme, and closed with the keyboard -----
  await mine.emulateMedia({ colorScheme: "dark" });
  await mine.evaluate(() => localStorage.setItem("theme", "dark"));
  for (const size of [PHONE, TABLET, DESKTOP]) {
    await mine.setViewportSize(size);
    await mine.reload();
    await mine.getByRole("button", { name: "Preview on a paper" }).click();
    await expect(dialog.getByRole("heading", { name: "Sample Examination Paper" })).toBeVisible();
    await drawn(mine, 4, dialog);
    await expect(dialog.getByText(/Powered by/)).toHaveCount(0);
    expect(await dialog.locator("article").evaluate((sheet) => getComputedStyle(sheet).backgroundColor)).toBe("rgb(255, 255, 255)");
    expect(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true);
    await fits(mine);
    await mine.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  }

  // ----- A draft shows it; a preview from before the Owner's change cannot be finalized -----
  await mine.goto(preview);
  expect(await drawn(mine, 4)).toBe(first);
  await page.goto("/admin/institutions/" + licensed.id);
  const name = "Renamed Academy " + t;
  await page.getByLabel(/^Institution name/).fill(name);
  await page.getByRole("button", { name: "Save name" }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await upload(page, png(200, 200, [180, 30, 40]));
  await expect(page.getByText("Logo replaced. Drafts and new papers show it.")).toBeVisible();
  await drawn(page, 1);
  await page.getByRole("button", { name: "Preview on a paper" }).click();
  await expect(page.getByRole("dialog").getByText(name)).toBeVisible();
  await page.keyboard.press("Escape");
  const confirm = async () => {
    await mine.getByRole("button", { name: "Finalize paper" }).click();
    await expect(dialog).toContainText("It keeps the name and logo shown on this page");
    await dialog.getByRole("button", { name: "Finalize paper" }).click();
  };
  await confirm();
  await expect(mine.getByText("Not finalized: the paper has changed")).toBeVisible();
  await mine.getByRole("button", { name: "Show the latest version" }).click();
  await expect(mine.locator("article").getByText(name)).toBeVisible();
  const printed = await drawn(mine, 1);
  expect(printed).not.toBe(first);
  await confirm();
  await expect(mine.getByText("Paper finalized.")).toBeVisible();

  // ----- Every set carries it, and later changes do not reach it -----
  const bytes = await (await mine.request.get(printed)).body();
  await mine.goto("/institution");
  await expect(mine.getByRole("button", { name: "Replace logo" })).toBeVisible();
  await upload(mine, png(300, 100, [20, 40, 160]));
  await expect(saved).toHaveText("Logo replaced. Drafts and new papers show it.");
  await mine.getByRole("button", { name: "Remove logo" }).click();
  await expect(dialog).toContainText("Papers that are already finalized keep their logo.");
  await dialog.getByRole("button", { name: "Remove logo" }).click();
  await expect(mine.getByText("No logo")).toBeVisible();
  await expect(mine.getByRole("button", { name: "Upload logo" })).toBeFocused();
  await mine.goto(preview);
  for (const set of ["A", "B"]) {
    await mine.getByRole("radio", { name: "Set " + set }).click();
    expect(await drawn(mine, 1)).toBe(printed);
    await expect(mine.locator("article").getByText(name)).toBeVisible();
  }
  expect(await (await mine.request.get(printed)).body()).toEqual(bytes);
  // A copy is a new draft, so it has today's branding: no logo.
  const copy = await send<{ id: string }>(mine.request, "post", `${papers}/${id}/duplicate`, { requestKey: randomUUID() });
  await mine.goto(`/institution/papers/${copy.id}/preview`);
  await expect(mine.locator("article").getByText(name)).toBeVisible();
  await expect(mine.locator("article img")).toHaveCount(0);

  // ----- Visitors cannot read it -----
  expect((await (await browser.newContext({ storageState: { cookies: [], origins: [] } })).request.get(printed)).status()).toBe(401);

  // ----- PDF documents, with a request window of their own -----
  await noteApiUse();
  await freshRateWindow(page);
  await documentsJourney({ owner: page, browser, info, licensed, chapter, categoryId, questions: [{ revisionId }, { revisionId: second }], t });
  await licensed.context.close();
});
