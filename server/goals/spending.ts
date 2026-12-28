import type { DatabaseSync } from "node:sqlite";
import { moveSaved } from "./ledger.ts";
import { findGoal, GoalFundingError, inGoalTransaction } from "./goals.ts";

export function spendFromGoal(db: DatabaseSync, userId: number, goalId: number, transactionId: number) {
  inGoalTransaction(db, () => {
    const goal = findGoal(db, userId, goalId);
    if (goal.state === "closed" || goal.archived_at || goal.account_id === null) throw new GoalFundingError("Choose an open goal with a funding account.");
    const split = db.prepare(`SELECT 1 FROM transactions s JOIN transactions t ON t.id = s.split_parent_id
      JOIN accounts a ON a.id = t.account_id WHERE t.id = ? AND a.user_id = ? AND s.removed_at IS NULL`).get(transactionId, userId);
    if (split) throw new GoalFundingError("A split transaction cannot be covered by a goal. Choose one of its parts.");
    const transaction = db.prepare(`
      SELECT t.account_id, t.amount_cents, a.kind AS account_kind,
        a.balance_cents IS NOT NULL AND COALESCE(a.balance_as_of, '') >= COALESCE(r.started_at, '') AS balance_current
      FROM ledger l JOIN transactions t ON t.id = l.id JOIN accounts a ON a.id = l.account_id
      JOIN accounts funding ON funding.id = ? AND funding.user_id = a.user_id AND funding.currency = a.currency
      LEFT JOIN sync_runs r ON r.id = t.first_seen_sync_run_id
      WHERE l.id = ? AND l.user_id = ? AND l.type = 'expense' AND l.amount_cents < 0 AND l.pending = 0
    `).get(goal.account_id, transactionId, userId);
    const cardPurchase = transaction?.account_kind === "credit_card";
    if (!transaction || (!cardPurchase && transaction.account_id !== goal.account_id)) {
      throw new GoalFundingError("Choose a posted expense from the goal’s bank account or a credit card.");
    }
    const existing = db.prepare("SELECT goal_id FROM goal_purchases WHERE transaction_id = ?").get(transactionId);
    if (existing?.goal_id === goalId) return;
    if (existing) throw new GoalFundingError("This transaction is already covered by a goal.");
    if (!cardPurchase && !transaction.balance_current) {
      throw new GoalFundingError("Sync the funding account’s balance before recording this expense.");
    }
    const amount = -Number(transaction.amount_cents);
    if (amount > goal.saved_cents) throw new GoalFundingError("This goal does not have enough saved for the full purchase.");

    db.prepare("INSERT INTO goal_purchases (transaction_id, goal_id, amount_cents) VALUES (?, ?, ?)")
      .run(transactionId, goalId, amount);
    moveSaved(db, goalId, -amount, "purchase", { transactionId });
    db.prepare("UPDATE goals SET state = CASE WHEN funding_mode = 'one-time' THEN 'spending' ELSE state END WHERE id = ?").run(goalId);
  });
}

/** Returns a purchase's money to its goal when the purchase goes away. Call inside the same write transaction. */
export function releasePurchase(db: DatabaseSync, userId: number, transactionId: number) {
  const purchase = db.prepare(`SELECT p.goal_id, p.amount_cents, g.state, g.archived_at FROM goal_purchases p
    JOIN goals g ON g.id = p.goal_id WHERE p.transaction_id = ? AND g.user_id = ?`).get(transactionId, userId);
  if (!purchase) return;
  db.prepare("DELETE FROM goal_purchases WHERE transaction_id = ?").run(transactionId);
  if (purchase.state !== "closed" && !purchase.archived_at) {
    moveSaved(db, Number(purchase.goal_id), Number(purchase.amount_cents), "purchase", { transactionId });
  }
}
