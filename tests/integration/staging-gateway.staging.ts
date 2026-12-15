import { expect, test, type APIResponse, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mailLink } from "./mail.js";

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

test("one staging password prompt covers browsing, background session checks and learner login", async ({ browser, request }) => {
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
  async function navigate(target: Page, path: string) {
    const link = target.locator(`a[href="${path}"]:visible`).first();
    if (await link.count()) {
      await link.hover();
      await link.click();
    } else await target.goto(path);
    await expect(target).toHaveURL(new RegExp(path.replace(/\//g, "\\/") + "(\\?.*)?$"));
    await settle();
  }

  // Anonymous browsing: the signed-out session check answers 401 on each page.
  await page.goto("/");
  await settle();
  expect(prompts).toEqual(["/"]);
  for (const path of ["/about", "/contact", "/tests", "/books", "/login", "/signup", "/"]) await navigate(page, path);
  await page.reload();
  await settle();
  expect(sessionChecks).toContain(401);
  expect(prompts, "after anonymous browsing").toEqual(["/"]);

  // Learner sign-up, emailed verification and password login in the same browser.
  const email = "gate-learner-" + randomUUID() + "@example.test";
  const learnerPassword = randomUUID();
  await navigate(page, "/signup");
  await page.getByLabel("Full name").fill("Gate Learner");
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Send verification link" }).click();
  await expect(page.getByText("If this email is eligible", { exact: false })).toBeVisible();
  const link = await mailLink(request, email, "Verify your Photon Educare account");
  await page.goto(link.href);
  await page.getByLabel("Full name").fill("Gate Learner");
  await page.getByLabel("New password").fill(learnerPassword);
  await page.getByLabel("Confirm password").fill(learnerPassword);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Verify your email" }).click();
  await expect(page.getByText("Email verified. You can now sign in.")).toBeVisible();
  await page.getByRole("link", { name: "Go to login" }).click();
  await page.getByLabel("Email address").fill(email);
  await page.locator('input[name="password"]').fill(learnerPassword);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await settle();
  const session = await page.request.get("/api/v1/auth/session");
  expect((await session.json()).displayName).toBe("Gate Learner");
  await page.goto("/about");
  await settle();

  expect(prompts, "the staging password is asked for once").toEqual(["/"]);
  await context.close();
});
