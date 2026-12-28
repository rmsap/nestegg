import { isDate } from "../../lib/transaction-filters.ts";
import type { DatabaseSync } from "node:sqlite";
import { allocateGoalFunds, backingAccounts, findGoal, GoalFundingError, inGoalTransaction } from "./goals.ts";
import { moveSaved, type EntrySource } from "./ledger.ts";

export type GoalEntry = {
  id: number; date: string; amount_cents: number; source: EntrySource; transaction_id: number | null; merchant: string | null;
};

/** Newest first. Another user's goal has no entries. */
export function goalEntries(db: DatabaseSync, userId: number, goalId: number) {
  // Looked up row by row: a left join onto the ledger view would build the whole view first.
  return db.prepare(`
    SELECT e.id, e.date, e.amount_cents, e.source,
      (SELECT l.id FROM ledger l WHERE l.id = e.transaction_id AND l.user_id = g.user_id) AS transaction_id,
      (SELECT l.merchant FROM ledger l WHERE l.id = e.transaction_id AND l.user_id = g.user_id) AS merchant
    FROM goal_entries e JOIN goals g ON g.id = e.goal_id
    WHERE g.user_id = ? AND g.id = ? ORDER BY e.date DESC, e.id DESC
  `).all(userId, goalId).map((row) => ({ ...row })) as GoalEntry[];
}

function manualGoal(db: DatabaseSync, userId: number, goalId: number) {
  const goal = findGoal(db, userId, goalId);
  if (goal.funding !== "manual") throw new GoalFundingError("This goal is funded automatically.");
  if (goal.state === "closed" || goal.archived_at) throw new GoalFundingError("This goal is closed.");
  return goal;
}

function checkEntry(cents: number, date: string, today: string) {
  if (!Number.isSafeInteger(cents) || cents <= 0) throw new GoalFundingError("Enter an amount greater than zero.");
  if (!isDate(date) || date > today) {
    throw new GoalFundingError("Enter a date no later than today.");
  }
}

/** Reserves more of the backing account for a manual goal. */
export function contribute(db: DatabaseSync, userId: number, goalId: number, cents: number, date: string, today: string) {
  checkEntry(cents, date, today);
  inGoalTransaction(db, () => {
    const goal = manualGoal(db, userId, goalId);
    const account = backingAccounts(db, userId).find(({ id }) => id === goal.account_id);
    if (!account) throw new GoalFundingError("Choose an account for this goal first.");
    if (cents > (account.available ?? 0)) throw new GoalFundingError("That is more than the account has available.");
    moveSaved(db, goalId, cents, "manual", { date });
  });
}

export function withdraw(db: DatabaseSync, userId: number, goalId: number, cents: number, date: string, today: string) {
  checkEntry(cents, date, today);
  inGoalTransaction(db, () => {
    const goal = manualGoal(db, userId, goalId);
    if (cents > goal.saved_cents) throw new GoalFundingError("That is more than the goal has saved.");
    moveSaved(db, goalId, -cents, "manual", { date });
  });
}

/** An archived goal holds no money. Restoring it starts it again from nothing saved. */
export function archiveGoal(db: DatabaseSync, userId: number, goalId: number, archived: boolean, today: string) {
  inGoalTransaction(db, () => {
    const goal = findGoal(db, userId, goalId);
    if (archived === Boolean(goal.archived_at)) return;
    if (archived) moveSaved(db, goalId, -goal.saved_cents, "release", { date: today });
    db.prepare("UPDATE goals SET archived_at = ? WHERE id = ? AND user_id = ?").run(archived ? today : null, goalId, userId);
    if (goal.account_id !== null) allocateGoalFunds(db, userId, goal.account_id);
  });
}

/** Only an archived goal can be deleted. Its transactions stay as they are. */
export function deleteGoal(db: DatabaseSync, userId: number, goalId: number) {
  inGoalTransaction(db, () => {
    const goal = findGoal(db, userId, goalId);
    if (!goal.archived_at) throw new GoalFundingError("Archive the goal before deleting it.");
    db.prepare("DELETE FROM goals WHERE id = ? AND user_id = ?").run(goalId, userId);
  });
}

/** Swaps a goal with its neighbour, which also sets who gets an odd cent first. */
export function moveGoal(db: DatabaseSync, userId: number, goalId: number, direction: "up" | "down") {
  inGoalTransaction(db, () => {
    findGoal(db, userId, goalId);
    const ids = db.prepare("SELECT id FROM goals WHERE user_id = ? AND archived_at IS NULL ORDER BY position, id").all(userId).map((row) => Number(row.id));
    const at = ids.indexOf(goalId), to = at + (direction === "up" ? -1 : 1);
    if (at < 0 || to < 0 || to >= ids.length) return;
    [ids[at], ids[to]] = [ids[to], ids[at]];
    const place = db.prepare("UPDATE goals SET position = ? WHERE id = ? AND user_id = ?");
    ids.forEach((id, index) => place.run(index + 1, id, userId));
  });
}
