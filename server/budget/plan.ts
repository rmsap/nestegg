import type { DatabaseSync } from "node:sqlite";
import { bucketOf, monthView, suggestLimits, flatten, type Bucket, type BudgetMode } from "../../lib/budget.ts";
import { addMonths } from "../../lib/dates.ts";
import { writeTransaction } from "../transactions/store.ts";
import { loadBudget } from "./queries.ts";

export class BudgetError extends Error {}

const maxCents = 100_000_000;
const validCents = (cents: number) => Number.isInteger(cents) && cents >= 0 && cents <= maxCents;

function budgetCategory(db: DatabaseSync, userId: number, id: number) {
  const row = db.prepare("SELECT type, parent_id FROM categories WHERE id = ? AND user_id = ? AND type IN ('income', 'expense')")
    .get(id, userId);
  if (!row) throw new BudgetError("This category is no longer available.");
  return row;
}

/** Repeating amounts in force for a month, by category. A null amount means none. */
export function repeating(db: DatabaseSync, userId: number, month: string) {
  return new Map(db.prepare(`SELECT category_id, limit_cents FROM budget_defaults d WHERE user_id = ? AND from_month = (
      SELECT MAX(from_month) FROM budget_defaults WHERE user_id = d.user_id AND category_id = d.category_id AND from_month <= ?)`)
    .all(userId, month).map((row) => [Number(row.category_id), row.limit_cents === null ? null : Number(row.limit_cents)]));
}

function putLimit(db: DatabaseSync, userId: number, month: string, categoryId: number, cents: number | null) {
  if (cents === null) {
    db.prepare("DELETE FROM budget_limits WHERE user_id = ? AND month = ? AND category_id = ?").run(userId, month, categoryId);
  } else {
    db.prepare(`INSERT INTO budget_limits (user_id, month, category_id, limit_cents) VALUES (?, ?, ?, ?)
      ON CONFLICT(user_id, month, category_id) DO UPDATE SET limit_cents = excluded.limit_cents`).run(userId, month, categoryId, cents);
  }
}

/** Creates the month with its repeating amounts if it is new. Call inside a transaction. */
export function ensureMonth(db: DatabaseSync, userId: number, month: string) {
  const made = db.prepare("INSERT INTO budget_months (user_id, month) VALUES (?, ?) ON CONFLICT DO NOTHING").run(userId, month);
  if (!made.changes) return;
  for (const [category, cents] of repeating(db, userId, month)) putLimit(db, userId, month, category, cents);
}

export function setLimit(db: DatabaseSync, userId: number, categoryId: number, month: string, cents: number | null) {
  if (cents !== null && !validCents(cents)) throw new BudgetError("Enter a valid budget or leave it blank.");
  writeTransaction(db, () => {
    budgetCategory(db, userId, categoryId);
    ensureMonth(db, userId, month);
    putLimit(db, userId, month, categoryId, cents);
  });
}

/** Sets this month, every later month that exists, and months created later. */
export function applyForward(db: DatabaseSync, userId: number, categoryId: number, month: string, cents: number | null) {
  if (cents !== null && !validCents(cents)) throw new BudgetError("Enter a valid budget or leave it blank.");
  writeTransaction(db, () => {
    budgetCategory(db, userId, categoryId);
    ensureMonth(db, userId, month);
    db.prepare("DELETE FROM budget_defaults WHERE user_id = ? AND category_id = ? AND from_month >= ?").run(userId, categoryId, month);
    db.prepare("INSERT INTO budget_defaults (user_id, category_id, from_month, limit_cents) VALUES (?, ?, ?, ?)")
      .run(userId, categoryId, month, cents);
    const later = db.prepare("SELECT month FROM budget_months WHERE user_id = ? AND month >= ?").all(userId, month);
    for (const row of later) putLimit(db, userId, String(row.month), categoryId, cents);
  });
}

export function setFlex(db: DatabaseSync, userId: number, month: string, cents: number | null) {
  if (cents !== null && !validCents(cents)) throw new BudgetError("Enter a valid budget or leave it blank.");
  writeTransaction(db, () => {
    ensureMonth(db, userId, month);
    db.prepare("UPDATE budget_months SET flex_cents = ? WHERE user_id = ? AND month = ?").run(cents, userId, month);
  });
}

export const startChoices = ["copy", "average", "repeating"] as const;
export type Start = typeof startChoices[number];

/** Gives a month without a plan one. */
export function startMonth(db: DatabaseSync, userId: number, month: string, start: Start, today: string) {
  const suggested = start === "average" ? suggestLimits(loadBudget(db, userId), month, today) : null;
  if (suggested && !suggested.size) throw new BudgetError("There is no complete month to average yet.");
  writeTransaction(db, () => {
    if (db.prepare(`SELECT 1 FROM budget_limits WHERE user_id = ? AND month = ?
      UNION ALL SELECT 1 FROM budget_months WHERE user_id = ? AND month = ? AND flex_cents IS NOT NULL`).get(userId, month, userId, month)) {
      throw new BudgetError("This month already has a budget.");
    }
    ensureMonth(db, userId, month);
    const standing = repeating(db, userId, month);
    if (start === "repeating" && ![...standing.values()].some((cents) => cents !== null)) {
      throw new BudgetError("There are no repeating amounts for this month.");
    }
    if (start === "copy") {
      const from = addMonths(month, -1);
      const source = db.prepare("SELECT expected_income_cents, flex_cents FROM budget_months WHERE user_id = ? AND month = ?").get(userId, from);
      const limits = db.prepare("SELECT category_id, limit_cents FROM budget_limits WHERE user_id = ? AND month = ?").all(userId, from);
      if (!source || (!limits.length && source.flex_cents === null)) throw new BudgetError("Last month has no budget to copy.");
      db.prepare("UPDATE budget_months SET expected_income_cents = ?, flex_cents = ? WHERE user_id = ? AND month = ?")
        .run(source.expected_income_cents, source.flex_cents, userId, month);
      for (const row of limits) {
        if (!standing.has(Number(row.category_id))) putLimit(db, userId, month, Number(row.category_id), Number(row.limit_cents));
      }
    }
    for (const [category, cents] of suggested ?? []) {
      if (!standing.has(category) && validCents(cents)) putLimit(db, userId, month, category, cents);
    }
    for (const [category, cents] of standing) putLimit(db, userId, month, category, cents);
  });
}

/** Removes the month's amounts. Repeating amounts stay for months created afterwards. */
export function clearMonth(db: DatabaseSync, userId: number, month: string) {
  writeTransaction(db, () => {
    db.prepare("DELETE FROM budget_limits WHERE user_id = ? AND month = ?").run(userId, month);
    db.prepare("DELETE FROM budget_months WHERE user_id = ? AND month = ?").run(userId, month);
  });
}

export function setMode(db: DatabaseSync, userId: number, mode: BudgetMode) {
  db.prepare("UPDATE users SET budget_mode = ? WHERE id = ?").run(mode, userId);
}

export type CategoryBudgetSettings = {
  bucket: Bucket; rollover: boolean; start: string; opening: number; target: number | null; targetMonths: number | null;
};

export function saveCategorySettings(db: DatabaseSync, userId: number, categoryId: number, settings: CategoryBudgetSettings) {
  const { bucket, rollover, start, opening, target, targetMonths } = settings;
  writeTransaction(db, () => {
    const category = budgetCategory(db, userId, categoryId);
    if (category.type !== "expense") throw new BudgetError("Only expense categories have these settings.");
    if ((target === null) !== (targetMonths === null)) throw new BudgetError("Enter both a target and its number of months.");
    if (target !== null && (!validCents(target) || target === 0 || !(targetMonths! >= 1 && targetMonths! <= 120))) {
      throw new BudgetError("Enter a target above zero over 1 to 120 months.");
    }
    if (!Number.isInteger(opening) || Math.abs(opening) > maxCents) throw new BudgetError("Enter a valid starting balance.");
    // The bucket is stored only when it differs from what the group already gives, so a later move follows the new group.
    const all = loadBudget(db, userId).categories;
    const byId = new Map(all.map((item) => [item.id, item]));
    const inherited = bucketOf({ ...byId.get(categoryId)!, budget_bucket: null }, byId);
    db.prepare(`UPDATE categories SET budget_bucket = ?, rollover = ?, rollover_start = ?, rollover_opening_cents = ?, target_cents = ?, target_months = ?
      WHERE id = ? AND user_id = ?`).run(bucket === inherited ? null : bucket, Number(rollover), start, opening, target, targetMonths, categoryId, userId);
  });
}

export function setRollover(db: DatabaseSync, userId: number, categoryId: number, on: boolean, month: string) {
  writeTransaction(db, () => {
    const category = budgetCategory(db, userId, categoryId);
    if (category.type !== "expense") throw new BudgetError("Only expense categories roll over.");
    db.prepare("UPDATE categories SET rollover = ?, rollover_start = COALESCE(rollover_start, ?) WHERE id = ? AND user_id = ?")
      .run(Number(on), month, categoryId, userId);
  });
}

/** Moves planned money from one expense category to another, leaving the month's total as it was. */
export function moveMoney(db: DatabaseSync, userId: number, month: string, fromId: number, toId: number, cents: number) {
  if (!validCents(cents) || cents === 0) throw new BudgetError("Enter an amount above zero.");
  writeTransaction(db, () => {
    const parents = new Map<number, number | null>(db.prepare("SELECT id, parent_id FROM categories WHERE user_id = ?").all(userId)
      .map((row) => [Number(row.id), row.parent_id === null ? null : Number(row.parent_id)]));
    for (const id of [fromId, toId]) {
      if (budgetCategory(db, userId, id).type !== "expense") throw new BudgetError("Move money between expense categories.");
    }
    const line = (id: number) => {
      const ids = [id];
      for (let at = parents.get(id); at != null && ids.length < 100; at = parents.get(at)) ids.push(at);
      return ids;
    };
    if (line(fromId).includes(toId) || line(toId).includes(fromId)) throw new BudgetError("Choose a category outside this group.");
    ensureMonth(db, userId, month);
    const data = loadBudget(db, userId);
    const view = monthView(data, month);
    const nodes = new Map(flatten(view.expense.roots).map(({ node }) => [node.category.id, node]));
    const from = nodes.get(fromId), to = nodes.get(toId);
    if (!from || !to) throw new BudgetError("This category is not part of the budget.");
    if ((from.planned ?? 0) < cents) throw new BudgetError("That is more than the category has budgeted.");
    const changes = new Map<number, number>();
    const change = (id: number, delta: number) => changes.set(id, (changes.get(id) ?? 0) + delta);
    change(fromId, -cents);
    change(toId, cents);
    // A group with its own amount has to move with its children, or the total would change.
    for (const [id, delta] of [[fromId, -cents], [toId, cents]]) {
      for (const ancestor of line(id).slice(1)) {
        const node = nodes.get(ancestor);
        if (node && !node.fromChildren && node.planned !== null) change(ancestor, delta);
      }
    }
    for (const [id, delta] of changes) {
      if (!delta) continue;
      const next = (nodes.get(id)!.planned ?? 0) + delta;
      if (!validCents(next)) throw new BudgetError("That is more than the group has budgeted.");
      putLimit(db, userId, month, id, next);
    }
    const amount = view.flex?.flexible.amount ?? null;
    if (amount !== null) {
      const next = amount + (to.bucket === "flexible" ? cents : 0) - (from.bucket === "flexible" ? cents : 0);
      if (!validCents(next)) throw new BudgetError("That is more than the flexible amount.");
      db.prepare("UPDATE budget_months SET flex_cents = ? WHERE user_id = ? AND month = ?").run(next, userId, month);
    }
  });
}
