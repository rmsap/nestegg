import { expect, test, type Page } from "@playwright/test";

/** Other specs share this database and read its totals, so what a test adds it takes away again. */
async function remove(page: Page, name: string) {
  await page.goto("/accounts");
  await page.getByRole("link", { name: new RegExp(name) }).click();
  await page.getByRole("link", { name: "Edit", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Edit account" });
  await dialog.getByText("Delete account", { exact: true }).click();
  await dialog.getByLabel("Type 0 to confirm").fill("0");
  await dialog.getByRole("button", { name: "Delete for good" }).click();
  await expect(page.getByRole("status")).toHaveText("Account deleted");
}

const noSideScroll = async (page: Page) =>
  expect(await page.locator("html").evaluate((root) => root.scrollWidth - root.clientWidth)).toBe(0);

test("a home is added by hand, revalued for any date, and shows equity once a loan is linked", async ({ page }) => {
  await page.goto("/accounts");
  await page.getByRole("link", { name: "Add account" }).click();
  await page.getByRole("dialog", { name: "Add account" }).getByRole("link", { name: "Home", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add home" });
  await add.getByRole("textbox", { name: "Name" }).fill("Lake cabin");
  await add.getByRole("textbox", { name: "Current value" }).fill("200,000");
  await add.getByRole("button", { name: "Add account" }).click();
  await expect(page.getByRole("status")).toHaveText("Account added");
  await expect(page.getByRole("heading", { name: "Lake cabin" })).toBeVisible();

  await page.getByRole("link", { name: "Update value" }).click();
  const update = page.getByRole("dialog", { name: "Update value" });
  await update.getByRole("textbox", { name: "Value" }).fill("180000");
  await update.getByLabel("On").fill("2026-06-01");
  await update.getByRole("button", { name: "Save value" }).click();
  await expect(page.getByRole("status")).toHaveText("Value saved");
  const history = page.locator("section").filter({ has: page.getByRole("heading", { name: "Value history" }) });
  await expect(history.getByRole("listitem")).toHaveCount(2);

  await page.getByRole("link", { name: "Edit value on Jun 1, 2026" }).click();
  const edit = page.getByRole("dialog", { name: "Edit value" });
  await edit.getByRole("textbox", { name: "Value" }).fill("185000");
  await edit.getByRole("button", { name: "Save value" }).click();
  await expect(history.getByText("$185,000.00")).toBeVisible();
  await history.getByRole("listitem").filter({ hasText: "Jun 1, 2026" }).getByRole("button", { name: "Delete" }).click();
  await expect(history.getByRole("listitem")).toHaveCount(1);

  await page.goto("/accounts?add=loan");
  const loan = page.getByRole("dialog", { name: "Add loan" });
  await loan.getByRole("textbox", { name: "Name" }).fill("Cabin loan");
  await loan.getByRole("textbox", { name: "Balance owed" }).fill("50000");
  await loan.getByRole("button", { name: "Add account" }).click();
  await expect(page.getByRole("heading", { name: "Cabin loan" })).toBeVisible();

  await page.goto("/accounts");
  await page.getByRole("link", { name: /Lake cabin/ }).click();
  const equity = page.locator("section").filter({ has: page.getByRole("heading", { name: "Equity" }) });
  await equity.getByRole("combobox", { name: "Loan" }).click();
  await page.getByRole("option", { name: "Cabin loan" }).click();
  await equity.getByRole("button", { name: "Link loan" }).click();
  await expect(equity.getByText("$150,000.00")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await noSideScroll(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await remove(page, "Cabin loan");
  await remove(page, "Lake cabin");
});

test("an account is edited, closed, reopened and deleted with a typed count", async ({ page }) => {
  await page.goto("/accounts?add=vehicle");
  const add = page.getByRole("dialog", { name: "Add vehicle" });
  await add.getByRole("textbox", { name: "Current value" }).fill("9000");
  await add.getByRole("textbox", { name: "Name" }).fill("Old van");
  await add.getByRole("button", { name: "Add account" }).click();
  await expect(page.getByRole("heading", { name: "Old van" })).toBeVisible();

  await page.getByRole("link", { name: "Edit", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Edit account" });
  await dialog.getByRole("textbox", { name: "Name" }).fill("Camper van");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: "Camper van" })).toBeVisible();

  await page.getByRole("link", { name: "Edit", exact: true }).click();
  await dialog.getByRole("button", { name: "Close account" }).click();
  await expect(page.getByRole("status")).toHaveText("Account closed");
  await page.getByRole("link", { name: "Edit", exact: true }).click();
  await dialog.getByRole("button", { name: "Reopen account" }).click();
  await expect(page.getByRole("status")).toHaveText("Account reopened");

  await page.getByRole("link", { name: "Edit", exact: true }).click();
  await dialog.getByText("Delete account", { exact: true }).click();
  await dialog.getByLabel("Type 0 to confirm").fill("3");
  await dialog.getByRole("button", { name: "Delete for good" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Type 0 to confirm.");
  await dialog.getByLabel("Type 0 to confirm").fill("0");
  await dialog.getByRole("button", { name: "Delete for good" }).click();
  await expect(page.getByRole("status")).toHaveText("Account deleted");
  await expect(page.getByText("Camper van")).toHaveCount(0);
});

test("the accounts page switches range and figure, reorders, and opens an account's transactions", async ({ page }) => {
  await page.goto("/accounts");
  const panel = page.getByRole("region", { name: "Net worth" });
  await expect(panel.getByText("Estimated", { exact: true })).toHaveCount(0);
  await panel.getByRole("link", { name: "1Y" }).click();
  await expect(panel.getByText("Estimated", { exact: true })).toBeVisible();
  await page.getByRole("combobox", { name: "Figure" }).click();
  await page.getByRole("option", { name: "Liabilities" }).click();
  await expect(page.getByRole("region", { name: "Liabilities" }).first()).toBeVisible();
  await page.getByRole("link", { name: "Percent" }).click();
  await expect(page).toHaveURL(/summary=percent/);

  await page.getByRole("link", { name: "Reorder" }).click();
  await page.getByRole("button", { name: "Move High-yield savings up", exact: true }).click();
  await expect(page.getByRole("button", { name: "Move High-yield savings up", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Move High-yield savings down", exact: true }).click();
  await expect(page.getByRole("button", { name: "Move Everyday checking up", exact: true })).toBeDisabled();

  await page.goto("/accounts");
  await page.getByRole("link", { name: /Rewards card/ }).click();
  await expect(page.getByRole("progressbar", { name: "Credit used" })).toBeVisible();
  await page.getByRole("link", { name: "Whole Foods Market" }).first().click();
  await expect(page.getByRole("dialog", { name: "Whole Foods Market" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/accounts\/3$/);
  await page.setViewportSize({ width: 390, height: 844 });
  await noSideScroll(page);
  await page.goto("/accounts?range=All");
  await noSideScroll(page);
});
