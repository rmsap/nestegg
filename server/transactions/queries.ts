import type { DatabaseSync } from "node:sqlite";
import type { TransactionFilter } from "../../lib/transaction-filters.ts";
import { countedSql, filterSql } from "./filter.ts";

export type TagRef = { id: number; name: string; color: string };

export type Transaction = {
  id: number; date: string; merchant: string; account: string; amount_cents: number;
  category_id: number | null; category: string; category_icon: string; category_color: string | null;
  kind: string; pending: number; reviewed: number; hidden: number; counted: number;
  memo: string | null;
  account_id: number; account_kind: string;
  split_parent_id: number | null; source: string;
  goal_name: string | null;
  tags: TagRef[];
};

const columns = `l.id, l.date, l.merchant, l.account_name AS account, l.amount_cents, l.category_id, l.type AS kind,
  l.pending, l.reviewed, l.hidden, l.counted, l.memo, l.account_id, l.account_kind, l.split_parent_id, l.source, g.name AS goal_name,
  COALESCE(l.category_name, CASE l.type WHEN 'expense' THEN 'Uncategorized' WHEN 'income' THEN 'Income' ELSE 'Transfer' END) AS category,
  COALESCE(k.icon, CASE l.type WHEN 'income' THEN 'income' WHEN 'transfer' THEN 'transfer' ELSE 'tag' END) AS category_icon,
  k.color AS category_color,
  (SELECT json_group_array(json_object('id', x.id, 'name', x.name, 'color', x.color)) FROM transaction_tags tt
    JOIN tags x ON x.id = tt.tag_id AND x.user_id = l.user_id WHERE tt.transaction_id = l.id) AS tags`;

const joins = `LEFT JOIN goal_purchases p ON p.transaction_id = l.id
  LEFT JOIN goals g ON g.id = p.goal_id AND g.user_id = l.user_id
  LEFT JOIN categories k ON k.id = l.category_id AND k.user_id = l.user_id`;

// SQLite rows have a null prototype. Client component props need plain objects.
const plain = (row: Record<string, unknown>) => ({ ...row, tags: JSON.parse(String(row.tags)) }) as Transaction;

/** One month, hidden rows left out, newest first; `limit` picks the rows before their columns are worked out. */
export function transactions(db: DatabaseSync, userId: number, month: string, limit?: number) {
  const within = (of: string) => `${of}user_id = $user AND ${of}date BETWEEN $start AND $end AND ${of}hidden = 0`;
  const pick = limit === undefined ? within("l.")
    : `l.id IN (SELECT id FROM ledger WHERE ${within("")} ORDER BY date DESC, id ASC LIMIT ${Number(limit)})`;
  return db.prepare(`SELECT ${columns} FROM ledger l ${joins} WHERE ${pick} ORDER BY l.date DESC, l.id ASC`)
    .all({ user: userId, start: month + "-01", end: month + "-31" }).map(plain);
}

export const pageSize = 50;

export type Cursor = { date: string; id: number };

export function parseCursor(value: unknown): Cursor | null {
  const match = typeof value === "string" ? /^(\d{4}-\d{2}-\d{2})\.(\d{1,15})$/.exec(value) : null;
  return match ? { date: match[1], id: Number(match[2]) } : null;
}

export const cursorText = (cursor: Cursor) => `${cursor.date}.${cursor.id}`;

/**
 * Newest first. Without `through`, the first page; with it, everything down to and including that row.
 * `more` is the `through` of one further page, or null at the end.
 */
export function listTransactions(db: DatabaseSync, userId: number, filter: TransactionFilter, { today, through, limit = pageSize }: {
  today: string; through?: Cursor | null; limit?: number;
}) {
  const { where, params } = filterSql(userId, filter, today);
  const select = (extra: string, values: Record<string, string | number>) => db.prepare(`
    SELECT ${columns} FROM ledger l ${joins} WHERE ${where} ${extra}
  `).all({ ...params, ...values }).map(plain);
  const order = "ORDER BY l.date DESC, l.id DESC";
  // The row value bounds the index scan, so a later page costs no more than the first.
  const rows = through
    ? select(`AND (l.date, l.id) >= ($cursorDate, $cursorId) ${order}`, { cursorDate: through.date, cursorId: through.id })
    : select(`${order} LIMIT $limit`, { limit });
  const last = rows.at(-1);
  let more: string | null = null;
  if (last) {
    const next = db.prepare(`
      SELECT l.date, l.id FROM ledger l WHERE ${where} AND (l.date, l.id) < ($cursorDate, $cursorId) ${order} LIMIT $limit
    `).all({ ...params, cursorDate: last.date, cursorId: last.id, limit }).at(-1);
    if (next) more = cursorText(next as Cursor);
  }
  return { rows, more };
}

export type Summary = { count: number; moneyIn: number; moneyOut: number; net: number };

type Sums = { count: number; other: number; income: number; expense: number; moved_in: number; moved_out: number };

const sums = (filter: TransactionFilter) => {
  const counted = countedSql(filter);
  const sum = (condition: string) => `COALESCE(SUM(CASE WHEN ${counted} AND ${condition} THEN l.amount_cents END), 0)`;
  return `COUNT(*) AS count, COUNT(*) FILTER (WHERE l.type <> 'transfer') AS other,
    ${sum("l.type = 'income'")} AS income, ${sum("l.type = 'expense'")} AS expense,
    ${sum("l.type = 'transfer' AND l.amount_cents > 0")} AS moved_in, ${sum("l.type = 'transfer' AND l.amount_cents < 0")} AS moved_out`;
};

// Money moved between the user's own accounts is left out unless the matches are nothing but transfers.
function money({ count, other, income, expense, moved_in, moved_out }: Sums): Summary {
  const [moneyIn, out] = other ? [income, expense] : [moved_in, moved_out];
  return { count, moneyIn, moneyOut: out === 0 ? 0 : -out, net: moneyIn + out };
}

/** Totals over every match, not only the page. */
export function summarize(db: DatabaseSync, userId: number, filter: TransactionFilter, today: string) {
  const { where, params } = filterSql(userId, filter, today);
  return money(db.prepare(`SELECT ${sums(filter)} FROM ledger l WHERE ${where}`).get(params) as Sums);
}

/** Each listed day's net over all of its matches, by the same rules as the summary. */
export function dayNets(db: DatabaseSync, userId: number, filter: TransactionFilter, today: string, dates: string[]) {
  const { where, params } = filterSql(userId, filter, today);
  const rows = db.prepare(`
    SELECT l.date, ${sums(filter)} FROM ledger l WHERE ${where} AND l.date IN (SELECT value FROM json_each($days)) GROUP BY l.date
  `).all({ ...params, days: JSON.stringify(dates) }) as (Sums & { date: string })[];
  return Object.fromEntries(rows.map((row) => [row.date, money(row).net]));
}

export function matchingIds(db: DatabaseSync, userId: number, filter: TransactionFilter, today: string) {
  const { where, params } = filterSql(userId, filter, today);
  return db.prepare(`SELECT l.id FROM ledger l WHERE ${where}`).all(params).map((row) => Number(row.id));
}

export type Part = { id: number; amount_cents: number; category_id: number | null; memo: string | null };

export type Detail = {
  id: number; date: string; synced_date: string; merchant: string; merchant_id: number | null; original_description: string;
  amount_cents: number; kind: string; account_id: number; account: string;
  category_id: number | null; memo: string | null; reviewed: number; hidden: number; pending: number;
  source: string; split_parent_id: number | null; goal_name: string | null; tagIds: number[];
  /** Set when this row is split, or is one of the parts. */
  split: { parentId: number; total: number; parts: Part[] } | null;
};

/** One stored row, including a split parent, which the ledger leaves out. */
export function transactionDetail(db: DatabaseSync, userId: number, id: number): Detail | null {
  const row = db.prepare(`
    SELECT t.id, COALESCE(t.user_date, t.date) AS date, t.date AS synced_date, COALESCE(m.name, t.merchant) AS merchant, m.id AS merchant_id,
      COALESCE(t.original_description, t.merchant) AS original_description, t.amount_cents, t.kind, t.account_id, COALESCE(a.display_name, a.name) AS account,
      t.category_id, t.memo, t.reviewed, t.hidden, t.pending, t.source, t.split_parent_id, g.name AS goal_name
    FROM transactions t JOIN accounts a ON a.id = t.account_id
    LEFT JOIN merchants m ON m.id = t.merchant_id AND m.user_id = a.user_id
    LEFT JOIN goal_purchases p ON p.transaction_id = t.id
    LEFT JOIN goals g ON g.id = p.goal_id AND g.user_id = a.user_id
    WHERE t.id = ? AND a.user_id = ? AND t.removed_at IS NULL
  `).get(id, userId) as Omit<Detail, "tagIds" | "split"> | undefined;
  if (!row) return null;
  const tagIds = db.prepare("SELECT tag_id FROM transaction_tags WHERE transaction_id = ? ORDER BY tag_id").all(id).map((tag) => Number(tag.tag_id));
  const parentId = row.split_parent_id ?? row.id;
  const parts = db.prepare("SELECT id, amount_cents, category_id, memo FROM transactions WHERE split_parent_id = ? AND removed_at IS NULL ORDER BY id")
    .all(parentId).map((part) => ({ ...part })) as Part[];
  const total = parts.reduce((sum, part) => sum + part.amount_cents, 0);
  return { ...row, tagIds, split: parts.length ? { parentId, total, parts } : null };
}
