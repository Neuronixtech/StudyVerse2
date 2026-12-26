import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { png as picturePng } from "./image.js";
import { mailLink } from "./mail.js";
import { csrf, indiaDate, publishedCategory, send } from "./owner.js";

/*
 * Database and question-media backup and restore (infrastructure/scripts/verify-backup-restore.sh).
 * The script runs this file twice: BACKUP_PHASE=seed against a disposable source stack, then,
 * after backing it up and restoring both parts into a completely fresh stack, BACKUP_PHASE=verify.
 * State passes between the phases through BACKUP_STATE (a file in the script's private work
 * directory). The Owner session comes from OWNER_SESSION_PROOF, which the script created in the
 * source database; it is restored with everything else.
 */
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const phase = process.env.BACKUP_PHASE;
const statePath = process.env.BACKUP_STATE!;
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
// A distinct, valid image per use: bytes after the PNG's end make a different asset.
const png = (label: string) => Buffer.concat([Buffer.from(PNG, "base64"), Buffer.from(label)]).toString("base64");
const paragraph = (text: string) => ({ kind: "paragraph", children: [{ kind: "text", text }] });
const math = (latex: string) => ({ kind: "math", latex });
const picture = (assetId: string, alt: string) => ({ kind: "image", assetId, alt });
const doc = (...blocks: object[]) => ({ v: 1, blocks });

type State = {
  ownerProof: string;
  questions: string[];
  /** Images institutions may see (stems, options, passages) and those they never may (solutions). */
  prompt: string[];
  solution: string[];
  other: { itemId: string; image: string };
  licensed: { email: string; password: string };
  unlicensed: { email: string; password: string };
  /** A paper finalized with one logo, which another has replaced since. */
  branded: { paper: object; id: string; printed: string; current: string };
  /** Its finished PDF documents: where each is served, and its checksum. */
  documents: { path: string; sha256: string }[];
};

async function ownerPage(browser: Browser, proof: string) {
  const origin = new URL(process.env.AUTH_PUBLIC_ORIGIN!);
  const context = await browser.newContext();
  await context.addCookies([{ name: "studyverse_session", value: proof, domain: origin.hostname, path: "/", httpOnly: true, sameSite: "Lax" }]);
  return context.newPage();
}
async function upload(request: APIRequestContext, categoryId: string, label: string) {
  return (await send<{ id: string }>(request, "post", "admin/question-bank/media", { categoryId, mimeType: "image/png", data: png(label) })).id;
}
async function publishQuestion(request: APIRequestContext, payload: object) {
  let q = await send<{ id: string; head: { id: string; edit: number } }>(request, "post", "admin/question-bank/questions", payload);
  q = await send(request, "post", `admin/question-bank/revisions/${q.head.id}/submit`, { expectedEdit: q.head.edit });
  q = await send(request, "post", `admin/question-bank/revisions/${q.head.id}/approve`, { expectedEdit: q.head.edit, acknowledgeSelfReview: true });
  q = await send(request, "post", `admin/question-bank/revisions/${q.head.id}/publish`, { expectedEdit: q.head.edit });
  return q.id;
}
async function placement(request: APIRequestContext, categoryId: string) {
  const paths = (await (await request.get(`/api/v1/taxonomy/paths?categoryId=${categoryId}&limit=5`)).json()) as { items: { versionId: string }[] };
  const versionId = paths.items[0]!.versionId;
  const [offering] = (await (await request.get(`/api/v1/taxonomy/versions/${versionId}/offerings`)).json()) as { id: string }[];
  const [chapter] = (await (await request.get(`/api/v1/taxonomy/offerings/${offering!.id}/chapters`)).json()) as { id: string }[];
  return { categoryId, versionId, offeringId: offering!.id, chapterId: chapter!.id };
}
async function institution(owner: Page, categoryId: string, t: string) {
  const email = "restore-" + randomUUID() + "@example.test";
  const created = await send<{ id: string; edit: number }>(owner.request, "post", "admin/institutions", { name: "Restore Academy " + t + randomUUID().slice(0, 4), contactEmail: email });
  await send(owner.request, "post", `admin/institutions/${created.id}/invitation`);
  const link = await mailLink(owner.request, email, "Set up your institution's Photon Educare account");
  const password = randomUUID();
  const visitor = await owner.context().browser()!.newContext();
  const accepted = await visitor.request.post("/api/v1/auth/institution-invitations/accept", {
    headers: csrf,
    data: { token: new URLSearchParams(link.hash.slice(1)).get("token"), newPassword: password },
  });
  expect(accepted.status()).toBe(204);
  await visitor.close();
  await send(owner.request, "put", `admin/institutions/${created.id}/categories`, { categoryIds: [categoryId], expectedEdit: created.edit });
  await send(owner.request, "post", `admin/institutions/${created.id}/periods`, { startDate: indiaDate(-1), endDate: indiaDate(60) });
  return { email, password };
}
async function signIn(browser: Browser, who: { email: string; password: string }) {
  const page = await (await browser.newContext()).newPage();
  await page.goto("/login");
  await page.getByLabel("Email address").fill(who.email);
  await page.locator('input[name="password"]').fill(who.password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/institution$/);
  return page;
}
/** Every <img> on the page decoded (a missing or refused image has no natural width). */
async function imagesRendered(page: Page, expected: number) {
  const images = page.locator("main img");
  await expect(images).toHaveCount(expected);
  await expect.poll(() => images.evaluateAll((all) => all.every((img) => (img as HTMLImageElement).complete && (img as HTMLImageElement).naturalWidth > 0))).toBe(true);
}

test("seed: published questions with images in stems, options, passages and solutions", async ({ browser }) => {
  test.skip(phase !== "seed", "run by verify-backup-restore.sh");
  test.setTimeout(180_000);
  const proof = process.env.OWNER_SESSION_PROOF!;
  const owner = await ownerPage(browser, proof);
  await owner.goto("/admin");
  await expect(owner).toHaveURL(/\/admin$/);
  const t = randomUUID().slice(0, 6);
  const neet = await publishedCategory(owner.request, "Restore NEET " + t, "Restore syllabus " + t);
  const jee = await publishedCategory(owner.request, "Restore JEE " + t, "Restore JEE syllabus " + t);
  const at = await placement(owner.request, neet);
  const prompt = [await upload(owner.request, neet, "stem"), await upload(owner.request, neet, "opt-a"), await upload(owner.request, neet, "opt-b"), await upload(owner.request, neet, "passage")];
  const solution = [await upload(owner.request, neet, "solution"), await upload(owner.request, neet, "guide")];
  const [stem, optA, optB, passageImage] = prompt as [string, string, string, string];
  const [solutionImage, guideImage] = solution as [string, string];
  const passage = await send<{ id: string }>(owner.request, "post", "admin/question-bank/passages", {
    categoryId: neet,
    title: "Circuit case study",
    body: doc(paragraph("A circuit has two resistors."), math("R = R_1 + R_2"), picture(passageImage, "Circuit diagram")),
  });
  const [a, b] = [randomUUID(), randomUUID()];
  const base = { ...at, structures: [] as string[], difficulty: "MEDIUM", language: "en", marks: "4", negativeMarks: "1", sources: [] };
  const questions = [
    await publishQuestion(owner.request, {
      ...base,
      format: "SINGLE",
      structures: ["DIAGRAM", "GRAPH"],
      body: doc(paragraph("Which graph matches the diagram?"), picture(stem, "Motion diagram")),
      options: [
        { id: a, body: doc(picture(optA, "Graph A")) },
        { id: b, body: doc(picture(optB, "Graph B")) },
      ],
      answer: { v: 1, kind: "single", optionId: a },
      solution: doc(paragraph("SECRET-RESTORE working"), math("v = u + at"), picture(solutionImage, "Worked graph")),
    }),
    await publishQuestion(owner.request, {
      ...base,
      format: "DESCRIPTIVE",
      structures: ["CASE_STUDY"],
      passageId: passage.id,
      passageOrder: 1,
      body: doc(paragraph("Find the total resistance."), math("\\frac{1}{R}")),
      options: [],
      answer: { v: 1, kind: "descriptive", guide: doc(paragraph("Marking guide"), picture(guideImage, "Guide figure")) },
      solution: doc(paragraph("SECRET-RESTORE series sum"), math("R = 10\\,\\Omega")),
    }),
  ];
  // A question of the other category, for the unlicensed institution.
  const jeeAt = await placement(owner.request, jee);
  const jeeImage = await upload(owner.request, jee, "jee-stem");
  const otherItem = await publishQuestion(owner.request, {
    ...base,
    ...jeeAt,
    format: "NUMERICAL",
    structures: ["DIAGRAM"],
    body: doc(paragraph("Read the scale."), picture(jeeImage, "Scale")),
    options: [],
    answer: { v: 1, kind: "numerical", value: "2.5" },
    solution: doc(paragraph("SECRET-RESTORE scale")),
  });
  // A finalized paper keeps the logo it was confirmed with, although it is no longer current.
  const licensed = await institution(owner, neet, t);
  const mine = (await signIn(browser, licensed)).request;
  const logo = (colour: [number, number, number], expectedEdit: number) =>
    send<{ logo: { id: string }; edit: number }>(mine, "post", "institution/branding/logo", {
      mimeType: "image/png",
      data: picturePng(240, 80, colour).toString("base64"),
      expectedEdit,
    });
  const { edit } = (await (await mine.get("/api/v1/institution/branding")).json()) as { edit: number };
  const printed = await logo([14, 103, 94], edit);
  const { head } = (await (await owner.request.get("/api/v1/admin/question-bank/questions/" + questions[1])).json()) as { head: { id: string } };
  const { id: paperId } = await send<{ id: string }>(mine, "post", "institution/papers", {
    categoryId: neet,
    versionId: at.versionId,
    title: "Restored paper",
    subtitle: "",
    instructions: "",
    subjects: [],
    examDate: null,
    minutes: 30,
    expectedEdit: 0,
    sections: [{ title: "Part A", instructions: "", marks: 200, negative: 0, questions: [{ revisionId: head.id }] }],
  });
  const readPaper = async () => (await (await mine.get("/api/v1/institution/papers/" + paperId)).json()) as { edit: number; digest: string; logo: { id: string } };
  const draft = await readPaper();
  await send(mine, "post", `institution/papers/${paperId}/finalize`, { expectedEdit: draft.edit, digest: draft.digest });
  const current = await logo([180, 30, 40], printed.edit);
  const paper = await readPaper();
  expect(paper.logo.id).toBe(printed.logo.id);
  // Its documents are files of their own, and part of the same backup.
  const folder = `institution/papers/${paperId}/documents`;
  await send(mine, "post", folder, { documents: ["PAPER", "SOLUTIONS", "KEY"].map((kind) => ({ kind, set: "A" })) });
  let made: { id: string; status: string }[] = [];
  await expect
    .poll(
      async () => {
        made = ((await (await mine.get("/api/v1/" + folder)).json()) as { items: typeof made }).items;
        return made.map((d) => d.status);
      },
      { timeout: 90_000 },
    )
    .toEqual(["READY", "READY", "READY"]);
  const documents: State["documents"] = [];
  for (const { id } of made) {
    const path = `/api/v1/${folder}/${id}/file`;
    documents.push({ path, sha256: sha256(await (await mine.get(path)).body()) });
  }
  const state: State = {
    documents,
    ownerProof: proof,
    questions,
    prompt,
    solution,
    other: { itemId: otherItem, image: jeeImage },
    licensed,
    branded: { paper, id: paperId, printed: printed.logo.id, current: current.logo.id },
    unlicensed: await institution(owner, jee, t),
  };
  await writeFile(statePath, JSON.stringify(state), { mode: 0o600 });
});

test("verify: the restored stack serves every question and image, only to those allowed", async ({ browser }) => {
  test.skip(phase !== "verify", "run by verify-backup-restore.sh");
  test.setTimeout(180_000);
  const state = JSON.parse(await readFile(statePath, "utf8")) as State;
  const owner = await ownerPage(browser, state.ownerProof);
  // The Owner sees each restored question render with its images, and the key on request.
  const [graphQuestion, caseStudy] = state.questions as [string, string];
  await owner.goto("/admin/question-bank/" + graphQuestion);
  await expect(owner.getByText("Which graph matches the diagram?")).toBeVisible();
  await imagesRendered(owner, 3);
  await owner.getByRole("button", { name: /Show answer key/ }).click();
  await expect(owner.getByLabel("Solution")).toContainText("SECRET-RESTORE working");
  await expect(owner.getByLabel("Solution").locator(".katex").first()).toBeVisible();
  await imagesRendered(owner, 4);
  await owner.goto("/admin/question-bank/" + caseStudy);
  await expect(owner.getByLabel("Passage")).toContainText("A circuit has two resistors.");
  await imagesRendered(owner, 1);
  for (const id of [...state.prompt, ...state.solution]) expect((await owner.request.get("/api/v1/admin/question-bank/media/" + id)).status(), id).toBe(200);
  // New uploads still work: the restored volume belongs to the API's user.
  const categoryId = ((await (await owner.request.get("/api/v1/admin/question-bank/questions/" + graphQuestion)).json()) as { category: { id: string } }).category.id;
  await upload(owner.request, categoryId, "after-restore-" + randomUUID());

  // The licensed institution sees the questions and their prompt images, never solution images.
  const licensed = await signIn(browser, state.licensed);
  await licensed.goto("/institution/question-bank");
  await expect(licensed.getByText("2 questions", { exact: true })).toBeVisible();
  await licensed.getByRole("button", { name: /Which graph matches the diagram/ }).click();
  const dialog = licensed.getByRole("dialog");
  await expect(dialog.locator("img")).toHaveCount(3);
  await expect.poll(() => dialog.locator("img").evaluateAll((all) => all.every((img) => (img as HTMLImageElement).naturalWidth > 0))).toBe(true);
  expect(await licensed.content()).not.toContain("SECRET-RESTORE");
  for (const id of state.prompt) expect((await licensed.request.get("/api/v1/institution/question-bank/media/" + id)).status(), id).toBe(200);
  for (const id of state.solution) expect((await licensed.request.get("/api/v1/institution/question-bank/media/" + id)).status(), id).toBe(404);
  expect((await licensed.request.get("/api/v1/institution/question-bank/media/" + state.other.image)).status()).toBe(404);
  expect((await licensed.request.get("/api/v1/admin/question-bank/media/" + state.solution[0])).status()).toBe(403);

  // The finalized paper is what it was, with its own logo; the current logo is another one.
  const { branded } = state;
  expect(await (await licensed.request.get("/api/v1/institution/papers/" + branded.id)).json()).toEqual(branded.paper);
  expect(await (await licensed.request.get("/api/v1/institution/branding")).json()).toMatchObject({ logo: { id: branded.current } });
  for (const id of [branded.printed, branded.current]) expect((await licensed.request.get("/api/v1/institution/branding/logos/" + id)).status(), id).toBe(200);
  await licensed.goto(`/institution/papers/${branded.id}/preview`);
  const logo = licensed.getByRole("img", { name: / logo$/ });
  await expect(logo).toHaveAttribute("src", new RegExp(branded.printed + "$"));
  await expect.poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(240);

  // Its documents are the very same files.
  for (const { path, sha256: sum } of state.documents) expect(sha256(await (await licensed.request.get(path)).body())).toBe(sum);

  // The institution licensed for the other category sees none of these images.
  const unlicensed = await signIn(browser, state.unlicensed);
  for (const id of [...state.prompt, ...state.solution]) expect((await unlicensed.request.get("/api/v1/institution/question-bank/media/" + id)).status(), id).toBe(404);
  expect((await unlicensed.request.get("/api/v1/institution/question-bank/media/" + state.other.image)).status()).toBe(200);
  expect((await unlicensed.request.get("/api/v1/institution/branding/logos/" + branded.printed)).status()).toBe(404);

  expect((await unlicensed.request.get(state.documents[0]!.path)).status()).toBe(404);

  // Signed out: nothing.
  const anonymous = (await browser.newContext()).request;
  expect((await anonymous.get("/api/v1/admin/question-bank/media/" + state.prompt[0])).status()).toBe(401);
  expect((await anonymous.get("/api/v1/institution/question-bank/media/" + state.prompt[0])).status()).toBe(401);
});
