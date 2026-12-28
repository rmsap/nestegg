import { expect, test } from "@playwright/test";

// A seeded instance that requires a password and has none.
const unclaimed = `http://127.0.0.1:${(Number(process.env.NESTEGG_TEST_PORT) || 3100) + 2}`;
test.use({ baseURL: unclaimed });

test("an unclaimed instance shows nothing but the form that claims it, once", async ({ page, request, browser }) => {
  for (const path of ["/", "/accounts", "/transactions", "/settings/data", "/settings/data/export/archive", "/reports/export"]) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(307);
    expect(response.headers().location, path).toMatch(/^\/sign-in/);
  }

  await page.goto("/budget?month=2026-11");
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fbudget%3Fmonth%3D2026-11$/);
  await expect(page.getByRole("heading", { name: "Create your sign-in" })).toBeVisible();
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expect(page.getByText("Everyday checking")).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.locator("html").evaluate((root) => root.scrollWidth - root.clientWidth)).toBe(0);

  // Left open, to be sent after someone else has claimed the instance.
  const late = await (await browser.newContext({ baseURL: unclaimed })).newPage();
  await late.goto("/sign-in");

  await page.getByLabel("Username").fill("owner");
  await page.getByLabel("Password, at least 10 characters").fill("correct horse battery");
  await page.getByLabel("Confirm password").fill("correct horse batterx");
  await page.getByRole("button", { name: "Create sign-in" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "The passwords do not match" })).toBeVisible();

  await page.getByLabel("Username").fill("owner");
  await page.getByLabel("Password, at least 10 characters").fill("correct horse battery");
  await page.getByLabel("Confirm password").fill("correct horse battery");
  await page.getByRole("button", { name: "Create sign-in" }).click();
  await expect(page).toHaveURL(/\/budget\?month=2026-11$/);
  await expect(page.getByRole("heading", { name: "Budget", level: 1 })).toBeVisible();

  await late.getByLabel("Username").fill("intruder");
  await late.getByLabel("Password, at least 10 characters").fill("another long password");
  await late.getByLabel("Confirm password").fill("another long password");
  await late.getByRole("button", { name: "Create sign-in" }).click();
  await expect(late.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await late.getByLabel("Username").fill("intruder");
  await late.getByLabel("Password").fill("another long password");
  await late.getByRole("button", { name: "Sign in" }).click();
  await expect(late.getByRole("alert").filter({ hasText: "Could not sign in" })).toBeVisible();
  await late.context().close();

  await page.goto("/settings");
  await expect(page.getByText("Development build", { exact: true })).toBeVisible();
});
