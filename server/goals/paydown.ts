import type { DatabaseSync } from "node:sqlite";
import type { Debt } from "../../lib/payoff.ts";
import { GoalFundingError, inGoalTransaction } from "./goals.ts";

export type Liability = {
  id: number; name: string; kind: string; balance_cents: number; apr_bps: number | null;
  minimum_payment_cents: number | null; planned_payment_cents: number | null;
};

/** Every open liability that still owes something. */
export function liabilities(db: DatabaseSync, userId: number) {
  return db.prepare(`
    SELECT id, COALESCE(display_name, name) AS name, kind, balance_cents, COALESCE(apr_bps, provider_apr_bps) AS apr_bps,
      COALESCE(minimum_payment_cents, provider_minimum_payment_cents) AS minimum_payment_cents, planned_payment_cents
    FROM accounts WHERE user_id = ? AND class = 'liability' AND closed_at IS NULL AND hidden = 0 AND balance_cents > 0
    ORDER BY balance_cents DESC, id
  `).all(userId).map((row) => ({ ...row })) as Liability[];
}

export const paymentOf = (account: Liability) => account.planned_payment_cents ?? account.minimum_payment_cents;

/** Those with both a rate and a payment, which is what a projection needs. */
export const projectable = (list: Liability[]): Debt[] => list.flatMap((account) => {
  const payment = paymentOf(account);
  return account.apr_bps === null || !payment ? [] : [{ id: account.id, name: account.name, balance: account.balance_cents, aprBps: account.apr_bps, payment }];
});

export function saveDebtTerms(db: DatabaseSync, userId: number, accountId: number, aprBps: number, payment: number) {
  if (!Number.isSafeInteger(aprBps) || aprBps < 0 || aprBps > 100_000) throw new GoalFundingError("Enter a rate from 0 to 1,000 percent.");
  if (!Number.isSafeInteger(payment) || payment <= 0) throw new GoalFundingError("Enter a monthly payment greater than zero.");
  const changed = db.prepare(`UPDATE accounts SET apr_bps = CASE WHEN ?1 IS provider_apr_bps THEN NULL ELSE ?1 END, planned_payment_cents = ?2
    WHERE id = ?3 AND user_id = ?4 AND class = 'liability'`).run(aprBps, payment, accountId, userId);
  if (!changed.changes) throw new GoalFundingError("That account could not be found.");
}

export const debtExtra = (db: DatabaseSync, userId: number) =>
  Number(db.prepare("SELECT debt_extra_cents FROM users WHERE id = ?").get(userId)?.debt_extra_cents ?? 0);

/** The extra monthly debt payment the budget plans for. */
export function setDebtExtra(db: DatabaseSync, userId: number, cents: number) {
  if (!Number.isSafeInteger(cents) || cents < 0 || cents > 100_000_000) throw new GoalFundingError("Enter a valid extra amount.");
  inGoalTransaction(db, () => { db.prepare("UPDATE users SET debt_extra_cents = ? WHERE id = ?").run(cents, userId); });
}
