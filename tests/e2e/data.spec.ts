import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

const history = [
  "Date,Payee,Category,Account,Amount",
  "01/15/2025,Lantern Books,Hobby shelf,Attic savings,-12.50",
  "02/20/2025,<b>Quill & Co</b>,Hobby shelf,Attic savings,-4.00",
  "13/40/2025,Broken row,,Attic savings,-1",
].join("\r\n");

async function downloaded(page: Page, name: string) {
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name }).click();
  return readFile(await (await download).path(), "utf8");
}

test("history is previewed, imported once, exported and undone", async ({ page }) => {
  await page.goto("/settings/data");
  await page.getByRole("link", { name: "Import transactions" }).click();
  const file = page.getByLabel("CSV file, up to 10 MB and 50,000 rows");
  const upload = () => file.setInputFiles({ name: "old-records.csv", mimeType: "text/csv", buffer: Buffer.from(history) });
  await upload();
  await expect(page.getByRole("status").filter({ hasText: "2 of 3 rows will be imported" })).toBeVisible();
  await expect(page.getByText("Line 4: The date cannot be read")).toBeVisible();
  // Markup in a file is shown as the text it is.
  await expect(page.getByText("<b>Quill & Co</b>")).toBeVisible();
  await page.getByRole("combobox", { name: "Hobby shelf (new name)" }).click();
  await page.getByRole("option", { name: "Create this category" }).click();
  await page.getByRole("button", { name: "Import 2 transactions" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Imported 2 transactions, left out 1 row with errors" })).toBeVisible();

  await page.getByRole("link", { name: "Import transactions" }).click();
  await upload();
  await expect(page.getByRole("status").filter({ hasText: "0 of 3 rows will be imported" })).toBeVisible();
  await expect(page.getByText("2 likely duplicates")).toBeVisible();
  await expect(page.getByRole("button", { name: "Import 0 transactions" })).toBeDisabled();

  await page.goto("/transactions?q=Lantern+Books");
  const csv = await downloaded(page, "Export these transactions as CSV");
  expect(csv.trim().split("\r\n")).toHaveLength(2);
  expect(csv).toContain("2025-01-15,Lantern Books,Lantern Books,-12.50,Hobby shelf,Attic savings");

  await page.goto("/settings/data");
  const archive = JSON.parse(await downloaded(page, "Everything (JSON)"));
  expect(archive.format).toBe("nestegg-archive");
  expect(JSON.stringify(archive)).not.toContain("password_hash");
  expect(await downloaded(page, "Balances (CSV)")).toMatch(/^Account,Date,Balance,Type,Source\r\n/);

  await page.getByLabel("Undo import of old-records.csv").click();
  await page.getByRole("button", { name: "Remove imported rows" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Import undone" })).toBeVisible();
  await page.goto("/transactions?q=Lantern+Books");
  await expect(page.getByText("No matching transactions")).toBeVisible();
});

test("a file that is not a table is refused", async ({ page }) => {
  await page.goto("/settings/data/import?kind=balances");
  await page.getByLabel("CSV file, up to 10 MB and 50,000 rows")
    .setInputFiles({ name: "photo.csv", mimeType: "text/csv", buffer: Buffer.from([0, 1, 2, 3, 10, 4]) });
  await expect(page.getByRole("alert").filter({ hasText: "UTF-8" })).toBeVisible();
});

test("deleting all data asks for the word first", async ({ page }) => {
  await page.goto("/settings/data");
  await page.getByRole("link", { name: "Delete all data" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete all data" });
  await dialog.getByLabel("Type delete to confirm").fill("remove");
  await dialog.getByRole("button", { name: "Delete everything" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Type delete to confirm");
  await page.goto("/accounts");
  await expect(page.getByRole("link", { name: /Everyday checking/ }).first()).toBeVisible();
});

test("dates outside the range in a URL are ignored and the longest range stays quick", async ({ page }) => {
  await page.goto("/transactions?from=1000-01-01&to=9999-12-31&month=0100-01");
  await expect(page.getByRole("list", { name: "Active filters" })).toHaveCount(0);
  for (const path of ["/reports?tab=spending&from=1950-01-01&to=2036-12-31", "/accounts?range=All", "/budget?month=1950-01"]) {
    const started = Date.now();
    const response = await page.goto(path);
    expect(response?.status()).toBe(200);
    expect(Date.now() - started, path).toBeLessThan(5000);
  }
});
