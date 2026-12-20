import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";

// Database and media backup/restore checks (infrastructure/scripts/verify-backup-restore.sh).
// Targets the disposable Compose project the script selects, and refuses anything else.
const project = process.env.COMPOSE_PROJECT_NAME;
if (!project?.startsWith("sv-backup-")) throw new Error("Run through infrastructure/scripts/verify-backup-restore.sh.");
const cwd = fileURLToPath(new URL("../../", import.meta.url));
function compose(...args: string[]) {
  return execFileSync("docker", ["compose", ...args], { cwd, encoding: "utf8" }).trim();
}
const database = compose("exec", "-T", "backend", "node", "-p", "new URL(process.env.DATABASE_URL).pathname");
if (!database.endsWith("_test")) throw new Error("A disposable *_test database is required.");
function origin(service: string, port: string) {
  const match = /^127\.0\.0\.1:(\d+)$/.exec(compose("port", service, port));
  if (!match) throw new Error("Expected a loopback-only port for " + service);
  return "http://localhost:" + match[1];
}
const web = origin("caddy", "8080");
if (compose("exec", "-T", "backend", "printenv", "AUTH_PUBLIC_ORIGIN") !== web)
  throw new Error("The configured auth origin must match the test gateway.");
process.env.AUTH_PUBLIC_ORIGIN = web;
process.env.TEST_MAILPIT = origin("mailpit", "8025");

export default defineConfig({
  testDir: ".",
  testMatch: "**/*.restore.ts",
  workers: 1,
  retries: 0,
  reporter: "list",
  timeout: 60_000,
  use: { browserName: "chromium", baseURL: web },
});
