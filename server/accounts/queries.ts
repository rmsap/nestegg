import type { DatabaseSync } from "node:sqlite";
import { validSubtype, type AccountKind } from "../../lib/accounts.ts";

export type Account = {
  id: number;
  /** The user's name for it, or else the provider's. */
  name: string;
  provider_name: string;
  kind: AccountKind;
  subtype: string | null;
  class: "asset" | "liability";
  balance_cents: number | null;
  balance_as_of: string | null;
  institution: string | null;
  last_four: string | null;
  closed_at: string | null;
  notes: string | null;
  position: number;
  hidden: number;
  exclude_from_net_worth: number;
  exclude_transactions: number;
  credit_limit_cents: number | null;
  apr_bps: number | null;
  minimum_payment_cents: number | null;
  planned_payment_cents: number | null;
  due_day: number | null;
  statement_balance_cents: number | null;
  statement_date: string | null;
  next_due_date: string | null;
  overdue: number | null;
  secured_by_account_id: number | null;
  connection_id: number | null;
  connection_label: string | null;
  connection_status: string | null;
  connection_enabled: number | null;
  last_synced_at: string | null;
};

const columns = `a.id, COALESCE(a.display_name, a.name) AS name, a.name AS provider_name, a.kind,
  a.subtype, a.provider_subtype, a.class, a.balance_cents, a.balance_as_of, a.institution, a.last_four, a.closed_at, a.notes,
  a.position, a.hidden, a.exclude_from_net_worth, a.exclude_transactions,
  COALESCE(a.credit_limit_cents, a.provider_credit_limit_cents) AS credit_limit_cents,
  COALESCE(a.apr_bps, a.provider_apr_bps) AS apr_bps,
  COALESCE(a.minimum_payment_cents, a.provider_minimum_payment_cents) AS minimum_payment_cents, a.planned_payment_cents,
  COALESCE(a.due_day, a.provider_due_day) AS due_day,
  COALESCE(a.statement_balance_cents, a.provider_statement_balance_cents) AS statement_balance_cents,
  COALESCE(a.statement_date, a.provider_statement_date) AS statement_date, a.next_due_date, a.overdue,
  a.secured_by_account_id, a.connection_id, c.label AS connection_label, c.status AS connection_status,
  c.enabled AS connection_enabled, c.last_synced_at`;

function read(db: DatabaseSync, where: string, order: string, params: number[]) {
  return db.prepare(`SELECT ${columns} FROM accounts a
    LEFT JOIN connections c ON c.id = a.connection_id AND c.user_id = a.user_id WHERE ${where} ${order}`)
    .all(...params).map(({ provider_subtype, ...row }) => ({
      ...row,
      subtype: validSubtype(row.kind as AccountKind, row.subtype) ?? validSubtype(row.kind as AccountKind, provider_subtype),
    })) as Account[];
}

/** In the user's order; accounts never moved come last, oldest first. */
export function accounts(db: DatabaseSync, userId: number) {
  return read(db, "a.user_id = ?", "ORDER BY a.position = 0, a.position, a.id", [userId]);
}

export function findAccount(db: DatabaseSync, userId: number, id: number): Account | null {
  return read(db, "a.user_id = ? AND a.id = ?", "", [userId, id])[0] ?? null;
}

export const inNetWorth = (account: Pick<Account, "closed_at" | "exclude_from_net_worth">) =>
  !account.closed_at && !account.exclude_from_net_worth;

export function knownNetWorth(list: Pick<Account, "class" | "balance_cents" | "closed_at" | "exclude_from_net_worth">[]) {
  return list.filter(inNetWorth).reduce((total, account) => {
    const balance = account.balance_cents ?? 0;
    return total + (account.class === "liability" ? -balance : balance);
  }, 0);
}

export type ValueEntry = { date: string; balance_cents: number; source: string };

/** Recorded balances, newest first. */
export function valueHistory(db: DatabaseSync, userId: number, accountId: number) {
  return db.prepare(`SELECT s.date, s.balance_cents, s.source FROM balance_snapshots s
    JOIN accounts a ON a.id = s.account_id WHERE a.user_id = ? AND a.id = ? ORDER BY s.date DESC`)
    .all(userId, accountId).map((row) => ({ ...row })) as ValueEntry[];
}

/** What deleting an account takes with it. */
export function accountContents(db: DatabaseSync, userId: number, accountId: number) {
  const row = db.prepare(`SELECT
      (SELECT COUNT(*) FROM transactions WHERE account_id = a.id AND removed_at IS NULL) AS transactions,
      (SELECT COUNT(*) FROM balance_snapshots WHERE account_id = a.id) AS balances,
      (SELECT COUNT(*) FROM goals WHERE account_id = a.id AND user_id = a.user_id) AS goals
    FROM accounts a WHERE a.user_id = ? AND a.id = ?`).get(userId, accountId);
  return row ? { transactions: Number(row.transactions), balances: Number(row.balances), goals: Number(row.goals) } : null;
}
