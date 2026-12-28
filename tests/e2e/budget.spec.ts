import { expect, test } from "@playwright/test";

test("unbudgeted categories fold away and actual amounts open their transactions", async ({ page }) => {
  await page.goto("/budget");
  await expect(page.getByRole("heading", { name: "Groceries", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Coffee shops", exact: true })).toBeHidden();
  await page.getByText(/^Show \d+ unbudgeted groups$/).click();
  await expect(page.getByRole("heading", { name: "Children", exact: true })).toBeVisible();
  await page.getByRole("link", { name: /^Groceries transactions,/ }).click();
  await expect(page).toHaveURL(/\/transactions\?/);
  await expect(page.getByText("Market pantry order", { exact: true })).toBeVisible();
  await expect(page.getByText("Metro transit", { exact: true })).toHaveCount(0);
});

test("a new month can copy the last one, move money and be cleared", async ({ page }) => {
  await page.goto("/budget?month=2026-12");
  await expect(page.getByText("No budget for this month")).toBeVisible();
  await page.getByRole("button", { name: "Copy last month" }).click();
  await expect(page.getByRole("status")).toHaveText("Budget added.");
  const groceries = page.getByRole("button", { name: "Groceries monthly limit" });
  await expect(groceries).toHaveText("$650.00");

  await page.getByLabel("Options for Groceries", { exact: true }).click();
  await page.getByRole("link", { name: "Budget options" }).click();
  const dialog = page.getByRole("dialog", { name: "Groceries" });
  await dialog.getByRole("combobox", { name: "Move to" }).click();
  await dialog.getByRole("option", { name: "Food / Dining" }).click();
  await dialog.getByLabel("Amount to move").fill("50");
  await dialog.getByRole("button", { name: "Move money" }).click();
  await expect(page.getByRole("status")).toHaveText("Money moved.");
  await expect(groceries).toHaveText("$600.00");
  await expect(page.getByRole("button", { name: "Dining monthly limit" })).toHaveText("$350.00");

  await page.getByRole("link", { name: "Settings", exact: true }).last().click();
  const settings = page.getByRole("dialog", { name: "Budget settings" });
  await settings.getByText("Clear month", { exact: true }).click();
  await settings.getByRole("button", { name: "Clear December 2026" }).click();
  await expect(page.getByRole("status")).toHaveText("Month cleared.");
  await expect(page.getByText("No budget for this month")).toBeVisible();
});

test("flex mode budgets one flexible amount and switches back without losing limits", async ({ page }) => {
  await page.goto("/budget?settings=1");
  const settings = page.getByRole("dialog", { name: "Budget settings" });
  await settings.getByRole("combobox", { name: "Mode" }).click();
  await settings.getByRole("option", { name: "Flex" }).click();
  await settings.getByRole("button", { name: "Save mode" }).click();
  await expect(page.getByRole("heading", { name: "Flexible", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Flexible amount" }).click();
  const amount = page.getByRole("spinbutton", { name: "Flexible amount" });
  await amount.fill("2500");
  await amount.press("Enter");
  await expect(page.getByRole("button", { name: "Flexible amount" })).toHaveText("$2,500.00");

  await page.goto("/budget?settings=1");
  await settings.getByRole("combobox", { name: "Mode" }).click();
  await settings.getByRole("option", { name: "Category" }).click();
  await settings.getByRole("button", { name: "Save mode" }).click();
  await expect(page.getByRole("heading", { name: "Flexible", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Groceries monthly limit" })).toHaveText("$650.00");
});

test("the year grid edits a month and fits a phone one month at a time", async ({ page }) => {
  await page.goto("/budget?view=year");
  const cell = page.getByRole("button", { name: "Groceries budget for October 2026" });
  await cell.click();
  const input = page.getByRole("spinbutton", { name: "Groceries budget for October 2026" });
  await input.fill("600");
  await input.press("Enter");
  await expect(cell).toHaveText("$600");

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(cell).toBeHidden();
  await expect(page.getByRole("button", { name: "Groceries budget for November 2026" })).toBeVisible();
  expect(await page.locator("html").evaluate((root) => root.scrollWidth - root.clientWidth)).toBe(0);
  await page.goto("/budget");
  expect(await page.locator("html").evaluate((root) => root.scrollWidth - root.clientWidth)).toBe(0);
});
