import type { DatabaseSync } from "node:sqlite";
import { backfillUser } from "../classification/backfill.ts";
import { tracked } from "../transactions/changes.ts";
import { normalizeName } from "./clean.ts";

export type Merchant = { id: number; name: string; default_category_id: number | null; count: number; total_cents: number };

export class MerchantError extends Error {}

const gone = () => new MerchantError("This merchant is no longer available.");
const escapeLike = (text: string) => text.replace(/[\\%_]/g, "\\$&");

export function merchantList(db: DatabaseSync, userId: number, search = "") {
  return db.prepare(`
    SELECT m.id, m.name, m.default_category_id, COALESCE(s.count, 0) AS count, COALESCE(s.total, 0) AS total_cents
    FROM merchants m
    LEFT JOIN (
      SELECT merchant_id, COUNT(*) AS count, SUM(amount_cents) FILTER (WHERE counted = 1) AS total FROM ledger
      WHERE user_id = $user AND hidden = 0 GROUP BY merchant_id
    ) s ON s.merchant_id = m.id
    WHERE m.user_id = $user AND m.name LIKE $search ESCAPE '\\'
    ORDER BY count DESC, m.name
  `).all({ $user: userId, $search: `%${escapeLike(search.trim())}%` }).map((row) => ({ ...row })) as Merchant[];
}

export const findMerchant = (db: DatabaseSync, userId: number, id: number) => merchantList(db, userId).find((merchant) => merchant.id === id);

/** What a new default category or a merge would touch. */
export function merchantUsage(db: DatabaseSync, userId: number, id: number) {
  const row = db.prepare(`
    SELECT COUNT(*) AS transactions, COUNT(*) FILTER (WHERE COALESCE(t.category_source, '') NOT IN ('user', 'rule')) AS open
    FROM transactions t JOIN accounts a ON a.id = t.account_id
    WHERE a.user_id = ? AND t.merchant_id = ? AND t.removed_at IS NULL
  `).get(userId, id);
  const aliases = db.prepare("SELECT COUNT(*) AS n FROM merchant_aliases WHERE user_id = ? AND merchant_id = ?").get(userId, id);
  return { transactions: Number(row?.transactions), open: Number(row?.open), aliases: Number(aliases?.n) };
}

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

const rowsOf = (db: DatabaseSync, userId: number, id: number) =>
  db.prepare("SELECT t.id FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE a.user_id = ? AND t.merchant_id = ? AND t.removed_at IS NULL")
    .all(userId, id).map((row) => Number(row.id));

const markNamed = (db: DatabaseSync, ids: number[]) =>
  db.prepare("UPDATE transactions SET merchant_locked = 1 WHERE id IN (SELECT value FROM json_each(?))").run(JSON.stringify(ids));

const owned = (db: DatabaseSync, userId: number, id: number) =>
  db.prepare("SELECT name, default_category_id FROM merchants WHERE id = ? AND user_id = ?").get(id, userId);

export function editMerchant(db: DatabaseSync, userId: number, id: number,
  { name, categoryId, applyToExisting }: { name: string; categoryId: number | null; applyToExisting: boolean }) {
  inTransaction(db, () => {
    const found = owned(db, userId, id);
    if (!found) throw gone();
    if (!name || name.length > 80) throw new MerchantError("Enter a name of up to 80 characters.");
    if (db.prepare("SELECT 1 FROM merchants WHERE user_id = ? AND name = ? AND id <> ?").get(userId, name, id)) {
      throw new MerchantError("Another merchant has that name. Merge them instead.");
    }
    if (categoryId !== null && !db.prepare("SELECT 1 FROM categories WHERE id = ? AND user_id = ? AND (disabled = 0 OR id IS ?)")
      .get(categoryId, userId, found.default_category_id)) {
      throw new MerchantError("Choose one of your categories.");
    }
    const affected = rowsOf(db, userId, id);
    tracked(db, userId, affected, "user", () =>
      db.prepare("UPDATE merchants SET name = ?, default_category_id = ? WHERE id = ? AND user_id = ?").run(name, categoryId, id, userId));
    // A name the user gave is theirs on the rows that carry it, so no rule replaces it.
    if (name !== found.name) markNamed(db, affected);
    // A later statement line carrying the new name belongs here too.
    db.prepare("INSERT INTO merchant_aliases (user_id, match_key, merchant_id) VALUES (?, ?, ?) ON CONFLICT DO NOTHING")
      .run(userId, "name:" + normalizeName(name), id);
    if (applyToExisting) tracked(db, userId, affected, "rule", () => applyDefault(db, userId, id, categoryId));
  });
}

function applyDefault(db: DatabaseSync, userId: number, id: number, categoryId: number | null) {
  const rows = "merchant_id = ? AND account_id IN (SELECT id FROM accounts WHERE user_id = ?)";
  if (categoryId !== null) {
    db.prepare(`UPDATE transactions SET category_id = ?, category_source = 'merchant' WHERE ${rows} AND COALESCE(category_source, '') NOT IN ('user', 'rule')`)
      .run(categoryId, id, userId);
  } else {
    db.prepare(`UPDATE transactions SET category_id = NULL, category_source = NULL WHERE ${rows} AND category_source = 'merchant'`).run(id, userId);
    // Rows that lose the default go back to what the provider said.
    backfillUser(db, userId);
  }
}

export function mergeMerchants(db: DatabaseSync, userId: number, sourceId: number, targetId: number) {
  inTransaction(db, () => {
    const source = owned(db, userId, sourceId);
    if (!source || !owned(db, userId, targetId)) throw gone();
    if (sourceId === targetId) throw new MerchantError("Choose a different merchant to merge into.");
    db.prepare("UPDATE merchant_aliases SET merchant_id = ? WHERE user_id = ? AND merchant_id = ?").run(targetId, userId, sourceId);
    db.prepare("INSERT INTO merchant_aliases (user_id, match_key, merchant_id) VALUES (?, ?, ?) ON CONFLICT DO NOTHING")
      .run(userId, "name:" + normalizeName(String(source.name)), targetId);
    const moved = rowsOf(db, userId, sourceId);
    markNamed(db, moved);
    tracked(db, userId, moved, "user", () =>
      db.prepare("UPDATE transactions SET merchant_id = ? WHERE merchant_id = ? AND account_id IN (SELECT id FROM accounts WHERE user_id = ?)")
        .run(targetId, sourceId, userId));
    db.prepare("UPDATE recurring_items SET merchant_id = ? WHERE merchant_id = ? AND user_id = ?").run(targetId, sourceId, userId);
    db.prepare("UPDATE recurring_goals SET merchant_id = ? WHERE merchant_id = ? AND user_id = ?").run(targetId, sourceId, userId);
    db.prepare("DELETE FROM merchants WHERE id = ? AND user_id = ?").run(sourceId, userId);
  });
}
