import { expect, test, type APIResponse, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";

// The staging gateway's access gate (infrastructure/caddy/Caddyfile.staging), through the
// local staging stack only (staging.config.ts). Chromium deletes its stored staging password
// whenever an application 401, such as the signed-out session check, answers a request that
// carried it; the gateway's access cookie must keep the browser from asking again.
const origin = process.env.AUTH_PUBLIC_ORIGIN!;
const username = process.env.STAGING_ACCESS_USER!;
const password = process.env.STAGING_ACCESS_PASSWORD!;
const gateCookie = "__Host-studyverse-staging";
const challenge = 'Basic realm="restricted"';

function gateCookieOf(response: APIResponse) {
  return response
    .headersArray()
    .filter((header) => header.name.toLowerCase() === "set-cookie" && header.value.startsWith(gateCookie + "="))
    .map((header) => header.value);
}

test("the staging gate challenges every protected path until the password or its cookie is shown", async ({ playwright }) => {
  const anonymous = await playwright.request.newContext({ baseURL: origin, ignoreHTTPSErrors: true });
  for (const path of ["/", "/login", "/dashboard", "/api/v1/auth/session", "/api/v1/auth/options", "/_next/static/missing.js"]) {
    const response = await anonymous.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(401);
    expect(response.headers()["www-authenticate"], path).toBe(challenge);
    expect(gateCookieOf(response), path).toEqual([]);
  }
  for (const cookie of [gateCookie + "=", gateCookie + "=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"]) {
    const forged = await anonymous.get("/api/v1/auth/session", { headers: { Cookie: cookie } });
    expect(forged.status(), cookie).toBe(401);
    expect(forged.headers()["www-authenticate"], cookie).toBe(challenge);
  }
  const wrong = await anonymous.get("/", { headers: { Authorization: "Basic " + Buffer.from(username + ":wrong").toString("base64") } });
  expect(wrong.status()).toBe(401);
  expect(gateCookieOf(wrong)).toEqual([]);
  expect((await anonymous.get("/api/v1/health/ready")).status()).toBe(200);
  expect((await anonymous.get("/robots.txt")).status()).toBe(200);

  // The right password admits the request and issues the access cookie.
  const authorization = "Basic " + Buffer.from(username + ":" + password).toString("base64");
  const admitted = await anonymous.get("/", { headers: { Authorization: authorization } });
  expect(admitted.status()).toBe(200);
  const [issued] = gateCookieOf(admitted);
  expect(issued).toMatch(new RegExp(`^${gateCookie}=[0-9a-f]{64}; Path=/; Secure; HttpOnly; SameSite=Lax$`));
  expect(admitted.headers()["cache-control"]).toBe("no-store");
  const access = issued.split(";")[0];

  // The cookie alone admits later requests, and the API's own 401 is not a gate challenge.
  const page = await anonymous.get("/about", { headers: { Cookie: access } });
  expect(page.status()).toBe(200);
  const session = await anonymous.get("/api/v1/auth/session", { headers: { Cookie: access } });
  expect(session.status()).toBe(401);
  expect(session.headers()["www-authenticate"]).toBeUndefined();
  await anonymous.dispose();
});

test("one staging password prompt covers browsing, background session checks and institution sign-in", async ({ browser }) => {
  // No httpCredentials: count the password dialogs a person would see, answering each one.
  const context = await browser.newContext({ baseURL: origin, ignoreHTTPSErrors: true });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  const prompts: string[] = [];
  await cdp.send("Fetch.enable", { handleAuthRequests: true, patterns: [{ urlPattern: "*" }] });
  cdp.on("Fetch.requestPaused", (event) => void cdp.send("Fetch.continueRequest", { requestId: event.requestId }).catch(() => {}));
  cdp.on("Fetch.authRequired", (event) => {
    prompts.push(event.request.url.replace(origin, ""));
    void cdp
      .send("Fetch.continueWithAuth", {
        requestId: event.requestId,
        authChallengeResponse: { response: "ProvideCredentials", username, password },
      })
      .catch(() => {});
  });
  const sessionChecks: number[] = [];
  page.on("response", (response) => {
    if (new URL(response.url()).pathname === "/api/v1/auth/session") sessionChecks.push(response.status());
  });
  const settle = () => page.waitForLoadState("networkidle");
  // The router keeps the previous page mounted but hidden, so form fields are matched when visible.
  async function navigate(target: Page, path: string) {
    const link = target.locator(`a[href="${path}"]:visible`).first();
    if (await link.count()) {
      await link.hover();
      await link.click();
    } else await target.goto(path);
    await expect(target).toHaveURL(new RegExp(path.replace(/\//g, "\\/") + "(\\?.*)?$"));
    await settle();
  }

  // Anonymous browsing of the institutional edition: the signed-out session check answers 401
  // on each page, and the hidden learner pages answer 404 without a new prompt.
  await page.goto("/");
  await settle();
  expect(prompts).toEqual(["/"]);
  for (const path of ["/about", "/contact", "/login", "/forgot-password", "/"]) await navigate(page, path);
  for (const hidden of ["/signup", "/courses", "/books/cart"]) expect((await page.goto(hidden))?.status(), hidden).toBe(404);
  // Every signed-out session check is a plain 401 (a 429 here means the per-address limit was hit).
  expect(sessionChecks.filter((status) => status !== 401), "signed-out session checks").toEqual([]);
  await page.goto("/institution");
  await expect(page).toHaveURL(/\/login\?next=%2Finstitution$/);
  await settle();
  await page.reload();
  await settle();
  expect(sessionChecks).toContain(401);
  expect(prompts, "after anonymous browsing").toEqual(["/"]);

  // A refused sign-in is an application 401 on a request that carried the staging password,
  // the case that makes Chromium forget it; then a password-reset request.
  const email = "gate-institution-" + randomUUID() + "@example.test";
  await page.getByLabel("Email address").filter({ visible: true }).fill(email);
  await page.locator('input[name="password"]').filter({ visible: true }).fill(randomUUID());
  const refused = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/v1/auth/login");
  await page.getByRole("button", { name: "Log in" }).click();
  expect((await refused).status()).toBe(401);
  await settle();
  await navigate(page, "/forgot-password");
  await page.getByLabel("Email address").filter({ visible: true }).fill(email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText("If this email is eligible", { exact: false })).toBeVisible();
  // An invitation link that is not valid is refused by the API, still without a new prompt.
  await page.goto("/institution/accept#token=" + "A".repeat(43));
  await page.getByLabel("New password").filter({ visible: true }).fill(email);
  await page.getByLabel("Confirm password").filter({ visible: true }).fill(email);
  await page.getByRole("button", { name: "Set up your institution account" }).click();
  await expect(page.getByText("This link is invalid or has expired.")).toBeVisible();
  await page.goto("/about");
  await settle();
  // Successful institution sign-in through the gate is covered by the identity project's
  // institution journey (identity.spec.ts), which runs through this same gateway.

  expect(prompts, "the staging password is asked for once").toEqual(["/"]);
  await context.close();
});
