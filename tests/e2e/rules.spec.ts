import { expect, test, type Page } from "@playwright/test";

// Each test works on merchants of its own and deletes its rules, so it does not matter what ran before.
async function add(page: Page, merchant: string, amount: string) {
  await page.goto("/transactions?add=1");
  const dialog = page.getByRole("dialog", { name: "Add transaction" });
  await dialog.getByRole("combobox", { name: "Account" }).click();
  await dialog.getByRole("option", { name: "Everyday checking", exact: true }).click();
  await dialog.getByLabel("Date", { exact: true }).fill("2026-11-12");
  await dialog.getByLabel("Merchant", { exact: true }).fill(merchant);
  await dialog.getByLabel("Amount", { exact: true }).fill(amount);
  await dialog.getByRole("button", { name: "Add transaction" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Transaction added" })).toBeVisible();
}

const noSideways = async (page: Page) =>
  expect(await page.locator("html").evaluate((root) => root.scrollWidth - root.clientWidth)).toBe(0);

async function pick(page: Page, combobox: string, option: string) {
  await page.getByRole("combobox", { name: combobox, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

async function remove(page: Page, search: string) {
  await page.goto(`/settings/rules?q=${encodeURIComponent(search)}`);
  await page.getByRole("link", { name: "Edit rule 1" }).click();
  const editor = page.getByRole("dialog", { name: "Edit rule" });
  await editor.getByRole("button", { name: "Delete rule" }).click();
  await editor.getByRole("button", { name: "Delete for good" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Rule deleted" })).toBeVisible();
}

test("a rule is previewed, applied, switched, reordered, edited and deleted", async ({ page }) => {
  await add(page, "Juniper Bakery", "12.00");
  await add(page, "Juniper Bakery", "8.00");

  await page.goto("/settings/rules");
  await page.getByRole("link", { name: "New rule" }).first().click();
  const editor = page.getByRole("dialog", { name: "New rule" });
  await expect(editor.getByRole("button", { name: "Save rule" })).toBeDisabled();
  await editor.getByRole("switch", { name: "Merchant", exact: true }).press("Space");
  await editor.getByRole("textbox", { name: "Merchant text 1" }).fill("juniper");
  await editor.getByRole("switch", { name: "Set memo" }).press("Space");
  await editor.getByRole("textbox", { name: "New memo" }).fill("Weekend bread");

  const preview = editor.getByRole("region", { name: "Matching transactions" });
  await expect(preview.getByRole("status")).toHaveText("2 matching transactions");
  await expect(preview.getByRole("list", { name: "Preview" })).toContainText("Weekend bread");
  const apply = editor.getByRole("checkbox", { name: "Apply to 2 existing transactions" });
  await expect(apply).not.toBeChecked();
  await apply.check();
  await expect(editor.getByRole("checkbox", { name: "Also change ones I edited" })).not.toBeChecked();
  await editor.getByRole("button", { name: "Save rule" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Rule saved and applied to 2 transactions" })).toBeVisible();

  await page.goto("/transactions?q=weekend+bread");
  await expect(page.getByRole("link", { name: "Open Juniper Bakery" })).toHaveCount(2);
  await page.getByRole("link", { name: "Open Juniper Bakery" }).first().click();
  await expect(page.getByRole("region", { name: "History" })).toContainText("Rule: Merchant contains juniper");

  await page.goto("/settings/rules");
  await page.getByRole("link", { name: "New rule" }).first().click();
  await editor.getByRole("switch", { name: "Merchant", exact: true }).press("Space");
  await editor.getByRole("textbox", { name: "Merchant text 1" }).fill("larkspur");
  await editor.getByRole("switch", { name: "Hide", exact: true }).press("Space");
  await editor.getByRole("button", { name: "Save rule" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Rule saved" })).toBeVisible();

  const rules = page.getByRole("list", { name: "Rules" });
  const first = rules.getByRole("listitem", { name: "Rule 1", exact: true });
  await expect(first).toContainText("juniper");
  await page.getByRole("button", { name: "Move rule 2 up" }).click();
  await expect(first).toContainText("larkspur");
  await expect(page.getByRole("button", { name: "Move rule 2 up" })).toBeEnabled();
  await rules.getByRole("listitem", { name: "Rule 2", exact: true }).dragTo(first);
  await expect(first).toContainText("juniper");

  const on = page.getByRole("switch", { name: "Rule 1 on" });
  await expect(on).toBeEnabled();
  await on.press("Space");
  await expect(on).not.toBeChecked();
  await expect(on).toBeEnabled();
  await page.reload();
  await expect(on).not.toBeChecked();

  await page.getByRole("link", { name: "Edit rule 1" }).click();
  const editing = page.getByRole("dialog", { name: "Edit rule" });
  await editing.getByRole("textbox", { name: "New memo" }).fill("Bread run");
  await editing.getByRole("button", { name: "Save rule" }).click();
  await expect(first).toContainText("Bread run");

  await page.getByRole("searchbox", { name: "Search rules" }).fill("nothing like this");
  await page.getByRole("button", { name: "Run search" }).click();
  await expect(page.getByText("No rules match")).toBeVisible();

  await remove(page, "juniper");
  await remove(page, "larkspur");
});

test("a category change in the panel offers a rule that new transactions follow", async ({ page }) => {
  await add(page, "Marigold Books", "20.00");
  await page.goto("/transactions?q=marigold");
  await page.getByRole("link", { name: "Open Marigold Books" }).click();
  const panel = page.getByRole("dialog", { name: "Marigold Books" });
  await expect(panel.getByRole("link", { name: "Always do this" })).toHaveCount(0);
  await panel.getByRole("button", { name: /^Category for Marigold Books/ }).click();
  await panel.getByRole("searchbox", { name: "Find a category" }).fill("Groceries");
  await panel.getByRole("searchbox", { name: "Find a category" }).press("Enter");
  await panel.getByRole("link", { name: "Always do this" }).click();

  const editor = page.getByRole("dialog", { name: "New rule" });
  await expect(editor.getByRole("textbox", { name: "Merchant text 1" })).toHaveValue("Marigold Books");
  await expect(editor.getByRole("combobox", { name: "New category" })).toContainText("Groceries");
  await editor.getByRole("switch", { name: "Split" }).press("Space");
  await pick(page, "Part 1 category", "Uncategorized");
  await expect(editor.getByRole("region", { name: "Matching transactions" })).toContainText("Split into");
  await editor.getByRole("switch", { name: "Split" }).press("Space");

  await page.setViewportSize({ width: 390, height: 800 });
  await noSideways(page);
  await editor.getByRole("button", { name: "Save rule" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Rule saved" })).toBeVisible();
  await noSideways(page);
  await page.setViewportSize({ width: 1280, height: 800 });

  await add(page, "Marigold Books", "7.00");
  await page.goto("/transactions?q=marigold");
  await expect(page.getByRole("button", { name: "Category for Marigold Books, currently Groceries" })).toHaveCount(2);
  await remove(page, "marigold");
});
