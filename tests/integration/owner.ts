import { expect, type APIRequestContext, type Browser, type CDPSession, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { mailLink } from "./mail.js";

/*
 * Shared fixtures for the browser suites. The Owner's one-time setup code is spent once, by the
 * owner-setup project (owner.setup.ts), which every suite depends on. It leaves behind:
 *   - the Owner's virtual passkey, so a test can sign the Owner in again on its own, and
 *   - one signed-in Owner session, for tests that must not spend a sign-in attempt
 *     (sign-in allows 5 attempts per address in 15 minutes, as in production).
 * Both live under test-results/ (git-ignored, emptied at the start of every run) and hold only
 * throwaway credentials for the disposable test database.
 */
const AUTH_DIR = fileURLToPath(new URL("./test-results/.auth/", import.meta.url));
export const OWNER_PASSKEY = AUTH_DIR + "owner-passkey.json";
export const OWNER_SESSION = AUTH_DIR + "owner-session.json";
const LAST_API_USE = AUTH_DIR + "last-api-use";

export const authenticatorOptions = {
  protocol: "ctap2",
  transport: "internal",
  hasResidentKey: true,
  hasUserVerification: true,
  isUserVerified: true,
  automaticPresenceSimulation: true,
} as const;

async function save(path: string, content: string) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, content, { mode: 0o600 });
}
/** Saves the virtual credential (with its signature counter) for the next sign-in. */
export const saveOwnerPasskey = (credential: unknown) => save(OWNER_PASSKEY, JSON.stringify(credential));

/** Signs the Owner in with the enrolled passkey, in this page's own context. */
export async function ownerLogin(page: Page, cdp: CDPSession) {
  const credential: unknown = JSON.parse(await readFile(OWNER_PASSKEY, "utf8").catch(() => "null"));
  expect(credential, "the owner-setup project enrolls the Owner's passkey first").toBeTruthy();
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: authenticatorOptions });
  await cdp.send("WebAuthn.addCredential", { authenticatorId, credential: credential as never });
  await page.goto("/admin/login");
  await page.getByLabel("Email address").fill(process.env.TEST_OWNER_EMAIL!);
  await page.locator('input[name="password"]').fill(process.env.TEST_OWNER_PASSWORD!);
  await page.getByRole("button", { name: "Admin console" }).click();
  await expect(page).toHaveURL(/\/admin$/);
  // Keep the advanced signature counter, so the next replay is not refused as a cloned authenticator.
  await saveOwnerPasskey((await cdp.send("WebAuthn.getCredentials", { authenticatorId })).credentials[0]);
}

export const csrf = { Origin: process.env.AUTH_PUBLIC_ORIGIN!, "X-StudyVerse-Request": "1" };
export async function send<T>(request: APIRequestContext, method: "post" | "put", path: string, data: object = {}) {
  const response = await request[method]("/api/v1/" + path, { headers: csrf, data });
  expect(response.ok(), `${method.toUpperCase()} ${path}: ${response.status()}`).toBe(true);
  return (await response.json()) as T;
}
/** A category with one published syllabus edition (one subject, one chapter), built by the Owner. */
export async function publishedCategory(request: APIRequestContext, name: string, syllabus: string) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const category = await send<{ id: string }>(request, "post", "admin/taxonomy/categories", { name, slug });
  const subject = await send<{ id: string }>(request, "post", "admin/taxonomy/subjects", { name: "Biology " + slug, slug: "biology-" + slug });
  const programme = await send<{ id: string }>(request, "post", "admin/taxonomy/programmes", { categoryId: category.id });
  const created = await send<{ id: string }>(request, "post", "admin/taxonomy/syllabi", {
    programmeId: programme.id,
    academicYear: "2026-27",
    name: syllabus,
  });
  const version = await send<{ id: string }>(request, "post", `admin/taxonomy/syllabi/${created.id}/versions`);
  const offering = await send<{ id: string }>(request, "post", `admin/taxonomy/versions/${version.id}/offerings`, { subjectId: subject.id });
  await send(request, "post", `admin/taxonomy/offerings/${offering.id}/chapters`, { code: "ch-1", name: "Cell biology" });
  await send(request, "post", `admin/taxonomy/versions/${version.id}/activate`, { expectedEdit: 0 });
  return category.id;
}
type Detail = { edit: number; head: { id: string; edit: number } };
const paragraph = (value: string) => ({ v: 1, blocks: [{ kind: "paragraph", children: [{ kind: "text", text: value }] }] });
/** The first subject and chapter of a category's published edition. */
export async function firstChapter(request: APIRequestContext, categoryId: string) {
  const read = async <T>(path: string) => (await (await request.get("/api/v1/" + path)).json()) as T;
  const paths = await read<{ items: { versionId: string }[] }>("taxonomy/paths?categoryId=" + categoryId);
  const { versionId } = paths.items[0];
  const outline = await read<{ subjects: { id: string; chapters: { id: string }[] }[] }>(`admin/blueprints/editions/${versionId}/outline`);
  const [subject] = outline.subjects;
  return { categoryId, versionId, offeringId: subject.id, chapterId: subject.chapters[0].id };
}
async function publishHead(request: APIRequestContext, q: Detail) {
  for (const action of ["submit", "approve", "publish"])
    q = await send<Detail>(request, "post", `admin/question-bank/revisions/${q.head.id}/${action}`, {
      expectedEdit: q.head.edit,
      ...(action === "approve" ? { acknowledgeSelfReview: true } : {}),
    });
  return q;
}
/** An easy numerical question, taken through review to publication. */
export async function publishQuestion(request: APIRequestContext, at: Awaited<ReturnType<typeof firstChapter>>, prompt: string) {
  const q = await send<Detail & { id: string }>(request, "post", "admin/question-bank/questions", {
    ...at,
    format: "NUMERICAL",
    difficulty: "EASY",
    body: paragraph(prompt),
    structures: [],
    solution: paragraph("SECRET-SOLUTION: count each cell once."),
    answer: { v: 1, kind: "numerical", value: "7" },
  });
  return { id: q.id, revisionId: (await publishHead(request, q)).head.id };
}
/** Publishes a new version of a question, which replaces the one papers were made with. */
export async function republish(request: APIRequestContext, id: string) {
  const { edit } = (await (await request.get("/api/v1/admin/question-bank/questions/" + id)).json()) as Detail;
  return publishHead(request, await send<Detail>(request, "post", `admin/question-bank/questions/${id}/revisions`, { expectedEdit: edit }));
}
export const indiaDate = (days = 0) => new Date(Date.now() + 330 * 60_000 + days * 86_400_000).toISOString().slice(0, 10);

/** An institution licensed for one category with a running period; returns its signed-in page and id. */
export async function licensedInstitution(owner: Page, browser: Browser, categoryId: string, t: string) {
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

/*
 * The API allows each client address 240 requests a minute (a fixed window, as in production),
 * and every request of these suites comes from the same loopback address, so separate
 * addresses cannot isolate them. Suites that use most of a window record when they finished;
 * a later suite that needs its own budget waits until that window has certainly closed
 * (61 seconds after the last recorded use), and does not wait at all when run on its own.
 */
export const noteApiUse = () => save(LAST_API_USE, String(Date.now()));
export async function freshRateWindow(page: Page) {
  const last = Number(await readFile(LAST_API_USE, "utf8").catch(() => "0"));
  const wait = last + 61_000 - Date.now();
  if (wait > 0) await page.waitForTimeout(wait);
}
