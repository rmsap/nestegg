import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { categoryHierarchy } from "../../lib/categories.ts";
import { initialize, migrations } from "../db/migrations.ts";
import { CategoryHierarchyError, insertCategory, removeCategory, updateCategories, updateCategory } from "./mutations.ts";
import { budgetTotals, categories } from "./queries.ts";

const month = "2026-11";

test("an existing database upgrades with optional parents and keeps its budgets", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("PRAGMA foreign_keys = OFF");
  for (const migration of migrations.filter(({ version }) => version <= 12)) db.exec(migration.sql);
  db.exec("PRAGMA user_version = 12");
  db.exec(`
    INSERT INTO categories (id, user_id, name, color) VALUES (1, 1, 'Groceries', '#123456');
    INSERT INTO budget_months (user_id, month) VALUES (1, '2026-11');
    INSERT INTO budget_limits (user_id, month, category_id, limit_cents) VALUES (1, '2026-11', 1, 50000);
  `);
  initialize(db);
  const [groceries] = categories(db, 1, month);
  assert.equal(groceries.parent_id, null);
  assert.equal(groceries.limit_cents, 50000);
});

test("hierarchy moves are atomic, reject cycles and foreign parents, and preserve direct budget totals", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  db.exec("INSERT INTO users (id, username) VALUES (2, 'other')");
  insertCategory(db, 1, "Necessary", month, null, "#123456");
  const parent = categories(db, 1, month)[0].id;
  insertCategory(db, 1, "Groceries", month, 50000, "#123456", parent);
  insertCategory(db, 1, "Dining", month, 10000, "#654321");
  insertCategory(db, 2, "Private", month, 0, "#123456");
  const foreign = categories(db, 2, month)[0].id;
  const [necessary, groceries, dining] = categories(db, 1, month);
  const change = (id, parentId) => ({ id, parentId, limit: 0, color: "#123456" });

  assert.deepEqual(categoryHierarchy(categories(db, 1, month)).map(({ label }) => label),
    ["Necessary", "Necessary / Groceries", "Dining"]);
  assert.deepEqual(budgetTotals(categories(db, 1, month), 0), { spent: 0, planned: 60000 });
  assert.throws(() => insertCategory(db, 1, "Bad", month, 0, "#123456", foreign), CategoryHierarchyError);
  assert.throws(() => updateCategories(db, 1, month, [change(parent, groceries.id)]), /own parent/);
  assert.throws(() => updateCategories(db, 1, month, [change(dining.id, foreign)]), /your categories/);
  assert.equal(categories(db, 1, month)[1].limit_cents, 50000);
  assert.throws(() => db.prepare("UPDATE categories SET parent_id = ? WHERE id = ?").run(groceries.id, parent), /cycle/);
  assert.throws(() => db.prepare("UPDATE categories SET parent_id = ? WHERE id = ?").run(foreign, parent), /Invalid category parent/);

  // Reverse the parent/child relationship in one save, regardless of form order.
  updateCategories(db, 1, month, [change(necessary.id, groceries.id), change(groceries.id, null)]);
  assert.deepEqual(categoryHierarchy(categories(db, 1, month)).map(({ label }) => label),
    ["Groceries", "Groceries / Necessary", "Dining"]);
  updateCategories(db, 1, month, [change(dining.id, necessary.id)]);
  assert.equal(categoryHierarchy(categories(db, 1, month)).find(({ category }) => category.id === dining.id).depth, 2);
  assert.equal(removeCategory(db, 1, groceries.id, 0), "deleted");
  assert.equal(categories(db, 1, month).find(({ id }) => id === necessary.id).parent_id, null);
  assert.equal(categories(db, 1, month).find(({ id }) => id === dining.id).parent_id, necessary.id);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

test("blank monthly budgets are persisted by clearing the override and totals count parent budgets once", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  insertCategory(db, 1, "Necessary", month, null, "#123456");
  const parentId = categories(db, 1, month)[0].id;
  insertCategory(db, 1, "Groceries", month, 50000, "#123456", parentId);
  const list = () => categories(db, 1, month);
  assert.equal(list()[0].limit_cents, null);
  assert.equal(budgetTotals(list(), 0).planned, 50000);
  updateCategories(db, 1, month, [{ id: parentId, limit: 70000, color: "#123456" }]);
  assert.equal(budgetTotals(list(), 0).planned, 70000);
  updateCategories(db, 1, month, [{ id: parentId, limit: null, color: "#123456" }]);
  assert.equal(budgetTotals(list(), 0).planned, 50000);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM budget_limits WHERE category_id = ?").get(parentId).count, 0);
  assert.equal(categories(db, 1, "2026-12")[0].limit_cents, null);
});

test("inline changes only update their field and reject conflicting names or foreign rows", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  insertCategory(db, 1, "Groceries", month, 50000, "#123456");
  insertCategory(db, 1, "Dining", month, 10000, "#654321");
  const [groceries, dining] = categories(db, 1, month);
  updateCategory(db, 1, groceries.id, month, { field: "name", value: "Food" });
  updateCategory(db, 1, groceries.id, month, { field: "limit", value: null });
  updateCategory(db, 1, groceries.id, month, { field: "color", value: "#aabbcc" });
  updateCategory(db, 1, groceries.id, month, { field: "parent", value: dining.id });
  const [saved] = categories(db, 1, month);
  assert.equal(saved.name, "Food");
  assert.equal(saved.limit_cents, null);
  assert.equal(saved.color, "#aabbcc");
  assert.equal(saved.parent_id, dining.id);
  assert.throws(() => updateCategory(db, 1, groceries.id, month, { field: "name", value: "dining" }), /already exists/);
  assert.throws(() => updateCategory(db, 2, groceries.id, month, { field: "name", value: "Other" }), /no longer available/);
  assert.throws(() => updateCategory(db, 1, dining.id, month, { field: "parent", value: groceries.id }), /own parent/);
  assert.equal(categories(db, 1, month)[0].name, "Food");
});
