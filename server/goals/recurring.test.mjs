import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { plannedFor, progressOf } from "../../lib/recurring-goals.ts";
import { deleteAccount } from "../accounts/mutations.ts";
import { removeCategory } from "../budget/mutations.ts";
import { initialize } from "../db/migrations.ts";
import { mergeMerchants } from "../merchants/merchants.ts";
import { plannedContributions } from "./planned.ts";
import {
  addEntry, archiveRecurring, assignPeriod, candidates, createRecurring, deleteRecurring, excludeTransaction, includeTransaction,
  recurringProgress, removeEntry, restoreTransaction, setAmount, setPaused,
} from "./recurring.ts";

const TODAY = "2026-11-15";
const CHECKING = 1, RETIREMENT = 2, EDUCATION = 3;

function setup(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  db.exec(`
    INSERT INTO accounts (id, user_id, name, kind, class, balance_cents) VALUES
      (1, 1, 'Checking', 'bank', 'asset', 500000), (2, 1, 'Retirement', 'investment', 'asset', 100000),
      (3, 1, 'Education', 'investment', 'asset', 100000);
    INSERT INTO categories (id, user_id, name, type, system_key) VALUES
      (1, 1, 'Transfer', 'transfer', 'transfer'), (2, 1, 'Interest', 'income', 'interest'), (3, 1, 'Buy', 'transfer', 'buy'),
      (4, 1, 'School', 'expense', NULL), (5, 1, 'Other', 'expense', NULL);
    INSERT INTO merchants (id, user_id, name) VALUES (1, 1, 'Bright Path Fund'), (2, 1, 'Bright Path'), (3, 1, 'Corner Shop');
  `);
  let next = 1;
  const add = (date, account, cents, { kind = "transfer", merchant = "Contribution", merchantId = null, category = null, pending = 0 } = {}) => {
    const id = next++;
    db.prepare(`INSERT INTO transactions (id, date, merchant, original_description, account_id, amount_cents, kind, merchant_id, category_id, pending)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, date, merchant, merchant, account, cents, kind, merchantId, category, pending);
    return id;
  };
  const make = (input) => createRecurring(db, 1, {
    name: "Goal", schedule: "year", amountCents: 700000, start: "2026", source: "account", sourceId: RETIREMENT, ...input,
  });
  const goal = (id, today = TODAY) => recurringProgress(db, 1, today).find((item) => item.goal.id === id);
  const states = (id, today) => goal(id, today).periods.map((period) => [period.period, period.counted, period.state]);
  return { db, add, make, goal, states };
}

test("money arriving counts, never interest, gains or trades, and a withdrawal takes away", (t) => {
  const { add, make, goal } = setup(t);
  add("2026-03-01", RETIREMENT, 100000);
  add("2026-04-01", RETIREMENT, 50000, { kind: "income", merchant: "Direct deposit" });
  add("2026-05-01", RETIREMENT, 900, { kind: "income", category: 2 });
  add("2026-05-02", RETIREMENT, 800, { kind: "income", merchant: "Quarterly dividend" });
  add("2026-05-03", RETIREMENT, -70000, { category: 3 });
  add("2026-05-04", RETIREMENT, 70000, { merchant: "Sold index fund" });
  add("2026-05-05", RETIREMENT, -300, { kind: "expense", merchant: "Account fee" });
  add("2026-06-01", RETIREMENT, -20000);
  add("2026-07-01", CHECKING, 12345);
  const id = make();
  assert.equal(goal(id).current.counted, 130000);
  assert.equal(goal(id).total, 130000);
  assert.deepEqual(goal(id).contributions.map((entry) => entry.cents), [-20000, 50000, 100000]);
});

test("months, quarters and years end on their own last day, leap February included", (t) => {
  const { add, make, states } = setup(t);
  add("2028-01-31", EDUCATION, 100);
  add("2028-02-29", EDUCATION, 200);
  add("2028-03-31", EDUCATION, 300);
  add("2028-04-01", EDUCATION, 400);
  add("2027-12-31", EDUCATION, 500);
  const monthly = make({ schedule: "month", amountCents: 200, start: "2028-01", sourceId: EDUCATION });
  assert.deepEqual(states(monthly, "2028-04-01"), [["2028-01", 100, "partly"], ["2028-02", 200, "met"], ["2028-03", 300, "met"], ["2028-04", 400, "met"]]);
});

test("quarter and year boundaries", (t) => {
  const { db, add, make, states } = setup(t);
  add("2026-12-31", EDUCATION, 500);
  add("2027-03-31", EDUCATION, 300);
  add("2027-04-01", EDUCATION, 400);
  const quarterly = make({ schedule: "quarter", amountCents: 500, start: "2026-Q4", sourceId: EDUCATION });
  assert.deepEqual(states(quarterly, "2027-04-02"), [["2026-Q4", 500, "met"], ["2027-Q1", 300, "partly"], ["2027-Q2", 400, "open"]]);
  deleteRecurring(db, 1, quarterly);
  const yearly = make({ amountCents: 700, start: "2026", sourceId: EDUCATION });
  assert.deepEqual(states(yearly, "2027-04-02"), [["2026", 500, "partly"], ["2027", 700, "met"]]);
});

test("a changed amount applies from its period on and leaves past ones alone", (t) => {
  const { db, make, goal } = setup(t);
  const id = make({ schedule: "month", amountCents: 100, start: "2026-09", sourceId: EDUCATION });
  setAmount(db, 1, id, 300, "2026-11", TODAY);
  assert.deepEqual(goal(id).periods.map((period) => period.target), [100, 100, 300]);
  assert.throws(() => setAmount(db, 1, id, 900, "2026-10", TODAY), /keep their amount/);
  setAmount(db, 1, id, 500, "2027-01", TODAY);
  assert.deepEqual(goal(id, "2027-01-02").periods.map((period) => period.target), [100, 100, 300, 300, 500]);
});

test("a late contribution can count for the year before, which moves both years", (t) => {
  const { db, add, make, states, goal } = setup(t);
  add("2025-06-01", RETIREMENT, 400);
  const late = add("2026-03-10", RETIREMENT, 300);
  const id = make({ amountCents: 700, start: "2025" });
  assert.deepEqual(states(id), [["2025", 400, "partly"], ["2026", 300, "open"]]);
  assignPeriod(db, 1, id, { transactionId: late }, "2025");
  assert.deepEqual(states(id), [["2025", 700, "met"], ["2026", 0, "open"]]);
  assert.equal(goal(id).streak, 1);
  assert.throws(() => assignPeriod(db, 1, id, { transactionId: late }, "2024"), /own period or the one before/);
  assignPeriod(db, 1, id, { transactionId: late }, "2026");
  assert.deepEqual(states(id), [["2025", 400, "partly"], ["2026", 300, "open"]]);
  addEntry(db, 1, id, { date: "2026-02-01", cents: 50 }, TODAY);
  const entry = goal(id).contributions.find((item) => item.transactionId === null);
  assignPeriod(db, 1, id, { entryId: entry.id }, "2025");
  assert.deepEqual(states(id), [["2025", 450, "partly"], ["2026", 300, "open"]]);
});

test("the two sides of a transfer count once, whichever goal takes it", (t) => {
  const { db, add, make, goal } = setup(t);
  const out = add("2026-11-01", CHECKING, -20000, { merchant: "Bright Path Fund", merchantId: 1 });
  const into = add("2026-11-03", EDUCATION, 20000);
  const arriving = make({ schedule: "month", amountCents: 20000, start: "2026-11", sourceId: EDUCATION });
  const paying = make({ schedule: "month", amountCents: 20000, start: "2026-11", source: "merchant", sourceId: 1 });
  assert.equal(goal(arriving).current.counted, 20000);
  assert.equal(goal(paying).current.counted, 0);
  assert.throws(() => includeTransaction(db, 1, paying, into, TODAY), /another goal/);
  // Choosing the outgoing side for the other goal takes the whole transfer with it.
  includeTransaction(db, 1, paying, out, TODAY);
  assert.deepEqual([goal(arriving).current.counted, goal(paying).current.counted], [0, 20000]);
  assert.equal(candidates(db, 1, TODAY, "Bright").length, 0);
});

test("a merchant counts money paid out, less refunds", (t) => {
  const { add, make, goal } = setup(t);
  add("2026-11-02", CHECKING, -5000, { kind: "expense", merchantId: 1 });
  add("2026-11-05", CHECKING, 1500, { kind: "expense", merchantId: 1 });
  add("2026-11-06", CHECKING, 900, { kind: "income", merchantId: 1 });
  const id = make({ schedule: "month", amountCents: 3000, start: "2026-11", source: "merchant", sourceId: 1 });
  assert.equal(goal(id).current.counted, 3500);
  assert.equal(goal(id).current.over, 500);
  assert.equal(goal(id).current.status, "done");
});

test("an excluded transaction stays out after it syncs again, and a pending one carries over when it posts", (t) => {
  const { db, add, make, goal } = setup(t);
  const first = add("2026-11-02", EDUCATION, 100);
  const pending = add("2026-11-10", EDUCATION, 200, { pending: 1 });
  const id = make({ schedule: "month", amountCents: 500, start: "2026-11", sourceId: EDUCATION });
  excludeTransaction(db, 1, id, first);
  db.exec(`UPDATE transactions SET merchant = 'Renamed', removed_at = NULL WHERE id = ${first}`);
  db.exec(`UPDATE transactions SET pending = 0, date = '2026-11-12' WHERE id = ${pending}`);
  assert.equal(goal(id).current.counted, 200);
  assert.equal(goal(id).excluded.length, 1);
  restoreTransaction(db, 1, id, first);
  assert.equal(goal(id).current.counted, 300);
});

test("entries by hand can be added and removed, and pausing leaves those periods neutral", (t) => {
  const { db, make, goal, states } = setup(t);
  const id = make({ schedule: "month", amountCents: 100, start: "2026-08", source: "manual", sourceId: null });
  addEntry(db, 1, id, { date: "2026-08-03", cents: 100 }, TODAY);
  addEntry(db, 1, id, { date: "2026-10-03", cents: 100 }, TODAY);
  setPaused(db, 1, id, true, "2026-09-05");
  setPaused(db, 1, id, false, "2026-10-01");
  assert.deepEqual(states(id), [["2026-08", 100, "met"], ["2026-09", 0, "paused"], ["2026-10", 100, "met"], ["2026-11", 0, "open"]]);
  assert.equal(goal(id).streak, 2);
  assert.equal(goal(id).current.status, "not-started");
  setPaused(db, 1, id, true, TODAY);
  assert.equal(goal(id).current.status, "paused");
  setPaused(db, 1, id, false, TODAY);
  assert.equal(goal(id).current.status, "not-started");
  addEntry(db, 1, id, { date: "2026-11-03", cents: 40, withdrawal: true }, TODAY);
  assert.equal(goal(id).current.counted, -40);
  removeEntry(db, 1, id, goal(id).contributions[0].id);
  assert.equal(goal(id).current.counted, 0);
  assert.throws(() => addEntry(db, 1, id, { date: "2026-11-16", cents: 1 }, TODAY), /no later than today/);
});

test("periods before the start are not missed, and a goal yet to start has none", (t) => {
  const { make, goal } = setup(t);
  const id = make({ schedule: "month", amountCents: 100, start: "2027-01", source: "manual", sourceId: null });
  assert.deepEqual([goal(id).periods.length, goal(id).current], [0, null]);
});

test("deleting the account keeps what was counted from it", (t) => {
  const { db, add, make, goal } = setup(t);
  add("2025-04-01", RETIREMENT, 400);
  const late = add("2026-02-01", RETIREMENT, 300);
  const id = make({ amountCents: 700, start: "2025" });
  assignPeriod(db, 1, id, { transactionId: late }, "2025");
  deleteAccount(db, 1, RETIREMENT, 2);
  const found = goal(id);
  assert.equal(found.sourceGone, true);
  assert.equal(found.from, "Retirement is no longer here");
  assert.deepEqual(found.periods.map((period) => [period.period, period.counted]), [["2025", 700], ["2026", 0]]);
});

test("merging a merchant or replacing a category keeps the history", (t) => {
  const { db, add, make, goal } = setup(t);
  add("2026-11-02", CHECKING, -100, { kind: "expense", merchantId: 1 });
  add("2026-11-03", CHECKING, -200, { kind: "expense", category: 4, merchantId: 3 });
  const byMerchant = make({ schedule: "month", amountCents: 500, start: "2026-11", source: "merchant", sourceId: 1 });
  const byCategory = make({ schedule: "month", amountCents: 500, start: "2026-11", source: "category", sourceId: 4 });
  mergeMerchants(db, 1, 1, 2);
  assert.equal(goal(byMerchant).current.counted, 100);
  assert.equal(removeCategory(db, 1, 4, 5), "deleted");
  assert.equal(goal(byCategory).current.counted, 200);
});

test("planned contributions follow the schedule and skip what a budget category already holds", (t) => {
  const { db, add, make } = setup(t);
  const plan = (schedule, cents) => ({ schedule, start: schedule === "year" ? "2026" : schedule === "quarter" ? "2026-Q4" : "2026-10",
    end: null, amounts: [{ from: "2026", cents }], pauses: [] });
  assert.equal(plannedFor(plan("month", 100), [], "2026-11", TODAY), 100);
  assert.deepEqual(["2026-10", "2026-11", "2026-12"].map((month) => plannedFor(plan("quarter", 1000), [], month, TODAY)), [334, 333, 333]);
  const before = [{ period: "2026", cents: 500, date: "2026-02-01" }];
  assert.equal(plannedFor(plan("year", 1501), before, "2026-11", TODAY), 501);
  assert.equal(plannedFor(plan("year", 1501), before, "2026-12", TODAY), 501);
  assert.equal(plannedFor(plan("year", 1200), [], "2027-03", TODAY), 100);
  assert.equal(plannedFor(plan("year", 1200), [], "2025-12", TODAY), 0);

  add("2026-11-03", CHECKING, -200, { kind: "expense", category: 4, merchantId: 3 });
  make({ name: "Counted", schedule: "month", amountCents: 500, start: "2026-11", source: "category", sourceId: 4 });
  make({ name: "Moved", schedule: "month", amountCents: 700, start: "2026-11", sourceId: EDUCATION });
  const shown = () => plannedContributions(db, 1, "2026-11", TODAY).map((item) => [item.name, item.cents, item.inCategory]);
  assert.deepEqual(shown(), [["Counted", 0, true], ["Moved", 700, false]]);
  db.exec("UPDATE categories SET exclude_from_budget = 1 WHERE id = 4");
  assert.deepEqual(shown(), [["Counted", 500, false], ["Moved", 700, false]]);
});

test("an archived goal gives up its claim, and deleting one leaves transactions alone", (t) => {
  const { db, add, make, goal } = setup(t);
  add("2026-11-02", EDUCATION, 100);
  const first = make({ schedule: "month", start: "2026-11", sourceId: EDUCATION });
  const second = make({ schedule: "month", start: "2026-11", sourceId: EDUCATION });
  assert.deepEqual([goal(first).total, goal(second).total], [100, 0]);
  archiveRecurring(db, 1, first, true, TODAY);
  assert.deepEqual([goal(first).total, goal(second).total], [0, 100]);
  deleteRecurring(db, 1, second);
  assert.equal(goal(first).total, 100);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM transactions").get().n, 1);
});

test("progress has no current period once a goal has ended", () => {
  const result = progressOf({ schedule: "month", start: "2026-01", end: "2026-02", amounts: [{ from: "2026-01", cents: 5 }], pauses: [] }, [], TODAY);
  assert.deepEqual([result.current, result.ended, result.periods.map((period) => period.state)], [null, true, ["missed", "missed"]]);
});
