import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";

// Derive the browser targets from the selected Compose project and refuse the
// normal developer database before consuming any enrollment code or sending mail.
const project = process.env.COMPOSE_PROJECT_NAME;
if (!project) throw new Error("Select the isolated Compose test project.");
const cwd = fileURLToPath(new URL("../../", import.meta.url));
function compose(...args: string[]) {
  return execFileSync("docker", ["compose", ...args], { cwd, encoding: "utf8" }).trim();
}
const database = compose("exec", "-T", "backend", "node", "-p", "new URL(process.env.DATABASE_URL).pathname");
if (database !== "/studyverse_test") throw new Error("A disposable studyverse_test database is required.");
function origin(service: string, port: string) {
  const bound = compose("port", service, port);
  const match = /^127\.0\.0\.1:(\d+)$/.exec(bound);
  if (!match) throw new Error("Expected a loopback-only port for " + service);
  return "http://localhost:" + match[1];
}
const web = origin("caddy", "8080");
if (compose("exec", "-T", "backend", "printenv", "AUTH_PUBLIC_ORIGIN") !== web) {
  throw new Error("The configured auth origin must match the test gateway.");
}
process.env.AUTH_PUBLIC_ORIGIN = web;
process.env.TEST_MAILPIT = origin("mailpit", "8025");

export default defineConfig({
  testDir: ".",
  workers: 1,
  retries: 0,
  reporter: "list",
  timeout: 60_000,
  use: { browserName: "chromium", baseURL: web },
  projects: [
    // Spends the Owner's one-time setup code once; every suite depends on it (owner.ts).
    { name: "owner-setup", testMatch: "**/owner.setup.ts" },
    { name: "compose", testMatch: ["**/*.spec.ts", "**/*.compose.ts"], dependencies: ["owner-setup"] },
  ],
});
