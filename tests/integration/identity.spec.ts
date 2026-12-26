import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mailLink } from "./mail.js";
import { authenticatorOptions, freshRateWindow, indiaDate, noteApiUse, ownerLogin, publishedCategory, send } from "./owner.js";

// The owner-setup project (owner.setup.ts) enrolls the Owner's passkey with the one-time setup
// code before this file runs; each test here signs the Owner in with that passkey on its own.
// Tests run in order in one worker (playwright.config.ts: workers 1).
test.describe.configure({ mode: "serial" });
// These journeys use most of a request window; a later suite that needs its own waits for it.
test.afterEach(noteApiUse);

// Learner self-registration is closed in the institutional edition; its browser journey runs
// against a learner-edition build (learner.config.ts, *.learner.ts).

test("an owner signs in again with the enrolled passkey and signs out", async ({ page, context }) => {
  await ownerLogin(page, await context.newCDPSession(page));
  const principal = await (await page.request.get("/api/v1/auth/session")).json();
  expect(principal.administrative).toBe(true);
  expect(principal.roles).toContain("OWNER");
  const logout = await page.request.post("/api/v1/auth/logout", {
    headers: { Origin: process.env.AUTH_PUBLIC_ORIGIN!, "X-StudyVerse-Request": "1" },
    data: {},
  });
  expect(logout.ok()).toBe(true);
  expect((await page.request.get("/api/v1/auth/session")).status()).toBe(401);
});

test("saving an unrelated Staff permission change keeps Photon Exam grants (Phase 3B)", async ({ page, context, browser }) => {
  // Before Phase 3B the Staff form listed only legacy keys, so this save silently removed question.read.
  await ownerLogin(page, await context.newCDPSession(page));
  const email = "staff-" + randomUUID() + "@example.test";
  await page.goto("/admin/staff");
  const invite = page.getByRole("form", { name: "Invite staff" });
  await invite.getByLabel("Work email").fill(email);
  await invite.getByRole("checkbox", { name: "Courses & lessons" }).check();
  await invite.getByRole("checkbox", { name: "Browse questions (no answers)" }).check();
  await invite.getByRole("button", { name: "Invite staff" }).click();

  const link = await mailLink(page.request, email, "You're invited to join Photon Educare");
  expect(link.pathname).toBe("/admin/invite");
  const staffContext = await browser.newContext();
  const staffPage = await staffContext.newPage();
  await staffPage.goto(link.href);
  const password = randomUUID();
  await staffPage.getByLabel("Full name").fill("Photon Staff");
  await staffPage.getByLabel("New password").fill(password);
  await staffPage.getByLabel("Confirm password").fill(password);
  await staffPage.getByRole("button", { name: "Accept your staff invitation" }).click();
  await expect(staffPage.getByText("Invitation accepted.", { exact: false })).toBeVisible();
  await staffContext.close();

  await page.reload();
  const form = page.getByRole("form", { name: "Permissions for Photon Staff" });
  await expect(form.getByRole("checkbox", { name: "Browse questions (no answers)" })).toBeChecked();
  await form.getByRole("checkbox", { name: "Learner records" }).check();
  const saved = page.waitForResponse((r) => r.request().method() === "PUT" && r.url().endsWith("/permissions"));
  await form.getByRole("button", { name: "Save permissions" }).click();
  expect((await saved).ok()).toBe(true);

  const staff = (await (await page.request.get("/api/v1/admin/staff")).json()) as {
    email: string;
    permissionOverrides: { effect: string; permission: { key: string } }[];
    effectivePermissions: string[];
  }[];
  const member = staff.find((entry) => entry.email === email);
  const allowed = member?.permissionOverrides.filter((o) => o.effect === "ALLOW").map((o) => o.permission.key);
  expect(allowed?.sort()).toEqual(["courses", "learners", "question.read"]);
  expect(member?.effectivePermissions).toEqual(expect.arrayContaining(["courses", "learners", "question.read"]));
});

// Phase 4: academic taxonomy through the real UI, API and PostgreSQL.
test("the Owner builds a syllabus; Staff with taxonomy.manage edits it until revoked", async ({
  page,
  context,
  browser,
}) => {
  test.setTimeout(240_000);
  await freshRateWindow(page);
  await ownerLogin(page, await context.newCDPSession(page));
  const t = randomUUID().slice(0, 6);
  const category = "Category " + t;
  const subject = "Subject " + t;
  const syllabus = "Syllabus " + t;

  // Catalogue entries, then a programme for the category.
  await page.goto("/admin/taxonomy");
  await page.getByRole("tab", { name: "Catalogue" }).click();
  const addCategory = page.getByRole("form", { name: "Add category" });
  await addCategory.getByLabel("Name").fill(category);
  await addCategory.getByRole("button", { name: "Add category" }).click();
  await expect(page.getByText(category, { exact: true })).toBeVisible();
  await page.getByLabel("Catalogue").selectOption("subjects");
  const addSubject = page.getByRole("form", { name: "Add subject" });
  await addSubject.getByLabel("Name").fill(subject);
  await addSubject.getByRole("button", { name: "Add subject" }).click();
  await expect(page.getByText(subject, { exact: true })).toBeVisible();

  await page.getByRole("tab", { name: "Programmes" }).click();
  const addProgramme = page.getByRole("form", { name: "Add programme" });
  await addProgramme.getByLabel("Exam category").selectOption({ label: category });
  await addProgramme.getByRole("button", { name: "Add programme" }).click();
  await expect(page.getByText(`${category} · Any board · All levels`)).toBeVisible();

  // Syllabus, draft edition, subject, chapter and topic.
  await page.getByRole("tab", { name: "Syllabi" }).click();
  const create = page.getByRole("form", { name: "Create syllabus" });
  // The category field searches the API as the Owner types; the programme waits for a choice.
  await expect(create.getByLabel("Programme")).toBeDisabled();
  const searched = page.waitForResponse((r) => {
    const url = new URL(r.url());
    return url.pathname === "/api/v1/admin/taxonomy/categories" && url.searchParams.get("q") === category;
  });
  await create.getByLabel("Exam category").fill(category);
  const found = await searched;
  expect(found.status()).toBe(200);
  const { items: matches } = (await found.json()) as { items: { id: string; name: string }[] };
  expect(matches.map((match) => match.name)).toEqual([category]);
  await create.getByRole("button", { name: category, exact: true }).click();
  await expect(create.getByLabel("Exam category")).toHaveValue(category);
  await expect(create.getByLabel("Programme")).toBeEnabled();
  await create.getByLabel("Programme").selectOption({ label: `${category} · Any board · All levels` });
  await create.getByLabel("Academic year").fill("2026-27");
  await create.getByLabel("Name").fill(syllabus);
  const creating = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/admin/taxonomy/syllabi"));
  await create.getByRole("button", { name: "Create syllabus" }).click();
  const made = await creating;
  expect(made.status()).toBe(201);
  expect(await made.json()).toMatchObject({ name: syllabus, programme: { category: { id: matches[0].id, name: category } } });
  await page.getByRole("button", { name: "New draft edition" }).click();
  await expect(page.getByRole("heading", { name: "Edition 1 Draft" })).toBeVisible();
  const addToEdition = page.getByRole("form", { name: "Add subject to edition" });
  await addToEdition.getByLabel("Add subject").selectOption({ label: subject });
  await addToEdition.getByRole("button", { name: "Add subject" }).click();
  const addChapter = page.getByRole("form", { name: "Add chapter" });
  await addChapter.getByLabel("New chapter code").fill("ch-1");
  await addChapter.getByLabel("New chapter name").fill("Kinematics");
  await addChapter.getByRole("button", { name: "Add chapter" }).click();
  const addTopic = page.getByRole("form", { name: "Add topic" });
  await addTopic.getByLabel("New topic code").fill("t1");
  await addTopic.getByLabel("New topic name").fill("Motion in a straight line");
  await addTopic.getByRole("button", { name: "Add topic" }).click();
  await expect(page.getByText("Motion in a straight line")).toBeVisible();

  // Everything shown after a reload comes from the server.
  await page.reload();
  await page.getByRole("button", { name: new RegExp(syllabus) }).click();
  await expect(page.getByText("Kinematics")).toBeVisible();
  await expect(page.getByText("Motion in a straight line")).toBeVisible();

  // Invite Staff with taxonomy.manage only.
  const email = "taxonomy-" + randomUUID() + "@example.test";
  await page.goto("/admin/staff");
  const invite = page.getByRole("form", { name: "Invite staff" });
  await invite.getByLabel("Work email").fill(email);
  await invite.getByRole("checkbox", { name: "Manage categories, syllabi and topic pools" }).check();
  await invite.getByRole("button", { name: "Invite staff" }).click();
  const link = await mailLink(page.request, email, "You're invited to join Photon Educare");

  const staffContext = await browser.newContext();
  const staffPage = await staffContext.newPage();
  await staffPage.goto(link.href);
  const password = randomUUID();
  await staffPage.getByLabel("Full name").fill("Taxonomy Staff");
  await staffPage.getByLabel("New password").fill(password);
  await staffPage.getByLabel("Confirm password").fill(password);
  await staffPage.getByRole("button", { name: "Accept your staff invitation" }).click();
  const setupCode = (await staffPage.locator("code").textContent())?.trim() ?? "";
  expect(setupCode).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const staffCdp = await staffContext.newCDPSession(staffPage);
  await staffCdp.send("WebAuthn.enable");
  await staffCdp.send("WebAuthn.addVirtualAuthenticator", { options: authenticatorOptions });
  await staffPage.goto("/admin/login");
  await staffPage.getByLabel("Email address").fill(email);
  await staffPage.locator('input[name="password"]').fill(password);
  await staffPage.getByLabel("Setup or recovery code", { exact: false }).fill(setupCode);
  await staffPage.getByRole("button", { name: "Admin console" }).click();
  await expect(staffPage.getByText("Passkey registered.", { exact: false })).toBeVisible();
  await staffPage.getByRole("link", { name: "Continue to admin console" }).click();

  // Shared exam categories are global: taxonomy.manage alone neither offers nor allows changing them.
  await staffPage.goto("/admin/taxonomy");
  await staffPage.getByRole("tab", { name: "Catalogue" }).click();
  await expect(staffPage.getByText("Exam categories are shared")).toBeVisible();
  await expect(staffPage.getByRole("form", { name: "Add category" })).toHaveCount(0);
  const listed = (await (
    await staffPage.request.get("/api/v1/admin/taxonomy/categories?q=" + encodeURIComponent(category))
  ).json()) as { items: { id: string; edit: number }[] };
  const [shared] = listed.items;
  const archive = await staffPage.request.post(`/api/v1/admin/taxonomy/categories/${shared.id}/archive`, {
    headers: { Origin: process.env.AUTH_PUBLIC_ORIGIN!, "X-StudyVerse-Request": "1" },
    data: { expectedEdit: shared.edit, acknowledgeImpact: true },
  });
  expect(archive.status()).toBe(403);

  // Permitted: Staff renames the chapter in the draft.
  await staffPage.goto("/admin/taxonomy");
  await staffPage.getByRole("button", { name: new RegExp(syllabus) }).click();
  await staffPage.getByRole("button", { name: "Edit Kinematics" }).click();
  const edit = staffPage.getByRole("form", { name: "Edit Kinematics" });
  await edit.getByLabel("Name").fill("Kinematics in one dimension");
  const renamed = staffPage.waitForResponse((r) => r.request().method() === "PATCH" && r.url().includes("/chapters/"));
  await edit.getByRole("button", { name: "Save" }).click();
  expect((await renamed).status()).toBe(200);
  await expect(staffPage.getByText("Kinematics in one dimension")).toBeVisible();

  // The Owner revokes the grant; the Staff member's next change is refused and nothing changes.
  await page.reload();
  const form = page.getByRole("form", { name: "Permissions for Taxonomy Staff" });
  await form.getByRole("checkbox", { name: "Manage categories, syllabi and topic pools" }).uncheck();
  const saved = page.waitForResponse((r) => r.request().method() === "PUT" && r.url().endsWith("/permissions"));
  await form.getByRole("button", { name: "Save permissions" }).click();
  expect((await saved).ok()).toBe(true);

  const add = staffPage.getByRole("form", { name: "Add topic" });
  await add.getByLabel("New topic code").fill("t2");
  await add.getByLabel("New topic name").fill("Added after revocation");
  const refused = staffPage.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/topics"));
  await add.getByRole("button", { name: "Add topic" }).click();
  // Changing a Staff member's permissions also ends their sessions (Phase 3B), so the refusal is
  // 401; a session that survived would get 403. Either way the screen stops offering the change.
  expect([401, 403]).toContain((await refused).status());
  await expect(add).toBeHidden();
  await staffContext.close();

  // The Owner still sees the edition unchanged by the refused request.
  await page.goto("/admin/taxonomy");
  await page.getByRole("button", { name: new RegExp(syllabus) }).click();
  await expect(page.getByText("Kinematics in one dimension")).toBeVisible();
  await expect(page.getByText("Added after revocation")).toHaveCount(0);

  // A category that is not in the catalogue yet: added from the syllabus form, with its first
  // programme created in place, and no draft value lost on the way.
  await page.goto("/admin/taxonomy");
  const fresh = "Unlisted " + t;
  const first = page.getByRole("form", { name: "Create syllabus" });
  await first.getByLabel("Academic year").fill("2026-27");
  await first.getByLabel("Name").fill("First " + syllabus);
  await first.getByLabel("Exam category").fill(fresh);
  await expect(first.getByText("No matching category.")).toBeVisible();
  await first.getByRole("button", { name: `Add “${fresh}”` }).click();
  await expect(first.getByText("Add the first programme for this category.", { exact: false })).toBeVisible();
  const adding = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/admin/taxonomy/programmes"));
  await first.getByRole("button", { name: "Add programme" }).click();
  const programme = (await (await adding).json()) as { id: string };
  await expect(first.getByLabel("Programme")).toHaveValue(programme.id);
  await expect(first.getByLabel("Academic year")).toHaveValue("2026-27");
  await expect(first.getByLabel("Name")).toHaveValue("First " + syllabus);
  const opening = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/admin/taxonomy/syllabi"));
  await first.getByRole("button", { name: "Create syllabus" }).click();
  const opened = await opening;
  expect(opened.status()).toBe(201);
  expect(await opened.json()).toMatchObject({ programme: { id: programme.id, category: { name: fresh } } });
  // Learners are refused these APIs too: covered by the learner-edition run (signup.learner.ts).
});

// Photon Exam Phase 4.1: an institution's access through the real UI, API, PostgreSQL and SMTP.
test("the Owner invites an institution; it sees only its licensed category until expiry, renewal and suspension", async ({
  page,
  context,
  browser,
}) => {
  test.setTimeout(180_000);
  // Together with the tests above, this one passes the 240 requests a minute the API allows.
  await freshRateWindow(page);
  await ownerLogin(page, await context.newCDPSession(page));
  const t = randomUUID().slice(0, 6);
  const neet = "NEET " + t;
  const jee = "JEE " + t;
  await publishedCategory(page.request, neet, "NEET syllabus " + t);
  const jeeId = await publishedCategory(page.request, jee, "JEE syllabus " + t);

  // The Owner creates the institution and sends the invitation from its page.
  const email = "institution-" + randomUUID() + "@example.test";
  const name = "Sunrise Academy " + t;
  await page.goto("/admin/institutions");
  await page.getByRole("button", { name: "New institution" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Institution name").fill(name);
  await dialog.getByLabel("Contact email").fill(email);
  await dialog.getByRole("button", { name: "Create institution" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
  await expect(page.getByText("No invitation sent yet.")).toBeVisible();
  await page.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByText(/the link expires/)).toBeVisible();

  // The institution accepts from Mailpit; the link works once.
  const link = await mailLink(page.request, email, "Set up your institution's Photon Educare account");
  expect(link.origin).toBe(process.env.AUTH_PUBLIC_ORIGIN);
  expect(link.pathname).toBe("/institution/accept");
  const institutionContext = await browser.newContext();
  const institution = await institutionContext.newPage();
  const password = randomUUID();
  for (const replay of [false, true]) {
    // A fresh load each time: revisiting the same link from the page would only change its fragment.
    await institution.goto("about:blank");
    await institution.goto(link.href);
    await institution.getByLabel("New password").fill(password);
    await institution.getByLabel("Confirm password").fill(password);
    await institution.getByRole("button", { name: "Set up your institution account" }).click();
    await expect(
      institution.getByText(replay ? "This link is invalid or has expired." : "Your institution account is ready. You can now sign in."),
    ).toBeVisible();
  }

  // Sign-in lands on the institution's page: no subscription yet, so no content.
  await institution.goto("/login");
  await institution.getByLabel("Email address").fill(email);
  await institution.locator('input[name="password"]').fill(password);
  await institution.getByRole("button", { name: "Log in" }).click();
  await expect(institution).toHaveURL(/\/institution$/);
  await expect(institution.getByRole("heading", { name })).toBeVisible();
  await expect(institution.getByText("No active subscription")).toBeVisible();
  expect((await institution.request.get("/api/v1/institution/categories")).status()).toBe(403);
  // Institutions are kept out of administration, and learner pages do not exist in this edition.
  expect((await institution.request.get("/api/v1/admin/institutions")).status()).toBe(403);
  expect((await institution.request.get("/api/v1/admin/taxonomy/syllabi")).status()).toBe(403);
  for (const hidden of ["/courses", "/books/cart", "/signup", "/dashboard"])
    expect((await institution.goto(hidden))?.status(), hidden).toBe(404);
  // And the Owner's administrative session is not an institution.
  expect((await page.request.get("/api/v1/institution/account")).status()).toBe(403);

  // The Owner licenses NEET only and records a period from today.
  await page.getByRole("checkbox", { name: neet }).check();
  await page.getByRole("button", { name: "Save categories" }).click();
  await expect(page.getByRole("button", { name: "Save categories" })).toBeDisabled();
  await page.getByLabel("Last day").fill(indiaDate(30));
  await page.getByRole("button", { name: "Add period" }).click();
  await expect(page.getByText("Active until", { exact: false }).first()).toBeVisible();

  // The same session now sees NEET, its published syllabus, and nothing of JEE.
  await institution.goto("/institution");
  await institution.getByRole("link", { name: neet }).click();
  await expect(institution.getByRole("heading", { name: "NEET syllabus " + t })).toBeVisible();
  await expect(institution.getByText("1 chapter")).toBeVisible();
  await expect(institution.getByRole("link", { name: jee })).toHaveCount(0);
  await institution.goto("/institution/categories/" + jeeId);
  await expect(institution.getByText("Category not available")).toBeVisible();
  expect((await institution.request.get("/api/v1/institution/categories/" + jeeId)).status()).toBe(404);

  // Access ends while signed in (the Owner cancels the running period): information stays, content goes.
  await page.getByRole("button", { name: "Cancel period" }).click();
  await page.getByRole("dialog").getByLabel("Reason").fill("Recorded for the wrong dates");
  await page.getByRole("dialog").getByRole("button", { name: "Cancel period" }).click();
  await expect(page.getByText("Cancelled: Recorded for the wrong dates")).toBeVisible();
  await institution.goto("/institution");
  await expect(institution.getByText("No active subscription")).toBeVisible();
  await expect(institution.getByRole("link", { name: neet })).toHaveCount(0);
  expect((await institution.request.get("/api/v1/institution/categories")).status()).toBe(403);
  expect((await institution.request.get("/api/v1/auth/session")).status()).toBe(200);

  // Renewal restores the licensed category only.
  await page.getByLabel("Last day").fill(indiaDate(364));
  await page.getByRole("button", { name: "Add period" }).click();
  await institution.goto("/institution");
  await expect(institution.getByRole("link", { name: neet })).toBeVisible();
  await expect(institution.getByRole("link", { name: jee })).toHaveCount(0);

  // Suspension ends the session at once and blocks signing in again.
  await page.getByRole("button", { name: "Suspend" }).click();
  await page.getByRole("dialog").getByLabel("Reason").fill("Agreement under review");
  await page.getByRole("dialog").getByRole("button", { name: "Suspend" }).click();
  await expect(page.getByText("Agreement under review", { exact: false })).toBeVisible();
  expect((await institution.request.get("/api/v1/institution/account")).status()).toBe(401);
  await institution.goto("/institution");
  await expect(institution).toHaveURL(/\/login\?next=%2Finstitution$/);
  await institution.getByLabel("Email address").fill(email);
  await institution.locator('input[name="password"]').fill(password);
  await institution.getByRole("button", { name: "Log in" }).click();
  await expect(institution).toHaveURL(/\/login/);
  expect((await institution.request.get("/api/v1/auth/session")).status()).toBe(401);
  await institutionContext.close();

  // The Owner's list shows the institution, suspended, with its renewed period on record.
  await page.goto("/admin/institutions");
  await page.getByLabel("Search institutions").fill(t);
  const row = page.getByRole("link", { name: new RegExp(name) });
  await expect(row).toContainText("Suspended");
  await expect(row).toContainText("1 category");
});
