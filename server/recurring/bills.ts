import type { DatabaseSync } from "node:sqlite";
import { addDays, addMonths } from "../../lib/dates.ts";
import { dayOf, graceDays, statusOf, type Status } from "../../lib/recurring.ts";

type Account = {
  id: number; name: string; kind: "credit_card" | "loan"; due_day: number; statement_balance_cents: number | null; statement_date: string | null;
  minimum_payment_cents: number | null; planned_payment_cents: number | null; heard: number;
};

export type Bill = {
  account_id: number; name: string; kind: Account["kind"]; due_date: string;
  /** What is owed for this date, as a negative amount; null when the account says nothing. */
  amount_cents: number | null; paid_cents: number; status: Status;
};

/** Card and loan due dates in one month, paid by money arriving on the account. */
export function bills(db: DatabaseSync, userId: number, month: string, today: string): Bill[] {
  const accounts = db.prepare(`
    SELECT a.id, COALESCE(a.display_name, a.name) AS name, a.kind, COALESCE(a.due_day, a.provider_due_day) AS due_day,
      COALESCE(a.statement_balance_cents, a.provider_statement_balance_cents) AS statement_balance_cents,
      COALESCE(a.statement_date, a.provider_statement_date) AS statement_date,
      COALESCE(a.minimum_payment_cents, a.provider_minimum_payment_cents) AS minimum_payment_cents, a.planned_payment_cents, EXISTS (SELECT 1 FROM transactions t WHERE t.account_id = a.id AND t.removed_at IS NULL) AS heard
    FROM accounts a
    WHERE a.user_id = ? AND a.kind IN ('credit_card', 'loan') AND COALESCE(a.due_day, a.provider_due_day) IS NOT NULL AND a.closed_at IS NULL AND a.hidden = 0
    ORDER BY 4, a.id
  `).all(userId) as Account[];
  const received = db.prepare(`
    SELECT COALESCE(SUM(t.amount_cents), 0) AS paid FROM ledger t
    WHERE t.user_id = ? AND t.account_id = ? AND t.type = 'transfer' AND t.amount_cents > 0 AND t.counted = 1 AND t.hidden = 0
      AND t.date > ? AND t.date <= ?
  `);
  return accounts.flatMap((account) => {
    const due = dayOf(month, account.due_day);
    const statement = account.statement_date && account.statement_date < due && due <= addDays(account.statement_date, 45) ? account.statement_date : null;
    const after = statement ?? addDays(dayOf(addMonths(month, -1), account.due_day), graceDays);
    const paid = Number(received.get(userId, account.id, after, addDays(due, graceDays))?.paid);
    // A past month says nothing about a bill nobody paid through this app.
    if (!paid && month < today.slice(0, 7)) return [];
    const owed = statement && account.statement_balance_cents !== null ? account.statement_balance_cents
      : account.kind === "loan" ? account.planned_payment_cents ?? account.minimum_payment_cents : account.minimum_payment_cents;
    if (!paid && owed !== null && owed <= 0) return [];
    let status: Status = paid ? "paid" : statusOf({ state: "expected", due_date: due, expected_cents: null, paid_cents: null, varies: true }, today);
    // With no transactions at all there is no way to tell whether it was paid.
    if (!account.heard && (status === "overdue" || status === "due")) status = "passed";
    return [{ account_id: account.id, name: account.name, kind: account.kind, due_date: due, amount_cents: owed === null || owed <= 0 ? null : -owed, paid_cents: paid, status }];
  });
}
