import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { before, after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { monthView } from "../../lib/budget.ts";
import { rangeStart } from "../../lib/accounts.ts";
import { defaultLayout, placeWidget } from "../../lib/dashboard.ts";
import { totals } from "../../lib/reports.ts";
import { emptyFilter, parseFilter } from "../../lib/transaction-filters.ts";
import { history, netWorthSign, total } from "../accounts/history.ts";
import { accounts, inNetWorth, knownNetWorth } from "../accounts/queries.ts";
import { loadBudget, monthSpending } from "../budget/queries.ts";
import { savingsGoals } from "../goals/goals.ts";
import { liabilities } from "../goals/paydown.ts";
import { recurringProgress } from "../goals/recurring.ts";
import { portfolio } from "../investments/queries.ts";
import { suggestionCount } from "../recurring/items.ts";
import { reportRows } from "../reports/reports.ts";
import { summarize } from "../transactions/queries.ts";
import { optimize } from "../db/migrations.ts";
import * as figures from "./data.ts";
import { loadLayout, resetLayout, saveLayout } from "./layout.ts";

const today = "2026-11-15", month = "2026-11", user = 1;
let directory, db;

before(() => {
  directory = mkdtempSync(join(tmpdir(), "nestegg-overview-"));
  const result = spawnSync(process.execPath, ["--experimental-strip-types", fileURLToPath(new URL("../../scripts/seed-demo.mjs", import.meta.url))],
    { encoding: "utf8", env: { ...process.env, NESTEGG_DATA_DIR: directory, NESTEGG_TODAY: today } });
  assert.equal(result.status, 0, result.stderr);
  db = new DatabaseSync(join(directory, "nestegg.sqlite"));
});
after(() => {
  db?.close();
  rmSync(directory, { recursive: true, force: true });
});

const context = () => figures.overview(db, user, month, today);

test("spending, income and budget figures are those of the transactions, cash flow and budget pages", () => {
  const ctx = context();
  const spent = figures.spending(ctx, "last");
  assert.equal(spent.total, monthSpending(db, user, month));
  assert.equal(spent.total, summarize(db, user, parseFilter(spent.href.split("?")[1]), today).moneyOut);
  assert.equal(spent.current[14], spent.total);
  assert.equal(spent.current[15], null);
  assert.equal(spent.change, spent.total - spent.other[14]);
  assert.equal(spent.other[29], monthSpending(db, user, "2026-10"));

  const average = figures.spending(ctx, "average");
  const months = ["05", "06", "07", "08", "09", "10"].map((each) => monthSpending(db, user, "2026-" + each));
  assert.equal(average.months, 6);
  assert.equal(average.other.at(-1), Math.round(months.reduce((sum, value) => sum + value, 0) / 6));

  const report = totals(reportRows(db, user, { ...emptyFilter(), month }, today));
  assert.equal(figures.income(ctx).income, report.income);
  assert.equal(figures.cashFlow(ctx).current.net, report.net);
  assert.equal(figures.cashFlow(ctx).current.expense, spent.total);

  const view = monthView(loadBudget(db, user), month);
  const budget = figures.budget(ctx);
  assert.equal(budget.view.expense.remaining, view.expense.remaining);
  assert.equal(budget.view.expense.actual, view.expense.actual);
});

test("a month still ahead is compared with the complete months behind today", () => {
  const ahead = figures.spending(figures.overview(db, user, "2027-05", today), "average");
  assert.equal(ahead.other.at(-1), figures.spending(context(), "average").other.at(-1));
  assert.equal(ahead.change, null);
});

test("net worth, investments, debt and goals are those of their own pages", () => {
  const ctx = context();
  const data = history(db, user, { today, start: rangeStart("1M", today) });
  const worth = figures.netWorth(ctx);
  assert.equal(worth.value, knownNetWorth(accounts(db, user).filter(inNetWorth)));
  assert.equal(worth.change, total(data, netWorthSign).change);
  assert.equal(worth.assets - worth.liabilities, worth.value);

  const invested = portfolio(db, user, { today, start: rangeStart("3M", today) });
  assert.equal(figures.investments(ctx).total, invested.total);
  assert.equal(figures.investments(ctx).change, invested.change);

  assert.equal(figures.debt(ctx).total, liabilities(db, user).reduce((sum, item) => sum + item.balance_cents, 0));
  assert.deepEqual(figures.goals(ctx).saved.map(({ goal }) => [goal.id, goal.saved_cents]), savingsGoals(db, user).map((goal) => [goal.id, goal.saved_cents]));
  assert.deepEqual(figures.goals(ctx).recurring.map((item) => item.current.counted), recurringProgress(db, user, today).map((item) => item.current.counted));
});

test("needs attention counts what the pages behind it list, and leads with what is urgent", () => {
  const lanes = figures.attention(context());
  const lane = (key) => lanes.find((item) => item.key === key);
  for (const key of ["review", "uncategorized"]) {
    assert.equal(lane(key).count, summarize(db, user, parseFilter(lane(key).href.split("?")[1]), today).count);
  }
  assert.equal(lane("recurring").count, suggestionCount(db, user));
  assert.deepEqual(lanes.map((item) => item.tone).slice(0, 3), ["critical", "critical", "critical"]);
  assert.deepEqual([lane("goals").count, lane("goals").detail], [1, "Retirement contribution"]);
  // Looking at another month does not change what needs attention now.
  assert.deepEqual(figures.attention(figures.overview(db, user, "2026-08", today)), lanes);
});

test("a recurring goal is raised only when behind in the last quarter of its period", () => {
  const behind = (date) => figures.behindGoals(figures.overview(db, user, date.slice(0, 7), date)).map((item) => item.goal.name);
  // A yearly goal in its last quarter is raised; the monthly one has nothing yet but is only halfway through.
  assert.deepEqual(behind("2026-11-15"), ["Retirement contribution"]);
  assert.deepEqual(behind("2026-11-28").sort(), ["Education savings", "Retirement contribution"]);
  // Early in a period, being short is not news.
  assert.deepEqual(behind("2026-12-02").filter((name) => name === "Education savings"), []);
  assert.ok(!behind("2027-02-01").includes("Retirement contribution"));
});

test("upcoming bills cover two weeks ahead and what is already late", () => {
  const { list, total: sum } = figures.upcoming(context());
  assert.ok(list.length > 0);
  for (const item of list) {
    assert.ok(item.late ? item.date < today : item.date >= today && item.date <= "2026-11-29", `${item.title} ${item.date}`);
  }
  assert.equal(sum, list.reduce((value, item) => value + (item.cents ?? 0), 0));
  assert.deepEqual(list.map((item) => item.date), list.map((item) => item.date).sort());
});

test("a user with nothing gets empty figures and no errors", () => {
  const ctx = figures.overview(db, 999, month, today);
  assert.equal(figures.spending(ctx, "average").hasData, false);
  assert.equal(figures.budget(ctx).planned, false);
  assert.equal(figures.netWorth(ctx).known, false);
  assert.equal(figures.cashFlow(ctx).any, false);
  assert.deepEqual([figures.recent(ctx), figures.upcoming(ctx).list, figures.debt(ctx).list, figures.investments(ctx).all], [[], [], [], []]);
  assert.ok(figures.attention(ctx).every((lane) => lane.count === 0));
});

test("the layout is saved per user, ignores unknown widgets and resets", () => {
  const moved = placeWidget(defaultLayout(), "debt", "left", "spending").map((item) => item.key === "goals" ? { ...item, hidden: true } : item);
  saveLayout(db, user, [...moved, { key: "weather", side: "left" }]);
  assert.deepEqual(loadLayout(db, user).filter((item) => item.side === "left"), moved.filter((item) => item.side === "left"));
  assert.equal(loadLayout(db, user).find((item) => item.key === "goals").hidden, true);
  db.prepare("INSERT INTO dashboard_widgets (user_id, widget, side, position) VALUES (?, 'retired', 'left', 0)").run(user);
  assert.equal(loadLayout(db, user).length, defaultLayout().length);
  resetLayout(db, user);
  assert.deepEqual(loadLayout(db, user), defaultLayout());
});

test("reading every widget with a large ledger stays quick", (t) => {
  const add = db.prepare(`INSERT INTO transactions (date, merchant, original_description, account_id, amount_cents, kind, reviewed)
    VALUES (?, 'Bulk', 'Bulk', ?, -100, 'expense', 1)`);
  const read = () => {
    const ctx = context();
    const started = performance.now();
    for (const [name, work] of Object.entries(figures)) {
      if (name === "overview") continue;
      work(ctx, "average");
    }
    return Math.round(performance.now() - started);
  };
  const seeded = Number(db.prepare("SELECT COUNT(*) AS n FROM transactions").get().n);
  t.diagnostic(`all widgets, ${seeded} transactions: ${read()} ms`);
  db.exec("BEGIN");
  for (let at = 0; at < 20_000; at++) {
    add.run(new Date(Date.UTC(2023, 0, 1) + (at % 1400) * 86_400_000).toISOString().slice(0, 10), 1 + at % 3);
  }
  db.exec("COMMIT");
  optimize(db);
  // The first read after new statistics pays for planning; a page is read many times.
  read();
  const large = read();
  t.diagnostic(`all widgets, ${seeded + 20_000} transactions: ${large} ms`);
  assert.ok(large < 5000, `${large} ms`);
});
