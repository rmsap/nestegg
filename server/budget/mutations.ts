import type { DatabaseSync } from "node:sqlite";

export class CategoryHierarchyError extends Error {}

function validateHierarchy(db: DatabaseSync, userId: number, changes: { id: number; parentId: number | null }[]) {
  const rows = db.prepare("SELECT id, parent_id FROM categories WHERE user_id = ?").all(userId);
  const parents = new Map(rows.map((row) => [Number(row.id), row.parent_id === null ? null : Number(row.parent_id)]));
  for (const { id, parentId } of changes) {
    if (!parents.has(id)) continue;
    if (parentId !== null && !parents.has(parentId)) throw new CategoryHierarchyError("Choose a parent category from your categories.");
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
    if (parentId !== null && !db.prepare("SELECT 1 FROM categories WHERE id = ? AND user_id = ?").get(parentId, userId)) {
      throw new CategoryHierarchyError("Choose a parent category from your categories.");
    }
    const result = db.prepare("INSERT INTO categories (user_id, name, color, parent_id) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, name) DO NOTHING")
      .run(userId, name, color, parentId);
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
  let result: "deleted" | "missing" | "replacement-required" = "deleted";
  db.exec("BEGIN IMMEDIATE");
  try {
    const existing = db.prepare("SELECT id FROM categories WHERE id = ? AND user_id = ?");
    const hasActivity = db.prepare("SELECT 1 FROM transactions WHERE category_id = ? AND account_id IN (SELECT id FROM accounts WHERE user_id = ?) LIMIT 1");
    if (!existing.get(categoryId, userId)) {
      result = "missing";
    } else if (hasActivity.get(categoryId, userId) && (replacement === categoryId || !existing.get(replacement, userId))) {
      result = "replacement-required";
    } else {
      db.prepare("UPDATE transactions SET category_id = ? WHERE category_id = ? AND account_id IN (SELECT id FROM accounts WHERE user_id = ?)")
        .run(replacement, categoryId, userId);
      db.prepare("DELETE FROM categories WHERE id = ? AND user_id = ?").run(categoryId, userId);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return result;
}
