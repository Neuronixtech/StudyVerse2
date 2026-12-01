import { expect, test } from "@playwright/test";

test("the gateway enforces the browser origin and integrated login fails closed during an API outage", async ({ page, request }) => {
  const response = await request.post("/api/v1/auth/logout", {
    headers: { Origin: "https://unrelated.example", "X-StudyVerse-Request": "1" },
    data: {},
  });
  expect(response.status()).toBe(403);
  await page.route("**/api/v1/**", (route) => route.fulfill({ status: 503 }));
  await page.goto("/login");
  await expect(page.getByText("Account service unavailable. Reload to try again.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Log in", exact: true })).toBeDisabled();
  await expect(page.getByText("Demo learner accounts")).toHaveCount(0);
});
