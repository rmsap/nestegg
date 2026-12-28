// Retakes the README's screenshots from fictional data: npm run build && npm run screenshots
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { chromium } from "@playwright/test";
// Comes with Next.
import sharp from "sharp";
import { addMonths } from "../lib/dates.ts";
import { sidebarCookie } from "../lib/navigation.ts";
import { applyForward } from "../server/budget/plan.ts";
import { createScenario } from "../server/forecast/scenarios.ts";
import { accept, suggestions } from "../server/recurring/items.ts";
import { runRecurring } from "../server/recurring/run.ts";
import { saveRule } from "../server/rules/apply.ts";
import { updateTransaction } from "../server/transactions/mutations.ts";
import { claimUser } from "../server/users/users.ts";

const TODAY = "2026-10-22", PORT = 3900, PASSWORD = "a long demo password";
const output = join(process.cwd(), "screenshots");
const directory = mkdtempSync(join(tmpdir(), "nestegg-screenshots-"));
const env = { ...process.env, NESTEGG_DATA_DIR: directory, NESTEGG_TODAY: TODAY, NESTEGG_SCHEDULER: "0", NESTEGG_SECRET_KEY: "", NESTEGG_REQUIRE_PASSWORD: "", NESTEGG_VERSION: "" };
process.env.NESTEGG_TODAY = TODAY;

/** Turns the demo seed into a household in the middle of an ordinary month. */
function stage(db) {
  // The seed keeps one sparse month for the browser tests, which is still ahead on this date.
  db.exec("DELETE FROM transactions WHERE date > '2026-10-31'; DELETE FROM budget_limits; DELETE FROM budget_months");
  const id = (key) => db.prepare("SELECT id FROM categories WHERE user_id = 1 AND system_key = ?").get(key).id;
  const month = TODAY.slice(0, 7);
  for (const [key, dollars] of [["paychecks", 6800], ["mortgage", 1850], ["home_improvement", 150], ["groceries", 420], ["restaurants", 180], ["coffee", 25],
    ["fuel", 100], ["public_transit", 40], ["gas_electric", 130], ["water", 45], ["internet_cable", 70], ["phone", 65], ["insurance", 120], ["subscriptions", 30],
    ["fitness", 40], ["entertainment", 60], ["travel", 400], ["general_shopping", 120], ["clothing", 90], ["pets", 50], ["dentist", 150]]) {
    applyForward(db, 1, id(key), addMonths(month, -3), dollars * 100);
    for (const at of [-2, -1, 0]) applyForward(db, 1, id(key), addMonths(month, at), dollars * 100);
  }
  // This month's contributions, and a card bill that is still ahead.
  const arrive = db.prepare(`INSERT INTO transactions (date, merchant, original_description, account_id, amount_cents, category_id, category_source, kind, reviewed)
    VALUES (?, 'Contribution transfer', 'Contribution transfer', ?, ?, ?, 'provider', 'transfer', 1)`);
  arrive.run(month + "-05", 9, 20000, id("transfer"));
  arrive.run(month + "-06", 8, 120000, id("transfer"));
  db.exec("UPDATE accounts SET due_day = 28 WHERE id = 3");
  runRecurring(db, 1, TODAY);
  // Two suggestions stay, to show that nothing is added until it is accepted.
  for (const item of suggestions(db, 1, TODAY).slice(2)) accept(db, 1, item.id, TODAY);
  const tag = db.prepare("SELECT id FROM tags WHERE user_id = 1 ORDER BY id LIMIT 1").get().id;
  const contains = (value) => ({ merchant: [{ op: "contains", value }] });
  const once = { apply: false, overwrite: false };
  saveRule(db, 1, null, contains("market"), { category: id("groceries"), review: "reviewed" }, once);
  saveRule(db, 1, null, { ...contains("goods"), amount: { direction: "out", op: "gt", cents: 7500 } }, { tags: [tag], review: "needs" }, once);
  saveRule(db, 1, null, contains("cab"), { merchant: "Swift Cab", category: id("taxi") }, once);
  saveRule(db, 1, null, contains("internet"), { split: { mode: "percent", parts: [{ value: 7000, category: id("internet_cable") }, { value: 3000, category: id("misc") }] } }, once);
  db.prepare("UPDATE transactions SET reviewed = 0 WHERE id IN (SELECT id FROM transactions WHERE account_id = 3 AND amount_cents < 0 ORDER BY date DESC LIMIT 4)").run();
  const shop = db.prepare("SELECT id FROM transactions WHERE merchant = 'Greenleaf Market' ORDER BY date DESC LIMIT 1").get().id;
  updateTransaction(db, 1, shop, { memo: "Party supplies for the school fair", tagIds: [tag] }, TODAY);
  updateTransaction(db, 1, shop, { categoryId: id("child_activities") }, TODAY);
  updateTransaction(db, 1, shop, { categoryId: id("groceries") }, TODAY);
  createScenario(db, 1, "Retire in 2045", { overrides: {}, events: [{ type: "retirement", year: 2045, pensionCents: 250000 }] });
  db.prepare("UPDATE users SET review_done_month = ? WHERE id = 1").run(addMonths(month, -1));
  claimUser(db, 1, { username: "demo", password: PASSWORD });
}

async function capture() {
  const browser = await chromium.launch();
  const base = `http://127.0.0.1:${PORT}`;
  const open = async (options) => {
    const context = await browser.newContext({ baseURL: base, deviceScaleFactor: 2, reducedMotion: "reduce", ...options });
    await context.addCookies([{ name: sidebarCookie, value: "pinned", url: base }]);
    const page = await context.newPage();
    await page.goto("/sign-in");
    await page.getByLabel("Username").fill("demo");
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByRole("heading", { name: "Overview" }).waitFor();
    return page;
  };
  const shoot = async (page, name, path, act) => {
    await page.goto(path);
    if (act) await act(page);
    await page.mouse.move(0, 0);
    await page.waitForTimeout(350);
    writeFileSync(join(output, name + ".png"), await sharp(await page.screenshot()).png({ palette: true, quality: 92, effort: 10 }).toBuffer());
  };

  const desk = await open({ viewport: { width: 1360, height: 860 }, colorScheme: "light" });
  await shoot(desk, "overview", "/");
  await shoot(desk, "accounts", "/accounts?range=1Y");
  await shoot(desk, "home", "/accounts/5?range=1Y");
  await shoot(desk, "transactions", "/transactions");
  await shoot(desk, "transaction", "/transactions?q=Greenleaf", (page) => page.getByRole("link", { name: /Greenleaf Market/ }).first().click());
  await shoot(desk, "reports", "/reports?tab=cashflow&chart=sankey&date=this_year");
  await shoot(desk, "spending", "/reports?tab=spending&chart=donut&by=group&date=last_12_months");
  await shoot(desk, "cash-flow", "/cash-flow");
  await shoot(desk, "budget", "/budget");
  await shoot(desk, "recurring", "/recurring?view=calendar");
  await shoot(desk, "goals", "/goals/recurring/1");
  await shoot(desk, "pay-down", "/goals?tab=paydown&extra=300");
  await shoot(desk, "investments", "/investments");
  await shoot(desk, "forecast", "/forecast");
  await shoot(desk, "rules", "/settings/rules");
  await shoot(desk, "search", "/", async (page) => {
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByRole("combobox").fill("gre");
    await page.getByRole("option").first().waitFor();
  });
  const night = await open({ viewport: { width: 1360, height: 860 }, colorScheme: "dark" });
  await shoot(night, "overview-dark", "/");
  await shoot(night, "reports-dark", "/reports?tab=cashflow&chart=sankey&date=this_year");
  const phone = await open({ viewport: { width: 390, height: 800 }, colorScheme: "light", isMobile: true, hasTouch: true });
  await shoot(phone, "phone-overview", "/");
  await shoot(phone, "phone-transactions", "/transactions");
  await shoot(phone, "phone-budget", "/budget");
  await shoot(phone, "phone-goals", "/goals?tab=recurring");
  await browser.close();
}

let server;
try {
  mkdirSync(output, { recursive: true });
  const seeded = spawnSync(process.execPath, ["--experimental-strip-types", "scripts/seed-demo.mjs"], { env, stdio: "inherit" });
  if (seeded.status !== 0) throw new Error("The demo data could not be seeded");
  const db = new DatabaseSync(join(directory, "nestegg.sqlite"));
  stage(db);
  db.close();
  server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(PORT)], { env, stdio: "ignore" });
  for (let tries = 0; ; tries++) {
    try {
      await fetch(`http://127.0.0.1:${PORT}/sign-in`);
      break;
    } catch (error) {
      if (tries > 60) throw error;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  await capture();
} finally {
  server?.kill();
  rmSync(directory, { recursive: true, force: true, maxRetries: 5 });
}
