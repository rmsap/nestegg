import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { initialize } from "../db/migrations.ts";
import { createUser } from "../users/users.ts";
import { finishReview, review, reviewMonth, reviewOffer } from "./review.ts";

function world(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  const user = createUser(db, { username: "reviewer", password: "correct horse battery" });
  const account = Number(db.prepare("INSERT INTO accounts (user_id, name, kind, class, balance_cents) VALUES (?, 'Checking', 'bank', 'asset', 100000) RETURNING id")
    .get(user).id);
  const merchants = new Map();
  const add = (date, name, cents, kind = "expense") => {
    if (!merchants.has(name)) merchants.set(name, Number(db.prepare("INSERT INTO merchants (user_id, name) VALUES (?, ?) RETURNING id").get(user, name).id));
    db.prepare("INSERT INTO transactions (date, merchant, merchant_id, account_id, amount_cents, kind) VALUES (?, ?, ?, ?, ?, ?)")
      .run(date, name, merchants.get(name), account, cents, kind);
  };
  return { db, user, account, add };
}

test("the review is of a complete month with records, and of nothing absurd", (t) => {
  const { db, user, add } = world(t);
  assert.equal(reviewMonth(db, user, "1000-01", "2026-11-15").month, "2026-10");
  add("2026-08-03", "Market", -100);
  const pick = (asked) => reviewMonth(db, user, asked, "2026-11-15").month;
  assert.equal(pick("2026-08"), "2026-08");
  for (const asked of ["2026-07", "2026-11", "2027-01", "1000-01", "nonsense", undefined]) assert.equal(pick(asked), "2026-10");
  add("1001-01-01", "Ancient", -100);
  assert.equal(reviewMonth(db, user, undefined, "2026-11-15").oldest, "2016-11");
});

test("last month is offered for ten days until it is finished or dismissed", (t) => {
  const { db, user, add } = world(t);
  assert.equal(reviewOffer(db, user, "2026-11-03"), null);
  add("2026-10-03", "Market", -100);
  assert.equal(reviewOffer(db, user, "2026-11-10"), "2026-10");
  assert.equal(reviewOffer(db, user, "2026-11-11"), null);
  finishReview(db, user, "2026-11", "2026-11-03");
  assert.equal(reviewOffer(db, user, "2026-11-03"), "2026-10");
  finishReview(db, user, "2026-10", "2026-11-03");
  assert.equal(reviewOffer(db, user, "2026-11-03"), null);
  // Finishing an older month later does not bring the newer one back.
  finishReview(db, user, "2026-08", "2026-11-03");
  assert.equal(reviewOffer(db, user, "2026-11-03"), null);
  add("2026-11-02", "Market", -100);
  assert.equal(reviewOffer(db, user, "2026-12-01"), "2026-11");
});

test("figures compare with the month before and the average, and name what is new", (t) => {
  const { db, user, account, add } = world(t);
  add("2026-08-05", "Market", -1000);
  add("2026-09-05", "Market", -2000);
  add("2026-10-05", "Market", -4000);
  add("2026-10-09", "Kite Shop", -500);
  add("2026-10-01", "Payroll", 9000, "income");
  db.prepare("INSERT INTO balance_snapshots (account_id, date, balance_cents) VALUES (?, '2026-09-30', 70000), (?, '2026-10-31', 90000)").run(account, account);

  const data = review(db, user, "2026-10", "2026-11-15");
  assert.deepEqual(data.totals, { income: 9000, expense: 4500, net: 4500 });
  assert.deepEqual(data.before, { income: 0, expense: 2000, net: -2000 });
  assert.equal(data.meanMonths, 2);
  assert.deepEqual(data.mean, { income: 0, expense: 1500, net: -1500 });
  assert.equal(data.budget, null);
  assert.deepEqual(data.changes.map((item) => [item.name, item.change]), [["Uncategorized", 2500]]);
  assert.deepEqual(data.merchants.map((item) => [item.name, item.cents]), [["Kite Shop", 500]]);
  assert.deepEqual([data.worth.before, data.worth.after], [70000, 90000]);
  assert.equal(data.toReview, 3);
  assert.equal(data.uncategorized, 2);

  // Nothing came before the first month on file, so nothing in it counts as new or compares.
  const first = review(db, user, "2026-08", "2026-11-15");
  assert.deepEqual([first.merchants, first.before, first.mean], [[], null, null]);
});
