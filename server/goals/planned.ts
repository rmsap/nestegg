import type { DatabaseSync } from "node:sqlite";
import { plannedFor } from "../../lib/recurring-goals.ts";
import { savingsGoals } from "./goals.ts";
import { debtExtra } from "./paydown.ts";
import { recurringProgress, type GoalProgress } from "./recurring.ts";

export type Planned = {
  name: string; href: string;
  cents: number;
  /** Already in a budget category, so it adds nothing here. */
  inCategory: boolean;
};

/** Whether a goal's contributions are already planned as spending in a budgeted category. */
function inBudget(db: DatabaseSync, userId: number, item: GoalProgress) {
  const { goal } = item;
  let categoryId = goal.source === "category" ? goal.category_id : null;
  if (goal.source === "merchant") {
    const last = item.contributions.find((entry) => entry.transactionId !== null);
    const row = last && db.prepare("SELECT category_id FROM ledger WHERE id = ? AND user_id = ? AND type = 'expense'").get(last.transactionId, userId);
    categoryId = row?.category_id === null || row === undefined ? null : Number(row.category_id);
  }
  if (categoryId === null) return false;
  return Boolean(db.prepare(`SELECT 1 FROM categories c LEFT JOIN categories p ON p.id = c.parent_id AND p.user_id = c.user_id
    WHERE c.id = ? AND c.user_id = ? AND c.type = 'expense' AND c.exclude_from_budget = 0 AND COALESCE(p.exclude_from_budget, 0) = 0`)
    .get(categoryId, userId));
}

/** What a month's budget puts toward goals and extra debt payment. */
export function plannedContributions(db: DatabaseSync, userId: number, month: string, today: string,
  progress = recurringProgress(db, userId, today)): Planned[] {
  const saved = savingsGoals(db, userId).flatMap((goal) => {
    const complete = goal.target_cents !== null && goal.saved_cents >= goal.target_cents;
    return goal.monthly_cents === null || goal.archived_at || goal.state !== "funding" || complete ? []
      : [{ name: goal.name, href: `/goals/${goal.id}`, cents: goal.monthly_cents, inCategory: false }];
  });
  const recurring = progress.filter((item) => !item.goal.archived_at).flatMap((item) => {
    const cents = plannedFor(item.plan, item.contributions, month, today);
    if (!cents) return [];
    const inCategory = inBudget(db, userId, item);
    return [{ name: item.goal.name, href: `/goals/recurring/${item.goal.id}`, cents: inCategory ? 0 : cents, inCategory }];
  });
  const extra = debtExtra(db, userId);
  return [...saved, ...recurring, ...(extra ? [{ name: "Extra debt payment", href: "/goals?tab=paydown", cents: extra, inCategory: false }] : [])];
}
