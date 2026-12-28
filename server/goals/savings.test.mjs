import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { savingsPace, savingsTimeline } from "../../lib/savings-goals.ts";
import { initialize, migrations } from "../db/migrations.ts";
import { changeGoalState, editGoal, fundingAccounts, insertGoal, releaseGoalFunds, savingsGoals, setGoalCashBuffer } from "./goals.ts";
import { liabilities, projectable, saveDebtTerms, setDebtExtra } from "./paydown.ts";
import { plannedContributions } from "./planned.ts";
import { archiveGoal, contribute, deleteGoal, goalEntries, moveGoal, withdraw } from "./savings.ts";
import { releasePurchase, spendFromGoal } from "./spending.ts";

const TODAY = "2026-11-15";

function setup(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  db.exec(`
    INSERT INTO accounts (id, user_id, name, kind, class, balance_cents) VALUES
      (1, 1, 'Savings', 'bank', 'asset', 100000), (2, 1, 'Brokerage', 'investment', 'asset', 50000),
      (3, 1, 'Card', 'credit_card', 'liability', 30000);
    INSERT INTO transactions (id, date, merchant, account_id, amount_cents, kind) VALUES (1, '2026-11-01', 'Hotel', 3, -2000, 'expense');
  `);
  // saved_cents and the ledger of entries must never part.
  const balanced = () => {
    for (const row of db.prepare(`SELECT g.saved_cents, COALESCE(SUM(e.amount_cents), 0) AS total FROM goals g
      LEFT JOIN goal_entries e ON e.goal_id = g.id GROUP BY g.id`).all()) assert.equal(row.saved_cents, row.total);
  };
  const goal = (id) => savingsGoals(db, 1).find((item) => item.id === id);
  return { db, balanced, goal };
}

test("saved money always equals the sum of its entries", (t) => {
  const { db, balanced, goal } = setup(t);
  const first = insertGoal(db, 1, { name: "Trip", target_cents: 60000, account_id: 1, funding_mode: "one-time" });
  balanced();
  const second = insertGoal(db, 1, { name: "Car", target_cents: 80000, account_id: 1 });
  balanced();
  setGoalCashBuffer(db, 1, 1, 0);
  balanced();
  changeGoalState(db, 1, first, "spending");
  spendFromGoal(db, 1, first, 1);
  balanced();
  releasePurchase(db, 1, 1);
  balanced();
  db.exec("UPDATE accounts SET balance_cents = 50000 WHERE id = 1");
  assert.equal(fundingAccounts(db, 1, 1)[0].shortfall, 50000);
  releaseGoalFunds(db, 1, second, 1000);
  balanced();
  changeGoalState(db, 1, first, "closed");
  balanced();
  archiveGoal(db, 1, second, true, TODAY);
  balanced();
  assert.equal(goal(second).saved_cents, 0);
  archiveGoal(db, 1, second, false, TODAY);
  balanced();
  assert.ok(goalEntries(db, 1, first).some((entry) => entry.source === "purchase" && entry.merchant === "Hotel"));
});

test("automatic funding adds up to one entry a day", (t) => {
  const { db, goal } = setup(t);
  const id = insertGoal(db, 1, { name: "Trip", target_cents: 200000, account_id: 1 });
  db.exec("UPDATE accounts SET balance_cents = 120000 WHERE id = 1");
  setGoalCashBuffer(db, 1, 1, 0);
  assert.deepEqual(goalEntries(db, 1, id).map((entry) => [entry.source, entry.amount_cents]), [["automatic", 120000]]);
  assert.equal(goal(id).saved_cents, 120000);
});

test("manual goals are filled by hand, capped at what the account has free, and keep it reserved", (t) => {
  const { db, balanced, goal } = setup(t);
  assert.throws(() => insertGoal(db, 1, { name: "Open", target_cents: null, account_id: 1 }), /target/);
  assert.throws(() => insertGoal(db, 1, { name: "Owed", target_cents: 100, account_id: 3, funding: "manual" }), /holds money/);
  assert.throws(() => insertGoal(db, 1, { name: "Auto", target_cents: 100, account_id: 2 }), /open bank account/);
  const invested = insertGoal(db, 1, { name: "Someday", target_cents: null, account_id: 2, funding: "manual" });
  const manual = insertGoal(db, 1, { name: "Manual", target_cents: 90000, account_id: 1, funding: "manual" });
  assert.equal(goal(manual).saved_cents, 0);
  contribute(db, 1, manual, 70000, "2026-11-01", TODAY);
  const automatic = insertGoal(db, 1, { name: "Automatic", target_cents: 90000, account_id: 1 });
  assert.equal(goal(automatic).saved_cents, 30000);
  assert.equal(goal(manual).saved_cents, 70000);
  assert.throws(() => contribute(db, 1, manual, 1, TODAY, TODAY), /more than the account has available/);
  assert.throws(() => contribute(db, 1, automatic, 1, TODAY, TODAY), /funded automatically/);
  assert.throws(() => contribute(db, 1, invested, 100, "2026-11-16", TODAY), /no later than today/);
  contribute(db, 1, invested, 50000, TODAY, TODAY);
  assert.throws(() => withdraw(db, 1, manual, 70001, TODAY, TODAY), /more than the goal has saved/);
  withdraw(db, 1, manual, 20000, TODAY, TODAY);
  balanced();
  assert.equal(goal(manual).saved_cents, 50000);
  assert.throws(() => editGoal(db, 1, invested, "refillable", undefined, { funding: "automatic" }), /target/);
  editGoal(db, 1, manual, "refillable", undefined, { funding: "automatic" });
  balanced();
  assert.equal(goal(manual).funding, "automatic");
});

test("goals are reordered, and only an archived one can be deleted", (t) => {
  const { db } = setup(t);
  const a = insertGoal(db, 1, { name: "A", target_cents: 100, account_id: 1 });
  const b = insertGoal(db, 1, { name: "B", target_cents: 100, account_id: 1 });
  moveGoal(db, 1, b, "up");
  assert.deepEqual(savingsGoals(db, 1).map((item) => item.id), [b, a]);
  assert.throws(() => deleteGoal(db, 1, a), /Archive the goal/);
  archiveGoal(db, 1, a, true, TODAY);
  deleteGoal(db, 1, a);
  assert.deepEqual(savingsGoals(db, 1).map((item) => item.id), [b]);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM goal_entries WHERE goal_id = ?").get(a).n, 0);
});

test("pace compares the plan, or the line to the date, with what is saved", () => {
  const base = { target: 120000, saved: 20000, targetDate: "2027-09-15", monthly: null, first: { date: "2026-09-15", cents: 0 } };
  assert.deepEqual(savingsPace(base, TODAY), { state: "on-track", needed: 10000 });
  assert.equal(savingsPace({ ...base, saved: 60000 }, TODAY).state, "ahead");
  assert.equal(savingsPace({ ...base, saved: 0 }, TODAY).state, "behind");
  assert.equal(savingsPace({ ...base, monthly: 10000 }, TODAY).state, "on-track");
  assert.equal(savingsPace({ ...base, monthly: 9999 }, TODAY).state, "behind");
  assert.equal(savingsPace({ ...base, monthly: 11000 }, TODAY).state, "ahead");
  assert.equal(savingsPace({ ...base, targetDate: null }, TODAY).state, "no-date");
  assert.equal(savingsPace({ ...base, saved: 120000 }, TODAY).state, "complete");
  assert.equal(savingsPace({ ...base, targetDate: "2026-11-01" }, TODAY).state, "behind");
});

test("the timeline runs from the first entry and projects to the target", () => {
  const result = savingsTimeline([{ date: "2026-09-01", amount_cents: 100 }, { date: "2026-11-01", amount_cents: 100 }],
    { today: TODAY, rate: 300, target: 500, targetDate: null });
  assert.deepEqual(result, { months: ["2026-09", "2026-10", "2026-11", "2026-12"], saved: [100, 100, 200, 500], estimatedFrom: 3 });
});

test("debt terms save to the account, and planned contributions include goals and the extra payment", (t) => {
  const { db } = setup(t);
  assert.deepEqual(projectable(liabilities(db, 1)), []);
  saveDebtTerms(db, 1, 3, 1999, 2500);
  assert.deepEqual(projectable(liabilities(db, 1)), [{ id: 3, name: "Card", balance: 30000, aprBps: 1999, payment: 2500 }]);
  assert.throws(() => saveDebtTerms(db, 1, 1, 100, 100), /could not be found/);
  insertGoal(db, 1, { name: "Trip", target_cents: 500000, account_id: 1, monthly_cents: 4000 });
  setDebtExtra(db, 1, 1500);
  assert.deepEqual(plannedContributions(db, 1, "2026-11", TODAY).map((item) => [item.name, item.cents]), [["Trip", 4000], ["Extra debt payment", 1500]]);
});

test("the upgrade keeps goals and purchases and opens their history with what was saved", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("PRAGMA foreign_keys = OFF");
  for (const migration of migrations.filter(({ version }) => version <= 21)) db.exec(migration.sql);
  db.exec(`
    PRAGMA user_version = 21;
    INSERT INTO accounts (id, user_id, name, kind, class, balance_cents) VALUES (1, 1, 'Savings', 'bank', 'asset', 100000);
    INSERT INTO transactions (id, date, merchant, account_id, amount_cents, kind) VALUES (1, '2026-11-01', 'Hotel', 1, -300, 'expense');
    INSERT INTO goals (id, user_id, account_id, name, target_cents, saved_cents, funding_mode, state) VALUES
      (4, 1, 1, 'Trip', 50000, 12550, 'one-time', 'spending'), (9, 1, NULL, 'Empty', 100, 0, 'refillable', 'funding');
    INSERT INTO goal_purchases (transaction_id, goal_id, amount_cents) VALUES (1, 4, 300);
    DELETE FROM goals WHERE id = 9;
  `);
  initialize(db);
  assert.deepEqual(savingsGoals(db, 1).map((goal) => [goal.id, goal.saved_cents, goal.funding, goal.state, goal.spent_cents]),
    [[4, 12550, "automatic", "spending", 300]]);
  assert.deepEqual(goalEntries(db, 1, 4).map((entry) => [entry.source, entry.amount_cents]), [["adjustment", 12550]]);
  assert.equal(insertGoal(db, 1, { name: "Next", target_cents: 100, account_id: 1 }), 10);
});
