import { expect, test, type Page } from "@playwright/test";

// Every test works on rows it adds itself, so it does not matter what ran before.
async function add(page: Page, merchant: string, amount: string, date = "2026-11-12") {
  await page.goto("/transactions");
  await page.getByRole("link", { name: "Add", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add transaction" });
  await dialog.getByRole("combobox", { name: "Account" }).click();
  await dialog.getByRole("option", { name: "Everyday checking", exact: true }).click();
  await dialog.getByLabel("Date", { exact: true }).fill(date);
  await dialog.getByLabel("Merchant", { exact: true }).fill(merchant);
  await dialog.getByLabel("Amount", { exact: true }).fill(amount);
  await expect(dialog.getByRole("switch", { name: "Update account balance" })).toBeChecked();
  await dialog.getByRole("button", { name: "Add transaction" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Transaction added" })).toBeVisible();
}

const noSideways = async (page: Page) =>
  expect(await page.locator("html").evaluate((root) => root.scrollWidth - root.clientWidth)).toBe(0);

test("a transaction can be added, edited in its panel, split, unsplit and deleted", async ({ page }) => {
  await add(page, "Zephyr Hardware", "90.00");
  await page.goto("/transactions?q=zephyr");
  const totals = page.locator('dl[aria-label="Totals"]');
  await expect(totals).toContainText("$90.00");
  await page.getByRole("link", { name: "Open Zephyr Hardware" }).click();
  const panel = page.getByRole("dialog", { name: "Zephyr Hardware" });

  await panel.getByRole("textbox", { name: "Memo", exact: true }).fill("Shelf brackets");
  await panel.getByRole("textbox", { name: "Memo", exact: true }).blur();
  await expect(panel.getByRole("region", { name: "History" })).toContainText("Shelf brackets");
  await panel.getByRole("checkbox", { name: "Tax" }).check();
  await expect(panel.getByRole("region", { name: "History" })).toContainText("Tags: None to Tax");

  await panel.getByRole("button", { name: "Split", exact: true }).click();
  await panel.getByRole("textbox", { name: "Part 1 amount" }).fill("60");
  await expect(panel.getByText("$15.00 too much")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Save split" })).toBeDisabled();
  await panel.getByRole("textbox", { name: "Part 2 amount" }).fill("30");
  await panel.getByRole("button", { name: "Save split" }).click();
  await expect(panel.getByRole("button", { name: "Unsplit" })).toBeVisible();
  await panel.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("link", { name: "Open Zephyr Hardware" })).toHaveCount(2);
  await expect(totals).toContainText("$90.00");

  await page.getByRole("link", { name: "Open Zephyr Hardware" }).first().click();
  await panel.getByRole("link", { name: "Edit split" }).click();
  await panel.getByRole("button", { name: "Unsplit" }).click();
  await expect(panel.getByRole("button", { name: "Split", exact: true })).toBeVisible();
  await panel.getByRole("button", { name: "Delete transaction" }).click();
  await panel.getByRole("button", { name: "Delete for good" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Transaction deleted" })).toBeVisible();
  await expect(page.getByText("No matching transactions")).toBeVisible();
});

test("filters show as removable chips and a bulk edit reaches every match", async ({ page }) => {
  await add(page, "Quill Stationers", "4.00", "2026-11-11");
  await add(page, "Quill Stationers", "6.00", "2026-11-10");
  await page.goto("/transactions?q=quill");
  await page.getByRole("link", { name: "Filters" }).click();
  const filters = page.getByRole("dialog", { name: "Filters" });
  await filters.getByRole("button", { name: "Amount" }).click();
  await filters.getByLabel("At most").fill("5");
  await filters.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByRole("link", { name: "Open Quill Stationers" })).toHaveCount(1);
  await page.getByRole("link", { name: "Remove filter At most $5.00" }).click();
  await expect(page.getByRole("link", { name: "Open Quill Stationers" })).toHaveCount(2);

  await page.getByRole("link", { name: "Select", exact: true }).click();
  await page.getByRole("checkbox", { name: "Select page" }).check();
  await expect(page.getByRole("status").filter({ hasText: "2 selected" })).toBeVisible();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const edit = page.getByRole("dialog");
  await edit.getByRole("checkbox", { name: "Set memo" }).check();
  await edit.getByRole("textbox", { name: "Memo" }).fill("Office supplies");
  await edit.getByRole("button", { name: "Review changes" }).click();
  await expect(edit).toHaveAccessibleName("Change 2 transactions?");
  await edit.getByRole("button", { name: "Change 2 transactions" }).click();
  await expect(edit).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Show memo for Quill Stationers" })).toHaveCount(2);

  await page.getByRole("checkbox", { name: "Select page" }).check();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete 2 transactions" }).click();
  await expect(page.getByText("No matching transactions")).toBeVisible();
});

test("the review queue works from the keyboard and stays quiet while typing", async ({ page }) => {
  await page.goto("/settings/transactions");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByRole("status")).toHaveText("Settings saved");
  await add(page, "Juniper Kiosk", "3.00");
  await page.goto("/transactions?q=juniper");
  await page.getByRole("link", { name: "Open Juniper Kiosk" }).click();
  const panel = page.getByRole("dialog", { name: "Juniper Kiosk" });
  await panel.getByRole("button", { name: "Reviewed" }).click();
  await expect(panel.getByRole("button", { name: "Mark reviewed" })).toBeVisible();

  await page.goto("/transactions?q=juniper&review=needs");
  const row = page.locator("[data-row]").filter({ hasText: "Juniper Kiosk" });
  await expect(row).toHaveAttribute("aria-current", "true");
  await page.getByRole("searchbox", { name: "Search" }).press("r");
  await page.getByRole("heading", { name: "Transactions" }).click();
  await page.keyboard.press("c");
  const options = page.getByRole("list", { name: "Categories" });
  await expect(options).toBeVisible();
  await page.keyboard.press("r");
  await expect(row).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.getByRole("heading", { name: "Transactions" }).click();
  await page.keyboard.press("e");
  await expect(panel).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await page.keyboard.press("r");
  await expect(page.getByText("Nothing to review")).toBeVisible();
});

test("a tag can be made and its count opens the list", async ({ page }) => {
  await page.goto("/settings/tags");
  await page.getByRole("link", { name: "Add tag" }).click();
  const dialog = page.getByRole("dialog", { name: "Add tag" });
  await dialog.getByRole("textbox", { name: "Name" }).fill("Garden");
  await dialog.getByRole("button", { name: "Add tag" }).click();
  await expect(page.getByRole("status")).toHaveText("Tag added");
  await page.getByRole("listitem").filter({ hasText: "Garden" }).getByRole("link", { name: "0 transactions" }).click();
  await expect(page.getByRole("link", { name: "Remove filter Tagged Garden" })).toBeVisible();
});

test("the list loads more in place and fits a phone", async ({ page }) => {
  await page.goto("/transactions");
  const rows = page.locator("[data-row]");
  await expect(rows).toHaveCount(50);
  await page.getByRole("link", { name: "Load more" }).click();
  await expect(rows).toHaveCount(100);
  await page.setViewportSize({ width: 390, height: 844 });
  await noSideways(page);
  await page.getByRole("link", { name: "Filters" }).click();
  await noSideways(page);
});
