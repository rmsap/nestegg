import type { DatabaseSync } from "node:sqlite";
import { defaultByKey } from "../categories/defaults.ts";

export type CategorySource = "provider" | "merchant" | "rule" | "user";

export type Candidates = { rule?: number | null; merchant?: number | null; provider?: number | null };

/** Precedence below the user's own choice: rule, then merchant default, then provider. */
export function classify({ rule, merchant, provider }: Candidates): { categoryId: number; source: CategorySource } | null {
  if (rule) return { categoryId: rule, source: "rule" };
  if (merchant) return { categoryId: merchant, source: "merchant" };
  if (provider) return { categoryId: provider, source: "provider" };
  return null;
}

/**
 * The category a provider's system key stands for. A category the user made under the default's name
 * stands in when there is no system one. A disabled category is never assigned.
 */
export function categoryForKey(db: DatabaseSync, userId: number, key: string | null | undefined) {
  const fallback = key ? defaultByKey.get(key) : undefined;
  if (!key || !fallback) return null;
  const system = db.prepare("SELECT id, disabled FROM categories WHERE user_id = ? AND system_key = ?").get(userId, key);
  if (system) return system.disabled ? null : Number(system.id);
  const named = db.prepare("SELECT id FROM categories WHERE user_id = ? AND name = ? AND type = ? AND system_key IS NULL AND disabled = 0")
    .get(userId, fallback.name, fallback.type);
  return named ? Number(named.id) : null;
}

/** Applies precedence to one row. The user's choice needs `overwrite` to change, a rule's choice needs a rule or `reclassify`. */
export function classifyTransaction(db: DatabaseSync, userId: number, transactionId: number,
  { categoryKey, lowConfidence = false, rule, overwrite = false, reclassify = false }:
  { categoryKey?: string | null; lowConfidence?: boolean; rule?: number; overwrite?: boolean; reclassify?: boolean } = {}) {
  const row = db.prepare(`
    SELECT t.category_id, t.category_source, m.default_category_id AS merchant_category
    FROM transactions t JOIN accounts a ON a.id = t.account_id
    LEFT JOIN merchants m ON m.id = t.merchant_id AND m.user_id = a.user_id
    WHERE t.id = ? AND a.user_id = ?
  `).get(transactionId, userId);
  if (!row || (row.category_source === "user" && !overwrite)) return false;
  const ruled = row.category_source === "rule" && row.category_id !== null;
  if (ruled && !rule && !reclassify) return false;
  const enabled = row.merchant_category === null ? undefined
    : db.prepare("SELECT id FROM categories WHERE id = ? AND user_id = ? AND disabled = 0").get(row.merchant_category, userId);
  const next = classify({ rule, merchant: enabled ? Number(enabled.id) : null, provider: categoryForKey(db, userId, categoryKey) });
  // Nothing to say leaves the row as it was, unless a rule's choice no longer holds.
  if (!next && ruled) {
    db.prepare("UPDATE transactions SET category_id = NULL, category_source = NULL WHERE id = ?").run(transactionId);
    return true;
  }
  if (!next || (next.categoryId === row.category_id && next.source === row.category_source)) return false;
  const review = lowConfidence && !ruled && next.source === "provider" && next.categoryId !== row.category_id;
  db.prepare("UPDATE transactions SET category_id = ?, category_source = ?, reviewed = CASE WHEN ? THEN 0 ELSE reviewed END WHERE id = ?")
    .run(next.categoryId, next.source, Number(review), transactionId);
  return true;
}
