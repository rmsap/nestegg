import type { DatabaseSync } from "node:sqlite";
import { categoryIconName } from "../../lib/category-icons.ts";
import { CategoryHierarchyError, validateHierarchy } from "../budget/mutations.ts";
import type { CategoryType } from "./defaults.ts";

export type CategoryRecord = {
  id: number; name: string; type: CategoryType; parent_id: number | null; color: string; icon: string; position: number;
  disabled: number; exclude_from_budget: number; system_key: string | null; activity: number;
};

export function categoryList(db: DatabaseSync, userId: number) {
  return db.prepare(`
    SELECT c.id, c.name, c.type, c.parent_id, c.color, c.icon, c.position, c.disabled, c.exclude_from_budget, c.system_key,
      (SELECT COUNT(*) FROM transactions WHERE category_id = c.id AND account_id IN (SELECT id FROM accounts WHERE user_id = c.user_id))
        + (SELECT COUNT(*) FROM merchants WHERE default_category_id = c.id AND user_id = c.user_id) AS activity
    FROM categories c WHERE c.user_id = ? ORDER BY c.position, c.id
  `).all(userId).map((row) => ({ ...row })) as CategoryRecord[];
}

export type CategoryInput = { name: string; icon: string; color: string; parentId: number | null };

function inTransaction(db: DatabaseSync, work: () => void) {
  db.exec("BEGIN IMMEDIATE");
  try {
    work();
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function checkName(db: DatabaseSync, userId: number, name: string, id = 0, previous = "") {
  if (!name || name.length > 60) throw new CategoryHierarchyError("Enter a name of up to 60 characters.");
  if (["uncategorized", "income", "transfer"].includes(name.toLowerCase()) && name.toLowerCase() !== previous.toLowerCase()) {
    throw new CategoryHierarchyError("That category name is reserved.");
  }
  if (db.prepare("SELECT 1 FROM categories WHERE user_id = ? AND name = ? AND id <> ?").get(userId, name, id)) {
    throw new CategoryHierarchyError("A category with that name already exists.");
  }
}

function checkParent(db: DatabaseSync, userId: number, parentId: number | null, type: CategoryType) {
  if (parentId === null) return;
  const parent = db.prepare("SELECT type FROM categories WHERE id = ? AND user_id = ?").get(parentId, userId);
  if (!parent) throw new CategoryHierarchyError("Choose a parent category from your categories.");
  if (parent.type !== type) throw new CategoryHierarchyError("Choose a parent of the same type.");
}

export function createCategory(db: DatabaseSync, userId: number, type: CategoryType, input: CategoryInput) {
  inTransaction(db, () => {
    checkName(db, userId, input.name);
    checkParent(db, userId, input.parentId, type);
    db.prepare(`INSERT INTO categories (user_id, name, type, parent_id, color, icon, position)
      VALUES (?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM categories WHERE user_id = ?))`)
      .run(userId, input.name, type, input.parentId, input.color, categoryIconName(input.icon), userId);
  });
}

export function editCategory(db: DatabaseSync, userId: number, id: number,
  input: CategoryInput & { disabled: boolean; excludeFromBudget: boolean }) {
  inTransaction(db, () => {
    const found = db.prepare("SELECT name, type, disabled FROM categories WHERE id = ? AND user_id = ?").get(id, userId);
    if (!found) throw new CategoryHierarchyError("This category is no longer available.");
    checkName(db, userId, input.name, id, String(found.name));
    checkParent(db, userId, input.parentId, found.type as CategoryType);
    validateHierarchy(db, userId, [{ id, parentId: input.parentId }]);
    db.prepare("UPDATE categories SET name = ?, icon = ?, color = ?, parent_id = ?, exclude_from_budget = ? WHERE id = ? AND user_id = ?")
      .run(input.name, categoryIconName(input.icon), input.color, input.parentId, Number(input.excludeFromBudget), id, userId);
    // Turning a group on or off takes everything under it along.
    if (Number(found.disabled) !== Number(input.disabled)) {
      db.prepare(`WITH RECURSIVE tree(id) AS (
          SELECT $id UNION SELECT c.id FROM categories c JOIN tree t ON c.parent_id = t.id
        ) UPDATE categories SET disabled = $disabled WHERE user_id = $user AND id IN (SELECT id FROM tree)`)
        .run({ $id: id, $user: userId, $disabled: Number(input.disabled) });
    }
  });
}

/** Swaps a category with its neighbor among the categories sharing its parent and type. */
export function moveCategory(db: DatabaseSync, userId: number, id: number, direction: "up" | "down") {
  let moved = false;
  inTransaction(db, () => {
    const list = categoryList(db, userId);
    const found = list.find((category) => category.id === id);
    if (!found) return;
    const siblings = list.filter((category) => category.type === found.type && category.parent_id === found.parent_id);
    const from = siblings.indexOf(found), to = from + (direction === "up" ? -1 : 1);
    if (to < 0 || to >= siblings.length) return;
    [siblings[from], siblings[to]] = [siblings[to], siblings[from]];
    const positions = siblings.map((category) => category.position).sort((a, b) => a - b);
    const place = db.prepare("UPDATE categories SET position = ? WHERE id = ? AND user_id = ?");
    // Equal positions would not change the order, so each sibling gets a later one than the last.
    let last = -Infinity;
    siblings.forEach((category, index) => {
      last = Math.max(positions[index], last + 1);
      place.run(last, category.id, userId);
    });
    moved = true;
  });
  return moved;
}
