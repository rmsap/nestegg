import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { chartData, rangeStart, sampleIndexes } from "../../lib/accounts.ts";
import { initialize } from "../db/migrations.ts";
import { history, netWorthSign, total } from "./history.ts";

function open(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  return db;
}

function account(db, id, kind, balance, extra = {}) {
  db.prepare("INSERT INTO accounts (id, user_id, name, kind, class, balance_cents, closed_at, exclude_from_net_worth) VALUES (?, 1, ?, ?, ?, ?, ?, ?)")
    .run(id, "A" + id, kind, kind === "credit_card" || kind === "loan" ? "liability" : "asset", balance, extra.closed ?? null, extra.excluded ?? 0);
}

function posted(db, accountId, date, amount, extra = {}) {
  return Number(db.prepare(`INSERT INTO transactions (date, merchant, account_id, amount_cents, kind, pending, hidden, removed_at, split_parent_id)
    VALUES (?, 'Shop', ?, ?, 'expense', ?, ?, ?, ?) RETURNING id`)
    .get(date, accountId, amount, extra.pending ?? 0, extra.hidden ?? 0, extra.removed ?? null, extra.parent ?? null).id);
}

const snapshot = (db, id, date, cents) =>
  db.prepare("INSERT INTO balance_snapshots (account_id, date, balance_cents) VALUES (?, ?, ?)").run(id, date, cents);

const by = (data, id) => data.accounts.find((item) => item.account.id === id);

test("a bank balance is walked back through posted rows, across a month end", (t) => {
  const db = open(t);
  account(db, 1, "bank", 100000);
  posted(db, 1, "2026-01-30", -2000);
  const parent = posted(db, 1, "2026-01-31", -3000, { hidden: 1 });
  posted(db, 1, "2026-01-31", -1000, { parent });
  posted(db, 1, "2026-01-31", -2000, { parent });
  posted(db, 1, "2026-02-01", 50000);
  posted(db, 1, "2026-02-01", -500);
  posted(db, 1, "2026-02-02", -9999, { pending: 1 });
  posted(db, 1, "2026-02-02", -9999, { removed: "2026-02-02" });
  snapshot(db, 1, "2026-02-02", 100000);
  const data = history(db, 1, { today: "2026-02-03" });
  assert.deepEqual(data.dates, ["2026-01-30", "2026-01-31", "2026-02-01", "2026-02-02", "2026-02-03"]);
  assert.deepEqual(by(data, 1).values, [53500, 50500, 100000, 100000, 100000]);
  assert.equal(by(data, 1).recordedFrom, 3);
});

test("card and loan balances walk back with the sign inverted", (t) => {
  const db = open(t);
  account(db, 1, "credit_card", 30000);
  account(db, 2, "loan", 900000);
  posted(db, 1, "2026-03-01", -1000);
  posted(db, 1, "2026-03-02", -4000);
  posted(db, 1, "2026-03-03", 10000);
  posted(db, 2, "2026-03-01", 25000);
  posted(db, 2, "2026-03-03", 25000);
  snapshot(db, 1, "2026-03-03", 30000);
  snapshot(db, 2, "2026-03-03", 900000);
  const data = history(db, 1, { today: "2026-03-03" });
  // Owed rises with a purchase and falls with a payment.
  assert.deepEqual(by(data, 1).values, [36000, 40000, 30000]);
  assert.deepEqual(by(data, 2).values, [925000, 925000, 900000]);
});

test("a transfer between two accounts leaves net worth unchanged", (t) => {
  const db = open(t);
  account(db, 1, "bank", 5000);
  account(db, 2, "bank", 25000);
  posted(db, 1, "2026-04-01", 100);
  posted(db, 2, "2026-04-01", 100);
  posted(db, 1, "2026-04-02", -10000);
  posted(db, 2, "2026-04-02", 10000);
  const figure = total(history(db, 1, { today: "2026-04-03" }), netWorthSign);
  assert.deepEqual(figure.values, [30000, 30000, 30000]);
  assert.equal(figure.estimatedUntil, 2);
});

test("values hold until the next one, and an account that joins or closes is not a gain or a loss", (t) => {
  const db = open(t);
  account(db, 1, "investment", 1200);
  account(db, 2, "property", 500000);
  account(db, 3, "vehicle", 700, { closed: "2026-05-04" });
  account(db, 4, "other", 99999, { excluded: 1 });
  snapshot(db, 1, "2026-05-01", 1000);
  snapshot(db, 1, "2026-05-04", 1200);
  snapshot(db, 2, "2026-05-03", 500000);
  snapshot(db, 3, "2026-05-01", 700);
  // Investments are never estimated, however old their transactions are.
  posted(db, 1, "2026-01-01", -100);
  const data = history(db, 1, { today: "2026-05-05" });
  assert.deepEqual(by(data, 1).values, [1000, 1000, 1000, 1200, 1200]);
  assert.deepEqual(by(data, 2).values, [null, null, 500000, 500000, 500000]);
  assert.deepEqual(by(data, 3).values, [700, 700, 700, null, null]);
  const figure = total(data, netWorthSign);
  assert.deepEqual(figure.values, [1700, 1700, 501700, 501200, 501200]);
  assert.equal(figure.change, 200);
  assert.equal(figure.from, 1000);
  assert.equal(figure.estimatedUntil, 0);
  assert.deepEqual(figure.added, [{ name: "A2", date: "2026-05-03" }]);
  assert.deepEqual(figure.closed, [{ name: "A3", date: "2026-05-04" }]);
});

test("a range clips the history without changing its figures", (t) => {
  const db = open(t);
  account(db, 1, "bank", 1000);
  posted(db, 1, "2026-01-01", -100);
  posted(db, 1, "2026-03-10", -250);
  snapshot(db, 1, "2026-03-15", 1000);
  const data = history(db, 1, { today: "2026-03-31", start: "2026-03-09" });
  assert.equal(data.dates[0], "2026-03-09");
  assert.equal(by(data, 1).values[0], 1250);
  assert.equal(by(data, 1).values[1], 1000);
  assert.deepEqual(by(history(db, 2, { today: "2026-03-31" }), 1), undefined);
});

test("range starts clamp to month ends and samples keep both ends", () => {
  assert.equal(rangeStart("1M", "2026-03-31"), "2026-02-28");
  assert.equal(rangeStart("YTD", "2026-03-31"), "2026-01-01");
  assert.equal(rangeStart("1Y", "2028-02-29"), "2027-02-28");
  assert.equal(rangeStart("All", "2026-03-31"), null);
  const picked = sampleIndexes(1000);
  assert.ok(picked.length <= 121);
  assert.deepEqual([picked[0], picked.at(-1)], [0, 999]);
  assert.deepEqual(chartData(["2026-01-01", "2026-01-02", "2026-01-03"], [null, 5, 6], 2), { labels: ["Jan 2", "Jan 3"], values: [5, 6], estimatedUntil: 1 });
});

test("five years of fifteen accounts is quick", (t) => {
  const db = open(t);
  const start = Date.parse("2021-11-01T00:00:00Z");
  db.exec("BEGIN");
  for (let id = 1; id <= 15; id++) {
    account(db, id, "bank", 100000);
    for (let day = 0; day < 1826; day += 1) posted(db, id, new Date(start + day * 86_400_000).toISOString().slice(0, 10), -100);
  }
  db.exec("COMMIT");
  const before = performance.now();
  const data = history(db, 1, { today: "2026-11-01" });
  total(data, netWorthSign);
  const elapsed = performance.now() - before;
  assert.equal(data.dates.length, 1827);
  assert.ok(elapsed < 1500, `${elapsed} ms`);
});
