import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { budgetTotals, categories, monthSpending, uncategorizedSpending } from "../budget/queries.ts";
import { removeCategory } from "../budget/mutations.ts";
import { categoryList, createCategory, editCategory, moveCategory } from "../categories/categories.ts";
import { addDefaultCategories, defaultCategories, missingDefaults } from "../categories/defaults.ts";
import { createConnection, setConnectionEnabled } from "../connections/mutations.ts";
import { initialize } from "../db/migrations.ts";
import { plaid } from "../imports/plaid.ts";
import { syncConnection } from "../imports/sync.ts";
import { editMerchant, mergeMerchants, merchantList } from "../merchants/merchants.ts";
import { saveReview } from "../transactions/mutations.ts";
import { transactions } from "../transactions/queries.ts";
import { createUser } from "../users/users.ts";
import { backfillClassification } from "./backfill.ts";
import { classify } from "./classify.ts";

const key = randomBytes(32);
const MONTH = "2026-11";
const rows = (db, sql, ...args) => db.prepare(sql).all(...args).map((row) => ({ ...row }));
const id = (db, systemKey, user = 1) => Number(db.prepare("SELECT id FROM categories WHERE user_id = ? AND system_key = ?").get(user, systemKey).id);

function open(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  return db;
}

function engine(t) {
  const db = open(t);
  let entries = [];
  const adapter = {
    key: "demo", settings: [],
    async fetchAccounts() {
      return [{ externalId: "a1", name: "Checking", kind: "bank", currency: "USD", balanceCents: 100, transactions: entries }];
    },
  };
  const connection = createConnection(db, 1, key, { provider: "demo", label: "Fixture", credential: "c" });
  setConnectionEnabled(db, 1, connection, true);
  let at = 0;
  const sync = (...next) => {
    entries = next;
    return syncConnection(db, key, connection, adapter, { now: new Date(Date.UTC(2026, 10, 10, at++)) });
  };
  const state = () => rows(db, `SELECT l.merchant, l.category_name AS category, l.category_source AS source, l.type, l.reviewed
    FROM ledger l ORDER BY l.id`);
  return { db, sync, state };
}

const entry = (externalId, extra = {}) => ({
  externalId, date: "2026-11-08", description: "SQ *CORNER PANTRY #12", amountCents: -2500, kind: "expense", pending: false,
  categoryKey: "groceries", category: "x", ...extra,
});

test("precedence is rule, then merchant default, then provider", () => {
  assert.deepEqual(classify({ rule: 1, merchant: 2, provider: 3 }), { categoryId: 1, source: "rule" });
  assert.deepEqual(classify({ merchant: 2, provider: 3 }), { categoryId: 2, source: "merchant" });
  assert.deepEqual(classify({ provider: 3 }), { categoryId: 3, source: "provider" });
  assert.equal(classify({}), null);
});

test("a new user gets the default tree, and a child always has its group's type", (t) => {
  const db = open(t);
  const user = createUser(db, { username: "fresh", password: "correct horse battery" });
  const list = categoryList(db, user);
  assert.equal(list.length, defaultCategories.length);
  assert.deepEqual(missingDefaults(db, user), []);
  assert.throws(() => db.prepare("INSERT INTO categories (user_id, name, type, parent_id) VALUES (?, 'Odd', 'income', ?)")
    .run(user, id(db, "food", user)), /type differs/);
  assert.throws(() => db.prepare("UPDATE categories SET type = 'income' WHERE id = ?").run(id(db, "food", user)), /type differs/);
  assert.throws(() => createCategory(db, user, "income", { name: "Odd", icon: "tag", color: "#112233", parentId: id(db, "food", user) }), /same type/);
});

test("adding defaults keeps a user's own categories and adds only missing names", (t) => {
  const db = open(t);
  db.exec("INSERT INTO categories (id, user_id, name, color) VALUES (500, 1, 'Groceries', '#112233'), (501, 1, 'food', '#112233')");
  assert.equal(addDefaultCategories(db, 1), defaultCategories.length - 2);
  assert.equal(addDefaultCategories(db, 1), 0);
  assert.deepEqual(rows(db, "SELECT name, color, system_key FROM categories WHERE id IN (500, 501) ORDER BY id"), [
    { name: "Groceries", color: "#112233", system_key: null }, { name: "food", color: "#112233", system_key: null },
  ]);
  // The restaurants default goes under the user's own group of that name.
  assert.equal(db.prepare("SELECT parent_id FROM categories WHERE system_key = 'restaurants'").get().parent_id, 501);
});

test("sync classifies, names the merchant and leaves a refund in its expense category", async (t) => {
  const { db, sync, state } = engine(t);
  await sync(entry("1"), entry("2", { amountCents: 700, description: "Corner Pantry" }));
  assert.deepEqual(state(), [
    { merchant: "Corner Pantry", category: "Groceries", source: "provider", type: "expense", reviewed: 1 },
    { merchant: "Corner Pantry", category: "Groceries", source: "provider", type: "expense", reviewed: 1 },
  ]);
  assert.equal(merchantList(db, 1).length, 1);
  assert.equal(db.prepare("SELECT original_description FROM transactions WHERE external_id = '1'").get().original_description, "SQ *CORNER PANTRY #12");
  assert.equal(monthSpending(db, 1, MONTH), 1800);
});

test("a provider change moves provider rows but never a user's choice, through pending to posted", async (t) => {
  const { db, sync, state } = engine(t);
  await sync(entry("p1", { pending: true }), entry("2"));
  saveReview(db, 1, 1, { categoryId: id(db, "gifts") });
  await sync(entry("x1", { replaces: "p1", categoryKey: "coffee", category: "y" }), entry("2", { categoryKey: "coffee", category: "y" }));
  assert.deepEqual(state().map((row) => [row.category, row.source]), [["Gifts", "user"], ["Coffee shops", "provider"]]);
  // A user clearing a category is a choice too.
  saveReview(db, 1, 2, { categoryId: null });
  await sync(entry("x1", { categoryKey: "fuel", category: "z" }), entry("2", { categoryKey: "fuel", category: "z" }));
  assert.deepEqual(state().map((row) => [row.category, row.source]), [["Gifts", "user"], [null, "user"]]);
});

test("a low confidence change puts a reviewed row back in the queue", async (t) => {
  const { db, sync, state } = engine(t);
  await sync(entry("1"));
  db.exec("UPDATE transactions SET reviewed = 1");
  await sync(entry("1", { categoryKey: "coffee", category: "y", lowConfidence: true, confidence: "low" }));
  assert.deepEqual([state()[0].category, state()[0].reviewed], ["Coffee shops", 0]);
});

test("a disabled category still shows on old rows and is not assigned or accepted", async (t) => {
  const { db, sync, state } = engine(t);
  await sync(entry("1"));
  const groceries = id(db, "groceries");
  const record = categoryList(db, 1).find((item) => item.id === groceries);
  editCategory(db, 1, groceries, { name: record.name, icon: record.icon, color: record.color, parentId: record.parent_id, disabled: true, excludeFromBudget: false });
  await sync(entry("1"), entry("2"));
  assert.deepEqual(state().map((row) => row.category), ["Groceries", null]);
  assert.equal(saveReview(db, 1, 2, { categoryId: groceries }), false);
  assert.equal(saveReview(db, 1, 1, { categoryId: groceries }), true);
  assert.ok(categories(db, 1, MONTH).some((item) => item.id === groceries));
  assert.ok(!categories(db, 1, "2026-09").some((item) => item.id === groceries));
});

test("disabling a group takes its children along", (t) => {
  const db = open(t);
  addDefaultCategories(db, 1);
  const food = categoryList(db, 1).find((item) => item.system_key === "food");
  const save = (disabled) => editCategory(db, 1, food.id, { name: food.name, icon: food.icon, color: food.color, parentId: null, disabled, excludeFromBudget: false });
  save(true);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM categories WHERE disabled = 1").get().n, 4);
  save(false);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM categories WHERE disabled = 1").get().n, 0);
});

test("categories move among siblings, and default ones cannot be deleted", (t) => {
  const db = open(t);
  addDefaultCategories(db, 1);
  const under = () => categoryList(db, 1).filter((item) => item.parent_id === id(db, "food")).map((item) => item.name);
  assert.equal(moveCategory(db, 1, id(db, "coffee"), "up"), true);
  assert.deepEqual(under(), ["Groceries", "Coffee shops", "Restaurants and bars"]);
  assert.equal(moveCategory(db, 1, id(db, "groceries"), "up"), false);
  assert.equal(removeCategory(db, 1, id(db, "coffee"), id(db, "groceries")), "protected");
  createCategory(db, 1, "expense", { name: "Snacks", icon: "nope", color: "#112233", parentId: id(db, "food") });
  const snacks = categoryList(db, 1).find((item) => item.name === "Snacks");
  assert.equal(snacks.icon, "tag");
  db.prepare("INSERT INTO merchants (user_id, name, default_category_id) VALUES (1, 'Kiosk', ?)").run(snacks.id);
  assert.equal(removeCategory(db, 1, snacks.id, 0), "replacement-required");
  assert.equal(removeCategory(db, 1, snacks.id, id(db, "paychecks")), "replacement-required");
  assert.equal(removeCategory(db, 1, snacks.id, id(db, "groceries")), "deleted");
  assert.equal(db.prepare("SELECT default_category_id FROM merchants").get().default_category_id, id(db, "groceries"));
});

test("a merchant default outranks the provider and applies to existing rows only on request", async (t) => {
  const { db, sync, state } = engine(t);
  await sync(entry("1"), entry("2"));
  saveReview(db, 1, 1, { categoryId: id(db, "gifts") });
  const [merchant] = merchantList(db, 1);
  const save = (categoryId, applyToExisting) => editMerchant(db, 1, merchant.id, { name: "The Pantry", categoryId, applyToExisting });
  save(id(db, "pets"), false);
  assert.deepEqual(state().map((row) => row.category), ["Gifts", "Groceries"]);
  await sync(entry("1"), entry("2"), entry("3"));
  assert.deepEqual(state().map((row) => [row.category, row.source]), [["Gifts", "user"], ["Groceries", "provider"], ["Pets", "merchant"]]);
  save(id(db, "pets"), true);
  assert.deepEqual(state().map((row) => row.category), ["Gifts", "Pets", "Pets"]);
  save(null, true);
  // The demo adapter cannot read this fixture's stored word, so there is no provider category to return to.
  assert.deepEqual(state().map((row) => [row.category, row.source]), [["Gifts", "user"], [null, null], [null, null]]);
});

test("a merged merchant stays merged when it syncs again", async (t) => {
  const { db, sync, state } = engine(t);
  await sync(entry("1"), entry("2", { description: "Harvest Basket", merchantId: "hb" }));
  const byName = () => Object.fromEntries(merchantList(db, 1).map((item) => [item.name, item.id]));
  const { "Corner Pantry": pantry, "Harvest Basket": basket } = byName();
  assert.throws(() => editMerchant(db, 1, pantry, { name: "harvest basket", categoryId: null, applyToExisting: false }), /Merge them/);
  assert.throws(() => mergeMerchants(db, 1, pantry, pantry), /different/);
  mergeMerchants(db, 1, pantry, basket);
  await sync(entry("1"), entry("2", { description: "Harvest Basket", merchantId: "hb" }), entry("3"), entry("4", { description: "HARVEST BASKET 0001" }));
  assert.deepEqual(Object.keys(byName()), ["Harvest Basket"]);
  assert.ok(state().every((row) => row.merchant === "Harvest Basket"));
});

test("rows synced before classification are filled from the stored category, once", (t) => {
  const db = open(t);
  const connection = createConnection(db, 1, key, { provider: "plaid", label: "Old", credential: "c" });
  db.exec(`INSERT INTO accounts (id, user_id, name, kind, class, connection_id, external_id) VALUES (1, 1, 'Checking', 'bank', 'asset', ${connection}, 'a');
    INSERT INTO transactions (date, merchant, original_description, account_id, amount_cents, kind, provider_category) VALUES
      ('2026-11-02', 'ACH HEARTHSTONE HOME LOAN 8842', 'ACH HEARTHSTONE HOME LOAN 8842', 1, -120000, 'transfer', 'LOAN_PAYMENTS_MORTGAGE_PAYMENT'),
      ('2026-11-03', 'Card payment', 'Card payment', 1, -5000, 'transfer', 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT'),
      ('2026-11-04', 'Unknown', 'Unknown', 1, -100, 'expense', NULL)`);
  assert.ok(backfillClassification(db) > 0);
  const state = () => rows(db, "SELECT merchant, category_name AS category, type FROM ledger ORDER BY id");
  assert.deepEqual(state(), [
    { merchant: "Hearthstone Home Loan", category: "Mortgage", type: "expense" },
    { merchant: "Card payment", category: "Credit card payment", type: "transfer" },
    { merchant: "Unknown", category: null, type: "expense" },
  ]);
  const before = rows(db, "SELECT * FROM transactions ORDER BY id");
  assert.equal(backfillClassification(db), 0);
  assert.deepEqual(rows(db, "SELECT * FROM transactions ORDER BY id"), before);
  assert.equal(typeof plaid.classifyStored, "function");
});

test("the budget, overview and transaction list agree with totals worked out from raw rows", async (t) => {
  const { db, sync } = engine(t);
  await sync(
    entry("1"), entry("2", { amountCents: 400 }), entry("3", { categoryKey: "coffee", amountCents: -900 }),
    entry("4", { categoryKey: undefined, amountCents: -1100 }), entry("5", { categoryKey: "paychecks", kind: "income", amountCents: 9000 }),
    entry("6", { categoryKey: "transfer", kind: "transfer", amountCents: -3000 }), entry("7", { pending: true }), entry("8", { amountCents: -50 }),
    entry("9", { categoryKey: "fuel", amountCents: -600 }),
  );
  db.exec("UPDATE transactions SET hidden = 1 WHERE external_id = '8'");
  db.exec("UPDATE users SET count_pending = 0");
  const fuel = categoryList(db, 1).find((item) => item.system_key === "fuel");
  editCategory(db, 1, fuel.id, { name: fuel.name, icon: fuel.icon, color: fuel.color, parentId: fuel.parent_id, disabled: false, excludeFromBudget: true });

  const raw = rows(db, `SELECT t.amount_cents, t.pending, t.hidden, COALESCE(c.type, t.kind) AS type, c.system_key, c.exclude_from_budget AS excluded
    FROM transactions t LEFT JOIN categories c ON c.id = t.category_id WHERE t.removed_at IS NULL`);
  const sum = (test) => raw.filter((row) => !row.pending && !row.hidden && row.type === "expense" && test(row)).reduce((total, row) => total - row.amount_cents, 0);
  const all = sum(() => true), budgeted = sum((row) => !row.excluded), loose = sum((row) => !row.system_key);
  assert.deepEqual([all, budgeted, loose], [4700, 4100, 1100]);

  assert.equal(monthSpending(db, 1, MONTH), all);
  assert.equal(uncategorizedSpending(db, 1, MONTH), loose);
  assert.equal(budgetTotals(categories(db, 1, MONTH), loose).spent, budgeted);
  const listed = transactions(db, 1, MONTH).filter((row) => row.kind === "expense" && !row.pending && !row.hidden);
  assert.equal(listed.reduce((total, row) => total - row.amount_cents, 0), all);
});

test("a split parent with live children leaves the ledger", (t) => {
  const db = open(t);
  db.exec(`INSERT INTO accounts (id, user_id, name, kind, class) VALUES (1, 1, 'Checking', 'bank', 'asset');
    INSERT INTO transactions (id, date, merchant, account_id, amount_cents, kind) VALUES (1, '2026-11-02', 'Whole', 1, -500, 'expense');
    INSERT INTO transactions (id, date, merchant, account_id, amount_cents, kind, split_parent_id) VALUES (2, '2026-11-02', 'Part', 1, -500, 'expense', 1)`);
  const listed = () => rows(db, "SELECT id FROM ledger ORDER BY id").map((row) => row.id);
  assert.deepEqual(listed(), [2]);
  db.exec("UPDATE transactions SET removed_at = '2026-11-03' WHERE id = 2");
  assert.deepEqual(listed(), [1]);
});
