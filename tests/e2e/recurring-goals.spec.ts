import { expect, test, type Page } from "@playwright/test";

const noSideways = async (page: Page) =>
  expect(await page.locator("html").evaluate((root) => root.scrollWidth - root.clientWidth)).toBe(0);

async function choose(page: Page, name: string, option: string) {
  const dialog = page.getByRole("dialog", { name: "New recurring goal" });
  await dialog.getByRole("combobox", { name, exact: true }).click();
  await dialog.getByRole("option", { name: option, exact: true }).click();
}

// Everything here is named for this spec and taken away again, so the shared accounts are left as they were.
async function remove(page: Page) {
  await page.getByRole("link", { name: "Delete", exact: true }).click();
  await page.getByRole("dialog", { name: "Delete goal" }).getByRole("button", { name: "Delete goal" }).click();
  await expect(page).toHaveURL(/tab=recurring$/);
}

test("a new yearly goal counts money arriving in an account by itself", async ({ page }) => {
  await page.goto("/goals?tab=recurring");
  await page.getByRole("link", { name: "New recurring goal" }).click();
  const dialog = page.getByRole("dialog", { name: "New recurring goal" });
  await dialog.getByLabel("Goal name").fill("Cedar yearly");
  await dialog.getByLabel("Amount each time").fill("7,000");
  await choose(page, "Account", "High-yield savings");
  await dialog.getByRole("button", { name: "Create goal" }).click();
  await expect(page.getByRole("heading", { name: "Cedar yearly" })).toBeVisible();
  // Ten monthly transfers in, and none of the interest.
  await expect(page.getByRole("region", { name: "This period" })).toContainText("$4,000.00 of $7,000.00");
  await remove(page);
});

test("a late contribution moves between years, and an excluded one can count again", async ({ page }) => {
  await page.goto("/goals?tab=recurring");
  await expect(page.getByRole("region", { name: "Education savings", exact: true })).toContainText("Not started");
  await page.getByRole("link", { name: "Retirement contribution" }).click();
  const current = page.getByRole("region", { name: "This period" });
  const history = page.locator("section").filter({ has: page.getByRole("heading", { name: "History" }) });
  const year = history.getByRole("row", { name: /^2025/ });
  await expect(current).toContainText("$5,400.00 of $7,000.00");
  await expect(year).toContainText("Met");

  const late = page.getByRole("listitem", { name: "Contribution transfer on Jan 20, 2026" });
  await late.getByRole("button", { name: "Count toward 2026" }).click();
  await expect(current).toContainText("$6,400.00 of $7,000.00");
  await expect(year).toContainText("Partly met");
  await late.getByRole("button", { name: "Count toward 2025" }).click();
  await expect(year).toContainText("Met");

  await page.getByRole("button", { name: "Exclude Contribution transfer on Oct 6, 2026" }).click();
  await expect(current).toContainText("$4,800.00 of $7,000.00");
  await page.getByText("Excluded (1)").click();
  await page.getByRole("button", { name: "Count Contribution transfer on Oct 6, 2026 again" }).click();
  await expect(current).toContainText("$5,400.00 of $7,000.00");

  await page.setViewportSize({ width: 390, height: 844 });
  await noSideways(page);
});

test("a monthly goal is kept by hand, changed, paused and shown in the budget", async ({ page }) => {
  await page.goto("/goals?tab=recurring&add=1");
  const dialog = page.getByRole("dialog", { name: "New recurring goal" });
  await dialog.getByLabel("Goal name").fill("Willow monthly");
  await dialog.getByLabel("Amount each time").fill("200");
  await choose(page, "Repeats", "Every month");
  await choose(page, "Count", "Entries by hand");
  await dialog.getByRole("button", { name: "Create goal" }).click();
  const current = page.getByRole("region", { name: "This period" });
  await expect(current).toContainText("Not started");

  await page.getByRole("link", { name: "Add entry" }).click();
  const entry = page.getByRole("dialog", { name: "Add entry" });
  await entry.getByLabel("Amount").fill("250");
  await entry.getByRole("button", { name: "Add entry" }).click();
  await expect(current).toContainText("Done");
  await expect(current).toContainText("Over by $50.00");

  await page.getByRole("link", { name: "Change amount" }).click();
  const amount = page.getByRole("dialog", { name: "Change amount" });
  await amount.getByLabel("New amount").fill("300");
  await amount.getByRole("button", { name: "Save amount" }).click();
  await expect(current).toContainText("$250.00 of $300.00");

  await page.goto("/budget");
  const planned = page.getByRole("region", { name: "Contributions" });
  await expect(planned).toContainText("Willow monthly");
  await expect(planned).toContainText("$300.00");
  await planned.getByRole("link", { name: "Willow monthly" }).click();

  await page.getByRole("button", { name: "Pause" }).click();
  await expect(current).toContainText("Paused");
  await page.getByRole("button", { name: "Resume" }).click();
  await expect(current).toContainText("$250.00 of $300.00");
  await remove(page);
});
