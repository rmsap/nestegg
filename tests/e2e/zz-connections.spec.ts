import { expect, test } from "@playwright/test";

// Named to run last: a connected demo bank leaves its accounts behind.
test("accounts can all be synced at once and say when their connection needs attention", async ({ page }) => {
  await page.goto("/connections?add=demo");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Bank name" }).fill("Harbor Test Bank");
  await dialog.getByRole("combobox").click();
  await dialog.getByRole("option", { name: "Healthy" }).click();
  await dialog.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Harbor Test Bank connected" })).toBeVisible();

  await page.goto("/accounts");
  await page.getByRole("button", { name: "Sync all" }).click();
  await expect(page.getByRole("status")).toContainText(/Synced \d+ connections?/);

  await page.goto("/connections");
  const connection = page.locator("div.grid").filter({ has: page.getByText("Harbor Test Bank", { exact: true }) }).last();
  await connection.getByRole("button", { name: "Turn off" }).click();
  await expect(page.getByRole("status")).toContainText("Connection turned off");
  await page.goto("/accounts");
  await expect(page.getByRole("link", { name: "Connection is off" }).first()).toBeVisible();

  await page.goto("/connections");
  await connection.getByText("Remove", { exact: true }).click();
  await connection.getByRole("button", { name: "Remove connection" }).click();
  await expect(page.getByRole("status")).toContainText("Connection removed");
});
