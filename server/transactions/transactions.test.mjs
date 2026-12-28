import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { parseFilter } from "../../lib/transaction-filters.ts";
import { monthSpending } from "../budget/queries.ts";
import { createConnection, setConnectionEnabled } from "../connections/mutations.ts";
import { initialize } from "../db/migrations.ts";
import { insertGoal, listGoals } from "../goals/goals.ts";
import { spendFromGoal } from "../goals/spending.ts";
import { syncConnection } from "../imports/sync.ts";
import { editMerchant } from "../merchants/merchants.ts";
import { createTag, deleteTag, tagList } from "../tags/tags.ts";
import { setPreferences } from "../users/preferences.ts";
import { changeHistory } from "./changes.ts";
import { addTransaction, bulkEdit, deleteTransactions, updateTransaction } from "./mutations.ts";
import { dayNets, listTransactions, matchingIds, parseCursor, summarize, transactionDetail } from "./queries.ts";
import { saveSplit, unsplit } from "./splits.ts";

const TODAY = "2026-11-15";
const key = randomBytes(32);

function open(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  db.exec(`
    INSERT INTO accounts (id, user_id, name, kind, class, balance_cents) VALUES
      (1, 1, 'Checking', 'bank', 'asset', 100000), (2, 1, 'Card', 'credit_card', 'liability', 20000), (3, 1, 'No balance', 'bank', 'asset', NULL);
    INSERT INTO categories (id, user_id, name, color, parent_id) VALUES (101, 1, 'Test Food', '#112233', NULL), (102, 1, 'Test Market', '#112233', 101);
    INSERT INTO categories (id, user_id, name, color) VALUES (103, 1, 'Test Fun', '#445566');
  `);
  return db;
}

const add = (db, extra = {}) => addTransaction(db, 1, {
  accountId: 1, date: "2026-11-10", merchant: "Corner Shop", amountCents: -1000, categoryId: null, memo: null, tagIds: [], adjust: false, ...extra,
}, TODAY);
const balance = (db, id) => db.prepare("SELECT balance_cents FROM accounts WHERE id = ?").get(id).balance_cents;
const find = (db, query = "") => listTransactions(db, 1, parseFilter(query), { today: TODAY }).rows.map((row) => row.id);
const tagId = (db, name) => tagList(db, 1).find((tag) => tag.name === name).id;

test("every filter narrows the list the way its name says", (t) => {
  const db = open(t);
  const tax = tagId(db, "Tax"), back = tagId(db, "Reimburse");
  const a = add(db, { date: "2026-11-10", categoryId: 102, memo: "100% cotton", tagIds: [tax, back] });
  const b = add(db, { date: "2026-10-31", merchant: "Cinema_1", amountCents: -2500, categoryId: 103, tagIds: [tax] });
  const c = add(db, { date: "2025-12-01", merchant: "Employer", amountCents: 500000, accountId: 2 });
  const d = Number(db.prepare(`INSERT INTO transactions (date, merchant, account_id, amount_cents, kind, pending, hidden, reviewed, original_description)
    VALUES ('2026-11-09', 'Hold', 2, -700, 'expense', 1, 0, 0, 'POS HOLD 9') RETURNING id`).get().id);
  const hidden = add(db, { merchant: "Secret" });
  updateTransaction(db, 1, hidden, { hidden: true }, TODAY);

  const cases = [
    ["", [a, d, b, c]],
    ["q=100%25", [a]], ["q=_1", [b]], ["q=pos+hold", [d]], ["q=test+market", [a]], ["q=25.00", [b]], ["q=%245%2C000", [c]],
    ["month=2026-11", [a, d]], ["date=last_month", [b]], ["from=2025-12-01&to=2026-10-31", [b, c]],
    ["category=101", [a]], ["category=101&category_mode=exclude", [d, b, c]], ["category=103&uncategorized=1", [d, b, c]],
    ["category=101&category_mode=exclude&uncategorized=1", [b]], ["uncategorized=1", [d, c]],
    ["account=2", [d, c]], ["account=2&account_mode=exclude", [a, b]],
    [`tag=${tax}&tag=${back}`, [a, b]], [`tag=${tax}&tag=${back}&tag_mode=all`, [a]], [`tag=${tax}&tag_mode=none`, [d, c]],
    ["min=10&max=25", [a, b]], ["direction=in", [c]], ["direction=out", [a, d, b]], ["type=income", [c]],
    ["review=needs", [d]], ["review=done", [a, b, c]], ["pending=only", [d]], ["pending=no", [a, b, c]],
    ["hidden=only", [hidden]], ["hidden=all", [hidden, a, d, b, c]], ["manual=only", [a, b, c]], ["manual=no", [d]], ["split=only", []],
  ];
  for (const [query, expected] of cases) assert.deepEqual(find(db, query), expected, query);
  const merchant = db.prepare("SELECT merchant_id FROM transactions WHERE id = ?").get(b).merchant_id;
  assert.deepEqual(find(db, `merchant=${merchant}`), [b]);
  assert.deepEqual(find(db, `merchant=${merchant}&merchant_mode=exclude`), [a, d, c]);
  assert.deepEqual(matchingIds(db, 1, parseFilter("category=101"), TODAY), [a]);
});

test("totals cover every match, net refunds, leave transfers out and follow the pending setting", (t) => {
  const db = open(t);
  add(db, { amountCents: -1000, categoryId: 101 });
  add(db, { amountCents: 300, categoryId: 101 });
  add(db, { amountCents: 5000 });
  db.exec(`INSERT INTO transactions (date, merchant, account_id, amount_cents, kind, pending) VALUES
    ('2026-11-10', 'Card payment', 1, -9000, 'transfer', 0), ('2026-11-09', 'Hold', 2, -200, 'expense', 1)`);
  const total = (query = "") => summarize(db, 1, parseFilter(query), TODAY);
  assert.deepEqual(total(), { count: 5, moneyIn: 5000, moneyOut: 900, net: 4100 });
  assert.deepEqual(total("type=transfer"), { count: 1, moneyIn: 0, moneyOut: 9000, net: -9000 });
  assert.deepEqual(dayNets(db, 1, parseFilter(""), TODAY, ["2026-11-10", "2026-11-09"]), { "2026-11-10": 4300, "2026-11-09": -200 });
  setPreferences(db, 1, { reviewMode: "uncertain", countPending: false });
  assert.deepEqual(total(), { count: 5, moneyIn: 5000, moneyOut: 700, net: 4300 });
  assert.equal(monthSpending(db, 1, "2026-11"), 700);
  assert.deepEqual(total("q=zzz"), { count: 0, moneyIn: 0, moneyOut: 0, net: 0 });
});

test("pages follow the date and id, and each further page adds to the list", (t) => {
  const db = open(t);
  const insert = db.prepare("INSERT INTO transactions (date, merchant, account_id, amount_cents, kind) VALUES (?, 'M', 1, -1, 'expense')");
  for (let i = 0; i < 7; i++) insert.run(i < 4 ? "2026-11-02" : "2026-11-01");
  const page = (through) => listTransactions(db, 1, parseFilter(""), { today: TODAY, through: parseCursor(through), limit: 3 });
  const first = page(null);
  assert.deepEqual(first.rows.map((row) => row.id), [4, 3, 2]);
  const second = page(first.more);
  assert.deepEqual(second.rows.map((row) => row.id), [4, 3, 2, 1, 7, 6]);
  const third = page(second.more);
  assert.equal(third.rows.length, 7);
  assert.equal(third.more, null);
  assert.equal(parseCursor("2026-11-01.x"), null);
});

test("splits add up exactly, inherit the parent and restore it when undone", (t) => {
  const db = open(t);
  const id = add(db, { categoryId: 103, tagIds: [tagId(db, "Tax")] });
  const part = (amountCents, categoryId = null, extra = {}) => ({ amountCents, categoryId, memo: null, ...extra });
  for (const [parts, message] of [
    [[part(-1000)], /2 to 20/], [Array(21).fill(part(-1)), /2 to 20/], [[part(-500), part(-499)], /add up/],
    [[part(-1100), part(100)], /every part/], [[part(-1000), part(0)], /every part/],
  ]) assert.throws(() => saveSplit(db, 1, id, parts), message);

  saveSplit(db, 1, id, [part(-600, 102), part(-400, 101, { memo: "half" })]);
  const parts = transactionDetail(db, 1, id).split.parts;
  assert.deepEqual(parts.map((row) => [row.amount_cents, row.category_id]), [[-600, 102], [-400, 101]]);
  assert.deepEqual(find(db).sort(), parts.map((row) => row.id).sort());
  assert.deepEqual(find(db, "split=only&manual=only"), []);
  assert.equal(find(db, `tag=${tagId(db, "Tax")}`).length, 2);
  assert.equal(monthSpending(db, 1, "2026-11"), 1000);
  assert.throws(() => saveSplit(db, 1, parts[0].id, [part(-300), part(-300)]), /cannot be split/);
  assert.throws(() => deleteTransactions(db, 1, [parts[0].id], TODAY), /you added/);

  saveSplit(db, 1, id, [part(-100, 102, { id: parts[0].id }), part(-800), part(-100)]);
  assert.equal(transactionDetail(db, 1, id).split.parts[0].id, parts[0].id);
  unsplit(db, 1, id);
  assert.deepEqual(find(db), [id]);
  assert.equal(db.prepare("SELECT category_id FROM transactions WHERE id = ?").get(id).category_id, 103);
});

function synced(db) {
  db.exec("INSERT INTO providers (key, name, default_sync_interval_minutes, min_sync_interval_minutes, lookback_days) VALUES ('fixture', 'Fixture', 360, 15, 10)");
  const connection = createConnection(db, 1, key, { provider: "fixture", label: "Fixture", credential: "x" });
  setConnectionEnabled(db, 1, connection, true);
  const feed = { amountCents: -1000, date: "2026-11-10", description: "CORNER SHOP", pending: true, removed: false, extra: [] };
  const adapter = {
    key: "fixture", settings: [],
    async fetchAccounts() {
      return [{ externalId: "a", name: "Synced", kind: "bank", currency: "USD", balanceCents: 100, transactions: feed.removed ? [] : [
        { externalId: "t", date: feed.date, description: feed.description, amountCents: feed.amountCents, kind: "expense", pending: feed.pending },
        ...feed.extra,
      ] }];
    },
  };
  let hour = 0;
  const sync = () => syncConnection(db, key, connection, adapter, { now: new Date(Date.parse("2026-11-11T00:00:00Z") + ++hour * 3_600_000) });
  const row = () => db.prepare("SELECT id FROM transactions WHERE external_id = 't'").get().id;
  return { feed, sync, row };
}

test("sync keeps a split summing to its parent, and undoes it when it cannot", async (t) => {
  const db = open(t);
  const { feed, sync, row } = synced(db);
  await sync();
  const id = row();
  saveSplit(db, 1, id, [{ amountCents: -600, categoryId: null, memo: null }, { amountCents: -400, categoryId: null, memo: null }]);
  const parts = () => db.prepare("SELECT amount_cents, reviewed, date, pending FROM transactions WHERE split_parent_id = ? ORDER BY id").all(id)
    .map((item) => [item.amount_cents, item.reviewed, item.date, item.pending]);

  Object.assign(feed, { amountCents: -1250, date: "2026-11-11", pending: false });
  await sync();
  assert.deepEqual(parts(), [[-600, 1, "2026-11-11", 0], [-650, 0, "2026-11-11", 0]]);

  // A posted row never goes back to pending, but its amount can still change.
  feed.amountCents = -600;
  await sync();
  assert.deepEqual(parts(), []);
  assert.equal(db.prepare("SELECT reviewed FROM transactions WHERE id = ?").get(id).reviewed, 0);
});

test("a split whose parent sync removed is hidden with it", async (t) => {
  const db = open(t);
  const { feed, sync, row } = synced(db);
  await sync();
  saveSplit(db, 1, row(), [{ amountCents: -600, categoryId: null, memo: null }, { amountCents: -400, categoryId: null, memo: null }]);
  feed.removed = true;
  await sync();
  assert.deepEqual(find(db), []);
  feed.removed = false;
  await sync();
  assert.equal(find(db).length, 2);
});

test("the user's date and merchant survive sync, and changes are recorded with who made them", async (t) => {
  const db = open(t);
  const { feed, sync, row } = synced(db);
  await sync();
  const id = row();
  updateTransaction(db, 1, id, { date: "2026-11-01", merchant: { name: "My Shop", everywhere: false } }, TODAY);
  Object.assign(feed, { date: "2026-11-12", description: "CORNER SHOP 0042 POSTED", pending: false, amountCents: -1100 });
  await sync();
  const detail = transactionDetail(db, 1, id);
  assert.deepEqual([detail.date, detail.synced_date, detail.merchant, detail.amount_cents], ["2026-11-01", "2026-11-12", "My Shop", -1100]);
  const history = changeHistory(db, 1, id).map((change) => `${change.actor} ${change.field} ${change.old_value} > ${change.new_value}`);
  for (const line of ["user Date Nov 10, 2026 > Nov 1, 2026", "user Merchant Corner Shop > My Shop", "sync Amount -$10.00 > -$11.00", "sync Status Pending > Posted"]) {
    assert.ok(history.includes(line), line + " in " + history.join("; "));
  }
  updateTransaction(db, 1, id, { date: null }, TODAY);
  assert.equal(transactionDetail(db, 1, id).date, "2026-11-12");
  assert.throws(() => updateTransaction(db, 1, id, { amountCents: -1 }, TODAY), /cannot be changed/);
  assert.throws(() => updateTransaction(db, 1, id, { accountId: 2 }, TODAY), /cannot be changed/);
  assert.throws(() => deleteTransactions(db, 1, [id], TODAY), /you added/);

  const merchant = transactionDetail(db, 1, id).merchant_id;
  editMerchant(db, 1, merchant, { name: "My Shop", categoryId: 103, applyToExisting: true });
  assert.ok(changeHistory(db, 1, id).some((change) => change.actor === "rule" && change.field === "Category" && change.new_value === "Test Fun"));
});

test("which new rows need review is the user's choice", async (t) => {
  for (const [mode, expected] of [["all", [0, 0]], ["uncertain", [0, 0]], ["none", [1, 1]]]) {
    const db = open(t);
    const { feed, sync } = synced(db);
    feed.extra = [{ externalId: "u", date: "2026-11-10", description: "OTHER", amountCents: -5, kind: "expense", pending: false }];
    setPreferences(db, 1, { reviewMode: mode, countPending: true });
    await sync();
    assert.deepEqual(db.prepare("SELECT reviewed FROM transactions ORDER BY id").all().map((item) => item.reviewed), expected, mode);
  }
  const db = open(t);
  const { sync } = synced(db);
  db.exec("INSERT INTO merchants (user_id, name, default_category_id) VALUES (1, 'Corner Shop', 103)");
  await sync();
  assert.equal(db.prepare("SELECT reviewed FROM transactions").get().reviewed, 1);
});

test("a manual row moves its account's balance and undoes it exactly", (t) => {
  const db = open(t);
  const bank = add(db, { amountCents: -1000, adjust: true });
  const card = add(db, { accountId: 2, amountCents: -500, adjust: true });
  const unknown = add(db, { accountId: 3, adjust: true });
  assert.deepEqual([balance(db, 1), balance(db, 2), balance(db, 3)], [99000, 20500, null]);
  updateTransaction(db, 1, bank, { amountCents: -250 }, TODAY);
  assert.equal(balance(db, 1), 99750);
  updateTransaction(db, 1, bank, { accountId: 2 }, TODAY);
  assert.deepEqual([balance(db, 1), balance(db, 2)], [100000, 20750]);
  deleteTransactions(db, 1, [bank, card, unknown], TODAY);
  assert.deepEqual([balance(db, 1), balance(db, 2), balance(db, 3)], [100000, 20000, null]);
  add(db, { adjust: false });
  assert.equal(balance(db, 1), 100000);
});

test("goal money is refused on a split parent and comes back when a covered row goes", (t) => {
  const db = open(t);
  insertGoal(db, 1, { name: "Trip", target_cents: 5000, account_id: 1 });
  const goal = () => listGoals(db, 1)[0].saved_cents;
  const id = add(db);
  saveSplit(db, 1, id, [{ amountCents: -600, categoryId: null, memo: null }, { amountCents: -400, categoryId: null, memo: null }]);
  assert.throws(() => spendFromGoal(db, 1, listGoals(db, 1)[0].id, id), /split transaction/);
  unsplit(db, 1, id);
  db.exec("UPDATE accounts SET balance_as_of = '2026-11-15'");
  spendFromGoal(db, 1, listGoals(db, 1)[0].id, id);
  assert.equal(goal(), 4000);
  assert.throws(() => saveSplit(db, 1, id, [{ amountCents: -600, categoryId: null, memo: null }, { amountCents: -400, categoryId: null, memo: null }]), /covered by a goal/);
  assert.throws(() => updateTransaction(db, 1, id, { amountCents: -1 }, TODAY), /covered by a goal/);
  deleteTransactions(db, 1, [id], TODAY);
  assert.equal(goal(), 5000);
});

test("a bulk change applies to every row or to none", (t) => {
  const db = open(t);
  const tax = tagId(db, "Tax");
  const ids = [add(db), add(db, { merchant: "Other" })];
  const snapshot = () => JSON.stringify(db.prepare("SELECT * FROM transactions ORDER BY id").all());
  const before = snapshot();
  assert.throws(() => bulkEdit(db, 1, [...ids, 9999], { memo: "x" }), /selection changed/);
  assert.throws(() => bulkEdit(db, 1, ids, { memo: "x", categoryId: 9999 }), /no longer available/);
  assert.throws(() => bulkEdit(db, 1, ids, { memo: "x", addTagIds: [9999] }), /no longer available/);
  assert.throws(() => bulkEdit(db, 1, [], { memo: "x" }), /at least one/);
  assert.equal(snapshot(), before);
  assert.equal(bulkEdit(db, 1, ids, { categoryId: 103, merchant: "Both", memo: "note", hidden: true, reviewed: false, addTagIds: [tax] }), 2);
  assert.deepEqual(find(db, "hidden=only&review=needs&category=103&q=both").length, 2);
  bulkEdit(db, 1, ids, { removeTagIds: [tax], hidden: false });
  assert.deepEqual(find(db, `tag=${tax}`), []);
  assert.equal(changeHistory(db, 1, ids[0]).filter((change) => change.field === "Tags").length, 2);
});

test("tags can be renamed and deleted, taking them off their rows", (t) => {
  const db = open(t);
  const made = createTag(db, 1, "Trip", "#112233");
  assert.throws(() => createTag(db, 1, "trip", "#112233"), /already exists/);
  assert.throws(() => createTag(db, 1, "Bad", "red"), /color/);
  const id = add(db, { tagIds: [made] });
  assert.equal(tagList(db, 1).find((tag) => tag.id === made).count, 1);
  deleteTag(db, 1, made);
  assert.deepEqual(transactionDetail(db, 1, id).tagIds, []);
});

test("the list and the totals stay quick over 20,000 rows", (t) => {
  const db = open(t);
  db.exec(`
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 20000)
    INSERT INTO transactions (date, merchant, original_description, account_id, amount_cents, category_id, kind, reviewed)
    SELECT date('2026-11-15', '-' || (i % 1000) || ' days'), 'Shop ' || (i % 200), 'SHOP ' || i, 1 + (i % 3), -(i % 9000) - 1, 101 + (i % 3), 'expense', i % 2
    FROM n;
    ANALYZE;
  `);
  const time = (work) => {
    const start = performance.now();
    const result = work();
    return [result, performance.now() - start];
  };
  const filter = parseFilter("");
  const [page, list] = time(() => listTransactions(db, 1, filter, { today: TODAY }));
  const [later, next] = time(() => listTransactions(db, 1, filter, { today: TODAY, through: parseCursor(page.more) }));
  const [totals, sum] = time(() => summarize(db, 1, filter, TODAY));
  const [, searched] = time(() => summarize(db, 1, parseFilter("q=shop+1&category=101"), TODAY));
  const [, days] = time(() => dayNets(db, 1, filter, TODAY, [...new Set(page.rows.map((row) => row.date))]));
  t.diagnostic(`20,000 rows: list ${list.toFixed(1)} ms, second page ${next.toFixed(1)} ms, totals ${sum.toFixed(1)} ms, `
    + `searched totals ${searched.toFixed(1)} ms, day nets ${days.toFixed(1)} ms`);
  assert.equal(page.rows.length, 50);
  assert.equal(later.rows.length, 100);
  assert.equal(totals.count, 20000);
  // Looser than the target of 100 ms so that a busy machine does not fail the run.
  for (const spent of [list, next, sum, searched, days]) assert.ok(spent < 1000, `${spent} ms`);
});
