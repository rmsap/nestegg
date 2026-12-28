import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { csvCell } from "../../lib/csv.ts";
import { breakdown, dated, itemFilter, parseReport, percentages, reportHref, savingsRate, totals } from "../../lib/reports.ts";
import { parseFilter, serializeFilter } from "../../lib/transaction-filters.ts";
import { monthSpending, uncategorizedSpending } from "../budget/queries.ts";
import { initialize } from "../db/migrations.ts";
import { summarize } from "../transactions/queries.ts";
import { buildReport, tableCells } from "./build.ts";
import { reportRows } from "./reports.ts";
import { createReport, deleteReport, reportParams, savedReports, updateReport } from "./saved.ts";

const TODAY = "2026-11-15";

/*
 * November 2026, by hand:
 *   income   pay 5000.00 + interest 12.34                                  = 5012.34
 *   expense  groceries 80.00 + 40.01, restaurants 30.00, rent 1500.00,
 *            shopping -25.00 (a refund of 75.00 against 50.00), none 9.99,
 *            held groceries 5.00                                           = 1640.00
 *   net      3372.34
 * Left out: a transfer, a hidden row, a removed row, and October.
 */
function open(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  db.exec(`
    INSERT INTO accounts (id, user_id, name, kind, class) VALUES (1, 1, 'Checking', 'bank', 'asset'), (2, 1, 'Card', 'credit_card', 'liability');
    INSERT INTO categories (id, user_id, name, color, type, parent_id) VALUES
      (101, 1, 'T Food', '#112233', 'expense', NULL), (102, 1, 'T Groceries', '#112233', 'expense', 101),
      (103, 1, 'T Dining', '#112233', 'expense', 101), (104, 1, 'T Home', '#445566', 'expense', NULL),
      (105, 1, 'T Shopping', '#778899', 'expense', NULL), (106, 1, 'T Pay', '#2f8f5b', 'income', NULL),
      (107, 1, 'T Moves', '#2f8f5b', 'transfer', NULL);
    INSERT INTO merchants (id, user_id, name) VALUES (1, 1, 'Market'), (2, 1, 'Landlord'), (3, 1, 'Employer');
    INSERT INTO tags (id, user_id, name, color) VALUES (91, 1, 'Trip', '#112233'), (92, 1, 'Work', '#445566');
  `);
  const add = db.prepare(`INSERT INTO transactions (id, date, merchant, merchant_id, account_id, amount_cents, category_id, kind, pending, hidden, removed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const [id, date, merchant, account, cents, category, kind = "expense", pending = 0, hidden = 0, removed = null] of [
    [1, "2026-11-01", 3, 1, 500000, 106, "income"],
    [2, "2026-11-30", null, 1, 1234, null, "income"],
    [3, "2026-11-02", 1, 2, -8000, 102],
    [4, "2026-11-09", 1, 2, -4001, 102],
    [5, "2026-11-10", null, 2, -3000, 103],
    [6, "2026-11-01", 2, 1, -150000, 104],
    [7, "2026-11-05", 1, 2, -5000, 105],
    [8, "2026-11-06", 1, 2, 7500, 105],
    [9, "2026-11-07", null, 1, -999, null],
    [10, "2026-11-14", 1, 2, -500, 102, "expense", 1],
    [11, "2026-11-03", null, 1, -90000, 107, "transfer"],
    [12, "2026-11-03", 1, 2, -11111, 102, "expense", 0, 1],
    [13, "2026-11-03", 1, 2, -22222, 102, "expense", 0, 0, "2026-11-04"],
    [14, "2026-10-31", 1, 2, -700, 102],
  ]) add.run(id, date, merchant ? ["", "Market", "Landlord", "Employer"][merchant] : "Cash", merchant, account, cents, category, kind, pending, hidden, removed);
  db.exec("INSERT INTO transaction_tags (transaction_id, tag_id) VALUES (3, 91), (3, 92), (6, 92)");
  return db;
}

const month = "month=2026-11";
const build = (db, query) => buildReport(db, 1, parseReport(`tab=spending&${query}`), TODAY);
const values = (items) => items.map((item) => [item.name, item.value]);
/** The money the Transactions page shows for a link into it. */
function shown(db, href) {
  const sum = summarize(db, 1, parseFilter(href.split("?")[1] ?? ""), TODAY);
  return { moneyIn: sum.moneyIn, spent: sum.moneyOut, net: sum.net };
}

test("totals match a hand-worked month and agree with transactions and budget", (t) => {
  const db = open(t);
  const filter = parseFilter(month);
  const sum = totals(reportRows(db, 1, filter, TODAY));
  assert.deepEqual(sum, { income: 501234, expense: 164000, net: 337234 });
  const page = summarize(db, 1, filter, TODAY);
  assert.deepEqual([page.moneyIn, page.moneyOut, page.net], [sum.income, sum.expense, sum.net]);
  assert.equal(monthSpending(db, 1, "2026-11"), sum.expense);
  assert.equal(uncategorizedSpending(db, 1, "2026-11"), 999);
  assert.equal(savingsRate(sum), 67.3);

  db.exec("UPDATE users SET count_pending = 0");
  const without = totals(reportRows(db, 1, filter, TODAY));
  assert.equal(without.expense, 163500);
  assert.equal(monthSpending(db, 1, "2026-11"), without.expense);
  assert.equal(summarize(db, 1, filter, TODAY).moneyOut, without.expense);
});

test("refunds reduce their category, and a category that nets positive is a credit with no share", (t) => {
  const db = open(t);
  const { items } = build(db, `${month}&by=category`);
  assert.deepEqual(values(items), [
    ["T Home", 150000], ["T Groceries", 12501], ["T Dining", 3000], ["Uncategorized", 999], ["T Shopping", -2500],
  ]);
  assert.equal(items.at(-1).percent, null);
  assert.equal(items.reduce((sum, item) => sum + (item.percent ?? 0) * 10, 0), 1000);
  assert.deepEqual(values(build(db, `${month}&by=group`).items), [["T Home", 150000], ["T Food", 15501], ["Uncategorized", 999], ["T Shopping", -2500]]);
});

test("every row of every grouping opens transactions that add up to it", (t) => {
  const db = open(t);
  const queries = [month, "date=this_year", `${month}&category=101`, `${month}&category=101&category_mode=exclude`,
    `${month}&account=2`, `${month}&tag=92`, `${month}&tag=92&tag_mode=none`, `${month}&merchant=1&merchant_mode=exclude`, `${month}&hidden=all`,
    `${month}&hidden=only`, `${month}&q=market`];
  for (const query of queries) {
    for (const by of ["category", "group", "merchant", "account", "tag"]) {
      for (const tab of ["spending", "income"]) {
        const report = buildReport(db, 1, parseReport(`tab=${tab}&chart=bars&by=${by}&${query}`), TODAY);
        const key = tab === "income" ? "moneyIn" : "spent";
        for (const item of report.items) assert.equal(shown(db, item.href)[key], item.value, `${tab} ${by} ${query} ${item.name}`);
        assert.equal(shown(db, report.table.total.href)[key], report.table.total.values[0] ?? 0, `${tab} ${by} ${query} total`);
        if (by !== "tag") assert.equal(report.items.reduce((sum, item) => sum + item.value, 0), report.totals[report.side]);
      }
    }
  }
});

test("a transaction with several tags counts under each, and the table says so", (t) => {
  const { items, table, totals: sum } = build(open(t), `${month}&by=tag`);
  assert.deepEqual(values(items), [["Work", 158000], ["No tags", 6000], ["Trip", 8000]].sort((a, b) => b[1] - a[1]));
  assert.equal(table.note, "A transaction can have several tags");
  assert.equal(table.total.values[0], sum.expense);
});

test("the trend covers every period in range and each column opens its own dates", (t) => {
  const db = open(t);
  for (const interval of ["week", "month", "quarter", "year"]) {
    const report = buildReport(db, 1, parseReport(`tab=cashflow&chart=trend&interval=${interval}&from=2026-10-15&to=2026-12-10`), TODAY);
    assert.equal(report.buckets.reduce((sum, bucket) => sum + bucket.net, 0), report.totals.net);
    for (const bucket of report.buckets.filter((item) => item.href)) {
      assert.equal(shown(db, bucket.href).net, bucket.net, `${interval} ${bucket.key}`);
    }
  }
  const months = buildReport(db, 1, parseReport("tab=spending&chart=trend&interval=month&date=this_year"), TODAY);
  // Months still to come are left off, so the year stops at November.
  assert.equal(months.buckets.length, 11);
  assert.deepEqual(months.buckets.slice(9).map((bucket) => bucket.expense), [700, 164000]);
});

test("the flow table sums to its totals and exports as plain numbers", (t) => {
  const db = open(t);
  const report = buildReport(db, 1, parseReport(month), TODAY);
  const [income, expense] = report.table.sections;
  for (const section of [income, expense]) assert.equal(section.rows.reduce((sum, row) => sum + row.values[0], 0), section.total.values[0]);
  assert.equal(income.total.values[0] - expense.total.values[0], report.table.total.values[0]);
  const cells = tableCells(report.table);
  assert.deepEqual(cells[0], ["Category", "Amount", "Share (%)"]);
  assert.deepEqual(cells.find((row) => row[0] === "T Shopping"), ["T Shopping", "-25.00", "Credit"]);
  assert.deepEqual(cells.at(-1), ["Net", "3372.34", ""]);
});

test("cells that a spreadsheet would run are quoted off and numbers stay numbers", () => {
  for (const [value, expected] of [
    ["=1+1", "'=1+1"], ["+cmd", "'+cmd"], ["-2+3", "'-2+3"], ["@sum", "'@sum"], ["\tx", "'\tx"], ["\rx", "\"'\rx\""],
    ["-12.05", "-12.05"], [-3, "-3"], ["plain", "plain"], ['a,"b"', '"a,""b"""'], ["=a,b", "\"'=a,b\""],
  ]) assert.equal(csvCell(value), expected);
});

test("percentages add to exactly one hundred and a savings rate needs income", () => {
  assert.deepEqual(percentages([1, 1, 1]), [33.4, 33.3, 33.3]);
  assert.deepEqual(percentages([5, 0, -2]), [100, null, null]);
  assert.deepEqual(percentages([-1]), [null]);
  assert.equal(savingsRate({ income: 0, net: -5 }), null);
  assert.equal(savingsRate({ income: -5, net: -5 }), null);
  assert.equal(savingsRate({ income: 200, net: -100 }), -50);
});

test("report parameters are read one way, with unknown choices falling back", () => {
  assert.equal(parseReport("").filter.preset, "this_year");
  assert.equal(parseReport("tab=spending").filter.preset, null);
  const odd = parseReport("tab=nope&chart=donut&by=tag&interval=day");
  assert.deepEqual([odd.tab, odd.chart, odd.by, odd.unit], ["cashflow", "sankey", "category", null]);
  assert.equal(parseReport("tab=income&chart=donut&by=tag").by, "category");
  const state = parseReport("tab=spending&chart=bars&by=merchant&category=5&category_mode=exact&has_tag=3&untagged=1&merchant=0");
  assert.equal(reportHref(state), "/reports?tab=spending&chart=bars&by=merchant&merchant=0&category=5&category_mode=exact&has_tag=3&untagged=1"
    .replace("merchant=0&category=5&category_mode=exact", "category=5&merchant=0&category_mode=exact"));
  assert.equal(serializeFilter(dated(state.filter, "2026-01-01", "2026-01-31")).get("from"), "2026-01-01");
  assert.equal(itemFilter(state.filter, "expense", "tag", { ids: [1, 2], none: false }), null);
});

test("an exact category leaves out the ones under it", (t) => {
  const db = open(t);
  assert.equal(summarize(db, 1, parseFilter(`${month}&category=101`), TODAY).moneyOut, 15501);
  assert.equal(summarize(db, 1, parseFilter(`${month}&category=101&category_mode=exact`), TODAY).moneyOut, 0);
  assert.equal(breakdown([], "expense", "group", []).length, 0);
});

test("saved reports keep relative or fixed dates, and can be renamed, updated and deleted", (t) => {
  const db = open(t);
  const view = "tab=spending&chart=donut&by=group&date=last_month&junk=1";
  const id = createReport(db, 1, " Monthly ", reportParams(view, TODAY, false));
  assert.deepEqual(savedReports(db, 1), [{ id, name: "Monthly", params: "tab=spending&chart=donut&by=group&date=last_month" }]);
  assert.equal(reportParams(view, TODAY, true), "tab=spending&chart=donut&by=group&from=2026-10-01&to=2026-10-31");
  assert.throws(() => createReport(db, 1, "monthly", "tab=income"), /already exists/);
  assert.throws(() => createReport(db, 1, "  ", "tab=income"), /Enter a name/);
  updateReport(db, 1, id, "Renamed", null);
  assert.equal(savedReports(db, 1)[0].params, "tab=spending&chart=donut&by=group&date=last_month");
  updateReport(db, 1, id, "Renamed", "tab=income&chart=bars&by=merchant");
  assert.equal(savedReports(db, 1)[0].params, "tab=income&chart=bars&by=merchant");
  deleteReport(db, 1, id);
  assert.deepEqual(savedReports(db, 1), []);
  assert.throws(() => deleteReport(db, 1, id), /no longer available/);
});
