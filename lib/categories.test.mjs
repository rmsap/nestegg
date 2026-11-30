import assert from "node:assert/strict";
import { test } from "node:test";
import { categoryBudgets } from "./categories.ts";

test("blank budgets roll up through nested parents while explicit zero overrides children", () => {
  const list = [
    { id: 1, name: "Necessary", parent_id: null, limit_cents: null, spent: 100 },
    { id: 2, name: "Home", parent_id: 1, limit_cents: null, spent: 200 },
    { id: 3, name: "Rent", parent_id: 2, limit_cents: 200000, spent: 180000 },
    { id: 4, name: "Groceries", parent_id: 1, limit_cents: 50000, spent: 20000 },
    { id: 5, name: "Other", parent_id: null, limit_cents: null, spent: 1000 },
  ];
  assert.deepEqual(categoryBudgets(list).get(1), { limit: 250000, spent: 200300 });
  assert.deepEqual(categoryBudgets(list).get(5), { limit: null, spent: 1000 });
  assert.deepEqual(categoryBudgets(list.map((item) => item.id === 2 ? { ...item, limit_cents: 0 } : item)).get(1),
    { limit: 50000, spent: 200300 });
});
