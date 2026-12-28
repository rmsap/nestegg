import { expect, test } from "@playwright/test";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

// The scheduler is off here, so the answer a check would have stored is written directly.
function write(sql: string) {
  const db = new DatabaseSync(join(process.env.NESTEGG_TEST_DATA_DIR!, "nestegg.sqlite"));
  db.exec("PRAGMA busy_timeout = 5000");
  db.exec(sql);
  db.close();
}

const seed = (version: string) => write(`INSERT OR REPLACE INTO update_check (id, latest_version, checked_at, ok)
  VALUES (1, '${version}', '${new Date().toISOString()}', 1)`);
const reset = () => write("DELETE FROM update_check; UPDATE users SET check_updates = 1, dismissed_version = NULL");

test.afterAll(reset);

test("a newer version is announced until it is dismissed or the check is turned off", async ({ page }) => {
  await page.goto("/");
  reset();
  seed("1.1.0");
  await page.reload();
  const notice = page.getByText("Nestegg 1.1.0 is available");
  await expect(notice).toBeVisible();
  const link = page.getByRole("link", { name: "What's new" });
  await expect(link).toHaveAttribute("href", "https://github.com/rmsap/nestegg/releases/tag/v1.1.0");
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  await page.getByRole("button", { name: "Dismiss" }).and(page.locator("form:has(input[name=version]) button")).click();
  await expect(notice).toHaveCount(0);

  await page.goto("/settings");
  const panel = page.locator("section").filter({ has: page.getByRole("heading", { name: "Updates" }) });
  await expect(panel).toContainText("Version 1.0.0");
  await expect(panel).toContainText("Version 1.1.0 is available");
  await expect(panel).toContainText("Last checked");

  const check = panel.getByRole("switch", { name: "Check for updates" });
  await check.press("Space");
  await expect(panel.getByText("Version 1.1.0 is available")).toHaveCount(0);
  await page.reload();
  await expect(check).not.toBeChecked();

  seed("1.2.0");
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Overview", exact: true })).toBeVisible();
  await expect(page.getByText("Nestegg 1.2.0 is available")).toHaveCount(0);

  await page.goto("/settings");
  await check.press("Space");
  await expect(panel).toContainText("Version 1.2.0 is available");
  await page.goto("/");
  await expect(page.getByText("Nestegg 1.2.0 is available")).toBeVisible();

  seed("1.0.0");
  await page.reload();
  await expect(page.getByText(/Nestegg .* is available/)).toHaveCount(0);
  await page.goto("/settings");
  await expect(panel).toContainText("Up to date");
});
