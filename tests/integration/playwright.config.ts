import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";

function localOrigin(name: string) {
  const url = new URL(process.env[name] ?? "");
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(url.hostname) || !url.port)
    throw new Error(name + " must specify a local test server with an explicit port.");
  return url;
}

const web = localOrigin("AUTH_PUBLIC_ORIGIN");
const api = localOrigin("STUDYVERSE_API_ORIGIN");
localOrigin("TEST_MAILPIT");
const database = new URL(process.env.DATABASE_URL ?? "");
if (!["localhost", "127.0.0.1"].includes(database.hostname) || !database.pathname.endsWith("_test"))
  throw new Error("Use a disposable local PostgreSQL test database.");

/** The compiled API and a production frontend build, with extra settings for an edition. */
export function servers(extra: { api?: Record<string, string>; web?: Record<string, string> } = {}) {
  return [
    {
      cwd: fileURLToPath(new URL("../../backend/", import.meta.url)),
      command: "node dist/main.js",
      url: api.origin + "/api/v1/health/ready",
      env: { NODE_ENV: "development", HOST: api.hostname, PORT: api.port, LOG_LEVEL: "warn", ...extra.api },
    },
    {
      cwd: fileURLToPath(new URL("../../frontend/", import.meta.url)),
      command: "npm run build && npx next start --hostname " + web.hostname + " --port " + web.port,
      url: web.origin,
      timeout: 240_000,
      ...(extra.web ? { env: extra.web } : {}),
    },
  ];
}

// The institutional edition (the default build): learner self-registration is closed.
export default defineConfig({
  testDir: ".",
  workers: 1,
  retries: 0,
  reporter: "list",
  timeout: 60_000,
  use: { browserName: "chromium", baseURL: web.origin },
  projects: [
    // Spends the Owner's one-time setup code once; every suite depends on it (owner.ts).
    { name: "owner-setup", testMatch: "**/owner.setup.ts" },
    { name: "institution", testMatch: "**/*.spec.ts", dependencies: ["owner-setup"] },
  ],
  webServer: servers(),
});
