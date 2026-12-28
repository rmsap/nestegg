import type { DatabaseSync } from "node:sqlite";

export class TransactionError extends Error {}

export const gone = () => new TransactionError("This transaction is no longer available.");

export function writeTransaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export type Row = {
  id: number; account_id: number; date: string; amount_cents: number; kind: string; category_id: number | null;
  merchant_id: number | null; source: string; split_parent_id: number | null; balance_delta_cents: number | null;
};

export function ownedRow(db: DatabaseSync, userId: number, id: number) {
  const row = db.prepare(`
    SELECT t.id, t.account_id, t.date, t.amount_cents, t.kind, t.category_id, t.merchant_id, t.source, t.split_parent_id, t.balance_delta_cents
    FROM transactions t JOIN accounts a ON a.id = t.account_id
    WHERE t.id = ? AND a.user_id = ? AND t.removed_at IS NULL
  `).get(id, userId) as Row | undefined;
  if (!row) throw gone();
  return row;
}

/** Bits of `user_fields`: what the user set by hand, which rules then leave alone. */
export const byHand = { memo: 1, tags: 2, hidden: 4, reviewed: 8, split: 16 };

export function markByHand(db: DatabaseSync, ids: number[], bits: number) {
  db.prepare("UPDATE transactions SET user_fields = user_fields | ? WHERE id IN (SELECT value FROM json_each(?))").run(bits, JSON.stringify(ids));
}

export const partIds = (db: DatabaseSync, parentId: number) =>
  db.prepare("SELECT id FROM transactions WHERE split_parent_id = ? ORDER BY id").all(parentId).map((row) => Number(row.id));

/** A category the user may put on a row: theirs, and enabled unless the row already has it. */
export function checkCategory(db: DatabaseSync, userId: number, categoryId: number | null, current: number | null = null) {
  if (categoryId === null) return;
  if (!db.prepare("SELECT 1 FROM categories WHERE id = ? AND user_id = ? AND (disabled = 0 OR id IS ?)").get(categoryId, userId, current)) {
    throw new TransactionError("This category is no longer available.");
  }
}

export function checkMemo(memo: string | null) {
  if (memo !== null && memo.length > 500) throw new TransactionError("Enter a memo of up to 500 characters.");
}

export function checkTags(db: DatabaseSync, userId: number, tagIds: number[]) {
  const owned = db.prepare("SELECT 1 FROM tags WHERE id = ? AND user_id = ?");
  if (!tagIds.every((id) => owned.get(id, userId))) throw new TransactionError("That tag is no longer available.");
}

/** The user's merchant of this name, made on first use. */
export function namedMerchant(db: DatabaseSync, userId: number, name: string) {
  const text = name.trim();
  if (!text || text.length > 80) throw new TransactionError("Enter a merchant name of up to 80 characters.");
  const found = db.prepare("SELECT id, name FROM merchants WHERE user_id = ? AND name = ?").get(userId, text)
    ?? db.prepare("INSERT INTO merchants (user_id, name) VALUES (?, ?) RETURNING id, name").get(userId, text);
  return { id: Number(found?.id), name: String(found?.name) };
}
