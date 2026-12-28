import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { flatten, historyMonths, monthPace, monthView, suggestLimits } from "../../lib/budget.ts";
import { parseFilter } from "../../lib/transaction-filters.ts";
import { initialize, migrations } from "../db/migrations.ts";
import { reportRows } from "../reports/reports.ts";
import { loadBudget, monthSpending } from "./queries.ts";
import { applyForward, clearMonth, moveMoney, saveCategorySettings, setFlex, setLimit, setMode, startMonth } from "./plan.ts";

const TODAY = "2026-11-15";

function setup(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  db.exec("INSERT INTO accounts (id, user_id, name, kind, class) VALUES (1, 1, 'Checking', 'bank', 'asset')");
  const category = (name, { type = "expense", parent = null, key = null } = {}) => Number(db.prepare(
    "INSERT INTO categories (user_id, name, type, parent_id, system_key) VALUES (1, ?, ?, ?, ?) RETURNING id").get(name, type, parent, key).id);
  const spend = (date, categoryId, cents, kind = "expense") => db.prepare(
    "INSERT INTO transactions (date, merchant, account_id, amount_cents, category_id, kind) VALUES (?, 'Shop', 1, ?, ?, ?)")
    .run(date, cents, categoryId, kind);
  const view = (month) => monthView(loadBudget(db, 1), month);
  const node = (month, id) => flatten([...view(month).income.roots, ...view(month).expense.roots])
    .find((item) => item.node.category.id === id)?.node;
  return { db, category, spend, view, node };
}

const settings = { bucket: "flexible", rollover: true, start: "2026-01", opening: 0, target: null, targetMonths: null };

test("rollover carries the difference over four months and follows a late transaction", (t) => {
  const { db, category, spend, node } = setup(t);
  const car = category("Car");
  saveCategorySettings(db, 1, car, { ...settings, opening: 1000 });
  for (const month of ["2026-01", "2026-02", "2026-04"]) setLimit(db, 1, car, month, 10000);
  spend("2026-01-10", car, -4000);
  spend("2026-02-10", car, -13000);
  spend("2026-02-11", car, 500); // a refund lowers spending
  spend("2026-03-10", car, -2000);
  // 1000 + (10000 - 4000) + (10000 - 12500) + (0 - 2000)
  assert.deepEqual([node("2026-04", car).carry, node("2026-04", car).remaining], [2500, 12500]);
  spend("2026-01-31", car, -5000);
  assert.deepEqual([node("2026-04", car).carry, node("2026-04", car).remaining], [-2500, 7500]);
  assert.equal(node("2025-12", car).carry, 0);
  assert.equal(node("2026-01", car).carry, 1000);
});

test("a parent keeps its own limit, else the sum of its children, and shows the difference", (t) => {
  const { db, category, spend, node, view } = setup(t);
  const food = category("Food"), groceries = category("Groceries", { parent: food }), dining = category("Dining", { parent: food });
  setLimit(db, 1, groceries, "2026-11", 40000);
  setLimit(db, 1, dining, "2026-11", 10000);
  spend("2026-11-03", dining, -2500);
  spend("2026-11-04", food, -100);
  assert.deepEqual([node("2026-11", food).planned, node("2026-11", food).fromChildren, node("2026-11", food).actual], [50000, true, 2600]);
  setLimit(db, 1, food, "2026-11", 60000);
  assert.deepEqual([node("2026-11", food).planned, node("2026-11", food).unallocated], [60000, 10000]);
  setLimit(db, 1, food, "2026-11", 0);
  assert.equal(view("2026-11").expense.planned, 0);
  setLimit(db, 1, food, "2026-11", null);
  assert.equal(view("2026-11").expense.planned, 50000);
  assert.equal(view("2026-11").expense.actual, monthSpending(db, 1, "2026-11"));
});

test("expected income stands in until an income category has a limit", (t) => {
  const { db, category, spend, view } = setup(t);
  const pay = category("Pay", { type: "income" }), rent = category("Rent");
  setLimit(db, 1, rent, "2026-11", 100000);
  db.exec("UPDATE budget_months SET expected_income_cents = 300000");
  spend("2026-11-01", pay, 250000, "income");
  let income = view("2026-11").income;
  assert.deepEqual([income.expected, income.planned, income.actual, income.remaining], [true, 300000, 250000, 50000]);
  assert.equal(view("2026-11").leftToBudget, 200000);
  setLimit(db, 1, pay, "2026-11", 400000);
  income = view("2026-11").income;
  assert.deepEqual([income.expected, income.planned], [false, 400000]);
  assert.equal(view("2026-11").leftToBudget, 300000);
});

test("switching to flex groups the same figures and switching back loses nothing", (t) => {
  const { db, category, spend, view } = setup(t);
  const bills = category("Bills", { key: "bills" }), phone = category("Phone", { parent: bills });
  const fun = category("Fun"), trips = category("Trips");
  setLimit(db, 1, phone, "2026-11", 5000);
  setLimit(db, 1, fun, "2026-11", 20000);
  spend("2026-11-02", phone, -5000);
  spend("2026-11-02", fun, -7000);
  spend("2026-11-02", null, -300);
  saveCategorySettings(db, 1, trips, { ...settings, rollover: false, bucket: "non_monthly", target: 100000, targetMonths: 3 });
  const before = view("2026-11");
  setMode(db, 1, "flex");
  let flex = view("2026-11").flex;
  assert.deepEqual([flex.fixed.planned, flex.fixed.actual], [5000, 5000]);
  assert.deepEqual([flex.flexible.planned, flex.flexible.actual], [20000, 7300]);
  assert.equal(flex.nonMonthly.planned, 33334);
  setFlex(db, 1, "2026-11", 50000);
  flex = view("2026-11").flex;
  assert.deepEqual([flex.flexible.planned, flex.flexible.unallocated, flex.flexible.remaining], [50000, 30000, 42700]);
  assert.equal(view("2026-11").expense.actual, before.expense.actual);
  setMode(db, 1, "category");
  assert.equal(view("2026-11").expense.planned, before.expense.planned);
  assert.equal(view("2026-11").flex, null);
});

test("averages use complete months with activity and round to the dollar", (t) => {
  const { db, category, spend, view } = setup(t);
  const food = category("Food"), dining = category("Dining");
  spend("2026-05-02", food, -999999); // outside the six months
  spend("2026-07-02", food, -10049);
  // September has no activity at all, so it is not averaged in.
  spend("2026-10-02", food, -20000);
  spend("2026-10-02", dining, -150);
  spend("2026-11-02", food, -88888); // the month in progress
  const data = loadBudget(db, 1);
  assert.deepEqual(historyMonths(data, "2026-11", TODAY), ["2026-10", "2026-07", "2026-05"]);
  assert.deepEqual(historyMonths(data, "2027-03", TODAY), ["2026-10", "2026-07", "2026-05"]);
  assert.equal(suggestLimits(data, "2026-11", "2026-11-15").get(dining), 100);
  db.exec("UPDATE transactions SET removed_at = '2026-11-01' WHERE date = '2026-05-02'");
  startMonth(db, 1, "2026-11", "average", TODAY);
  assert.deepEqual([...loadBudget(db, 1).limits.get("2026-11")], [[food, 15000], [dining, 100]]);
  assert.equal(view("2026-11").expense.planned, 15100);
  assert.throws(() => startMonth(db, 1, "2026-11", "average", TODAY), /already has a budget/);
  assert.throws(() => startMonth(db, 1, "2026-07", "average", TODAY), /no complete month/);
});

test("the pace tick is only for the current month and counts February's days", () => {
  assert.equal(monthPace("2027-02", "2027-02-14"), 0.5);
  assert.equal(monthPace("2028-02", "2028-02-29"), 1);
  assert.equal(monthPace("2027-01", "2027-02-14"), undefined);
});

test("viewing writes nothing and last month can be copied or cleared", (t) => {
  const { db, category, view } = setup(t);
  const rent = category("Rent");
  setLimit(db, 1, rent, "2026-10", 90000);
  db.exec("UPDATE budget_months SET expected_income_cents = 1000, flex_cents = 700");
  assert.equal(view("2026-11").hasPlan, false);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM budget_months").get().n, 1);
  assert.throws(() => startMonth(db, 1, "2026-12", "copy", TODAY), /no budget to copy/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM budget_months").get().n, 1);
  startMonth(db, 1, "2026-11", "copy", TODAY);
  const data = loadBudget(db, 1);
  assert.deepEqual([data.limits.get("2026-11").get(rent), data.months.get("2026-11")], [90000, { income: 1000, flex: 700 }]);
  clearMonth(db, 1, "2026-11");
  assert.equal(view("2026-11").hasPlan, false);
  assert.equal(loadBudget(db, 1).limits.get("2026-10").get(rent), 90000);
});

test("an amount applied forward reaches existing months and ones created later", (t) => {
  const { db, category } = setup(t);
  const rent = category("Rent"), fun = category("Fun");
  setLimit(db, 1, rent, "2026-10", 1);
  setLimit(db, 1, rent, "2027-01", 2);
  applyForward(db, 1, rent, "2026-11", 500);
  const limit = (month) => loadBudget(db, 1).limits.get(month)?.get(rent);
  assert.deepEqual([limit("2026-10"), limit("2026-11"), limit("2027-01")], [1, 500, 500]);
  setLimit(db, 1, fun, "2027-02", 9);
  assert.equal(limit("2027-02"), 500);
  startMonth(db, 1, "2027-03", "repeating", TODAY);
  assert.equal(limit("2027-03"), 500);
  applyForward(db, 1, rent, "2027-02", null);
  setLimit(db, 1, fun, "2027-04", 9);
  assert.deepEqual([limit("2027-01"), limit("2027-02"), limit("2027-04")], [500, undefined, undefined]);
  // Copying must not bring back an amount that was ended.
  setLimit(db, 1, rent, "2027-04", 800);
  startMonth(db, 1, "2027-05", "copy", TODAY);
  assert.equal(limit("2027-05"), undefined);
});

test("moving money keeps the total, carrying group amounts along", (t) => {
  const { db, category, view, node } = setup(t);
  const food = category("Food"), groceries = category("Groceries", { parent: food });
  const fun = category("Fun"), games = category("Games", { parent: fun });
  setLimit(db, 1, food, "2026-11", 50000);
  setLimit(db, 1, groceries, "2026-11", 30000);
  setLimit(db, 1, games, "2026-11", 10000);
  const total = view("2026-11").expense.planned;
  moveMoney(db, 1, "2026-11", games, groceries, 4000);
  assert.deepEqual([node("2026-11", games).planned, node("2026-11", groceries).planned, node("2026-11", food).planned], [6000, 34000, 54000]);
  assert.equal(view("2026-11").expense.planned, total);
  assert.throws(() => moveMoney(db, 1, "2026-11", games, fun, 1), /outside this group/);
  assert.throws(() => moveMoney(db, 1, "2026-11", games, groceries, 6001), /more than/);
  assert.throws(() => moveMoney(db, 1, "2026-11", games, groceries, 0), /above zero/);
  assert.equal(view("2026-11").expense.planned, total);
});

test("excluded categories stay out of the budget", (t) => {
  const { db, category, spend, view } = setup(t);
  const kept = category("Kept"), out = category("Out");
  db.prepare("UPDATE categories SET exclude_from_budget = 1 WHERE id = ?").run(out);
  spend("2026-11-01", kept, -100);
  spend("2026-11-01", out, -200);
  assert.equal(view("2026-11").expense.actual, 100);
});

test("upgrading a populated database keeps budgets and starts in category mode", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("PRAGMA foreign_keys = OFF");
  for (const migration of migrations.filter(({ version }) => version <= 19)) db.exec(migration.sql);
  db.exec(`PRAGMA user_version = 19;
    INSERT INTO categories (id, user_id, name, color) VALUES (7, 1, 'Food', '#123456');
    INSERT INTO budget_months (user_id, month, expected_income_cents) VALUES (1, '2026-11', 5000);
    INSERT INTO budget_limits (user_id, month, category_id, limit_cents) VALUES (1, '2026-11', 7, 900);`);
  initialize(db);
  const data = loadBudget(db, 1);
  assert.equal(data.mode, "category");
  assert.deepEqual(data.months.get("2026-11"), { income: 5000, flex: null });
  assert.equal(data.limits.get("2026-11").get(7), 900);
  const [food] = data.categories;
  assert.deepEqual([food.budget_bucket, food.rollover, food.rollover_opening_cents, food.target_cents], [null, 0, 0, null]);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

test("actuals agree with reports, leaving out hidden, removed and uncounted rows", (t) => {
  const { db, category, spend, view } = setup(t);
  const food = category("Food"), pay = category("Pay", { type: "income" });
  spend("2026-11-01", food, -1001);
  spend("2026-11-30", food, 1);
  spend("2026-11-02", null, -77);
  spend("2026-11-03", pay, 5000, "income");
  spend("2026-11-04", null, -900, "transfer");
  spend("2026-11-05", food, -400);
  db.exec("UPDATE transactions SET hidden = 1 WHERE amount_cents = -400; UPDATE users SET count_pending = 0");
  spend("2026-11-06", food, -300);
  db.exec("UPDATE transactions SET pending = 1 WHERE amount_cents = -300");
  const rows = reportRows(db, 1, parseFilter("month=2026-11"), TODAY);
  const total = (type) => rows.filter((row) => row.type === type).reduce((sum, row) => sum + row.cents, 0);
  assert.equal(view("2026-11").expense.actual, -total("expense"));
  assert.equal(view("2026-11").expense.actual, 1077);
  assert.equal(view("2026-11").income.actual, total("income"));
});
