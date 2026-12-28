import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { monthView } from "../../lib/budget.ts";
import { earliestDate, localDate } from "../../lib/dates.ts";
import { parseMonth } from "../../lib/reporting.ts";
import { parseReport } from "../../lib/reports.ts";
import { isDate, parseFilter } from "../../lib/transaction-filters.ts";
import { createAccount, setValue } from "../accounts/mutations.ts";
import { history, netWorthSign, total } from "../accounts/history.ts";
import { loadBudget } from "../budget/queries.ts";
import * as figures from "../dashboard/data.ts";
import { initialize } from "../db/migrations.ts";
import { forecastData } from "../forecast/data.ts";
import { buildReport } from "../reports/build.ts";
import { listTransactions, summarize } from "../transactions/queries.ts";
import { addTransaction } from "../transactions/mutations.ts";
import { createUser } from "../users/users.ts";

const today = "2026-11-15";

function world(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  const user = createUser(db, { username: "ranges", password: "correct horse battery" });
  const account = createAccount(db, user, { name: "Checking", kind: "bank", valueCents: 100_000 }, today);
  const add = (date) => addTransaction(db, user,
    { accountId: account, date, merchant: "Shop", amountCents: -100, categoryId: null, memo: null, tagIds: [], adjust: false }, today);
  return { db, user, account, add };
}

/** What each of the main pages reads, timed one page at a time. */
function pages(db, user) {
  const month = today.slice(0, 7);
  return {
    overview: () => {
      const ctx = figures.overview(db, user, month, today);
      for (const [name, work] of Object.entries(figures)) if (name !== "overview") work(ctx, "last");
    },
    accounts: () => total(history(db, user, { today }), netWorthSign),
    transactions: () => {
      listTransactions(db, user, parseFilter("from=1950-01-01"), { today });
      summarize(db, user, parseFilter("from=1950-01-01"), today);
    },
    reports: () => {
      for (const tab of ["spending", "trends"]) buildReport(db, user, parseReport(`tab=${tab}&from=1950-01-01&to=2036-12-31`), today);
    },
    budget: () => monthView(loadBudget(db, user), month),
    forecast: () => forecastData(db, user, today),
  };
}

function timed(t, db, user) {
  for (const [name, read] of Object.entries(pages(db, user))) {
    const started = performance.now();
    read();
    const taken = Math.round(performance.now() - started);
    t.diagnostic(`${name}: ${taken} ms`);
    assert.ok(taken < 500, `${name} took ${taken} ms`);
  }
}

test("dates a person enters or puts in a URL stay between 1950 and ten years ahead", () => {
  assert.deepEqual(["1949-12-31", "1950-01-01", "2030-06-30", "2999-01-01"].map(isDate), [false, true, true, false]);
  assert.deepEqual(["1949-12", "1950-01", "2999-01", "1000-01"].map(parseMonth), [null, "1950-01", null, null]);
  assert.deepEqual([parseFilter("from=1000-01-01&to=9999-12-31").from, parseFilter("month=1000-01").month], [null, null]);
  assert.equal(localDate("2026-03-10"), "2026-03-10");
});

test("records at both ends of the range keep every page quick", (t) => {
  const { db, user, account, add } = world(t);
  add(earliestDate);
  add("2036-12-31");
  setValue(db, user, account, { date: earliestDate, valueCents: 5000 }, today);
  assert.throws(() => add("1949-12-31"), /Enter a date/);
  assert.throws(() => setValue(db, user, account, { date: "1949-12-31", valueCents: 1 }, today), /from 1950/);
  timed(t, db, user);
});

test("rows already stored from outside the range do not break a page", (t) => {
  const { db, user, account, add } = world(t);
  add("2026-11-01");
  db.prepare("INSERT INTO transactions (date, merchant, account_id, amount_cents, kind) VALUES (?, 'Old', ?, -1, 'expense')").run("0999-01-01", account);
  db.prepare("INSERT INTO transactions (date, merchant, account_id, amount_cents, kind) VALUES (?, 'Far', ?, -1, 'expense')").run("9999-01-01", account);
  db.prepare("INSERT INTO balance_snapshots (account_id, date, balance_cents) VALUES (?, '0999-01-01', 1)").run(account);
  assert.equal(history(db, user, { today }).dates[0], earliestDate);
  const report = buildReport(db, user, parseReport("tab=spending&from=&to="), today);
  assert.ok(report);
  timed(t, db, user);
});

test("an instant is read as the server's own date, so a late evening does not move to tomorrow", () => {
  const zone = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    assert.equal(localDate("2026-03-10T02:30:00.000Z"), "2026-03-09");
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});
