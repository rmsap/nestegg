import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { addDays } from "../../lib/dates.ts";
import { initialize } from "../db/migrations.ts";
import { createConnection, setConnectionEnabled } from "../connections/mutations.ts";
import { syncConnection } from "../imports/sync.ts";
import { mergeMerchants } from "../merchants/merchants.ts";
import { bills } from "./bills.ts";
import {
  accept, dismiss, end, itemDetail, itemForTransaction, link, linkChoices, monthEntries, restore, saveItem, setSkipped, suggestions, summaries,
  otherBills, totals, unlink,
} from "./items.ts";
import { runRecurring, settle, userItems } from "./run.ts";

const TODAY = "2026-11-15";
const rowsOf = (db, sql, ...args) => db.prepare(sql).all(...args).map((row) => ({ ...row }));

function open(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  db.exec(`INSERT INTO accounts (id, user_id, name, kind, class) VALUES (1, 1, 'Checking', 'bank', 'asset'), (2, 1, 'Card', 'credit_card', 'liability');
    INSERT INTO merchants (id, user_id, name) VALUES (1, 1, 'Moonbeam TV'), (2, 1, 'Harbor Power')`);
  return db;
}

const pay = (db, date, amount = -1599, merchant = 1, extra = {}) => Number(db.prepare(`INSERT INTO transactions
  (date, merchant, merchant_id, account_id, amount_cents, kind, pending) VALUES (?, 'x', ?, ?, ?, ?, ?) RETURNING id`)
  .get(date, merchant, extra.account ?? 1, amount, extra.kind ?? "expense", extra.pending ?? 0).id);

const history = (db) => ["2026-07-05", "2026-08-05", "2026-09-05", "2026-10-05"].map((date) => pay(db, date));
const only = (db) => {
  const items = userItems(db, 1);
  assert.equal(items.length, 1);
  return items[0];
};
const month = (db, value = "2026-11", today = TODAY) => monthEntries(db, 1, value, today).map((entry) => [entry.due_date, entry.status, entry.paid_cents]);

test("a detected series is suggested, accepted, and paid by the matching row", (t) => {
  const db = open(t);
  const ids = history(db);
  runRecurring(db, 1, TODAY);
  runRecurring(db, 1, TODAY);
  const item = only(db);
  assert.deepEqual([item.status, item.cadence, item.expected_cents], ["suggested", "monthly", -1599]);
  assert.equal(suggestions(db, 1, TODAY)[0].last.transaction_id, ids[3]);
  assert.deepEqual(month(db), [], "a suggestion is not yet part of the month");
  accept(db, 1, item.id, TODAY);
  assert.deepEqual(month(db), [["2026-11-05", "overdue", null]]);
  const paid = pay(db, "2026-11-07");
  runRecurring(db, 1, TODAY);
  assert.deepEqual(month(db), [["2026-11-05", "paid", -1599]]);
  assert.equal(itemForTransaction(db, 1, paid).title, "Moonbeam TV");
  assert.deepEqual(totals(monthEntries(db, 1, "2026-11", TODAY)), { paid: 1599, left: 0 });
  assert.deepEqual(month(db, "2027-02"), [["2027-02-05", "upcoming", null]]);
});

test("a changed price still pays the date and is flagged, then becomes the expected amount", (t) => {
  const db = open(t);
  history(db);
  runRecurring(db, 1, TODAY);
  accept(db, 1, only(db).id, TODAY);
  pay(db, "2026-11-05", -1899);
  runRecurring(db, 1, TODAY);
  assert.equal(only(db).expected_cents, -1899);
  assert.deepEqual(month(db), [["2026-11-05", "different", -1899]]);
  assert.equal(summaries(db, 1, TODAY)[0].change_cents, 300);
});

test("a dismissed item stays dismissed, and dismissing a merchant stops all of its suggestions", (t) => {
  const db = open(t);
  history(db);
  runRecurring(db, 1, TODAY);
  dismiss(db, 1, only(db).id);
  pay(db, "2026-11-05");
  runRecurring(db, 1, TODAY);
  assert.equal(only(db).status, "dismissed");
  restore(db, 1, only(db).id, TODAY);
  assert.equal(only(db).status, "active");

  for (const date of ["2026-08-12", "2026-09-12", "2026-10-12", "2026-11-12"]) pay(db, date, -700);
  runRecurring(db, 1, TODAY);
  dismiss(db, 1, userItems(db, 1)[1].id, { merchant: true });
  for (const date of ["2026-08-20", "2026-09-20", "2026-10-20"]) pay(db, date, -4400);
  runRecurring(db, 1, TODAY);
  assert.deepEqual(userItems(db, 1).map((item) => item.status), ["active", "dismissed"]);
});

test("a pending payment that posts, as the same row or a new one, stays linked", (t) => {
  const db = open(t);
  history(db);
  runRecurring(db, 1, TODAY);
  accept(db, 1, only(db).id, TODAY);
  const hold = pay(db, "2026-11-05", -1599, 1, { pending: 1 });
  runRecurring(db, 1, TODAY);
  assert.equal(monthEntries(db, 1, "2026-11", TODAY)[0].transaction_id, hold);
  db.prepare("UPDATE transactions SET removed_at = '2026-11-06' WHERE id = ?").run(hold);
  assert.deepEqual(month(db), [["2026-11-05", "overdue", null]], "a removed row reads as unpaid before anything runs");
  const posted = pay(db, "2026-11-06");
  runRecurring(db, 1, TODAY);
  assert.equal(monthEntries(db, 1, "2026-11", TODAY)[0].transaction_id, posted);
});

test("manual link and unlink, and a skipped date, survive later runs", (t) => {
  const db = open(t);
  history(db);
  const near = pay(db, "2026-11-05"), odd = pay(db, "2026-11-13", -5000, 2);
  runRecurring(db, 1, TODAY);
  const { id } = only(db);
  accept(db, 1, id, TODAY);
  unlink(db, 1, id, "2026-11-05");
  runRecurring(db, 1, TODAY);
  assert.deepEqual(month(db), [["2026-11-05", "overdue", null]]);
  assert.deepEqual(linkChoices(db, 1, id, "2026-11-05", TODAY).map((row) => row.id), [near, odd]);
  link(db, 1, id, "2026-11-05", odd);
  runRecurring(db, 1, TODAY);
  assert.deepEqual(month(db), [["2026-11-05", "different", -5000]]);
  setSkipped(db, 1, id, "2026-11-05", true);
  runRecurring(db, 1, TODAY);
  assert.deepEqual(month(db), [["2026-11-05", "skipped", null]]);
  setSkipped(db, 1, id, "2027-01-05", true);
  assert.equal(month(db, "2027-01")[0][1], "skipped");
  assert.throws(() => setSkipped(db, 1, id, "2027-01-06", true), /no longer scheduled/);
  assert.throws(() => link(db, 1, id, "2026-11-05", 999), /no longer available/);
});

test("what the user edits is kept, and a manual item matches what has already happened", (t) => {
  const db = open(t);
  history(db);
  runRecurring(db, 1, TODAY);
  const { id } = only(db);
  accept(db, 1, id, TODAY);
  const input = { merchant: "Moonbeam TV", name: "Films", accountId: 1, paysId: null, categoryId: null, type: "expense", cadence: "monthly",
    nextDate: "2026-12-05", secondDay: null, amountCents: 2000, varies: false };
  saveItem(db, 1, id, input, TODAY);
  runRecurring(db, 1, TODAY);
  assert.deepEqual([only(db).expected_cents, only(db).name, only(db).edited], [-2000, "Films", 1]);

  const paid = pay(db, "2026-11-14", -8000, 2);
  const made = saveItem(db, 1, null, { ...input, merchant: "Harbor Power", name: null, amountCents: 8000, nextDate: "2026-11-14" }, TODAY);
  assert.equal(itemDetail(db, 1, made, TODAY).entries.find((entry) => entry.due_date === "2026-11-14").transaction_id, paid);
  for (const [field, value] of [["cadence", "daily"], ["nextDate", "2026-02-30"], ["amountCents", 0], ["accountId", 99], ["type", "gift"]]) {
    assert.throws(() => saveItem(db, 1, null, { ...input, [field]: value }, TODAY));
  }
});

test("three missed dates end an item; ending by hand and restoring drops the gap", (t) => {
  const db = open(t);
  history(db);
  runRecurring(db, 1, TODAY);
  const { id } = only(db);
  accept(db, 1, id, TODAY);
  runRecurring(db, 1, "2026-12-20");
  assert.equal(only(db).status, "active");
  runRecurring(db, 1, "2027-01-20");
  assert.equal(only(db).status, "ended");
  restore(db, 1, id, "2027-01-20");
  runRecurring(db, 1, "2027-01-21");
  assert.equal(only(db).status, "active");
  assert.deepEqual(month(db, "2026-12", "2027-01-21"), []);
  end(db, 1, id);
  assert.deepEqual(month(db, "2027-02", "2027-01-21"), []);
});

test("a connected account that has not been heard from does not end anything", (t) => {
  const db = open(t);
  history(db);
  db.exec(`INSERT INTO connections (id, user_id, provider, label) VALUES (1, 1, 'demo', 'Bank');
    UPDATE accounts SET connection_id = 1, external_id = 'a' WHERE id = 1`);
  runRecurring(db, 1, TODAY);
  accept(db, 1, only(db).id, TODAY);
  runRecurring(db, 1, "2027-06-01");
  assert.equal(only(db).status, "active");
});

test("merging merchants carries their recurring items", (t) => {
  const db = open(t);
  history(db);
  runRecurring(db, 1, TODAY);
  mergeMerchants(db, 1, 1, 2);
  assert.equal(only(db).merchant_id, 2);
});

test("card and loan due dates are bills, paid by money arriving after the statement", (t) => {
  const db = open(t);
  db.exec(`UPDATE accounts SET due_day = 21, statement_balance_cents = 45000, statement_date = '2026-10-27', minimum_payment_cents = 2500 WHERE id = 2`);
  pay(db, "2026-10-25", 30000, null, { account: 2, kind: "transfer" });
  const bill = () => bills(db, 1, "2026-11", TODAY).map((row) => [row.due_date, row.amount_cents, row.paid_cents, row.status]);
  assert.deepEqual(bill(), [["2026-11-21", -45000, 0, "upcoming"]]);
  pay(db, "2026-11-10", 45000, null, { account: 2, kind: "transfer" });
  assert.deepEqual(bill(), [["2026-11-21", -45000, 45000, "paid"]]);
  assert.equal(bills(db, 1, "2026-12", TODAY)[0].amount_cents, -2500);
  assert.deepEqual(bills(db, 1, "2026-09", TODAY), []);
});

test("a sync suggests what it brings in, and a detection failure leaves the sync successful", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  const key = randomBytes(32);
  const transactions = [0, 1, 2, 3].map((i) => ({ externalId: "t" + i, date: addDays("2026-11-10", -30 * i), description: "Moonbeam TV",
    amountCents: -1599, kind: "expense", pending: false }));
  const adapter = { key: "demo", settings: [], fetchAccounts: async () => [{ externalId: "a", name: "Checking", kind: "bank", currency: "USD",
    balanceCents: 100, transactions }] };
  const id = createConnection(db, 1, key, { provider: "demo", label: "Bank", credential: "c" });
  setConnectionEnabled(db, 1, id, true);
  const now = new Date("2026-11-15T12:00:00Z");
  assert.equal((await syncConnection(db, key, id, adapter, { now })).added, 4);
  assert.equal(userItems(db, 1).length, 1);

  db.exec("DELETE FROM recurring_items; CREATE TRIGGER broken BEFORE INSERT ON recurring_items BEGIN SELECT RAISE(ABORT, 'broken'); END");
  const result = await syncConnection(db, key, id, adapter, { now: new Date("2026-11-15T13:00:00Z") });
  assert.equal(result.accounts, 1);
  assert.deepEqual(rowsOf(db, "SELECT status, last_error FROM connections"), [{ status: "active", last_error: null }]);
  assert.deepEqual(rowsOf(db, "SELECT status FROM sync_runs ORDER BY id").map((row) => row.status), ["ok", "ok"]);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM events WHERE type = 'recurring.failed'").get().n, 1);
});

test("editing a twice-a-month item without touching its dates leaves the schedule alone", (t) => {
  const db = open(t);
  const input = { merchant: "Harbor Power", name: null, accountId: 1, paysId: null, categoryId: null, type: "expense", cadence: "semimonthly",
    nextDate: "2026-11-15", secondDay: 31, amountCents: 500, varies: false };
  const id = saveItem(db, 1, null, input, TODAY);
  const before = month(db, "2027-02");
  saveItem(db, 1, id, { ...input, amountCents: 600 }, TODAY);
  assert.deepEqual(month(db, "2027-02").map(([date]) => date), before.map(([date]) => date));
  assert.deepEqual(before.map(([date]) => date), ["2027-02-15", "2027-02-28"]);
  saveItem(db, 1, id, { ...input, nextDate: "2026-11-30", secondDay: 15 }, TODAY);
  assert.deepEqual(month(db, "2027-03").map(([date]) => date), ["2027-03-15", "2027-03-30"]);
  assert.throws(() => saveItem(db, 1, id, { ...input, secondDay: 15 }, TODAY), /two different days/);
});

const itemInput = { merchant: "Harbor Power", name: null, accountId: 1, paysId: null, categoryId: null, type: "expense", cadence: "monthly",
  nextDate: "2026-11-10", secondDay: null, amountCents: 30000, varies: false };

/** Three monthly card payments from checking, arriving on each of the given cards. */
function cardPayments(db, cards) {
  db.exec("INSERT INTO categories (id, user_id, name, type, system_key) VALUES (90, 1, 'Card payment', 'transfer', 'credit_card_payment')");
  for (const date of ["2026-09-10", "2026-10-10", "2026-11-10"]) {
    const out = pay(db, date, -30000, 2, { kind: "transfer" });
    db.prepare("UPDATE transactions SET category_id = 90 WHERE id = ?").run(out);
    for (const account of cards) pay(db, date, 30000, null, { account, kind: "transfer" });
  }
}

test("a payment is tied to the card it arrives on, and that card's bill gives way while the item is active", (t) => {
  const db = open(t);
  db.exec("UPDATE accounts SET due_day = 20, minimum_payment_cents = 2500 WHERE id = 2");
  cardPayments(db, [2]);
  runRecurring(db, 1, TODAY);
  const { id, pays_account_id } = only(db);
  assert.equal(pays_account_id, 2);
  const listed = () => otherBills(bills(db, 1, "2026-11", TODAY), monthEntries(db, 1, "2026-11", TODAY)).map((bill) => bill.account_id);
  assert.deepEqual(listed(), [2], "a suggestion hides nothing");
  accept(db, 1, id, TODAY);
  assert.deepEqual(listed(), []);
  assert.equal(monthEntries(db, 1, "2026-11", TODAY)[0].item.pays, "Card");
  end(db, 1, id);
  assert.deepEqual(listed(), [2]);
  restore(db, 1, id, TODAY);
  dismiss(db, 1, id);
  assert.deepEqual(listed(), [2]);
});

test("a month the item skips by its cadence still shows the account's bill", (t) => {
  const db = open(t);
  db.exec("UPDATE accounts SET due_day = 20, minimum_payment_cents = 2500 WHERE id = 2");
  saveItem(db, 1, null, { ...itemInput, paysId: 2, cadence: "quarterly" }, TODAY);
  const count = (value) => otherBills(bills(db, 1, value, TODAY), monthEntries(db, 1, value, TODAY)).length;
  assert.deepEqual(["2026-11", "2026-12", "2027-02"].map(count), [0, 1, 0]);
});

test("two cards paid the same amount on the same day are left unnamed", (t) => {
  const db = open(t);
  db.exec("INSERT INTO accounts (id, user_id, name, kind, class) VALUES (3, 1, 'Second card', 'credit_card', 'liability')");
  cardPayments(db, [2, 3]);
  runRecurring(db, 1, TODAY);
  assert.equal(only(db).pays_account_id, null);
});

test("a choice of none, or of another account, outlasts detection; deleting the account only clears it", (t) => {
  const db = open(t);
  db.exec("INSERT INTO accounts (id, user_id, name, kind, class) VALUES (3, 1, 'Loan', 'loan', 'liability')");
  cardPayments(db, [2]);
  runRecurring(db, 1, TODAY);
  const { id } = only(db);
  accept(db, 1, id, TODAY);
  saveItem(db, 1, id, { ...itemInput, type: "transfer", categoryId: 90 }, TODAY);
  runRecurring(db, 1, TODAY);
  assert.equal(only(db).pays_account_id, null);
  assert.throws(() => saveItem(db, 1, id, { ...itemInput, paysId: 1 }, TODAY), /no longer available/);
  assert.throws(() => saveItem(db, 1, id, { ...itemInput, accountId: 3, paysId: 3 }, TODAY), /different account/);
  saveItem(db, 1, id, { ...itemInput, paysId: 3 }, TODAY);
  db.exec("DELETE FROM accounts WHERE id = 3");
  assert.equal(only(db).pays_account_id, null);
  assert.equal(only(db).status, "active");
});

test("in the seeded household, October shows the card and mortgage payments once", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "nestegg-seed-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  execFileSync(process.execPath, ["--experimental-strip-types", "scripts/seed-demo.mjs"],
    { env: { ...process.env, NESTEGG_DATA_DIR: directory, NESTEGG_TODAY: TODAY }, stdio: "pipe" });
  const db = new DatabaseSync(join(directory, "nestegg.sqlite"));
  t.after(() => db.close());
  const october = () => {
    const entries = monthEntries(db, 1, "2026-10", TODAY);
    return { entries, owed: otherBills(bills(db, 1, "2026-10", TODAY), entries) };
  };
  const before = october().owed;
  assert.deepEqual(before.map((bill) => bill.name).sort(), ["Home loan", "Rewards card"]);
  for (const item of userItems(db, 1)) accept(db, 1, item.id, TODAY);
  const { entries, owed } = october();
  assert.deepEqual(owed, []);
  const paying = entries.filter((entry) => entry.item.pays);
  assert.deepEqual(paying.map((entry) => entry.item.pays).sort(), ["Home loan", "Rewards card"]);
  // What the bills counted as paid is now counted by the items alone.
  assert.deepEqual(totals(paying), { paid: before.reduce((sum, bill) => sum + bill.paid_cents, 0), left: 0 });
});

test("a next date far from today is refused, and an old item is scheduled only as far back as detection looks", (t) => {
  const db = open(t);
  for (const nextDate of ["1000-01-01", "2025-01-01", "2035-01-01"]) {
    assert.throws(() => saveItem(db, 1, null, { ...itemInput, nextDate, cadence: "weekly" }, TODAY), /next date within/);
  }
  const id = saveItem(db, 1, null, { ...itemInput, cadence: "weekly" }, TODAY);
  db.prepare("INSERT INTO recurring_occurrences (item_id, due_date, expected_cents) VALUES (?, '2022-01-04', -500)").run(id);
  db.prepare("UPDATE recurring_items SET start_date = '1000-01-01' WHERE id = ?").run(id);
  settle(db, 1, TODAY);
  const dates = rowsOf(db, "SELECT due_date FROM recurring_occurrences WHERE item_id = ? ORDER BY due_date", id).map((row) => row.due_date);
  assert.ok(dates.length > 100 && dates.length < 130, String(dates.length));
  assert.equal(dates[0], "2022-01-04", "history already recorded is kept");
});

test("a loan bill is paid by the matching payment that left checking, and one payment settles one loan", (t) => {
  const db = open(t);
  const mortgage = Number(db.prepare("SELECT id FROM categories WHERE user_id = 1 AND system_key = 'mortgage'").get()?.id
    ?? db.prepare("INSERT INTO categories (user_id, name, type, system_key) VALUES (1, 'Mortgage', 'expense', 'mortgage') RETURNING id").get().id);
  db.exec(`INSERT INTO accounts (id, user_id, name, kind, class, due_day, minimum_payment_cents)
    VALUES (10, 1, 'Home loan', 'loan', 'liability', 1, 185000), (11, 1, 'Cabin loan', 'loan', 'liability', 3, 185000)`);
  const add = (date, cents, account = 1, kind = "expense", category = mortgage) => db.prepare(`INSERT INTO transactions
    (date, merchant, account_id, amount_cents, kind, category_id) VALUES (?, 'x', ?, ?, ?, ?)`).run(date, account, cents, kind, category);
  const states = () => bills(db, 1, "2026-11", TODAY).map((bill) => [bill.name, bill.status, bill.paid_cents]);
  add("2026-10-02", -185000);
  add("2026-11-04", -185001);
  add("2026-11-04", -185000, 1, "expense", null);
  assert.deepEqual(states(), [["Home loan", "passed", 0], ["Cabin loan", "passed", 0]], "last month's, another amount and an uncategorized one do not count");
  add("2026-11-05", -185000);
  assert.deepEqual(states(), [["Home loan", "paid", 185000], ["Cabin loan", "passed", 0]]);
  add("2026-11-05", 185000, 11, "transfer", null);
  assert.deepEqual(states().map(([name, , paid]) => [name, paid]), [["Home loan", 0], ["Cabin loan", 185000]], "a payment that arrived on one loan cannot pay the other");
});
