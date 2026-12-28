import { expect, test } from "@playwright/test";

test("a category can be added, edited, reordered, disabled and deleted in settings", async ({ page }) => {
  await page.goto("/settings");
  await page.getByRole("navigation", { name: "Settings views" }).getByRole("link", { name: "Categories" }).click();
  await expect(page.getByRole("button", { name: "Add default categories" })).toHaveCount(0);
  await page.getByRole("link", { name: "Add expense category" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Name" }).fill("Houseplants");
  await dialog.getByRole("button", { name: "Add category" }).click();
  await expect(page.getByRole("status")).toHaveText("Category added");

  await page.getByRole("link", { name: "Edit Houseplants" }).click();
  await dialog.getByRole("textbox", { name: "Name" }).fill("Plants");
  await dialog.getByRole("switch", { name: "Disabled" }).check({ force: true });
  await dialog.getByRole("button", { name: "Save category" }).click();
  await expect(page.getByRole("status")).toHaveText("Category saved");
  await expect(page.getByRole("region", { name: "Expenses" }).getByRole("listitem").filter({ hasText: "Plants" })).toContainText("Disabled");

  const income = page.getByRole("region", { name: "Income" }).getByRole("listitem");
  await expect(income.nth(1)).toContainText("Paychecks");
  await page.getByRole("button", { name: "Move Interest up" }).click();
  await expect(income.nth(1)).toContainText("Interest");

  await page.getByRole("link", { name: "Edit Groceries" }).click();
  await expect(dialog.getByRole("textbox", { name: "Name" })).toHaveValue("Groceries");
  await expect(dialog.getByRole("link", { name: "Delete" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.getByRole("link", { name: "Edit Plants" }).click();
  await dialog.getByRole("link", { name: "Delete" }).click();
  await dialog.getByRole("button", { name: "Delete category" }).click();
  await expect(page.getByRole("status")).toHaveText("Category deleted");
  await expect(page.getByRole("link", { name: "Edit Plants" })).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.locator("html").evaluate((root) => root.scrollWidth - root.clientWidth)).toBe(0);
});

test("a merchant can be renamed with a default category and merged into another", async ({ page }) => {
  await page.goto("/settings/merchants?q=lantern");
  await page.getByRole("link", { name: /Lantern Roasters/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Name" }).fill("Lantern Coffee");
  await dialog.getByRole("combobox", { name: "Default category" }).click();
  await dialog.getByRole("option", { name: "Food / Coffee shops" }).click();
  await dialog.getByRole("switch", { name: /Also apply to \d+ existing transaction/ }).check({ force: true });
  await dialog.getByRole("button", { name: "Save merchant" }).click();
  await expect(page.getByRole("status")).toHaveText("Merchant saved");
  await expect(page.getByRole("link", { name: /Lantern Coffee.*Coffee shops/ })).toBeVisible();

  await page.goto("/settings/merchants");
  await page.getByRole("link", { name: /Neighborhood Coffee/ }).click();
  await dialog.getByRole("combobox", { name: "Merge into" }).click();
  await dialog.getByRole("option", { name: "Lantern Coffee" }).click();
  await dialog.getByRole("button", { name: "Review merge" }).click();
  await expect(dialog).toContainText("1 transaction will show Lantern Coffee");
  await dialog.getByRole("button", { name: "Merge merchants" }).click();
  await expect(page.getByRole("status")).toHaveText("Merchants merged");
  await expect(page.getByRole("link", { name: /Neighborhood Coffee/ })).toHaveCount(0);

  await page.goto("/settings/merchants?q=zzzz");
  await expect(page.getByText("No merchants match")).toBeVisible();
  await page.getByRole("link", { name: "Clear search" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.locator("html").evaluate((root) => root.scrollWidth - root.clientWidth)).toBe(0);
});

test("the category picker searches, and income can be categorized", async ({ page }) => {
  await page.goto("/transactions?month=2026-10&q=northwind+studio+payroll");
  const chip = page.getByRole("button", { name: /^Category for Northwind Studio Payroll/ }).first();
  await chip.click();
  await page.getByRole("searchbox", { name: "Find a category" }).fill("business");
  const options = page.getByRole("list", { name: "Categories" }).getByRole("button");
  await expect(options).toHaveText(["Business income"]);
  await page.keyboard.press("Enter");
  await expect(chip).toHaveText("Business income");
  await page.reload();
  await expect(chip).toHaveText("Business income");
});
