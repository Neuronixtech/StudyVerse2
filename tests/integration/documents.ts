import { expect, type Browser, type Page, type TestInfo } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { png } from "./image.js";
import { csrf, send, type firstChapter, type licensedInstitution } from "./owner.js";

// PDF documents of a finalized paper: asking for them, watching them, downloading them, and
// that nobody else can. Where the API runs without the renderer (the API job of CI) the page
// must say so instead; infrastructure/scripts/verify-compose.sh checks that its run made them.
//
// It continues the branding journey with the institution that journey licensed: the journeys
// share the Owner's session, which may license ten in 15 minutes, and together they do.
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };
type Documents = { available: boolean; items: { id: string | null; kind: string; set: string; status: string }[] };
const fits = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);

type Start = {
  owner: Page;
  browser: Browser;
  info: TestInfo;
  licensed: Awaited<ReturnType<typeof licensedInstitution>>;
  chapter: Awaited<ReturnType<typeof firstChapter>>;
  categoryId: string;
  questions: { revisionId: string }[];
  t: string;
};

/** Ends with the institution suspended. */
export async function documentsJourney({ owner: page, browser, info, licensed, chapter, categoryId, questions, t }: Start) {
  const mine = licensed.page;
  const branding = (await (await mine.request.get("/api/v1/institution/branding")).json()) as { edit: number };
  await send(mine.request, "post", "institution/branding/logo", { mimeType: "image/png", data: png(300, 200, [14, 103, 94]).toString("base64"), expectedEdit: branding.edit });
  const papers = "institution/papers";
  const content = {
    categoryId,
    versionId: chapter.versionId,
    title: "Unit test " + t,
    subtitle: "Class XII",
    instructions: "Answer every question.",
    subjects: [],
    examDate: null,
    minutes: 30,
    setCount: 2,
    sections: [{ title: "Section A", instructions: "", marks: 200, negative: 0, rules: null, questions }],
  };
  // Papers are printed in English only: a draft in another language says where, and is not finalized.
  const { id } = await send<{ id: string }>(mine.request, "post", papers, { ...content, subtitle: "\u0915\u0915\u094d\u0937\u093e XII", expectedEdit: 0 });
  const documents = `/api/v1/${papers}/${id}/documents`;
  await mine.goto(`/institution/papers/${id}/preview`);
  await expect(mine.getByRole("heading", { name: "PDF documents" })).toHaveCount(0);
  expect((await mine.request.get(documents)).status()).toBe(409);
  const read = async () => (await (await mine.request.get(`/api/v1/${papers}/${id}`)).json()) as { edit: number; digest: string; status: string };
  await expect(mine.getByText("This paper is not ready yet")).toBeVisible();
  await expect(mine.getByText(/in the subtitle\. Papers are printed in English only\./)).toBeVisible();
  await expect(mine.getByRole("button", { name: "Finalize paper" })).toHaveCount(0);
  await mine.setViewportSize(PHONE);
  await fits(mine);
  const wrong = await read();
  const refused = await mine.request.post(`/api/v1/${papers}/${id}/finalize`, { headers: csrf, data: { expectedEdit: wrong.edit, digest: wrong.digest } });
  expect(refused.status()).toBe(409);
  expect(((await refused.json()) as { code: string }).code).toBe("incomplete");
  expect((await read()).status).toBe("DRAFT");
  await send(mine.request, "put", `${papers}/${id}`, { ...content, expectedEdit: wrong.edit });
  const draft = await read();
  await send(mine.request, "post", `${papers}/${id}/finalize`, { expectedEdit: draft.edit, digest: draft.digest });

  await mine.setViewportSize(PHONE);
  await mine.reload();
  const card = mine.locator("section").filter({ has: mine.getByRole("heading", { name: "PDF documents" }) }).first();
  await expect(card.getByRole("region", { name: "Set B" })).toBeVisible();
  await fits(mine);
  const { available } = (await (await mine.request.get(documents)).json()) as Documents;
  if (!available) {
    await expect(card.getByText(/cannot be made at the moment/)).toBeVisible();
    await expect(card.getByRole("button", { name: "Prepare Answer key, set A" })).toBeDisabled();
    info.annotations.push({ type: "renderer", description: "not configured for this API" });
    return;
  }

  // ----- One, then all the others; the page needs no reload -----
  await card.getByRole("button", { name: "Prepare Answer key, set A" }).click();
  await expect(card.getByRole("button", { name: "Download Answer key, set A" })).toBeVisible({ timeout: 60_000 });
  await card.getByRole("button", { name: "Prepare all" }).click();
  await expect(card.getByText("Download PDF")).toHaveCount(6, { timeout: 90_000 });
  await fits(mine);
  await mine.setViewportSize(DESKTOP);
  await expect(card.getByText(/^1 page, \d+ KB$/)).toHaveCount(6);

  // ----- Each download is a PDF under its own name, and the same bytes every time -----
  const sums = new Set<string>();
  for (const set of ["A", "B"])
    for (const [button, name] of [
      ["Question paper", "Question paper"],
      ["Detailed solutions", "Solutions"],
      ["Answer key", "Answer key"],
    ]) {
      const waiting = mine.waitForEvent("download");
      await card.getByRole("button", { name: `Download ${button}, set ${set}` }).click();
      const download = await waiting;
      expect(download.suggestedFilename()).toBe(`Unit test ${t} - Set ${set} - ${name}.pdf`);
      const path = info.outputPath(`${set}-${name}.pdf`);
      await download.saveAs(path);
      const bytes = await readFile(path);
      expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
      sums.add(createHash("sha256").update(bytes).digest("hex"));
    }
  expect(sums.size).toBe(6);
  const { items } = (await (await mine.request.get(documents)).json()) as Documents;
  const file = `${documents}/${items[0].id}/file`;
  const again = await (await mine.request.get(file)).body();
  expect(sums).toContain(createHash("sha256").update(again).digest("hex"));

  // ----- Nobody else: not a visitor, not the Owner, not through the public folder -----
  const visitor = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  expect((await visitor.request.get(file)).status()).toBe(401);
  await visitor.close();
  expect((await page.request.get(file)).status()).toBe(403);
  await send(page.request, "post", `admin/institutions/${licensed.id}/suspend`, { reason: "End of the test" });
  expect((await mine.request.get(file)).status()).toBeGreaterThanOrEqual(401);
}
