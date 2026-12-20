import { defineConfig } from "@playwright/test";
import base, { servers } from "./playwright.config.js";

/**
 * The learner edition: learner self-registration open on the API and the learner build of the
 * frontend. Independent of the Owner, so it can run before or after the institutional suite.
 *
 *   npm run test:learner
 */
export default defineConfig({
  ...base,
  // Its own project list: the institutional projects and the Owner setup do not apply.
  projects: [{ name: "learner", testMatch: "**/*.learner.ts" }],
  webServer: servers({ api: { AUTH_LEARNER_SIGNUP: "open" }, web: { STUDYVERSE_EDITION: "learner" } }),
});
