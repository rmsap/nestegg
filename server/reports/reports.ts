import type { DatabaseSync } from "node:sqlite";
import type { Row, TagRow } from "../../lib/reports.ts";
import type { TransactionFilter } from "../../lib/transaction-filters.ts";
import { countedSql, filterSql } from "../transactions/filter.ts";

function matching(userId: number, filter: TransactionFilter, today: string) {
  const { where, params } = filterSql(userId, filter, today);
  // Transfers move money between the user's own accounts, so no report counts them.
  return { where: `${where} AND ${countedSql(filter)} AND l.type <> 'transfer'`, params };
}

export function reportRows(db: DatabaseSync, userId: number, filter: TransactionFilter, today: string) {
  const { where, params } = matching(userId, filter, today);
  return db.prepare(`
    SELECT l.date, l.type, l.category_id, l.merchant_id, l.merchant, l.account_id, l.account_name AS account, SUM(l.amount_cents) AS cents
    FROM ledger l WHERE ${where}
    GROUP BY l.date, l.type, l.category_id, l.merchant_id, CASE WHEN l.merchant_id IS NULL THEN l.merchant END, l.account_id
    ORDER BY l.date
  `).all(params).map((row) => ({ ...row })) as Row[];
}

/** A row with several tags counts once under each. */
export function tagRows(db: DatabaseSync, userId: number, filter: TransactionFilter, today: string) {
  const { where, params } = matching(userId, filter, today);
  return db.prepare(`
    SELECT l.type, g.id AS tag_id, g.name, SUM(l.amount_cents) AS cents
    FROM ledger l
    LEFT JOIN transaction_tags tt ON tt.transaction_id = l.id
    LEFT JOIN tags g ON g.id = tt.tag_id AND g.user_id = l.user_id
    WHERE ${where} GROUP BY l.type, g.id
  `).all(params).map((row) => ({ ...row })) as TagRow[];
}
