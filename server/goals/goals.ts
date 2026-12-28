import type { DatabaseSync } from "node:sqlite";
import { categoryIconName } from "../../lib/category-icons.ts";
import { moveSaved } from "./ledger.ts";

export type Goal = {
  id: number;
  name: string;
  target_cents: number | null;
  saved_cents: number;
  account_id: number | null;
  funding_mode: "one-time" | "refillable";
  state: "funding" | "spending" | "closed";
  spent_cents: number;
};

type FundingAccountRow = {
  id: number;
  name: string;
  last_four: string | null;
  balance_cents: number | null;
  goal_buffer_cents: number;
  eligible: 0 | 1;
  asset: 0 | 1;
  reserved: number;
};

export class GoalFundingError extends Error {}

export type Funding = "automatic" | "manual";

export type SavingsGoal = Goal & {
  funding: Funding; target_date: string | null; monthly_cents: number | null; icon: string; archived_at: string | null;
};

/** Every saved-money goal with its settings, in the user's order. */
export function savingsGoals(db: DatabaseSync, userId: number) {
  return db.prepare(`
    SELECT g.id, g.name, g.target_cents, g.saved_cents, g.account_id, g.funding_mode, g.state,
      g.funding, g.target_date, g.monthly_cents, g.icon, g.archived_at,
      COALESCE((SELECT SUM(p.amount_cents) FROM goal_purchases p WHERE p.goal_id = g.id), 0) AS spent_cents
    FROM goals g WHERE g.user_id = ? ORDER BY g.position, g.id
  `).all(userId).map((row) => ({ ...row })) as SavingsGoal[];
}

export function listGoals(db: DatabaseSync, userId: number) {
  return db.prepare(`
    SELECT g.id, g.name, g.target_cents, g.saved_cents, g.account_id, g.funding_mode, g.state,
      COALESCE(SUM(p.amount_cents), 0) AS spent_cents
    FROM goals g LEFT JOIN goal_purchases p ON p.goal_id = g.id
    WHERE g.user_id = ?
    GROUP BY g.id ORDER BY g.id
  `).all(userId) as Goal[];
}

export function findGoal(db: DatabaseSync, userId: number, id: number) {
  const goal = db.prepare(`
    SELECT account_id, saved_cents, target_cents, funding_mode, state, funding, target_date, monthly_cents, name, icon, archived_at
    FROM goals WHERE user_id = ? AND id = ?
  `).get(userId, id) as Omit<SavingsGoal, "id" | "spent_cents"> | undefined;
  if (!goal) throw new GoalFundingError("That goal could not be found.");
  return goal;
}

export type GoalChoice = { id: number; name: string; accountId: number; saved: number };

export function goalChoices(db: DatabaseSync, userId: number) {
  const rows = db.prepare(`
    SELECT id, name, account_id AS accountId, saved_cents AS saved FROM goals
    WHERE user_id = ? AND account_id IS NOT NULL AND state <> 'closed' AND archived_at IS NULL ORDER BY position, id
  `).all(userId) as GoalChoice[];
  return rows.map((row) => ({ ...row }));
}

export function fundingAccounts(db: DatabaseSync, userId: number, accountId?: number) {
  const rows = db.prepare(`
    SELECT a.id, COALESCE(a.display_name, a.name) AS name, a.last_four, a.balance_cents, a.goal_buffer_cents,
      a.kind = 'bank' AND a.class = 'asset' AND a.closed_at IS NULL AS eligible,
      a.class = 'asset' AND a.closed_at IS NULL AS asset,
      COALESCE(SUM(g.saved_cents), 0) AS reserved
    FROM accounts a
    LEFT JOIN goals g ON g.account_id = a.id AND g.user_id = a.user_id
    WHERE a.user_id = ? ${accountId === undefined ? "" : "AND a.id = ?"}
    GROUP BY a.id
    HAVING eligible = 1 OR COUNT(g.id) > 0
    ORDER BY 2, a.id
  `).all(...(accountId === undefined ? [userId] : [userId, accountId])) as FundingAccountRow[];
  return rows.map((row) => {
    const balance = row.asset ? row.balance_cents : null;
    return {
      ...row,
      available: balance === null ? null : Math.max(0, balance - row.reserved - row.goal_buffer_cents),
      shortfall: balance === null ? null : Math.max(0, row.reserved - Math.max(0, balance)),
    };
  });
}

export type FundingAccount = ReturnType<typeof fundingAccounts>[number];

export function inGoalTransaction(db: DatabaseSync, work: () => void) {
  db.exec("BEGIN IMMEDIATE");
  try {
    work();
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/** Automatic funding needs a bank account; a manual goal may be backed by any asset account. */
function requireFundingAccount(db: DatabaseSync, userId: number, accountId: number, funding: Funding = "automatic") {
  if (funding === "automatic") {
    const [account] = fundingAccounts(db, userId, accountId);
    if (!account?.eligible) throw new GoalFundingError("Choose an open bank account.");
    return account;
  }
  const account = backingAccounts(db, userId).find(({ id }) => id === accountId);
  if (!account) throw new GoalFundingError("Choose an open account that holds money.");
  return account;
}

/** Every open asset account, whether or not a goal uses it yet. */
export function backingAccounts(db: DatabaseSync, userId: number) {
  const rows = db.prepare(`
    SELECT a.id, COALESCE(a.display_name, a.name) AS name, a.last_four, a.balance_cents, a.goal_buffer_cents,
      a.kind = 'bank' AS eligible, 1 AS asset,
      COALESCE((SELECT SUM(g.saved_cents) FROM goals g WHERE g.account_id = a.id AND g.user_id = a.user_id), 0) AS reserved
    FROM accounts a WHERE a.user_id = ? AND a.class = 'asset' AND a.closed_at IS NULL ORDER BY a.kind <> 'bank', 2, a.id
  `).all(userId) as FundingAccountRow[];
  return rows.map((row) => ({
    ...row,
    available: row.balance_cents === null ? null : Math.max(0, row.balance_cents - row.reserved - row.goal_buffer_cents),
    shortfall: row.balance_cents === null ? null : Math.max(0, row.reserved - Math.max(0, row.balance_cents)),
  }));
}

/** Accounts an existing goal can be edited against, including the one it has even if that has since closed. */
export function editableAccounts(db: DatabaseSync, userId: number) {
  const backing = backingAccounts(db, userId);
  return [...backing, ...fundingAccounts(db, userId).filter((account) => !backing.some(({ id }) => id === account.id))];
}

export type GoalSettings = {
  name?: string;
  target_cents?: number | null;
  target_date?: string | null;
  monthly_cents?: number | null;
  icon?: string;
  funding?: Funding;
};

const positive = (value: number | null) => value === null || (Number.isSafeInteger(value) && value > 0);

function checkSettings(goal: { name: string; target_cents: number | null; monthly_cents: number | null; target_date: string | null; funding: Funding }) {
  if (!goal.name.trim() || goal.name.trim().length > 60) throw new GoalFundingError("Enter a goal name of up to 60 characters.");
  if (goal.funding !== "automatic" && goal.funding !== "manual") throw new GoalFundingError("Choose how the goal is funded.");
  if (!positive(goal.target_cents) || (goal.target_cents === null && goal.funding === "automatic")) {
    throw new GoalFundingError("Enter a target greater than zero.");
  }
  if (!positive(goal.monthly_cents)) throw new GoalFundingError("Enter a monthly amount greater than zero.");
  const date = goal.target_date;
  if (date !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(date + "T00:00:00Z").toJSON()?.slice(0, 10) !== date)) {
    throw new GoalFundingError("Enter a valid target date.");
  }
}

export function insertGoal(db: DatabaseSync, userId: number, goal: {
  name: string; target_cents: number | null; account_id: number; funding_mode?: Goal["funding_mode"];
} & Omit<GoalSettings, "name" | "target_cents">) {
  let id = 0;
  inGoalTransaction(db, () => {
    const funding = goal.funding ?? "automatic";
    const settings = { name: goal.name, target_cents: goal.target_cents, funding, target_date: goal.target_date ?? null, monthly_cents: goal.monthly_cents ?? null };
    checkSettings(settings);
    requireFundingAccount(db, userId, goal.account_id, funding);
    id = Number(db.prepare(`INSERT INTO goals (user_id, name, target_cents, account_id, funding_mode, funding, target_date, monthly_cents, icon, position)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM goals WHERE user_id = ?)) RETURNING id`)
      .get(userId, settings.name.trim(), settings.target_cents, goal.account_id, goal.funding_mode ?? "refillable", funding,
        settings.target_date, settings.monthly_cents, categoryIconName(goal.icon ?? "savings"), userId)?.id);
    allocateGoalFunds(db, userId, goal.account_id);
  });
  return id;
}

export function editGoal(db: DatabaseSync, userId: number, goalId: number, mode: Goal["funding_mode"], accountId?: number, settings: GoalSettings = {}) {
  inGoalTransaction(db, () => {
    const goal = findGoal(db, userId, goalId);
    if (goal.state === "closed") throw new GoalFundingError("This goal is closed.");
    if (goal.archived_at) throw new GoalFundingError("Restore this goal before changing it.");

    const next = {
      name: settings.name ?? goal.name,
      target_cents: settings.target_cents === undefined ? goal.target_cents : settings.target_cents,
      target_date: settings.target_date === undefined ? goal.target_date : settings.target_date,
      monthly_cents: settings.monthly_cents === undefined ? goal.monthly_cents : settings.monthly_cents,
      funding: settings.funding ?? goal.funding,
    };
    checkSettings(next);
    const nextAccount = accountId ?? goal.account_id;
    const moved = nextAccount !== goal.account_id;
    if (nextAccount !== null && (moved || next.funding !== goal.funding)) {
      const account = requireFundingAccount(db, userId, nextAccount, next.funding);
      if (moved && goal.saved_cents > (account.available ?? 0)) {
        throw new GoalFundingError("The new account needs enough available funds to cover this goal.");
      }
    }
    const state = mode === "refillable" ? "funding" : goal.state;
    db.prepare(`UPDATE goals SET account_id = ?, funding_mode = ?, state = ?, name = ?, target_cents = ?, target_date = ?, monthly_cents = ?,
      funding = ?, icon = ? WHERE id = ? AND user_id = ?`)
      .run(nextAccount, mode, state, next.name.trim(), next.target_cents, next.target_date, next.monthly_cents, next.funding,
        categoryIconName(settings.icon ?? goal.icon), goalId, userId);
    const retargeted = next.target_cents !== goal.target_cents || next.funding !== goal.funding;
    if (nextAccount !== null && (moved || retargeted || mode === "refillable")) allocateGoalFunds(db, userId, nextAccount);
    if (moved && goal.account_id !== null) allocateGoalFunds(db, userId, goal.account_id);
  });
}

export function releasableFunds(goal: Pick<Goal, "saved_cents">, account?: FundingAccount) {
  return Math.min(goal.saved_cents, account?.shortfall ?? goal.saved_cents);
}

export function releaseGoalFunds(db: DatabaseSync, userId: number, goalId: number, amount: number) {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new GoalFundingError("Enter an amount greater than zero.");
  inGoalTransaction(db, () => {
    const goal = findGoal(db, userId, goalId);
    const account = goal.account_id === null ? undefined : fundingAccounts(db, userId, goal.account_id)[0];
    if (amount > releasableFunds(goal, account)) throw new GoalFundingError("That amount exceeds the funds you can release.");
    moveSaved(db, goalId, -amount, "release");
  });
}

export function setGoalCashBuffer(db: DatabaseSync, userId: number, accountId: number, amount: number) {
  if (!Number.isSafeInteger(amount) || amount < 0) throw new GoalFundingError("Enter a valid cash buffer.");
  inGoalTransaction(db, () => {
    requireFundingAccount(db, userId, accountId);
    db.prepare("UPDATE accounts SET goal_buffer_cents = ? WHERE id = ? AND user_id = ?").run(amount, accountId, userId);
    allocateGoalFunds(db, userId, accountId);
  });
}

export function changeGoalState(db: DatabaseSync, userId: number, goalId: number, state: "spending" | "closed") {
  inGoalTransaction(db, () => {
    const goal = findGoal(db, userId, goalId);
    if (goal.funding_mode !== "one-time") throw new GoalFundingError("Only one-time goals have a spending phase.");
    if (goal.state === state) return;
    if (goal.state === "closed") throw new GoalFundingError("This goal is closed.");
    if (state === "closed") moveSaved(db, goalId, -goal.saved_cents, "release");
    db.prepare("UPDATE goals SET state = ? WHERE id = ? AND user_id = ?").run(state, goalId, userId);
    if (state === "closed" && goal.account_id !== null) allocateGoalFunds(db, userId, goal.account_id);
  });
}

// Run inside the same write transaction as the balance or goal change.
export function allocateGoalFunds(db: DatabaseSync, userId: number, accountId: number) {
  const goals = db.prepare(`
    SELECT id, target_cents - saved_cents AS needed FROM goals
    WHERE user_id = ? AND account_id = ? AND state = 'funding' AND funding = 'automatic' AND archived_at IS NULL
      AND saved_cents < target_cents ORDER BY position, id
  `).all(userId, accountId) as { id: number; needed: number }[];
  if (!goals.length) return;

  const [account] = fundingAccounts(db, userId, accountId);
  let remaining = account?.available ?? 0;
  if (!remaining) return;

  // Fund goals whose remaining target is below their share, then divide the rest evenly.
  let unfinished = goals.length;
  for (const { needed } of [...goals].sort((a, b) => a.needed - b.needed)) {
    if (needed > Math.floor(remaining / unfinished)) break;
    remaining -= needed;
    unfinished--;
  }
  const share = unfinished ? Math.floor(remaining / unfinished) : Infinity;
  let extraCents = unfinished ? remaining % unfinished : 0;
  for (const { id, needed } of goals) {
    let amount = Math.min(needed, share);
    if (needed > share && extraCents > 0) {
      amount++;
      extraCents--;
    }
    moveSaved(db, id, amount, "automatic");
  }
}
