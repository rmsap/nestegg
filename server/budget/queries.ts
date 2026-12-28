import type { DatabaseSync } from "node:sqlite";
import type { BudgetCategory, BudgetData, BudgetMode, MonthActuals } from "../../lib/budget.ts";
import { categoryBudgets, categoryHierarchy } from "../../lib/categories.ts";

export type Category = {
  id: number; name: string; color: string; parent_id: number | null; limit_cents: number | null; spent: number; activity: number;
  system_key: string | null; disabled: number; exclude_from_budget: number;
};

/** The month's expense categories that belong in the budget, with its spending. */
export function categories(db: DatabaseSync, userId: number, month: string) {
  const rows = db.prepare(`
    SELECT c.id, c.name, c.color, c.parent_id, c.system_key, c.disabled, c.exclude_from_budget, l.limit_cents,
      COALESCE(s.spent, 0) AS spent,
      -- References that a deletion has to move, including rows the ledger leaves out.
      (SELECT COUNT(*) FROM transactions WHERE category_id = c.id AND account_id IN (SELECT id FROM accounts WHERE user_id = c.user_id))
        + (SELECT COUNT(*) FROM merchants WHERE default_category_id = c.id AND user_id = c.user_id) AS activity
    FROM categories c
    LEFT JOIN budget_limits l ON l.category_id = c.id AND l.user_id = c.user_id AND l.month = $month
    LEFT JOIN (
      SELECT category_id, SUM(-amount_cents) AS spent FROM ledger
      WHERE user_id = $user AND type = 'expense' AND counted = 1 AND hidden = 0 AND date BETWEEN $start AND $end
      GROUP BY category_id
    ) s ON s.category_id = c.id
    WHERE c.user_id = $user AND c.type = 'expense'
    ORDER BY c.position, c.id
  `).all({ $user: userId, $month: month, $start: month + "-01", $end: month + "-31" }).map((row) => ({ ...row })) as Category[];
  const hierarchy = categoryHierarchy(rows);
  const excluded = new Set(rows.filter((row) => row.exclude_from_budget).map((row) => row.id));
  const kept = new Set<number>();
  // Deepest first, so a disabled group stays while anything under it still shows.
  for (const { category, ancestors } of [...hierarchy].reverse()) {
    if (excluded.has(category.id) || ancestors.some((id) => excluded.has(id))) continue;
    if (!category.disabled || category.spent !== 0 || category.limit_cents !== null ||
      rows.some((child) => child.parent_id === category.id && kept.has(child.id))) kept.add(category.id);
  }
  return rows.filter((row) => kept.has(row.id));
}

export function budgetIncome(db: DatabaseSync, userId: number, month: string) {
  return Number(db.prepare("SELECT expected_income_cents FROM budget_months WHERE user_id = ? AND month = ?")
    .get(userId, month)?.expected_income_cents ?? 0);
}

function spending(db: DatabaseSync, userId: number, month: string, filter: string) {
  return Number(db.prepare(`
    SELECT COALESCE(SUM(-amount_cents), 0) AS spent FROM ledger
    WHERE user_id = ? AND type = 'expense' AND counted = 1 AND hidden = 0 AND date BETWEEN ? AND ? ${filter}
  `).get(userId, month + "-01", month + "-31")?.spent ?? 0);
}

/** All spending in the month, whether or not its category is budgeted. */
export const monthSpending = (db: DatabaseSync, userId: number, month: string) => spending(db, userId, month, "");

export const uncategorizedSpending = (db: DatabaseSync, userId: number, month: string) => spending(db, userId, month, "AND category_id IS NULL");

export function budgetTotals(list: Category[], uncategorized: number) {
  const budgets = categoryBudgets(list);
  return {
    spent: list.reduce((total, category) => total + category.spent, uncategorized),
    planned: list.filter((category) => category.parent_id === null)
      .reduce((total, category) => total + (budgets.get(category.id)?.limit ?? 0), 0),
  };
}

/** Everything the budget calculations read, for all months. */
export function loadBudget(db: DatabaseSync, userId: number): BudgetData {
  const mode = db.prepare("SELECT budget_mode FROM users WHERE id = ?").get(userId)?.budget_mode;
  const list = db.prepare(`
    SELECT c.id, c.name, c.color, c.icon, c.type, c.parent_id, c.system_key, c.disabled, c.exclude_from_budget,
      c.budget_bucket, c.rollover, c.rollover_start, c.rollover_opening_cents, c.target_cents, c.target_months,
      (SELECT COUNT(*) FROM transactions WHERE category_id = c.id AND account_id IN (SELECT id FROM accounts WHERE user_id = c.user_id))
        + (SELECT COUNT(*) FROM merchants WHERE default_category_id = c.id AND user_id = c.user_id) AS activity
    FROM categories c WHERE c.user_id = ? AND c.type IN ('income', 'expense')
    ORDER BY c.position, c.id
  `).all(userId).map((row) => ({ ...row })) as BudgetCategory[];

  const limits: BudgetData["limits"] = new Map();
  for (const row of db.prepare("SELECT month, category_id, limit_cents FROM budget_limits WHERE user_id = ?").all(userId)) {
    const month = String(row.month);
    if (!limits.has(month)) limits.set(month, new Map());
    limits.get(month)!.set(Number(row.category_id), Number(row.limit_cents));
  }
  const months: BudgetData["months"] = new Map(
    db.prepare("SELECT month, expected_income_cents, flex_cents FROM budget_months WHERE user_id = ?").all(userId)
      .map((row) => [String(row.month), { income: Number(row.expected_income_cents), flex: row.flex_cents === null ? null : Number(row.flex_cents) }]));

  const actuals = new Map<string, MonthActuals>();
  const totals = db.prepare(`
    SELECT substr(date, 1, 7) AS month, category_id, type, SUM(amount_cents) AS cents FROM ledger
    WHERE user_id = ? AND counted = 1 AND hidden = 0 AND type IN ('income', 'expense')
    GROUP BY 1, 2, 3
  `).all(userId);
  for (const row of totals) {
    const month = String(row.month);
    if (!actuals.has(month)) actuals.set(month, { categories: new Map(), uncategorized: { income: 0, expense: 0 } });
    const entry = actuals.get(month)!;
    const type = row.type as "income" | "expense";
    const cents = type === "expense" ? 0 - Number(row.cents) : Number(row.cents);
    if (row.category_id === null) entry.uncategorized[type] += cents;
    else entry.categories.set(Number(row.category_id), (entry.categories.get(Number(row.category_id)) ?? 0) + cents);
  }
  return { mode: (mode === "flex" ? "flex" : "category") as BudgetMode, categories: list, limits, months, actuals };
}
