import type { DatabaseSync } from "node:sqlite";

export type Transaction = {
  id: number; date: string; merchant: string; account: string; amount_cents: number;
  category_id: number | null; category: string; kind: string; pending: number; reviewed: number; hidden: number;
  memo: string | null;
  account_id: number; account_kind: string;
  goal_name: string | null;
};

export function transactions(db: DatabaseSync, userId: number, month: string) {
  const rows = db.prepare(`
    SELECT l.id, l.date, l.merchant, l.account_name AS account, l.amount_cents, l.category_id, l.type AS kind,
      l.pending, l.reviewed, l.hidden, l.memo, l.account_id, l.account_kind, g.name AS goal_name,
      COALESCE(l.category_name, CASE l.type WHEN 'expense' THEN 'Uncategorized' WHEN 'income' THEN 'Income' ELSE 'Transfer' END) AS category
    FROM ledger l
    LEFT JOIN goal_purchases p ON p.transaction_id = l.id
    LEFT JOIN goals g ON g.id = p.goal_id AND g.user_id = l.user_id
    WHERE l.user_id = ? AND l.date BETWEEN ? AND ? ORDER BY l.date DESC, l.id ASC
  `).all(userId, month + "-01", month + "-31") as Transaction[];
  // SQLite rows have a null prototype. Client component props need plain objects.
  return rows.map((row) => ({ ...row }));
}
