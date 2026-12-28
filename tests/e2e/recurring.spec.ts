import { expect, test, type Page } from "@playwright/test";

// The merchant here is this spec's own, so it does not matter what ran before.
async function pay(page: Page, merchant: string, amount: string, date: string) {
  await page.goto("/transactions");
  await page.getByRole("link", { name: "Add", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add transaction" });
  await dialog.getByRole("combobox", { name: "Account" }).click();
  await dialog.getByRole("option", { name: "Everyday checking", exact: true }).click();
  await dialog.getByLabel("Date", { exact: true }).fill(date);
  await dialog.getByLabel("Merchant", { exact: true }).fill(merchant);
  await dialog.getByLabel("Amount", { exact: true }).fill(amount);
  await dialog.getByRole("button", { name: "Add transaction" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Transaction added" })).toBeVisible();
}

const noSideways = async (page: Page) =>
  expect(await page.locator("html").evaluate((root) => root.scrollWidth - root.clientWidth)).toBe(0);

test("a repeating charge is suggested, accepted, shown as paid and linked from its transaction", async ({ page }) => {
  for (const date of ["2026-08-09", "2026-09-09", "2026-10-09", "2026-11-09"]) await pay(page, "Orchid Lantern Club", "23.45", date);
  await page.goto("/recurring");
  await page.getByRole("button", { name: "Look again" }).click();
  await page.getByRole("link", { name: "Review", exact: true }).click();
  const review = page.getByRole("dialog", { name: "Review suggestions" });
  await review.getByRole("button", { name: "Accept Orchid Lantern Club" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Added to recurring" })).toBeVisible();

  await page.goto("/recurring");
  const expenses = page.getByRole("region", { name: "Expenses" });
  const row = expenses.getByRole("listitem").filter({ hasText: "Orchid Lantern Club" });
  await expect(row).toContainText("Paid Nov 9");
  await expect(row).toContainText("$23.45");
  await row.getByRole("link", { name: "View transaction for Orchid Lantern Club" }).click();
  const drawer = page.getByRole("dialog", { name: "Orchid Lantern Club" });
  await drawer.getByRole("link", { name: "Orchid Lantern Club" }).click();
  await expect(page).toHaveURL(/\/recurring\?item=\d+/);
  await page.getByRole("dialog", { name: "Orchid Lantern Club" }).getByRole("button", { name: "Unlink Nov 9" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Transaction unlinked" })).toBeVisible();

  await page.getByRole("button", { name: "Link Nov 9" }).or(page.getByRole("link", { name: "Link Nov 9" })).click();
  const linking = page.getByRole("dialog", { name: "Link Orchid Lantern Club, Nov 9" });
  await linking.getByRole("combobox", { name: "Transaction" }).click();
  await linking.getByRole("option", { name: /Nov 9, 2026 · Orchid Lantern Club/ }).click();
  await linking.getByRole("button", { name: "Link transaction" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Transaction linked" })).toBeVisible();

  await page.goto("/recurring?view=all");
  await expect(page.getByRole("region", { name: "Expenses" })).toContainText("$281.40");
});

test("an item can be added by hand, skipped, edited, ended and restored", async ({ page }) => {
  await page.goto("/recurring");
  await page.getByRole("link", { name: "Add", exact: true }).first().click();
  const form = page.getByRole("dialog", { name: "Add recurring" });
  await form.getByLabel("Merchant", { exact: true }).fill("Juniper Window Cleaning");
  await form.getByLabel("Amount", { exact: true }).fill("40");
  await form.getByLabel("Next date").fill("2026-11-24");
  await form.getByRole("combobox", { name: "Account" }).click();
  await form.getByRole("option", { name: "Everyday checking", exact: true }).click();
  await form.getByRole("button", { name: "Save" }).click();
  const drawer = page.getByRole("dialog", { name: "Juniper Window Cleaning" });
  await expect(drawer).toContainText("$480.00");
  await drawer.getByRole("button", { name: "Skip Nov 24" }).click();
  await expect(drawer).toContainText("Skipped Nov 24");
  await drawer.getByRole("button", { name: "Undo skip Nov 24" }).click();
  await expect(drawer).toContainText("Upcoming Nov 24");

  await drawer.getByRole("link", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: "Edit recurring" });
  await edit.getByLabel("Amount", { exact: true }).fill("45");
  await edit.getByRole("combobox", { name: "Pays" }).click();
  await edit.getByRole("option", { name: "Home loan", exact: true }).click();
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(drawer).toContainText("$540.00");
  await expect(drawer.getByRole("link", { name: "Home loan" })).toBeVisible();
  await page.goto("/recurring");
  await expect(page.getByRole("region", { name: "Expenses" })).toContainText("pays Home loan");
  await expect(page.getByRole("link", { name: "Home loan payment" })).toHaveCount(0);
  await page.getByRole("link", { name: "Juniper Window Cleaning" }).click();

  await page.goto("/recurring?view=calendar");
  await expect(page.getByRole("link", { name: "Juniper Window Cleaning, upcoming, $45.00" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("list", { name: "Agenda" })).toContainText("Juniper Window Cleaning");
  await noSideways(page);

  await page.goto("/recurring?view=all");
  await noSideways(page);
  await page.getByRole("link", { name: "Juniper Window Cleaning" }).click();
  await drawer.getByRole("button", { name: "End", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Ended" })).toBeVisible();
  await page.goto("/recurring?view=all");
  await page.getByText(/^Ended \(\d+\)$/).click();
  await page.getByRole("button", { name: "Restore Juniper Window Cleaning" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Restored" })).toBeVisible();
  await page.goto("/recurring");
  await noSideways(page);
});

test("a suggestion can be refused for good", async ({ page }) => {
  for (const date of ["2026-08-03", "2026-09-03", "2026-10-03", "2026-11-03"]) await pay(page, "Pewter Fern Society", "12.00", date);
  await page.goto("/recurring");
  await page.getByRole("button", { name: "Look again" }).click();
  await page.getByRole("link", { name: "Review", exact: true }).click();
  await page.getByRole("button", { name: "Never suggest Pewter Fern Society" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Marked as not recurring" })).toBeVisible();
  await page.goto("/recurring");
  await page.getByRole("button", { name: "Look again" }).click();
  await expect(page.getByRole("status")).toBeVisible();
  await page.goto("/recurring?view=all");
  await page.getByText(/^Not recurring \(\d+\)$/).click();
  await expect(page.getByRole("button", { name: "Restore Pewter Fern Society" })).toBeVisible();
});
