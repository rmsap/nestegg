import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

const noSideways = async (page: Page) =>
  expect(await page.locator("html").evaluate((root) => root.scrollWidth - root.clientWidth)).toBe(0);
const figure = (page: Page, label: string) =>
  page.locator('dl[aria-label="Totals"] div').filter({ hasText: label }).locator("dd").first().innerText();

test("a report's rows open the transactions behind them with the same total", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Reports" }).click();
  await expect(page.getByRole("heading", { name: "Reports", level: 1 })).toBeVisible();
  await expect(page.getByRole("group", { name: "Where the money came from and went" })).toBeVisible();

  await page.goto("/reports?tab=spending&chart=bars&by=group&month=2026-11");
  const row = page.getByRole("table").getByRole("row").filter({ has: page.getByRole("link", { name: "Food", exact: true }) });
  const amount = await row.getByRole("cell").first().innerText();
  await row.getByRole("link", { name: "Food", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Transactions" })).toBeVisible();
  expect(await figure(page, "Money out")).toBe(amount);
});

test("a flow node opens its transactions and a phone gets a flow that fits", async ({ page }) => {
  await page.goto("/reports?tab=cashflow&chart=sankey&by=group&month=2026-11");
  const flow = page.getByRole("group", { name: "Where the money came from and went" });
  const node = flow.getByRole("link", { name: /^Food: / });
  const amount = (await node.getAttribute("aria-label"))!.split(": ")[1];
  await node.click();
  await expect(page.getByRole("heading", { name: "Transactions" })).toBeVisible();
  expect(await figure(page, "Money out")).toBe(amount);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/reports?tab=cashflow&chart=sankey&month=2026-11");
  // A phone draws income and its groups, with no category column and nothing to scroll.
  const phone = page.getByRole("group", { name: "Where the money came from and went" });
  await expect(phone.getByRole("link", { name: /^Food: / })).toBeVisible();
  await expect(phone.getByRole("link", { name: /^Housing: / })).toBeVisible();
  await expect(phone.getByRole("link", { name: /^Mortgage: / })).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Money in" })).toBeVisible();
  await noSideways(page);
});

test("filters apply to the report and stay when the tab changes", async ({ page }) => {
  await page.goto("/reports?tab=spending&chart=donut&by=category&month=2026-11");
  await page.getByRole("link", { name: "Filters" }).click();
  const dialog = page.getByRole("dialog", { name: "Filters" });
  await dialog.getByRole("button", { name: "Accounts", exact: true }).click();
  await dialog.getByRole("checkbox", { name: "Rewards card", exact: true }).check();
  await dialog.getByRole("button", { name: "Apply" }).click();
  await expect(page).toHaveURL(/\/reports\?tab=spending&chart=donut&by=category&month=2026-11&account=3/);
  await page.getByRole("navigation", { name: "Reports views" }).getByRole("link", { name: "Income" }).click();
  await expect(page.getByRole("list", { name: "Active filters" })).toContainText("Rewards card");
  await expect(page.getByText("Nothing matches these filters")).toBeVisible();
});

test("a view can be saved, renamed, reopened and deleted, and its table downloaded", async ({ page }) => {
  await page.goto("/reports?tab=spending&chart=bars&by=merchant&date=last_month");
  await page.getByRole("link", { name: "Save", exact: true }).click();
  let dialog = page.getByRole("dialog", { name: "Save report" });
  await dialog.getByLabel("Name").fill("Where last month went");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Report saved" })).toBeVisible();

  await page.goto("/reports");
  const saved = page.getByRole("navigation", { name: "Saved reports" });
  await saved.getByRole("link", { name: "Where last month went" }).click();
  await expect(page).toHaveURL(/chart=bars&by=merchant&date=last_month/);
  await page.getByRole("link", { name: "Edit saved" }).click();
  dialog = page.getByRole("dialog", { name: "Saved report" });
  await dialog.getByLabel("Name").fill("Merchants");
  await dialog.getByRole("button", { name: "Rename" }).click();
  await expect(saved.getByRole("link", { name: "Merchants" })).toBeVisible();

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "CSV" }).click()]);
  const text = await readFile(await download.path(), "utf8");
  expect(download.suggestedFilename()).toBe("spending-2026-11-15.csv");
  expect(text.split("\r\n")[0]).toBe("Merchant,Amount,Share (%)");
  expect(text).toMatch(/\r\nTotal,\d+\.\d{2},100\.0\r\n$/);

  await page.getByRole("link", { name: "Edit saved" }).click();
  await page.getByRole("button", { name: "Delete report" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Report deleted" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Saved reports" })).toHaveCount(0);
});

test("cash flow selects a period from its bars and compares it with the one before", async ({ page }) => {
  await page.goto("/cash-flow");
  const periods = page.getByRole("navigation", { name: "Period" });
  await expect(periods).toContainText("November 2026");
  await page.getByRole("link", { name: "Show October 2026" }).click();
  await expect(page).toHaveURL(/at=2026-10/);
  await expect(periods).toContainText("October 2026");
  await expect(page.getByText("vs September 2026").first()).toBeVisible();
  await page.getByRole("navigation", { name: "Cash flow views" }).getByRole("link", { name: "Quarter" }).click();
  await expect(periods).toContainText("Q4 2026");
  await page.getByRole("navigation", { name: "Group by" }).getByRole("link", { name: "Merchant" }).click();
  await expect(page.getByRole("list", { name: "Expenses by merchant" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await noSideways(page);
});
