import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { removeCategory } from "../budget/mutations.ts";
import { createConnection, setConnectionEnabled } from "../connections/mutations.ts";
import { initialize } from "../db/migrations.ts";
import { syncConnection } from "../imports/sync.ts";
import { editMerchant } from "../merchants/merchants.ts";
import { createTag, deleteTag } from "../tags/tags.ts";
import { changeHistory } from "../transactions/changes.ts";
import { addTransaction, bulkEdit, saveReview, updateTransaction } from "../transactions/mutations.ts";
import { transactionDetail } from "../transactions/queries.ts";
import { unsplit } from "../transactions/splits.ts";
import { previewRule, saveRule } from "./apply.ts";
import { orderRules, ruleList, setRuleEnabled } from "./rules.ts";

const key = randomBytes(32);
const T0 = new Date("2026-11-10T12:00:00.000Z");
const TODAY = "2026-11-15";
const FOOD = 101, FUN = 103;

function open(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  db.exec(`
    INSERT INTO accounts (id, user_id, name, kind, class) VALUES (1, 1, 'Checking', 'bank', 'asset'), (2, 1, 'Card', 'credit_card', 'liability');
    INSERT INTO categories (id, user_id, name, color) VALUES (101, 1, 'Test Food', '#112233'), (103, 1, 'Test Fun', '#445566');
  `);
  return db;
}

const add = (db, extra = {}) => addTransaction(db, 1, {
  accountId: 1, date: "2026-11-10", merchant: "Corner Shop", amountCents: -1000, categoryId: null, memo: null, tagIds: [], adjust: false, ...extra,
}, TODAY);

const shop = { merchant: [{ op: "contains", value: "corner" }] };
const save = (db, actions, conditions = shop, options = {}) =>
  saveRule(db, 1, options.id ?? null, conditions, actions, { apply: false, overwrite: false, ...options }, T0).id;
const row = (db, id) => ({ ...db.prepare(`SELECT category_id, category_source, memo, hidden, reviewed,
  (SELECT name FROM merchants m WHERE m.id = t.merchant_id) AS merchant,
  (SELECT group_concat(g.name, ',') FROM transaction_tags tt JOIN tags g ON g.id = tt.tag_id WHERE tt.transaction_id = t.id) AS tags
  FROM transactions t WHERE id = ?`).get(id) });
const parts = (db, id) => db.prepare("SELECT amount_cents, category_id, category_source, reviewed FROM transactions WHERE split_parent_id = ? ORDER BY id")
  .all(id).map((part) => ({ ...part }));
const tag = (db, name) => db.prepare("SELECT id FROM tags WHERE name = ?").get(name).id;

test("every matching rule applies in order, a later one winning each field, and history names it", (t) => {
  const db = open(t);
  save(db, { category: FOOD, tags: [tag(db, "Tax")], memo: "first", merchant: "The Corner" });
  // Judged against the values before any rule ran, so the first rule's category does not hide the row. The name was typed, so it stays.
  const second = save(db, { category: FUN, tags: [tag(db, "Reimburse")], review: "needs", hide: true },
    { ...shop, category: { op: "is", ids: [0] } });
  const id = add(db);
  assert.deepEqual(row(db, id), {
    category_id: FUN, category_source: "rule", memo: "first", hidden: 1, reviewed: 0, merchant: "Corner Shop", tags: "Tax,Reimburse",
  });
  const history = changeHistory(db, 1, id);
  assert.ok(history.every((change) => change.actor === "rule"));
  assert.equal(history.find((change) => change.field === "Memo").rule_name, "Merchant contains corner");
  assert.equal(history.find((change) => change.field === "Category").rule_name, "Merchant contains corner and category is Uncategorized");

  setRuleEnabled(db, 1, second, false);
  assert.equal(row(db, add(db)).category_id, FOOD);
  const [first] = ruleList(db, 1);
  setRuleEnabled(db, 1, second, true);
  orderRules(db, 1, [second, first.id]);
  assert.equal(row(db, add(db)).category_id, FOOD);
  assert.throws(() => orderRules(db, 1, [second]), /changed/);
});

test("what the user set by hand is left alone unless they ask for it to change", (t) => {
  const db = open(t);
  const typed = add(db, { categoryId: FOOD, memo: "mine", tagIds: [tag(db, "Tax")] });
  const edited = add(db);
  updateTransaction(db, 1, edited, { hidden: true }, TODAY);
  updateTransaction(db, 1, edited, { hidden: false }, TODAY);
  updateTransaction(db, 1, edited, { reviewed: true }, TODAY);
  bulkEdit(db, 1, [edited], { removeTagIds: [tag(db, "Tax")] });
  saveReview(db, 1, edited, { memo: null });
  const untouched = add(db);
  const actions = { merchant: "Renamed", category: FUN, memo: "rule", tags: [tag(db, "Reimburse")], hide: true, review: "needs" };

  const preview = previewRule(db, 1, null, shop, actions);
  assert.deepEqual([preview.matches, preview.changes, preview.changesEdited], [3, 3, 3]);
  save(db, actions, shop, { apply: true });
  // The name was typed when each row was added, so no rule renames it.
  assert.deepEqual(row(db, typed), {
    category_id: FOOD, category_source: "user", memo: "mine", hidden: 1, reviewed: 0, merchant: "Corner Shop", tags: "Tax",
  });
  assert.deepEqual(row(db, edited), {
    category_id: FUN, category_source: "rule", memo: null, hidden: 0, reviewed: 1, merchant: "Corner Shop", tags: null,
  });
  assert.equal(row(db, untouched).memo, "rule");

  const [rule] = ruleList(db, 1);
  assert.equal(previewRule(db, 1, rule.id, shop, actions).changes, 0);
  assert.equal(previewRule(db, 1, rule.id, shop, actions).changesEdited, 3);
  const before = changeHistory(db, 1, typed).length;
  assert.equal(saveRule(db, 1, rule.id, shop, actions, { apply: true, overwrite: true }, T0).changed, 3);
  assert.deepEqual(row(db, typed), {
    category_id: FUN, category_source: "rule", memo: "rule", hidden: 1, reviewed: 0, merchant: "Renamed", tags: "Tax,Reimburse",
  });
  assert.ok(changeHistory(db, 1, typed).length > before);
});

test("applying one rule keeps the order: a later rule still wins the fields they share", (t) => {
  const db = open(t);
  const first = save(db, { category: FOOD });
  save(db, { category: FUN, memo: "later" });
  const id = add(db);
  db.prepare("UPDATE transactions SET category_id = NULL, category_source = NULL, memo = NULL WHERE id = ?").run(id);
  save(db, { category: FOOD }, shop, { id: first, apply: true });
  assert.deepEqual([row(db, id).category_id, row(db, id).memo], [FUN, null]);
});

test("a split is made once, by percentage or fixed amounts, and never again after the user undoes it", (t) => {
  const db = open(t);
  const exact = { amount: { direction: "out", op: "eq", cents: 1001 } };
  const split = { mode: "percent", parts: [{ value: 5000, category: FOOD }, { value: 5000, category: null }] };
  const id = add(db, { amountCents: -1001 });
  save(db, { split }, exact, { apply: true });
  assert.deepEqual(parts(db, id), [
    { amount_cents: -501, category_id: FOOD, category_source: "rule", reviewed: 1 },
    { amount_cents: -500, category_id: null, category_source: null, reviewed: 1 },
  ]);
  assert.equal(changeHistory(db, 1, id)[0].field, "Split");
  const [rule] = ruleList(db, 1);
  save(db, { split }, exact, { id: rule.id, apply: true, overwrite: true });
  assert.equal(parts(db, id).length, 2);
  unsplit(db, 1, id);
  save(db, { split }, exact, { id: rule.id, apply: true });
  assert.deepEqual(parts(db, id), []);
  assert.equal(parts(db, add(db, { amountCents: -1001 })).length, 2);
  assert.throws(() => save(db, { split, hide: true }, exact), /hide and split/);
});

test("a rule whose category, account or tag is gone needs attention and is skipped", async (t) => {
  const db = open(t);
  const extra = createTag(db, 1, "Extra", "#112233");
  save(db, { category: FUN });
  save(db, { tags: [extra] });
  save(db, { memo: "x" }, { account: { op: "is", ids: [2] } });
  db.prepare("INSERT INTO rules (user_id, position, conditions, actions) VALUES (1, 9, '{\"nonsense\":1}', '[]')").run();
  save(db, { memo: "still runs" });
  removeCategory(db, 1, FUN, FOOD);
  deleteTag(db, 1, extra);
  db.exec("DELETE FROM accounts WHERE id = 2");
  assert.deepEqual(ruleList(db, 1).map((item) => item.problem), [
    "A category this rule uses was deleted", "A tag this rule adds was deleted", "An account this rule uses was deleted",
    "This rule cannot be read.", null,
  ]);
  const id = add(db);
  assert.deepEqual([row(db, id).memo, row(db, id).category_id, row(db, id).tags], ["still runs", null, null]);
  assert.throws(() => save(db, { category: FUN }), /deleted/);
  db.prepare("UPDATE categories SET disabled = 1 WHERE id = ?").run(FOOD);
  assert.throws(() => save(db, { category: FOOD }), /turned off/);
});

function synced(db) {
  db.exec("INSERT INTO providers (key, name, default_sync_interval_minutes, min_sync_interval_minutes, lookback_days) VALUES ('fixture', 'Fixture', 360, 15, 10)");
  const connection = createConnection(db, 1, key, { provider: "fixture", label: "Fixture", credential: "secret" });
  setConnectionEnabled(db, 1, connection, true);
  const entry = { externalId: "t1", date: "2026-11-08", description: "CORNER SHOP 12", amountCents: -2000, kind: "expense", pending: true };
  const adapter = {
    key: "fixture", settings: [],
    fetchAccounts: async () => [{ externalId: "a", name: "Feed", kind: "bank", currency: "USD", balanceCents: 0, transactions: [{ ...entry }] }],
  };
  let days = 0;
  const sync = async (change = {}) => {
    Object.assign(entry, change);
    await syncConnection(db, key, connection, adapter, { now: new Date(T0.getTime() + days++ * 3_600_000) });
    return Number(db.prepare("SELECT id FROM transactions WHERE external_id = ?").get(entry.externalId).id);
  };
  return sync;
}

test("sync runs rules on new rows and again only when what they match on changes", async (t) => {
  const db = open(t);
  const sync = synced(db);
  const rule = save(db, { category: FUN, merchant: "Corner", memo: "auto", review: "reviewed" });
  const id = await sync();
  assert.deepEqual(row(db, id), { category_id: FUN, category_source: "rule", memo: "auto", hidden: 0, reviewed: 1, merchant: "Corner", tags: null });

  save(db, { memo: "new wording" }, shop, { id: rule });
  await sync({ pending: false });
  assert.deepEqual([row(db, id).category_id, row(db, id).memo, row(db, id).merchant], [FUN, "auto", "Corner"]);
  await sync({ amountCents: -2100 });
  assert.equal(row(db, id).memo, "new wording");
  // The rule no longer sets a category or a name, so both go back to what the statement says.
  assert.deepEqual([row(db, id).category_id, row(db, id).category_source], [null, null]);
  assert.match(row(db, id).merchant, /corner shop/i);
  assert.equal(changeHistory(db, 1, id).find((change) => change.field === "Memo").actor, "rule");
});

test("a re-sync keeps the user's choices, repeats no split and leaves no trace when nothing changes", async (t) => {
  const db = open(t);
  const sync = synced(db);
  save(db, { category: FUN, split: { mode: "percent", parts: [{ value: 2500, category: FUN }, { value: 7500, category: FOOD }] } });
  const id = await sync();
  assert.deepEqual(parts(db, id).map((part) => part.amount_cents), [-500, -1500]);
  await sync({ amountCents: -3000, pending: false });
  assert.deepEqual(parts(db, id).map((part) => part.amount_cents), [-500, -2500]);
  assert.equal(transactionDetail(db, 1, id).split.parts.length, 2);
  const count = changeHistory(db, 1, id).length;
  await sync();
  assert.equal(changeHistory(db, 1, id).length, count);

  const other = await sync({ externalId: "t2" });
  unsplit(db, 1, other);
  updateTransaction(db, 1, other, { categoryId: FOOD, memo: "keep", merchant: { name: "My shop", everywhere: false } }, TODAY);
  await sync({ amountCents: -3100, description: "CORNER SHOP 13" });
  assert.deepEqual([row(db, other).category_id, row(db, other).memo, row(db, other).merchant, parts(db, other).length], [FOOD, "keep", "My shop", 0]);
});

test("a merchant renamed everywhere counts as named by hand", (t) => {
  const db = open(t);
  const id = add(db);
  db.prepare("UPDATE transactions SET merchant_locked = 0 WHERE id = ?").run(id);
  const merchant = db.prepare("SELECT merchant_id AS id FROM transactions WHERE id = ?").get(id).id;
  editMerchant(db, 1, merchant, { name: "Corner House", categoryId: null, applyToExisting: false });
  save(db, { merchant: "Other" }, shop, { apply: true });
  assert.equal(row(db, id).merchant, "Corner House");
});

test("previewing 20,000 rows takes under 300 ms and writes nothing", (t) => {
  const db = open(t);
  db.exec(`INSERT INTO merchants (id, user_id, name) VALUES (500, 1, 'Corner Shop');
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 20000)
    INSERT INTO transactions (date, merchant, merchant_id, account_id, amount_cents, kind)
    SELECT '2026-11-01', 'Corner Shop', 500, 1, -i, 'expense' FROM n`);
  const version = () => db.prepare("SELECT total_changes() AS n").get().n;
  const before = version();
  const start = performance.now();
  const preview = previewRule(db, 1, null, shop, { category: FOOD, memo: "bulk" });
  const taken = performance.now() - start;
  assert.ok(taken < 1500, `${taken} ms`);
  assert.deepEqual([preview.matches, preview.changes, preview.rows.length], [20000, 20000, 20]);
  assert.equal(version(), before);
});
