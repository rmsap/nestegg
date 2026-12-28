import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { forecast } from "../../lib/forecast.ts";
import { cleanEvent, emptyScenario, limits, parsePercent, readScenario } from "../../lib/forecast-scenario.ts";
import { addDefaultCategories } from "../categories/defaults.ts";
import { initialize, migrations } from "../db/migrations.ts";
import { addEntry, createRecurring } from "../goals/recurring.ts";
import { forecastData, forecastInput } from "./data.ts";
import { createScenario, findScenario, saveScenario, scenarios } from "./scenarios.ts";

const today = "2026-12-15";

function open(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  addDefaultCategories(db, 1);
  return db;
}

const account = (db, id, kind, cents, more = "") => db.exec(`INSERT INTO accounts (id, user_id, name, kind, class, balance_cents)
  VALUES (${id}, 1, 'Account ${id}', '${kind}', '${kind === "loan" || kind === "credit_card" ? "liability" : "asset"}', ${cents});
  ${more && `UPDATE accounts SET ${more} WHERE id = ${id};`}`);

function spend(db, date, cents, key, accountId = 1, kind = "expense") {
  return Number(db.prepare(`INSERT INTO transactions (date, merchant, account_id, amount_cents, category_id, kind)
    VALUES (?, 'Shop', ?, ?, (SELECT id FROM categories WHERE user_id = 1 AND system_key = ?), ?) RETURNING id`)
    .get(date, accountId, cents, key, kind).id);
}

const months = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];

test("balances are grouped by kind and start at net worth", (t) => {
  const db = open(t);
  account(db, 1, "bank", 100_000);
  account(db, 2, "investment", 200_000);
  account(db, 3, "property", 300_000);
  account(db, 4, "vehicle", 40_000);
  account(db, 5, "valuable", 5000);
  account(db, 6, "credit_card", 7000);
  account(db, 7, "credit_card", 9000, "planned_payment_cents = 1000, apr_bps = 2000");
  account(db, 8, "loan", 50_000, "provider_minimum_payment_cents = 2000, provider_apr_bps = 600");
  account(db, 9, "loan", 1000);
  account(db, 10, "bank", 999, "exclude_from_net_worth = 1");
  const data = forecastData(db, 1, today);
  assert.deepEqual([data.cashCents, data.investmentsCents, data.propertyCents, data.vehiclesCents, data.otherCents, data.payNowCents],
    [100_000, 200_000, 300_000, 40_000, 5000, 7000]);
  assert.deepEqual(data.debts.map((debt) => [debt.id, debt.paymentCents, debt.aprBps, debt.rateKnown]),
    [[7, 1000, 2000, true], [8, 2000, 600, true], [9, null, 0, false]]);
  assert.equal(forecast(forecastInput(data, emptyScenario(), today)).start.net, 578_000);
});

test("averages use the last six complete months and leave out transfers and investment rows", (t) => {
  const db = open(t);
  account(db, 1, "bank", 0);
  account(db, 2, "investment", 0);
  spend(db, "2026-05-31", -999_999, "groceries");
  spend(db, "2026-12-01", -999_999, "groceries");
  for (const month of months) {
    spend(db, `${month}-02`, 500_000, "paychecks", 1, "income");
    spend(db, `${month}-03`, -300_000, "groceries");
    spend(db, `${month}-04`, -40_000, "transfer", 1, "transfer");
    spend(db, `${month}-05`, 10_000, "dividends", 2, "income");
  }
  const data = forecastData(db, 1, today);
  assert.deepEqual([data.months, data.from, data.to], [6, "2026-06-01", "2026-11-30"]);
  assert.deepEqual([data.incomeCents, data.spendingCents], [500_000, 300_000]);
});

test("a shorter history is averaged over the months it has", (t) => {
  const db = open(t);
  account(db, 1, "bank", 0);
  spend(db, "2026-10-10", -1000, "groceries");
  spend(db, "2026-11-10", -2001, "groceries");
  const data = forecastData(db, 1, today);
  assert.deepEqual([data.months, data.spendingCents], [2, 1501]);
  assert.equal(forecastData(db, 1, "2026-10-20").months, 0);
});

test("a loan payment recorded as spending is counted once, from the loan", (t) => {
  const db = open(t);
  account(db, 1, "bank", 10_000_000);
  account(db, 2, "loan", 1_000_000, "apr_bps = 0, minimum_payment_cents = 100000");
  for (const month of months) {
    spend(db, `${month}-01`, -100_000, "mortgage");
    spend(db, `${month}-03`, -200_000, "groceries");
  }
  const data = forecastData(db, 1, today);
  assert.deepEqual([data.grossSpendingCents, data.loanInSpendingCents, data.spendingCents], [300_000, 100_000, 200_000]);
  const { years } = forecast(forecastInput(data, emptyScenario(), today));
  // Ten payments clear the loan, and after that only the other spending goes out.
  assert.deepEqual([years[0].nominal.debtPayments, years[1].nominal.debtPayments, years[0].nominal.debt], [1_000_000, 0, 0]);
  assert.equal(years[0].nominal.cash, 10_000_000 - 1_000_000 - years[0].nominal.spending);
});

test("loan spending with no connected loan stays in spending", (t) => {
  const db = open(t);
  account(db, 1, "bank", 0);
  for (const month of months) spend(db, `${month}-01`, -100_000, "mortgage");
  assert.equal(forecastData(db, 1, today).spendingCents, 100_000);
});

test("goal contributions recorded as spending are taken out and invested instead", (t) => {
  const db = open(t);
  account(db, 1, "bank", 1_000_000);
  account(db, 2, "investment", 0);
  const goal = createRecurring(db, 1, { name: "Education", schedule: "month", amountCents: 20_000, start: "2026-01", source: "category",
    sourceId: Number(db.prepare("SELECT id FROM categories WHERE system_key = 'tuition'").get().id) });
  assert.ok(goal);
  for (const month of months) {
    spend(db, `${month}-01`, -20_000, "tuition");
    spend(db, `${month}-03`, -100_000, "groceries");
  }
  addEntry(db, 1, goal, { date: "2026-11-09", cents: 5000 }, today);
  const data = forecastData(db, 1, today);
  assert.deepEqual([data.grossSpendingCents, data.goalsInSpendingCents, data.spendingCents], [120_000, 20_000, 100_000]);
  const row = forecast(forecastInput(data, { overrides: { income: 120_000, investments: 0, inflation: 0, incomeGrowth: 0, investShare: 0 }, events: [] }, today)).years[0].nominal;
  assert.deepEqual([row.spending, row.investments, row.cash], [1_200_000, 240_000, 1_000_000]);
});

test("a scenario keeps only sound values", () => {
  const read = readScenario(JSON.stringify({
    overrides: { years: 51, income: 100, spending: -1, cash: 1.5, inflation: 200, other: 4 },
    events: [{ type: "expense", name: " Roof ", cents: 5, repeat: "once", from: 2030, to: 2040, extra: 1 }, { type: "expense", name: "Old", cents: 5, repeat: "once", from: 1000, to: null }, null],
  }));
  assert.deepEqual(read, { overrides: { income: 100, inflation: 200 }, events: [{ type: "expense", name: "Roof", cents: 5, repeat: "once", from: 2030, to: null }] });
  assert.deepEqual(readScenario("not json"), emptyScenario());
  assert.deepEqual(readScenario("null"), emptyScenario());
  assert.equal(cleanEvent({ type: "home", name: "H", year: 2030, valueCents: 1, downCents: 0, loanCents: 1, aprBps: 600, termYears: 41, replacesCents: 0 }), null);
  assert.equal(cleanEvent({ type: "income", name: "Pay", cents: 1, repeat: "year", from: 2030, to: 2029 }), null);
  assert.deepEqual(["2.5", "-15", "0", "-0", "7%", "1.234", "x"].map(parsePercent), [250, -1500, 0, 0, 700, null, null]);
});

test("five named scenarios at most, each with one retirement", (t) => {
  const db = open(t);
  const id = createScenario(db, 1, "Base plan", emptyScenario());
  assert.throws(() => createScenario(db, 1, "base plan", emptyScenario()), /already exists/);
  assert.throws(() => createScenario(db, 1, "  ", emptyScenario()), /Enter a name/);
  for (let at = 2; at <= limits.scenarios; at++) createScenario(db, 1, "Plan " + at, emptyScenario());
  assert.throws(() => createScenario(db, 1, "Sixth", emptyScenario()), /up to 5/);
  const retire = { type: "retirement", year: 2050, pensionCents: 0 };
  assert.throws(() => saveScenario(db, 1, id, { overrides: {}, events: [retire, retire] }), /one retirement/);
  saveScenario(db, 1, id, { overrides: { years: 10 }, events: [retire] });
  assert.deepEqual(findScenario(db, 1, id).scenario, { overrides: { years: 10 }, events: [retire] });
  assert.equal(scenarios(db, 1).length, 5);
});

test("upgrading a populated version 23 database adds scenarios and leaves what is there alone", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("PRAGMA foreign_keys = OFF");
  for (const migration of migrations.slice(0, 23)) db.exec(migration.sql);
  db.exec("PRAGMA user_version = 23; PRAGMA foreign_keys = ON");
  account(db, 1, "bank", 500);
  initialize(db);
  assert.equal(db.prepare("SELECT balance_cents FROM accounts WHERE id = 1").get().balance_cents, 500);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM forecast_scenarios").get().n, 0);
});
