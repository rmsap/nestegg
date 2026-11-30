import { expect, test } from "@playwright/test";

test("categories can be grouped, filtered by parent and returned to the top level", async ({ page }) => {
  await page.goto("/budget");
  await page.getByLabel("Category name").fill("Necessary");
  await page.getByRole("button", { name: "Add category" }).click();
  await expect(page.getByRole("status")).toHaveText("Category added.");
  await page.getByRole("link", { name: "Edit categories" }).click();
  await page.getByRole("combobox", { name: "Groceries parent category" }).selectOption({ label: "Necessary" });
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toHaveText("Categories saved.");
  const parent = page.locator("div.border-t").filter({ has: page.getByRole("heading", { name: "Necessary", exact: true }) }).last();
  await expect(parent.getByText("Budget from children", { exact: true })).toBeVisible();
  await expect(parent).toContainText("$650.00");
  await page.reload();
  await page.getByRole("link", { name: "Edit categories" }).click();
  await expect(page.getByRole("combobox", { name: "Groceries parent category" })).not.toHaveValue("");
  const parentLimit = page.getByRole("spinbutton", { name: "Necessary monthly limit", exact: true });
  await expect(parentLimit).toHaveValue("");
  await parentLimit.fill("1000");
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.getByRole("link", { name: "Edit categories" }).click();
  await expect(parentLimit).toHaveValue("1000.00");
  await parentLimit.fill("");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(parent.getByText("Budget from children", { exact: true })).toBeVisible();

  await page.goto("/transactions");
  await page.getByRole("combobox", { name: "Category", exact: true }).selectOption({ label: "Necessary" });
  await page.getByRole("button", { name: "Filter" }).click();
  await expect(page.getByText("Market pantry order", { exact: true })).toBeVisible();
  await expect(page.getByText("Metro transit", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: /^Category for Market pantry order/ }).click();
  await expect(page.getByRole("list", { name: "Categories" }).getByRole("button", { name: "Necessary / Groceries", exact: true })).toBeVisible();

  await page.goto("/budget?edit=1");
  await page.getByLabel("Delete Necessary category").click();
  await page.getByRole("button", { name: "Delete category" }).click();
  await expect(page.getByRole("status")).toHaveText("Category deleted.");
  await expect(page.getByRole("combobox", { name: "Groceries parent category" })).toHaveValue("");
});
