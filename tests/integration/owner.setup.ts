import { expect, test as setup } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { OWNER_SESSION, authenticatorOptions, saveOwnerPasskey } from "./owner.js";

// Spends the Owner's one-time setup code: the Owner enrolls a passkey at first sign-in. Every
// browser suite depends on this project (see the configs), so none depends on another's order.
setup("the Owner enrolls a passkey at first sign-in", async ({ page, context }) => {
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: authenticatorOptions });
  await page.goto("/admin/login");
  await page.getByLabel("Email address").fill(process.env.TEST_OWNER_EMAIL!);
  await page.locator('input[name="password"]').fill(process.env.TEST_OWNER_PASSWORD!);
  const code = await readFile(process.env.TEST_OWNER_SETUP_FILE!, "utf8");
  await page.getByLabel("Setup or recovery code", { exact: false }).fill(code.trim());
  await page.getByRole("button", { name: "Admin console" }).click();
  await expect(page.getByText("Passkey registered.", { exact: false })).toBeVisible();
  await page.getByRole("link", { name: "Continue to admin console" }).click();
  await expect(page).toHaveURL(/\/admin$/);
  const principal = await (await page.request.get("/api/v1/auth/session")).json();
  expect(principal.administrative).toBe(true);
  expect(principal.roles).toContain("OWNER");
  await saveOwnerPasskey((await cdp.send("WebAuthn.getCredentials", { authenticatorId })).credentials[0]);
  // This session stays signed in, for suites that must not spend a sign-in attempt.
  await context.storageState({ path: OWNER_SESSION });
});
