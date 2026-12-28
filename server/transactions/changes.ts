import type { DatabaseSync } from "node:sqlite";
import { dateWords } from "../../lib/dates.ts";
import { money } from "../../lib/finance.ts";

export type Actor = "user" | "sync" | "rule" | "import";
export type Change = { id: number; field: string; old_value: string; new_value: string; actor: Actor; at: string; rule_name: string | null };

const fields = ["Category", "Merchant", "Date", "Amount", "Account", "Memo", "Tags", "Hidden", "Reviewed", "Status"] as const;
type State = Record<typeof fields[number], string>;

const yes = (value: unknown) => value ? "Yes" : "No";

function states(db: DatabaseSync, userId: number, ids: number[]) {
  const rows = db.prepare(`
    SELECT t.id, c.name AS category, COALESCE(m.name, t.merchant) AS merchant, COALESCE(t.user_date, t.date) AS date,
      t.amount_cents, a.name AS account, t.memo, t.hidden, t.reviewed, t.pending,
      (SELECT group_concat(name, ', ' ORDER BY name) FROM tags g JOIN transaction_tags tt ON tt.tag_id = g.id
        WHERE tt.transaction_id = t.id AND g.user_id = a.user_id) AS tags
    FROM transactions t JOIN accounts a ON a.id = t.account_id
    LEFT JOIN categories c ON c.id = t.category_id AND c.user_id = a.user_id
    LEFT JOIN merchants m ON m.id = t.merchant_id AND m.user_id = a.user_id
    WHERE a.user_id = ? AND t.id IN (SELECT value FROM json_each(?))
  `).all(userId, JSON.stringify(ids));
  return new Map(rows.map((row) => [Number(row.id), {
    Category: String(row.category ?? "Uncategorized"), Merchant: String(row.merchant), Date: dateWords(String(row.date)),
    Amount: money(Number(row.amount_cents)), Account: String(row.account), Memo: String(row.memo ?? ""), Tags: String(row.tags ?? ""),
    Hidden: yes(row.hidden), Reviewed: yes(row.reviewed), Status: row.pending ? "Pending" : "Posted",
  } satisfies State]));
}

/** The rule behind each changed field, keyed by row id and field name. */
export type RuleNames = Map<string, string>;

/** Runs `work` and records what it changed on these rows; a field named in `rules` is credited to that rule. Call inside the write transaction. */
export function tracked<T>(db: DatabaseSync, userId: number, ids: number[], actor: Actor, work: () => T, now = new Date(), rules?: RuleNames) {
  const before = states(db, userId, ids);
  const result = work();
  const after = states(db, userId, [...before.keys()]);
  const add = db.prepare(
    "INSERT INTO transaction_changes (user_id, transaction_id, field, old_value, new_value, actor, at, rule_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  for (const [id, old] of before) {
    const next = after.get(id);
    for (const field of fields) {
      if (!next || next[field] === old[field]) continue;
      const rule = rules?.get(`${id}:${field}`) ?? null;
      add.run(userId, id, field, old[field], next[field], rule ? "rule" : actor, now.toISOString(), rule);
    }
  }
  return result;
}

export function changeHistory(db: DatabaseSync, userId: number, transactionId: number) {
  return db.prepare(`
    SELECT id, field, old_value, new_value, actor, at, rule_name FROM transaction_changes
    WHERE user_id = ? AND transaction_id = ? ORDER BY id DESC LIMIT 100
  `).all(userId, transactionId).map((row) => ({ ...row })) as Change[];
}
