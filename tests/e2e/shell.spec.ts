import { expect, test } from "@playwright/test";

test("a pinned sidebar stays open after a reload and can be collapsed again", async ({ page }) => {
  await page.goto("/");
  const sidebar = page.getByRole("complementary");
  const pin = page.getByRole("button", { name: "Keep sidebar open" });
  await expect(pin).toHaveAttribute("aria-pressed", "false");
  await pin.click();
  await page.getByRole("heading", { name: "Overview" }).click();
  await expect(sidebar).toHaveCSS("width", "210px");
  await page.reload();
  await expect(pin).toHaveAttribute("aria-pressed", "true");
  await expect(sidebar).toHaveCSS("width", "210px");
  await pin.click();
  await page.getByRole("heading", { name: "Overview" }).click();
  await expect(sidebar).toHaveCSS("width", "68px");
});

test("month navigation moves between months and returns to today", async ({ page }) => {
  await page.goto("/budget");
  const months = page.getByRole("navigation", { name: "Month" });
  await expect(months).toContainText("November 2026");
  await expect(months.getByRole("link", { name: "Today" })).toHaveCount(0);
  await months.getByRole("link", { name: "Next month" }).click();
  await expect(months).toContainText("December 2026");
  await months.getByRole("link", { name: "Today" }).click();
  await expect(months).toContainText("November 2026");

  await page.goto("/transactions?q=metro&month=2026-11");
  await months.getByRole("link", { name: "Previous month" }).click();
  await expect(page).toHaveURL(/q=metro&month=2026-10/);
  await expect(page.getByRole("searchbox", { name: "Search" })).toHaveValue("metro");
});

test("the spending chart reads out by keyboard and offers its data as a table", async ({ page }) => {
  await page.goto("/");
  const name = "Spending by day, November 2026 against October 2026";
  const chart = page.getByRole("group", { name });
  await chart.focus();
  await page.keyboard.press("ArrowRight");
  await expect(chart.getByText("Day 1", { exact: true })).toBeVisible();
  await page.keyboard.press("End");
  await expect(chart.getByText("Day 31", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(chart.getByText("Day 31", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("table", { name })).toBeAttached();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.locator("html").evaluate((root) => root.scrollWidth - root.clientWidth)).toBe(0);
});
