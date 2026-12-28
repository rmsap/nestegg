import { expect, test, type Page } from "@playwright/test";

const noSideways = async (page: Page) =>
  expect(await page.locator("html").evaluate((root) => root.scrollWidth - root.clientWidth)).toBe(0);

test("holdings can be grouped, filtered by account and read on a phone", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Investments" }).click();
  await expect(page.getByRole("heading", { name: "Investments", level: 1 })).toBeVisible();
  const holdings = page.locator("section").filter({ has: page.getByRole("heading", { name: "Holdings" }) }).first();
  await expect(holdings.getByRole("region", { name: "Mutual funds" })).toContainText("BRDX");
  await expect(holdings.getByRole("region", { name: "Not itemized" })).toContainText("Cash and other");
  await expect(page.getByRole("list", { name: "Top movers" })).toContainText("LMNW");
  await expect(page.getByText("Excludes contributions")).toBeVisible();

  await holdings.getByRole("navigation", { name: "Group holdings by" }).getByRole("link", { name: "Account" }).click();
  await expect(holdings.getByRole("region", { name: "Retirement account" })).toContainText("$12,000.00");
  await page.getByRole("navigation", { name: "Account" }).getByRole("link", { name: "Retirement account" }).click();
  await expect(page.getByRole("region", { name: "Value" })).toContainText("$12,000.00");
  await expect(holdings.getByRole("region", { name: "Manual investment account" })).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await noSideways(page);
});

test("a holding is added by hand, edited and removed, and the account's value follows", async ({ page }) => {
  await page.goto("/accounts?add=investment");
  const add = page.getByRole("dialog");
  await add.getByLabel("Name").fill("Juniper holdings");
  await add.getByLabel("Current value").fill("1,000");
  await add.getByRole("button", { name: "Add account" }).click();
  await expect(page.getByRole("heading", { name: "Juniper holdings" })).toBeVisible();
  await page.getByRole("link", { name: "Holdings", exact: true }).click();
  const value = page.getByRole("region", { name: "Value" });
  await expect(value).toContainText("$1,000.00");

  await page.getByRole("link", { name: "Add holding" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add holding" });
  await dialog.getByLabel("Ticker").fill("JNPR");
  await dialog.getByLabel("Name").fill("Juniper fund");
  await dialog.getByLabel("Quantity").fill("4");
  await dialog.getByLabel("Price each").fill("300");
  await dialog.getByLabel("Total cost").fill("1,000");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toContainText("Holding saved");
  await expect(value).toContainText("$1,200.00");

  await page.getByRole("link", { name: /JNPR/ }).click();
  const edit = page.getByRole("dialog", { name: "Edit holding" });
  await edit.getByLabel("Quantity").fill("5");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(value).toContainText("$1,500.00");
  await page.getByRole("link", { name: /JNPR/ }).click();
  await page.getByRole("button", { name: "Remove holding" }).click();
  await expect(page.getByRole("status")).toContainText("Holding removed");

  // Taken away again so that the shared totals are as they were.
  await page.goto("/accounts");
  await page.getByRole("link", { name: /Juniper holdings/ }).first().click();
  await page.getByRole("link", { name: "Edit", exact: true }).click();
  const account = page.getByRole("dialog", { name: "Edit account" });
  await account.getByText("Delete account").click();
  await account.getByLabel(/to confirm/).fill("0");
  await account.getByRole("button", { name: "Delete for good" }).click();
  await expect(page.getByRole("status")).toContainText("Account deleted");
});
