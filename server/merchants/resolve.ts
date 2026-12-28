import type { DatabaseSync } from "node:sqlite";
import { cleanMerchant, matchKey, normalizeName } from "./clean.ts";

/** The merchant for a statement line, created on first sight. Safe inside a caller's transaction. */
export function resolveMerchant(db: DatabaseSync, userId: number, identity: { description: string; counterparty?: string | null; providerMerchantId?: string | null }) {
  const key = matchKey(identity);
  const name = (identity.counterparty || cleanMerchant(identity.description)).trim().slice(0, 80) || "Transaction";
  const nameKey = "name:" + normalizeName(identity.counterparty || cleanMerchant(identity.description));
  const alias = db.prepare("SELECT merchant_id FROM merchant_aliases WHERE user_id = ? AND match_key = ?");
  let id = Number(alias.get(userId, key)?.merchant_id ?? alias.get(userId, nameKey)?.merchant_id ?? 0);
  if (!id) {
    id = Number(db.prepare("SELECT id FROM merchants WHERE user_id = ? AND name = ?").get(userId, name)?.id ??
      db.prepare("INSERT INTO merchants (user_id, name) VALUES (?, ?) RETURNING id").get(userId, name)?.id);
  }
  const remember = db.prepare("INSERT INTO merchant_aliases (user_id, match_key, merchant_id) VALUES (?, ?, ?) ON CONFLICT DO NOTHING");
  remember.run(userId, key, id);
  remember.run(userId, nameKey, id);
  return id;
}
