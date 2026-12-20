import { defineConfig } from "@playwright/test";

// Runs the browser identity suite through a local, disposable copy of the staging stack
// (infrastructure/scripts/verify-staging-compose.sh): HTTPS edge, staging gateway with
// basic authentication, production API and frontend builds. It refuses any origin other
// than localhost, so it can never create accounts on the real staging site.
const web = new URL(process.env.AUTH_PUBLIC_ORIGIN ?? "");
if (web.protocol !== "https:" || web.hostname !== "localhost" || !web.port)
  throw new Error("AUTH_PUBLIC_ORIGIN must be a local https://localhost:<port> test gateway.");
const mail = new URL(process.env.TEST_MAILPIT ?? "");
if (mail.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(mail.hostname))
  throw new Error("TEST_MAILPIT must be a local Mailpit API.");
const username = process.env.STAGING_ACCESS_USER;
const password = process.env.STAGING_ACCESS_PASSWORD;
if (!username || !password) throw new Error("Supply the staging access credentials.");

export default defineConfig({
  testDir: ".",
  workers: 1,
  retries: 0,
  reporter: "list",
  timeout: 60_000,
  use: {
    browserName: "chromium",
    baseURL: web.origin,
    // The local edge uses a throwaway certificate authority.
    ignoreHTTPSErrors: true,
  },
  projects: [
    // The gate's own tests answer (or withhold) the staging password themselves.
    // verify-staging-compose.sh runs the two projects separately, a request window apart:
    // all traffic shares one client address, and together they exceed the API's
    // per-address budget (240 requests a minute).
    { name: "staging-gate", testMatch: "**/*.staging.ts" },
    // The identity suites sign in to the staging gate up front, as a tester's browser would,
    // after the Owner's one-time passkey enrollment (owner.ts).
    { name: "owner-setup", testMatch: "**/owner.setup.ts", use: { httpCredentials: { username, password, origin: web.origin } } },
    {
      name: "identity",
      testMatch: "**/*.spec.ts",
      dependencies: ["owner-setup"],
      use: { httpCredentials: { username, password, origin: web.origin } },
    },
  ],
});
