import { expect, test, type Page } from "@playwright/test";

const noSideways = async (page: Page) =>
  expect(await page.locator("html").evaluate((root) => root.scrollWidth - root.clientWidth)).toBe(0);

// An investment account backs this goal, so no bank balance that other specs read is touched.
test("a manual goal is filled and emptied by hand, then archived and deleted", async ({ page }) => {
  await page.goto("/goals?add=1");
  const dialog = page.getByRole("dialog", { name: "New savings goal" });
  await dialog.getByLabel("Goal name").fill("Aspen roof");
  await dialog.getByLabel("Funding").selectOption("manual");
  await dialog.getByLabel("Account").selectOption({ label: "Manual investment account · $6,000.00 available" });
  await dialog.getByRole("button", { name: "Create goal" }).click();
  await page.getByRole("link", { name: "Aspen roof" }).click();

  await page.getByRole("link", { name: "Contribute" }).click();
  await page.getByRole("dialog", { name: "Contribute" }).getByRole("button", { name: "Add $100.00" }).click();
  await expect(page.getByRole("heading", { name: "Contributions" })).toBeVisible();
  await expect(page.getByText("+$100.00")).toBeVisible();
  await page.getByRole("link", { name: "Withdraw" }).click();
  const out = page.getByRole("dialog", { name: "Withdraw" });
  await out.getByLabel("Amount").fill("500");
  await out.getByRole("button", { name: "Withdraw" }).click();
  await expect(out.getByRole("alert")).toHaveText("That is more than the goal has saved.");
  await out.getByLabel("Amount").fill("40");
  await out.getByRole("button", { name: "Withdraw" }).click();
  await expect(page.getByText("$60.00", { exact: true }).first()).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await noSideways(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole("button", { name: "Archive" }).click();
  await page.getByRole("button", { name: "Delete for good" }).click();
  await expect(page).toHaveURL(/\/goals$/);
  await expect(page.getByText("Aspen roof")).toHaveCount(0);
});

test("a debt takes its rate and payment inline and the extra goes to the budget", async ({ page }) => {
  await page.goto("/goals?tab=paydown");
  const card = page.getByRole("listitem", { name: "Rewards card", exact: true });
  await card.getByLabel("Rate for Rewards card").fill("21.99");
  await card.getByLabel("Monthly payment for Rewards card").fill("150");
  await card.getByRole("button", { name: "Save Rewards card" }).click();
  await expect(card).toContainText("Paid off");
  await expect(page.getByRole("group", { name: "Total owed over time" })).toBeVisible();

  await page.getByLabel("Extra each month").fill("200");
  await page.getByRole("button", { name: "Update" }).click();
  await expect(page).toHaveURL(/extra=200/);
  await page.getByRole("button", { name: "Save extra to budget" }).click();
  await expect(page.getByRole("status")).toHaveText("Saved to the budget");
  await page.setViewportSize({ width: 390, height: 844 });
  await noSideways(page);
  await page.goto("/budget");
  await expect(page.getByRole("region", { name: "Contributions" })).toContainText("Extra debt payment");

  await page.goto("/goals?tab=paydown&extra=0");
  await page.getByRole("button", { name: "Save extra to budget" }).click();
  await expect(page.getByText("$0.00 a month in the budget")).toBeVisible();
});
