import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { initialize } from "../db/migrations.ts";
import { fundingAccounts, insertGoal } from "../goals/goals.ts";
import { addTransaction, updateTransaction } from "../transactions/mutations.ts";
import { AccountError, createAccount, deleteAccount, deleteValue, moveAccount, secureLoan, setClosed, setValue, updateAccount } from "./mutations.ts";
import { accounts, findAccount, knownNetWorth, valueHistory } from "./queries.ts";

const TODAY = "2026-11-15";

function open(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  return db;
}

const add = (db, kind, valueCents = 1000, extra = {}) => createAccount(db, 1, { name: kind, kind, valueCents, ...extra }, TODAY);
const balance = (db, id) => findAccount(db, 1, id).balance_cents;
const history = (db, id) => valueHistory(db, 1, id).map((entry) => [entry.date, entry.balance_cents]);
const details = (account, change = {}) => ({
  name: account.name, subtype: account.subtype, institution: null, notes: null, hidden: false, excludeFromNetWorth: false,
  excludeTransactions: false, creditLimitCents: null, aprBps: null, minimumPaymentCents: null, plannedPaymentCents: null, dueDay: null,
  statementBalanceCents: null, statementDate: null, securedById: null, ...change,
});

test("a manual account takes a value for any past date and shows the newest", (t) => {
  const db = open(t);
  const home = add(db, "property", 500, { subtype: "primary_home", earlier: { date: "2020-01-31", valueCents: 300 } });
  assert.equal(findAccount(db, 1, home).class, "asset");
  setValue(db, 1, home, { date: "2025-06-01", valueCents: 400 }, TODAY);
  assert.equal(balance(db, home), 500);
  assert.deepEqual(history(db, home), [[TODAY, 500], ["2025-06-01", 400], ["2020-01-31", 300]]);
  setValue(db, 1, home, { date: "2025-07-01", valueCents: 450, replaces: "2025-06-01" }, TODAY);
  deleteValue(db, 1, home, TODAY);
  assert.equal(balance(db, home), 450);
  assert.equal(findAccount(db, 1, home).balance_as_of, "2025-07-01");
  deleteValue(db, 1, home, "2025-07-01");
  assert.throws(() => deleteValue(db, 1, home, "2020-01-31"), /at least one value/);
  assert.throws(() => setValue(db, 1, home, { date: "2026-11-16", valueCents: 1 }, TODAY), AccountError);
  assert.throws(() => setValue(db, 1, home, { date: TODAY, valueCents: null }, TODAY), /valid amount/);
});

test("an older value never replaces a balance that had no record yet", (t) => {
  const db = open(t);
  db.exec("INSERT INTO accounts (id, user_id, name, kind, class, balance_cents) VALUES (9, 1, 'Old', 'bank', 'asset', 700)");
  setValue(db, 1, 9, { date: "2026-01-01", valueCents: 100 }, TODAY);
  assert.equal(balance(db, 9), 700);
});

test("loans link only to a home or vehicle, and a connected account refuses typed values", (t) => {
  const db = open(t);
  const home = add(db, "property"), cash = add(db, "bank"), loan = add(db, "loan", 400, { securedById: home });
  assert.equal(findAccount(db, 1, loan).secured_by_account_id, home);
  assert.throws(() => secureLoan(db, 1, loan, cash), AccountError);
  assert.throws(() => secureLoan(db, 1, cash, home), AccountError);
  secureLoan(db, 1, loan, null);
  assert.equal(findAccount(db, 1, loan).secured_by_account_id, null);
  db.exec(`INSERT INTO connections (id, user_id, provider, label) VALUES (1, 1, 'demo', 'D');
    UPDATE accounts SET connection_id = 1 WHERE id = ${cash}`);
  assert.throws(() => setValue(db, 1, cash, { date: TODAY, valueCents: 1 }, TODAY), /from its bank/);
  assert.throws(() => deleteAccount(db, 1, cash, 0), /Remove the connection/);
});

test("closing and leaving out take an account out of net worth, and goals stay with bank accounts", (t) => {
  const db = open(t);
  const home = add(db, "property", 1000), cash = add(db, "bank", 300), card = add(db, "credit_card", 100);
  assert.equal(knownNetWorth(accounts(db, 1)), 1200);
  assert.deepEqual(fundingAccounts(db, 1).map((item) => item.id), [cash]);
  updateAccount(db, 1, home, details(findAccount(db, 1, home), { excludeFromNetWorth: true }));
  setClosed(db, 1, card, true, TODAY);
  assert.equal(knownNetWorth(accounts(db, 1)), 300);
  setClosed(db, 1, card, false, TODAY);
  assert.equal(knownNetWorth(accounts(db, 1)), 200);
});

test("hiding an account's transactions flags them in the ledger without changing the rows", (t) => {
  const db = open(t);
  const cash = add(db, "bank");
  const row = addTransaction(db, 1, { accountId: cash, date: TODAY, merchant: "Shop", amountCents: -100, categoryId: null, memo: null, tagIds: [], adjust: true }, TODAY);
  assert.deepEqual(history(db, cash), [[TODAY, 900]]);
  updateAccount(db, 1, cash, details(findAccount(db, 1, cash), { excludeTransactions: true }));
  assert.equal(db.prepare("SELECT hidden FROM ledger WHERE id = ?").get(row).hidden, 1);
  assert.equal(db.prepare("SELECT hidden FROM transactions WHERE id = ?").get(row).hidden, 0);
  updateTransaction(db, 1, row, { memo: "kept" }, TODAY);
});

test("deleting an account needs its transaction count and takes its records, unlinking goals and loans", (t) => {
  const db = open(t);
  const cash = add(db, "bank", 5000), home = add(db, "property"), loan = add(db, "loan", 10, { securedById: home });
  addTransaction(db, 1, { accountId: cash, date: TODAY, merchant: "Shop", amountCents: -100, categoryId: null, memo: null, tagIds: [], adjust: false }, TODAY);
  insertGoal(db, 1, { name: "Trip", target_cents: 100, account_id: cash });
  assert.throws(() => deleteAccount(db, 1, cash, 0), /Type 1/);
  deleteAccount(db, 1, cash, 1);
  deleteAccount(db, 1, home, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM transactions").get().n, 0);
  assert.equal(db.prepare("SELECT account_id FROM goals").get().account_id, null);
  assert.equal(findAccount(db, 1, loan).secured_by_account_id, null);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

test("accounts move among their own kind", (t) => {
  const db = open(t);
  const a = add(db, "bank"), b = add(db, "loan"), c = add(db, "bank");
  moveAccount(db, 1, c, "up");
  assert.deepEqual(accounts(db, 1).map((item) => item.id), [c, a, b]);
  moveAccount(db, 1, c, "up");
  assert.deepEqual(accounts(db, 1).map((item) => item.id), [c, a, b]);
});

test("a name of the user's own sits over the bank's and clears back to it", (t) => {
  const db = open(t);
  db.exec(`INSERT INTO connections (id, user_id, provider, label) VALUES (1, 1, 'demo', 'D');
    INSERT INTO accounts (id, user_id, name, kind, class, connection_id, external_id, provider_subtype, provider_credit_limit_cents)
    VALUES (1, 1, 'CARD 01', 'credit_card', 'liability', 1, 'x', 'credit_card', 5000)`);
  updateAccount(db, 1, 1, details(findAccount(db, 1, 1), { name: "Groceries card", creditLimitCents: 5000 }));
  const row = () => ({ ...db.prepare("SELECT name, display_name, subtype, credit_limit_cents FROM accounts").get() });
  assert.deepEqual(row(), { name: "CARD 01", display_name: "Groceries card", subtype: null, credit_limit_cents: null });
  updateAccount(db, 1, 1, details(findAccount(db, 1, 1), { name: "" }));
  assert.equal(findAccount(db, 1, 1).name, "CARD 01");
});
