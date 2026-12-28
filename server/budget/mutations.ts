import type { DatabaseSync } from "node:sqlite";

import { tracked } from "../transactions/changes.ts";

export class CategoryHierarchyError extends Error {}

export type CategoryChange =
  | { field: "name" | "color"; value: string }
  | { field: "parent" | "limit"; value: number | null };

export function updateCategory(db: DatabaseSync, userId: number, categoryId: number, month: string, change: CategoryChange) {
  db.exec("BEGIN IMMEDIATE");
  try {
    if (!db.prepare("SELECT 1 FROM categories WHERE id = ? AND user_id = ?").get(categoryId, userId)) {
      throw new CategoryHierarchyError("This category is no longer available.");
    }
    switch (change.field) {
      case "name":
        if (db.prepare("SELECT 1 FROM categories WHERE user_id = ? AND name = ? AND id <> ?").get(userId, change.value, categoryId)) {
          throw new CategoryHierarchyError("A category with that name already exists.");
        }
        db.prepare("UPDATE categories SET name = ? WHERE id = ? AND user_id = ?").run(change.value, categoryId, userId);
        break;
      case "color":
        db.prepare("UPDATE categories SET color = ? WHERE id = ? AND user_id = ?").run(change.value, categoryId, userId);
        break;
      case "parent":
        validateHierarchy(db, userId, [{ id: categoryId, parentId: change.value }]);
        db.prepare("UPDATE categories SET parent_id = ? WHERE id = ? AND user_id = ?").run(change.value, categoryId, userId);
        break;
      case "limit":
        if (!db.prepare("SELECT 1 FROM categories WHERE id = ? AND user_id = ? AND type = 'expense'").get(categoryId, userId)) {
          throw new CategoryHierarchyError("Only expense categories have budgets.");
        }
        db.prepare("INSERT INTO budget_months (user_id, month) VALUES (?, ?) ON CONFLICT DO NOTHING").run(userId, month);
        if (change.value === null) {
          db.prepare("DELETE FROM budget_limits WHERE user_id = ? AND month = ? AND category_id = ?").run(userId, month, categoryId);
        } else {
          db.prepare(`
            INSERT INTO budget_limits (user_id, month, category_id, limit_cents) VALUES (?, ?, ?, ?)
            ON CONFLICT(user_id, month, category_id) DO UPDATE SET limit_cents = excluded.limit_cents
          `).run(userId, month, categoryId, change.value);
        }
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function validateHierarchy(db: DatabaseSync, userId: number, changes: { id: number; parentId: number | null }[]) {
  const rows = db.prepare("SELECT id, parent_id, type FROM categories WHERE user_id = ?").all(userId);
  const types = new Map(rows.map((row) => [Number(row.id), row.type]));
  const parents = new Map(rows.map((row) => [Number(row.id), row.parent_id === null ? null : Number(row.parent_id)]));
  for (const { id, parentId } of changes) {
    if (!parents.has(id)) continue;
    if (parentId !== null && !parents.has(parentId)) throw new CategoryHierarchyError("Choose a parent category from your categories.");
    if (parentId !== null && types.get(parentId) !== types.get(id)) throw new CategoryHierarchyError("Choose a parent of the same type.");
    parents.set(id, parentId);
  }
  for (const { id } of changes) {
    const visited = new Set<number>();
    let current: number | null = id;
    while (current !== null && parents.has(current)) {
      if (visited.has(current)) throw new CategoryHierarchyError("A category cannot be its own parent or a descendant’s child.");
      visited.add(current);
      current = parents.get(current) ?? null;
    }
  }
}

export function insertCategory(db: DatabaseSync, userId: number, name: string, month: string, limit: number | null, color: string, parentId: number | null = null) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const parent = parentId === null ? null
      : db.prepare("SELECT type FROM categories WHERE id = ? AND user_id = ?").get(parentId, userId);
    if (parent === undefined) throw new CategoryHierarchyError("Choose a parent category from your categories.");
    if (parent && parent.type !== "expense") throw new CategoryHierarchyError("Choose an expense category as the parent.");
    const result = db.prepare(`INSERT INTO categories (user_id, name, color, parent_id, position)
      VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM categories WHERE user_id = ?)) ON CONFLICT(user_id, name) DO NOTHING`)
      .run(userId, name, color, parentId, userId);
    if (result.changes) {
      db.prepare("INSERT INTO budget_months (user_id, month) VALUES (?, ?) ON CONFLICT DO NOTHING").run(userId, month);
      if (limit !== null) {
        db.prepare("INSERT INTO budget_limits (user_id, month, category_id, limit_cents) VALUES (?, ?, ?, ?)")
          .run(userId, month, result.lastInsertRowid, limit);
      }
    }
    db.exec("COMMIT");
    return result.changes > 0;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function updateCategories(db: DatabaseSync, userId: number, month: string, updates: { id: number; limit: number | null; color: string; parentId?: number | null }[]) {
  const update = db.prepare(`
    INSERT INTO budget_limits (user_id, month, category_id, limit_cents)
    SELECT user_id, ?, id, ? FROM categories WHERE id = ? AND user_id = ?
    ON CONFLICT(user_id, month, category_id) DO UPDATE SET limit_cents = excluded.limit_cents
  `);
  const updateColor = db.prepare("UPDATE categories SET color = ? WHERE id = ? AND user_id = ?");
  const clearLimit = db.prepare("DELETE FROM budget_limits WHERE user_id = ? AND month = ? AND category_id = ?");
  db.exec("BEGIN IMMEDIATE");
  try {
    const parentChanges = updates.filter((entry) => entry.parentId !== undefined)
      .map((entry) => ({ id: entry.id, parentId: entry.parentId ?? null }));
    validateHierarchy(db, userId, parentChanges);
    const setParent = db.prepare("UPDATE categories SET parent_id = ? WHERE id = ? AND user_id = ?");
    // Detach the edited rows first so valid simultaneous moves work in either form order.
    for (const { id } of parentChanges) setParent.run(null, id, userId);
    for (const { id, parentId } of parentChanges) setParent.run(parentId, id, userId);
    db.prepare("INSERT INTO budget_months (user_id, month) VALUES (?, ?) ON CONFLICT DO NOTHING").run(userId, month);
    for (const entry of updates) {
      if (entry.limit === null) clearLimit.run(userId, month, entry.id);
      else update.run(month, entry.limit, entry.id, userId);
      updateColor.run(entry.color, entry.id, userId);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function removeCategory(db: DatabaseSync, userId: number, categoryId: number, replacement: number) {
  let result: "deleted" | "missing" | "protected" | "replacement-required" = "deleted";
  db.exec("BEGIN IMMEDIATE");
  try {
    const existing = db.prepare("SELECT type, system_key FROM categories WHERE id = ? AND user_id = ?");
    const used = db.prepare(`SELECT 1 FROM transactions WHERE category_id = $category AND account_id IN (SELECT id FROM accounts WHERE user_id = $user)
      UNION ALL SELECT 1 FROM merchants WHERE default_category_id = $category AND user_id = $user LIMIT 1`);
    const found = existing.get(categoryId, userId);
    if (!found) {
      result = "missing";
    } else if (found.system_key !== null) {
      result = "protected";
    } else if (used.get({ $category: categoryId, $user: userId }) &&
      (replacement === categoryId || existing.get(replacement, userId)?.type !== found.type)) {
      result = "replacement-required";
    } else if (used.get({ $category: categoryId, $user: userId })) {
      const moved = db.prepare(`SELECT id FROM transactions WHERE category_id = ? AND account_id IN (SELECT id FROM accounts WHERE user_id = ?)`)
        .all(categoryId, userId).map((row) => Number(row.id));
      tracked(db, userId, moved, "user", () => db.prepare(`UPDATE transactions SET category_id = ?, category_source = 'user'
        WHERE id IN (SELECT value FROM json_each(?))`).run(replacement, JSON.stringify(moved)));
      db.prepare("UPDATE merchants SET default_category_id = ? WHERE default_category_id = ? AND user_id = ?").run(replacement, categoryId, userId);
    }
    if (result === "deleted") db.prepare("DELETE FROM categories WHERE id = ? AND user_id = ?").run(categoryId, userId);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return result;
}
