import { expect, test, type Page } from "@playwright/test";

const noSideways = async (page: Page) =>
  expect(await page.locator("html").evaluate((root) => root.scrollWidth - root.clientWidth)).toBe(0);

test("the forecast is filled in from the data before anything is entered", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Forecast" }).click();
  await expect(page.getByRole("heading", { name: "Forecast", level: 1 })).toBeVisible();
  await expect(page.getByText("Estimate", { exact: true })).toBeVisible();
  await expect(page.getByRole("group", { name: /^Estimated net worth to 2056/ })).toBeVisible();
  await expect(page.getByLabel("Monthly income")).not.toHaveValue("0.00");
  await expect(page.getByRole("list", { name: "Assumptions used" })).toContainText("loan payments");
  await expect(page.getByRole("region", { name: "Year by year figures" }).getByRole("rowheader", { name: "2056" })).toBeVisible();

  await page.getByRole("navigation", { name: "Money" }).getByRole("link", { name: "Future money" }).click();
  await expect(page.getByText("Balances at the end of each year, in future money")).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await noSideways(page);
});

test("assumptions and events are saved, compared and removed", async ({ page }) => {
  await page.goto("/forecast");
  await page.getByLabel("Years ahead").fill("80");
  await page.getByRole("button", { name: "Save assumptions" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Years ahead" })).toContainText("from 1 to 50");
  await page.getByLabel("Years ahead").fill("10");
  await page.getByRole("button", { name: "Save assumptions" }).click();
  await expect(page.getByRole("status")).toContainText("Assumptions saved");
  await expect(page.getByRole("group", { name: /^Estimated net worth to 2036/ })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Scenario" })).toContainText("Base plan");

  await page.getByRole("link", { name: "New scenario" }).click();
  const scenario = page.getByRole("dialog", { name: "New scenario" });
  await scenario.getByLabel("Name").fill("Cedar plan");
  await scenario.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toContainText("Scenario added");

  await page.getByRole("link", { name: "Add event" }).click();
  const dialog = page.getByRole("dialog", { name: "Add event" });
  await dialog.getByLabel("Name").fill("Cedar roof");
  await dialog.getByLabel("Amount").fill("18,000");
  await dialog.getByLabel("Start year").fill("2000");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Start year must be from");
  await dialog.getByLabel("Start year").fill("2028");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("list", { name: "Events" })).toContainText("Cedar roof");

  await page.getByRole("link", { name: "Add event" }).click();
  await dialog.getByRole("navigation", { name: "Event type" }).getByRole("link", { name: "Retirement" }).click();
  await dialog.getByLabel("Year", { exact: true }).fill("2033");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("At retirement")).toBeVisible();

  await page.getByRole("navigation", { name: "Compare with" }).getByRole("link", { name: "Base plan" }).click();
  await expect(page.getByText(/with Base plan$/)).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await noSideways(page);
  await page.getByRole("link", { name: /Cedar roof/ }).click();
  await page.getByRole("button", { name: "Remove event" }).click();
  await expect(page.getByRole("status")).toContainText("Event removed");
  await expect(page.getByRole("list", { name: "Events" })).not.toContainText("Cedar roof");

  for (const name of ["Cedar plan", "Base plan"]) {
    await page.getByRole("navigation", { name: "Scenario" }).getByRole("link", { name }).click();
    await expect(page.getByRole("navigation", { name: "Scenario" }).getByRole("link", { name })).toHaveAttribute("aria-current", "true");
    await page.getByRole("link", { name: "Edit scenario" }).click();
    await page.getByRole("button", { name: "Delete scenario" }).click();
    await expect(page.getByRole("status")).toContainText("Scenario deleted");
  }
  await expect(page.getByRole("navigation", { name: "Scenario" })).toHaveCount(0);
});

test("money that runs out is carried as unfunded and lowers net worth", async ({ page }) => {
  await page.goto("/forecast?event=new");
  const dialog = page.getByRole("dialog", { name: "Add event" });
  await dialog.getByLabel("Name").fill("Cedar venture");
  await dialog.getByLabel("Amount").fill("5,000,000");
  await dialog.getByLabel("Start year").fill("2028");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Money runs short")).toBeVisible();
  await expect(page.getByText(/^Up to \$[\d,]+ unfunded$/)).toBeVisible();
  await expect(page.getByText(/^After \$[\d,]+ unfunded$/)).toBeVisible();
  await expect(page.getByRole("region", { name: "Year by year figures" }).getByRole("columnheader", { name: "Unfunded" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Assumptions used" })).toContainText("carried as unfunded");

  await page.getByRole("link", { name: "Edit scenario" }).click();
  await page.getByRole("button", { name: "Delete scenario" }).click();
  await expect(page.getByRole("status")).toContainText("Scenario deleted");
  await expect(page.getByText("Money runs short")).toHaveCount(0);
});
