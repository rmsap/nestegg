import type { DatabaseSync } from "node:sqlite";
import { savingsPace } from "../../lib/savings-goals.ts";
import type { SavingsGoal } from "./goals.ts";
import { goalEntries } from "./savings.ts";

/** Whether a saved-money goal is keeping up, from its plan and its first entry. */
export function paceOf(db: DatabaseSync, userId: number, goal: SavingsGoal, today: string) {
  const first = goalEntries(db, userId, goal.id).at(-1);
  return savingsPace({
    target: goal.target_cents, saved: goal.saved_cents, targetDate: goal.target_date, monthly: goal.monthly_cents,
    first: first ? { date: first.date, cents: first.amount_cents } : null,
  }, today);
}
