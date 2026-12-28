import type { DatabaseSync } from "node:sqlite";
import { categoryIconName } from "../../lib/category-icons.ts";
import { money } from "../../lib/finance.ts";
import { parsePeriod, periodOf, shiftPeriod } from "../../lib/periods.ts";
import { inRange, progressOf, schedules, type Plan, type Progress, type Schedule } from "../../lib/recurring-goals.ts";
import { GoalFundingError, inGoalTransaction } from "./goals.ts";

// Recurring goals count what was contributed. They reserve nothing and never touch saved money.

export const sources = {
  account: "Money arriving in an account", merchant: "Payments to a merchant", category: "Payments in a category", manual: "Entries by hand",
} as const;
export type Source = keyof typeof sources;

export type RecurringGoal = {
  id: number; name: string; icon: string; schedule: Schedule; start_period: string; end_period: string | null; source: Source;
  account_id: number | null; merchant_id: number | null; category_id: number | null; source_label: string | null; archived_at: string | null;
};

export type Contribution = {
  /** The stored row, for entries by hand and for transactions a decision was made about. */
  id: number | null;
  transactionId: number | null;
  date: string;
  /** Negative is a withdrawal or a refund. */
  cents: number;
  period: string;
  label: string;
  account: string | null;
  pending: boolean;
};

export type GoalProgress = Progress & {
  goal: RecurringGoal;
  plan: Plan;
  contributions: Contribution[];
  excluded: Contribution[];
  /** What the goal counts from, in words, and whether that is still there. */
  from: string;
  sourceGone: boolean;
};

type Row = {
  id: number; date: string; amount_cents: number; type: string; account_id: number; account_name: string; merchant_id: number | null;
  merchant: string; category_id: number | null; system_key: string | null; description: string | null; pending: number; hidden: number; counted: number;
  activity: string | null;
};

type Link = { id: number; goal_id: number; transaction_id: number | null; excluded: number; date: string | null; amount_cents: number | null; label: string | null; period: string | null };

const columns = `id, name, icon, schedule, start_period, end_period, source, account_id, merchant_id, category_id, source_label, archived_at`;

function goals(db: DatabaseSync, userId: number) {
  return db.prepare(`SELECT ${columns} FROM recurring_goals WHERE user_id = ? ORDER BY position, id`)
    .all(userId).map((row) => ({ ...row })) as RecurringGoal[];
}

const movement = /\b(interest|dividends?|capital gains?|reinvest(ed|ment)?|buy|bought|sell|sold|change in value)\b/i;
const notContributions = new Set(["interest", "dividends", "buy", "sell", "balance_adjustment", "credit_card_payment"]);

/** Transfers on the account in either direction and deposits into it, never market movement or trades. */
function arrives(row: Row) {
  // A bank that says what an investment row is settles it; only money from outside is a contribution.
  if (row.activity) return (row.activity === "contribution" || row.activity === "withdrawal") && !notContributions.has(row.system_key ?? "");
  if (notContributions.has(row.system_key ?? "") || movement.test(`${row.merchant} ${row.description ?? ""}`)) return false;
  return row.type === "transfer" || (row.type === "income" && row.amount_cents > 0);
}

/** The two sides of money moved between the user's own accounts: same amount, opposite signs, a few days apart. */
function transferPairs(rows: Row[]) {
  const pairs = new Map<number, number>();
  const moves = rows.filter((row) => row.type === "transfer" && row.activity !== "trade");
  const incoming = new Map<number, Row[]>();
  for (const row of moves) {
    if (row.amount_cents > 0) incoming.set(row.amount_cents, [...incoming.get(row.amount_cents) ?? [], row]);
  }
  const apart = (a: Row, b: Row) => Math.abs(Date.parse(a.date) - Date.parse(b.date)) / 86_400_000;
  for (const out of moves.filter((row) => row.amount_cents < 0)) {
    let best: Row | undefined;
    for (const into of incoming.get(-out.amount_cents) ?? []) {
      if (into.account_id === out.account_id || pairs.has(into.id) || apart(out, into) > 4) continue;
      if (!best || apart(out, into) < apart(out, best)) best = into;
    }
    if (best) {
      pairs.set(out.id, best.id);
      pairs.set(best.id, out.id);
    }
  }
  return pairs;
}

function sourceNames(db: DatabaseSync, userId: number) {
  const names = (sql: string) => new Map(db.prepare(sql).all(userId).map((row) => [Number(row.id), String(row.name)]));
  return {
    account: names("SELECT id, COALESCE(display_name, name) AS name FROM accounts WHERE user_id = ?"),
    merchant: names("SELECT id, name FROM merchants WHERE user_id = ?"),
    category: names("SELECT id, name FROM categories WHERE user_id = ?"),
  };
}

const sourceId = (goal: RecurringGoal) =>
  goal.source === "account" ? goal.account_id : goal.source === "merchant" ? goal.merchant_id : goal.source === "category" ? goal.category_id : null;

/**
 * Every recurring goal with its counted contributions. A transaction counts for one goal only: one the user
 * put there wins, then the first goal whose source matches it, and the other side of a transfer goes unused.
 */
export function recurringProgress(db: DatabaseSync, userId: number, today: string): GoalProgress[] {
  const list = goals(db, userId);
  if (!list.length) return [];
  const rows = db.prepare(`
    SELECT l.id, l.date, l.amount_cents, l.type, l.account_id, l.account_name, l.merchant_id, l.merchant, l.category_id, k.system_key,
      l.original_description AS description, l.pending, l.hidden, l.counted, t.activity
    FROM ledger l JOIN transactions t ON t.id = l.id LEFT JOIN categories k ON k.id = l.category_id AND k.user_id = l.user_id
    WHERE l.user_id = $user AND (l.type = 'transfer'
      OR l.account_id IN (SELECT account_id FROM recurring_goals WHERE user_id = $user AND source = 'account')
      OR l.merchant_id IN (SELECT merchant_id FROM recurring_goals WHERE user_id = $user AND source = 'merchant')
      OR l.category_id IN (SELECT c.id FROM categories c JOIN recurring_goals g ON g.user_id = c.user_id AND g.source = 'category'
        AND (c.id = g.category_id OR c.parent_id = g.category_id) WHERE c.user_id = $user)
      OR l.id IN (SELECT x.transaction_id FROM goal_contributions x JOIN recurring_goals g ON g.id = x.goal_id WHERE g.user_id = $user))
    ORDER BY l.date, l.id
  `).all({ $user: userId }) as Row[];
  const byId = new Map(rows.map((row) => [row.id, row]));
  const parents = new Map(db.prepare("SELECT id, parent_id FROM categories WHERE user_id = ?").all(userId)
    .map((row) => [Number(row.id), row.parent_id === null ? null : Number(row.parent_id)]));
  const links = db.prepare(`SELECT x.id, x.goal_id, x.transaction_id, x.excluded, x.date, x.amount_cents, x.label, x.period
    FROM goal_contributions x JOIN recurring_goals g ON g.id = x.goal_id WHERE g.user_id = ? ORDER BY x.id`).all(userId) as Link[];
  const amounts = db.prepare(`SELECT a.goal_id, a.from_period AS "from", a.cents FROM goal_amounts a
    JOIN recurring_goals g ON g.id = a.goal_id WHERE g.user_id = ? ORDER BY a.from_period`).all(userId);
  const pauses = db.prepare(`SELECT p.goal_id, p.from_period AS "from", p.until_period AS until FROM recurring_goal_pauses p
    JOIN recurring_goals g ON g.id = p.goal_id WHERE g.user_id = ?`).all(userId);
  const names = sourceNames(db, userId);
  const pairs = transferPairs(rows);

  const taken = new Set<number>();
  const claim = (id: number) => {
    taken.add(id);
    const other = pairs.get(id);
    if (other !== undefined) taken.add(other);
  };

  const entry = (goal: RecurringGoal, row: Row, link: Link | undefined): Contribution => {
    const own = goal.source === "account" && row.account_id === goal.account_id;
    const cents = own ? row.amount_cents : goal.source === "merchant" || goal.source === "category" ? -row.amount_cents : Math.abs(row.amount_cents);
    return {
      id: link?.id ?? null, transactionId: row.id, date: row.date, cents, period: link?.period ?? periodOf(row.date, goal.schedule),
      label: row.merchant, account: row.account_name, pending: Boolean(row.pending),
    };
  };

  const counted = new Map<number, Contribution[]>(list.map((goal) => [goal.id, []]));
  const excluded = new Map<number, Contribution[]>(list.map((goal) => [goal.id, []]));
  const decided = new Set(links.flatMap((link) => link.transaction_id === null ? [] : [`${link.goal_id}:${link.transaction_id}`]));
  const byGoal = new Map(list.map((goal) => [goal.id, goal]));
  for (const link of links) {
    const goal = byGoal.get(link.goal_id)!;
    if (link.transaction_id === null) {
      counted.get(goal.id)!.push({
        id: link.id, transactionId: null, date: link.date!, cents: link.amount_cents!, period: link.period ?? periodOf(link.date!, goal.schedule),
        label: link.label ?? "Added by hand", account: null, pending: false,
      });
      continue;
    }
    const row = byId.get(link.transaction_id);
    if (!row) continue;
    if (link.excluded) excluded.get(goal.id)!.push(entry(goal, row, link));
    else if (row.counted) {
      counted.get(goal.id)!.push(entry(goal, row, link));
      claim(row.id);
    }
  }

  // Goals that are running get first claim, so an archived one cannot hold a transaction back.
  for (const goal of [...list].sort((a, b) => Number(Boolean(a.archived_at)) - Number(Boolean(b.archived_at)))) {
    const id = sourceId(goal);
    if (id === null) continue;
    for (const row of rows) {
      if (!row.counted || row.hidden || taken.has(row.id) || decided.has(`${goal.id}:${row.id}`)) continue;
      if (goal.source === "account") {
        if (row.account_id !== id || !arrives(row)) continue;
      } else {
        const matches = goal.source === "merchant" ? row.merchant_id === id
          : row.category_id === id || (row.category_id !== null && parents.get(row.category_id) === id);
        // Money arriving from the user's own other account is not a refund.
        if (!matches || row.type === "income" || (row.type === "transfer" && row.amount_cents > 0 && pairs.has(row.id))) continue;
      }
      const found = entry(goal, row, undefined);
      if (!inRange({ start: goal.start_period, end: goal.end_period }, found.period)) continue;
      counted.get(goal.id)!.push(found);
      claim(row.id);
    }
  }

  return list.map((goal) => {
    const plan: Plan = {
      schedule: goal.schedule, start: goal.start_period, end: goal.end_period,
      amounts: amounts.filter((item) => item.goal_id === goal.id).map((item) => ({ from: String(item.from), cents: Number(item.cents) })),
      pauses: pauses.filter((item) => item.goal_id === goal.id).map((item) => ({ from: String(item.from), until: item.until === null ? null : String(item.until) })),
    };
    const contributions = counted.get(goal.id)!.sort((a, b) => b.date.localeCompare(a.date) || (b.transactionId ?? b.id ?? 0) - (a.transactionId ?? a.id ?? 0));
    const id = sourceId(goal);
    const name = goal.source === "manual" || id === null ? undefined : names[goal.source].get(id);
    const sourceGone = goal.source !== "manual" && name === undefined;
    const label = name ?? goal.source_label ?? "a source";
    const from = goal.source === "manual" ? "Entered by hand" : sourceGone ? `${label} is no longer here`
      : goal.source === "account" ? `Money arriving in ${label}` : goal.source === "merchant" ? `Payments to ${label}` : `Spending in ${label}`;
    return { goal, plan, contributions, excluded: excluded.get(goal.id)!, from, sourceGone, ...progressOf(plan, contributions, today) };
  });
}

export function findRecurring(db: DatabaseSync, userId: number, id: number) {
  const goal = db.prepare(`SELECT ${columns} FROM recurring_goals WHERE user_id = ? AND id = ?`).get(userId, id);
  if (!goal) throw new GoalFundingError("That goal could not be found.");
  return { ...goal } as RecurringGoal;
}

const checkName = (name: string) => {
  if (!name.trim() || name.trim().length > 60) throw new GoalFundingError("Enter a goal name of up to 60 characters.");
  return name.trim();
};

const checkAmount = (cents: number | null) => {
  if (cents === null || !Number.isSafeInteger(cents) || cents <= 0 || cents > 1_000_000_000) throw new GoalFundingError("Enter an amount greater than zero.");
  return cents;
};

const checkPeriod = (value: string, schedule: Schedule, message: string) => {
  const period = parsePeriod(value, schedule);
  if (!period) throw new GoalFundingError(message);
  return period;
};

export type NewRecurring = {
  name: string; icon?: string; schedule: string; amountCents: number | null; start: string; end?: string | null;
  source: string; sourceId?: number | null;
};

const owners = { account: "accounts", merchant: "merchants", category: "categories" } as const;

export function createRecurring(db: DatabaseSync, userId: number, input: NewRecurring) {
  let id = 0;
  inGoalTransaction(db, () => {
    const name = checkName(input.name);
    if (!Object.hasOwn(schedules, input.schedule)) throw new GoalFundingError("Choose how often it repeats.");
    if (!Object.hasOwn(sources, input.source)) throw new GoalFundingError("Choose what to count.");
    const schedule = input.schedule as Schedule, source = input.source as Source;
    const cents = checkAmount(input.amountCents);
    const start = checkPeriod(input.start, schedule, "Choose when it starts.");
    const end = input.end ? checkPeriod(input.end, schedule, "Choose when it ends.") : null;
    if (end !== null && end < start) throw new GoalFundingError("The end cannot be before the start.");
    let label: string | null = null;
    if (source !== "manual") {
      const column = source === "account" ? "COALESCE(display_name, name)" : "name";
      const found = db.prepare(`SELECT ${column} AS name FROM ${owners[source]} WHERE id = ? AND user_id = ?`).get(input.sourceId ?? 0, userId);
      if (!found) throw new GoalFundingError(`Choose ${source === "account" ? "an account" : `a ${source}`}.`);
      label = String(found.name);
    }
    const of = (kind: Source) => source === kind ? input.sourceId ?? null : null;
    id = Number(db.prepare(`INSERT INTO recurring_goals
      (user_id, name, icon, schedule, start_period, end_period, source, account_id, merchant_id, category_id, source_label, position)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM recurring_goals WHERE user_id = ?)) RETURNING id`)
      .get(userId, name, categoryIconName(input.icon ?? "savings"), schedule, start, end, source, of("account"), of("merchant"), of("category"), label, userId)?.id);
    db.prepare("INSERT INTO goal_amounts (goal_id, from_period, cents) VALUES (?, ?, ?)").run(id, start, cents);
  });
  return id;
}

export function renameRecurring(db: DatabaseSync, userId: number, id: number, input: { name: string; icon: string; end: string | null }) {
  inGoalTransaction(db, () => {
    const goal = findRecurring(db, userId, id);
    const end = input.end ? checkPeriod(input.end, goal.schedule, "Choose when it ends.") : null;
    if (end !== null && end < goal.start_period) throw new GoalFundingError("The end cannot be before the start.");
    db.prepare("UPDATE recurring_goals SET name = ?, icon = ?, end_period = ? WHERE id = ? AND user_id = ?")
      .run(checkName(input.name), categoryIconName(input.icon), end, id, userId);
  });
}

/** A new amount from a period on. Periods already past keep theirs. */
export function setAmount(db: DatabaseSync, userId: number, id: number, cents: number | null, from: string, today: string) {
  inGoalTransaction(db, () => {
    const goal = findRecurring(db, userId, id);
    const period = checkPeriod(from, goal.schedule, "Choose when the amount starts.");
    const earliest = periodOf(today, goal.schedule);
    if (period < (earliest < goal.start_period ? goal.start_period : earliest)) throw new GoalFundingError("Past periods keep their amount.");
    db.prepare("DELETE FROM goal_amounts WHERE goal_id = ? AND from_period >= ?").run(id, period);
    db.prepare("INSERT INTO goal_amounts (goal_id, from_period, cents) VALUES (?, ?, ?)").run(id, period, checkAmount(cents));
  });
}

export function setPaused(db: DatabaseSync, userId: number, id: number, paused: boolean, today: string) {
  inGoalTransaction(db, () => {
    const goal = findRecurring(db, userId, id);
    const now = periodOf(today, goal.schedule);
    const open = db.prepare("SELECT from_period FROM recurring_goal_pauses WHERE goal_id = ? AND until_period IS NULL").get(id);
    if (paused) {
      if (open) return;
      // Pausing again in the period a pause ended reopens that pause.
      const rejoined = db.prepare("UPDATE recurring_goal_pauses SET until_period = NULL WHERE goal_id = ? AND until_period >= ?").run(id, now);
      if (!rejoined.changes) db.prepare("INSERT INTO recurring_goal_pauses (goal_id, from_period) VALUES (?, ?)").run(id, now);
    } else if (open) {
      const from = String(open.from_period);
      if (from >= now) db.prepare("DELETE FROM recurring_goal_pauses WHERE goal_id = ? AND from_period = ?").run(id, from);
      else db.prepare("UPDATE recurring_goal_pauses SET until_period = ? WHERE goal_id = ? AND from_period = ?").run(now, id, from);
    }
  });
}

export function archiveRecurring(db: DatabaseSync, userId: number, id: number, archived: boolean, today: string) {
  inGoalTransaction(db, () => {
    findRecurring(db, userId, id);
    db.prepare("UPDATE recurring_goals SET archived_at = ? WHERE id = ? AND user_id = ?").run(archived ? today : null, id, userId);
  });
}

/** The goal and its records go; transactions are never touched. */
export function deleteRecurring(db: DatabaseSync, userId: number, id: number) {
  inGoalTransaction(db, () => {
    findRecurring(db, userId, id);
    db.prepare("DELETE FROM recurring_goals WHERE id = ? AND user_id = ?").run(id, userId);
  });
}

function checkDate(date: string, today: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(date + "T00:00:00Z").toJSON()?.slice(0, 10) !== date || date > today) {
    throw new GoalFundingError("Enter a date no later than today.");
  }
}

export function addEntry(db: DatabaseSync, userId: number, id: number,
  input: { date: string; cents: number | null; withdrawal?: boolean }, today: string) {
  inGoalTransaction(db, () => {
    findRecurring(db, userId, id);
    const cents = checkAmount(input.cents);
    checkDate(input.date, today);
    db.prepare("INSERT INTO goal_contributions (goal_id, date, amount_cents, label) VALUES (?, ?, ?, ?)")
      .run(id, input.date, input.withdrawal ? -cents : cents, input.withdrawal ? "Withdrawal by hand" : "Added by hand");
  });
}

export function removeEntry(db: DatabaseSync, userId: number, id: number, entryId: number) {
  inGoalTransaction(db, () => {
    findRecurring(db, userId, id);
    const removed = db.prepare("DELETE FROM goal_contributions WHERE id = ? AND goal_id = ? AND transaction_id IS NULL").run(entryId, id);
    if (!removed.changes) throw new GoalFundingError("That entry is no longer there.");
  });
}

function ownTransaction(db: DatabaseSync, userId: number, transactionId: number) {
  const row = db.prepare("SELECT date FROM ledger WHERE id = ? AND user_id = ?").get(transactionId, userId);
  if (!row) throw new GoalFundingError("That transaction is no longer available.");
  return String(row.date);
}

/** Counts a transaction toward this goal, whether or not its source would have. */
export function includeTransaction(db: DatabaseSync, userId: number, id: number, transactionId: number, today: string) {
  inGoalTransaction(db, () => {
    findRecurring(db, userId, id);
    ownTransaction(db, userId, transactionId);
    const elsewhere = db.prepare("SELECT 1 FROM goal_contributions WHERE transaction_id = ? AND excluded = 0 AND goal_id <> ?").get(transactionId, id);
    const counted = recurringProgress(db, userId, today).find((item) => item.goal.id !== id
      && item.contributions.some((contribution) => contribution.transactionId === transactionId));
    if (elsewhere || counted) throw new GoalFundingError("This transaction already counts toward another goal.");
    db.prepare(`INSERT INTO goal_contributions (goal_id, transaction_id) VALUES (?, ?)
      ON CONFLICT(goal_id, transaction_id) DO UPDATE SET excluded = 0`).run(id, transactionId);
  });
}

export function excludeTransaction(db: DatabaseSync, userId: number, id: number, transactionId: number) {
  inGoalTransaction(db, () => {
    findRecurring(db, userId, id);
    ownTransaction(db, userId, transactionId);
    db.prepare(`INSERT INTO goal_contributions (goal_id, transaction_id, excluded) VALUES (?, ?, 1)
      ON CONFLICT(goal_id, transaction_id) DO UPDATE SET excluded = 1, period = NULL`).run(id, transactionId);
  });
}

/** Undoes an exclusion, so the source decides again. */
export function restoreTransaction(db: DatabaseSync, userId: number, id: number, transactionId: number) {
  inGoalTransaction(db, () => {
    findRecurring(db, userId, id);
    db.prepare("DELETE FROM goal_contributions WHERE goal_id = ? AND transaction_id = ?").run(id, transactionId);
  });
}

/** Counts one contribution toward its own period or the one before, as for a late yearly contribution. */
export function assignPeriod(db: DatabaseSync, userId: number, id: number,
  target: { transactionId?: number; entryId?: number }, period: string) {
  inGoalTransaction(db, () => {
    const goal = findRecurring(db, userId, id);
    checkPeriod(period, goal.schedule, "Choose a period.");
    const date = target.transactionId ? ownTransaction(db, userId, target.transactionId)
      : db.prepare("SELECT date FROM goal_contributions WHERE id = ? AND goal_id = ? AND transaction_id IS NULL").get(target.entryId ?? 0, id)?.date;
    if (!date) throw new GoalFundingError("That entry is no longer there.");
    const own = periodOf(String(date), goal.schedule);
    if ((period !== own && period !== shiftPeriod(own, goal.schedule, -1)) || period < goal.start_period) {
      throw new GoalFundingError("It can count toward its own period or the one before.");
    }
    const stored = period === own ? null : period;
    if (!target.transactionId) {
      db.prepare("UPDATE goal_contributions SET period = ? WHERE id = ? AND goal_id = ?").run(stored, target.entryId!, id);
      return;
    }
    const elsewhere = db.prepare("SELECT 1 FROM goal_contributions WHERE transaction_id = ? AND excluded = 0 AND goal_id <> ?").get(target.transactionId, id);
    if (elsewhere) throw new GoalFundingError("This transaction already counts toward another goal.");
    db.prepare(`INSERT INTO goal_contributions (goal_id, transaction_id, period) VALUES (?, ?, ?)
      ON CONFLICT(goal_id, transaction_id) DO UPDATE SET excluded = 0, period = excluded.period`).run(id, target.transactionId, stored);
  });
}

export type Candidate = { id: number; date: string; merchant: string; account: string; amount_cents: number };

/** Transactions that could be added by hand to a goal: the newest matching a search, not already counted anywhere. */
export function candidates(db: DatabaseSync, userId: number, today: string, search: string) {
  const used = new Set(recurringProgress(db, userId, today).flatMap((item) => item.contributions.map((entry) => entry.transactionId)));
  const like = `%${search.trim().replace(/[\\%_]/g, "\\$&")}%`;
  return (db.prepare(`SELECT id, date, merchant, account_name AS account, amount_cents FROM ledger
    WHERE user_id = $user AND counted = 1 AND (merchant LIKE $like ESCAPE '\\' OR account_name LIKE $like ESCAPE '\\')
    ORDER BY date DESC, id DESC LIMIT 200`).all({ $user: userId, $like: like }) as Candidate[])
    .filter((row) => !used.has(row.id)).slice(0, 25).map((row) => ({ ...row }));
}

// Sources can be deleted elsewhere in the app. These keep the history that was counted from them.

/** Turns what an account's transactions counted into entries by hand. Call before deleting them, in the same transaction. */
export function keepAccountHistory(db: DatabaseSync, userId: number, accountId: number, today: string) {
  const inside = new Set(db.prepare("SELECT t.id FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE a.id = ? AND a.user_id = ?")
    .all(accountId, userId).map((row) => Number(row.id)));
  if (!inside.size) return;
  const insert = db.prepare("INSERT INTO goal_contributions (goal_id, date, amount_cents, label, period) VALUES (?, ?, ?, ?, ?)");
  for (const item of recurringProgress(db, userId, today)) {
    for (const entry of item.contributions) {
      if (entry.transactionId === null || !inside.has(entry.transactionId) || !entry.cents) continue;
      if (entry.id !== null) db.prepare("DELETE FROM goal_contributions WHERE id = ?").run(entry.id);
      insert.run(item.goal.id, entry.date, entry.cents, `${entry.label}, ${money(Math.abs(entry.cents))}`.slice(0, 120),
        entry.period === periodOf(entry.date, item.goal.schedule) ? null : entry.period);
    }
  }
}

/** Keeps what a category counted before its transactions move to another one. Call before moving them, in the same transaction. */
export function keepCategoryHistory(db: DatabaseSync, userId: number, categoryId: number, today: string) {
  for (const item of recurringProgress(db, userId, today)) {
    if (item.goal.source !== "category" || item.goal.category_id !== categoryId) continue;
    for (const entry of item.contributions) {
      if (entry.transactionId === null || entry.id !== null) continue;
      db.prepare("INSERT INTO goal_contributions (goal_id, transaction_id) VALUES (?, ?)").run(item.goal.id, entry.transactionId);
    }
  }
}
