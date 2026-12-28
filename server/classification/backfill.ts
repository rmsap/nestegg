import type { DatabaseSync } from "node:sqlite";
import { ensureCategories } from "../categories/defaults.ts";
import { adapters } from "../imports/providers.ts";
import type { ProviderAccount } from "../imports/transaction-provider.ts";
import { cleanMerchant } from "../merchants/clean.ts";
import { resolveMerchant } from "../merchants/resolve.ts";
import { classifyTransaction } from "./classify.ts";

/**
 * Gives stored rows a merchant and, from the provider's stored category, a category and kind.
 * No network. Rows already classified are not revisited, so running it again changes nothing.
 */
export function backfillUser(db: DatabaseSync, userId: number) {
  const rows = db.prepare(`
    SELECT t.id, t.merchant, t.original_description, t.merchant_id, t.counterparty, t.provider_merchant_id, t.provider_category,
      t.category_id, t.category_source, t.kind, t.amount_cents, a.kind AS account_kind, c.provider
    FROM transactions t JOIN accounts a ON a.id = t.account_id
    LEFT JOIN connections c ON c.id = a.connection_id AND c.user_id = a.user_id
    WHERE a.user_id = ? AND (t.merchant_id IS NULL OR (t.category_source IS NULL AND t.category_id IS NULL AND t.provider_category IS NOT NULL))
  `).all(userId);
  const setMerchant = db.prepare("UPDATE transactions SET merchant_id = ?, merchant = ? WHERE id = ?");
  const setKind = db.prepare("UPDATE transactions SET kind = ? WHERE id = ? AND kind <> ?");
  let changed = 0;
  for (const row of rows) {
    const id = Number(row.id);
    if (row.merchant_id === null) {
      const description = String(row.original_description ?? row.merchant);
      const merchant = resolveMerchant(db, userId, {
        description, counterparty: row.counterparty as string | null, providerMerchantId: row.provider_merchant_id as string | null,
      });
      setMerchant.run(merchant, cleanMerchant(description), id);
      changed++;
    }
    if (row.category_source === "user") continue;
    const mapped = row.provider_category && row.provider
      ? adapters.get(String(row.provider))?.classifyStored?.(String(row.provider_category), {
        accountKind: row.account_kind as ProviderAccount["kind"], amountCents: Number(row.amount_cents),
      })
      : undefined;
    if (mapped) changed += Number(setKind.run(mapped.kind, id, mapped.kind).changes);
    if (classifyTransaction(db, userId, id, { categoryKey: mapped?.categoryKey })) changed++;
  }
  return changed;
}

/** Backfills everyone at startup, or one user after they add categories. */
export function backfillClassification(db: DatabaseSync, userId?: number) {
  db.exec("BEGIN IMMEDIATE");
  try {
    let changed = 0;
    const users = userId === undefined ? db.prepare("SELECT id FROM users ORDER BY id").all() : [{ id: userId }];
    for (const user of users) {
      ensureCategories(db, Number(user.id));
      changed += backfillUser(db, Number(user.id));
    }
    db.exec("COMMIT");
    return changed;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
