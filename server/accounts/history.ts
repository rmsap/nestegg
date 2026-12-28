import type { DatabaseSync } from "node:sqlite";
import { daysBetween, dateList, estimatable } from "../../lib/accounts.ts";
import { addDays, earliestDate, localDate } from "../../lib/dates.ts";
import { accounts, type Account } from "./queries.ts";

export type AccountHistory = {
  account: Account;
  /** Balance at the end of each date, in the account's own terms; null before it is known and from the day it closes. */
  values: (number | null)[];
  /** Days before this index are worked out from transactions, not recorded. */
  recordedFrom: number;
};

export type History = { dates: string[]; accounts: AccountHistory[] };

type Dated = { date: string; cents: number };

function grouped(rows: Record<string, unknown>[]) {
  const map = new Map<number, Dated[]>();
  for (const row of rows) {
    const id = Number(row.account_id);
    let list = map.get(id);
    if (!list) map.set(id, list = []);
    list.push({ date: String(row.date), cents: Number(row.cents) });
  }
  return map;
}

/**
 * Daily balances from `start`, or from the earliest known day, up to today.
 * Recorded balances carry forward. Before the first one, bank, card and loan accounts are walked back through posted
 * transactions; everything else begins at its first recorded value.
 */
export function history(db: DatabaseSync, userId: number, { today, start }: { today: string; start?: string | null }): History {
  const list = accounts(db, userId);
  const snapshots = grouped(db.prepare(`SELECT s.account_id, s.date, s.balance_cents AS cents FROM balance_snapshots s
    JOIN accounts a ON a.id = s.account_id WHERE a.user_id = ? AND s.date <= ? ORDER BY s.account_id, s.date`).all(userId, today));
  // Parts of a split add up to their parent, which is the row the bank posted.
  const flows = grouped(db.prepare(`SELECT t.account_id, t.date, SUM(t.amount_cents) AS cents FROM transactions t
    JOIN accounts a ON a.id = t.account_id
    WHERE a.user_id = ? AND t.removed_at IS NULL AND t.pending = 0 AND t.split_parent_id IS NULL AND t.date <= ?
    GROUP BY t.account_id, t.date ORDER BY t.account_id, t.date`).all(userId, today));

  const prepared = list.map((account) => {
    const recorded = [...snapshots.get(account.id) ?? []];
    // The current balance is what today shows, whether or not a snapshot says so yet.
    if (account.balance_cents !== null) {
      const asOf = account.balance_as_of && localDate(account.balance_as_of);
      if (!recorded.length) recorded.push({ date: asOf && asOf < today ? asOf : today, cents: account.balance_cents });
      else if (recorded.at(-1)!.date === today) recorded[recorded.length - 1] = { date: today, cents: account.balance_cents };
    }
    const moves = estimatable(account.kind) ? flows.get(account.id) ?? [] : [];
    const first = recorded[0]?.date;
    const known = first && moves.length && moves[0].date < first ? moves[0].date : first;
    return { account, recorded, moves, known };
  });

  const earliest = prepared.reduce((least, { known }) => known && known < least ? known : least, today);
  const asked = start && start < today ? start : start ? today : earliest;
  // One row per day, so a stray old date must not stretch the list by centuries.
  const from = asked < earliestDate ? earliestDate : asked;
  const dates = dateList(from, today);

  return {
    dates,
    accounts: prepared.map(({ account, recorded, moves, known }) => {
      const values: (number | null)[] = new Array(dates.length).fill(null);
      if (!recorded.length || !known) return { account, values, recordedFrom: 0 };
      const clamp = (index: number) => Math.min(Math.max(index, 0), dates.length);
      const first = recorded[0];
      const recordedFrom = clamp(daysBetween(from, first.date));
      for (let next = 0, day = recordedFrom; day < dates.length; day++) {
        while (next + 1 < recorded.length && recorded[next + 1].date <= dates[day]) next++;
        values[day] = recorded[next].cents;
      }
      // Walk back from the first recorded day, undoing what posted after each date.
      const sign = account.class === "liability" ? -1 : 1;
      let balance = first.cents, move = moves.length - 1;
      while (move >= 0 && moves[move].date > first.date) move--;
      for (let date = first.date, day = daysBetween(from, date); date > known && day > 0;) {
        while (move >= 0 && moves[move].date >= date) balance -= sign * moves[move--].cents;
        date = addDays(date, -1);
        day--;
        if (day < dates.length) values[day] = balance;
      }
      const closed = account.closed_at?.slice(0, 10);
      if (closed) values.fill(null, clamp(daysBetween(from, closed)));
      return { account, values, recordedFrom };
    }),
  };
}

export type Total = {
  /** Cents on each date; null where no account is known. */
  values: (number | null)[];
  /** Days before this index include an estimate. */
  estimatedUntil: number;
  /** Change over the range among accounts known at both ends, so one arriving or leaving is not a gain or a loss. */
  change: number;
  from: number;
  added: { name: string; date: string }[];
  closed: { name: string; date: string }[];
};

/** `sign` turns an account's own balance into its share of the figure; 0 leaves the account out. */
export function total({ dates, accounts: list }: History, sign: (account: Account) => number): Total {
  const values: (number | null)[] = new Array(dates.length).fill(null);
  const result: Total = { values, estimatedUntil: 0, change: 0, from: 0, added: [], closed: [] };
  const last = dates.length - 1;
  for (const { account, values: own, recordedFrom } of list) {
    const factor = sign(account);
    if (!factor) continue;
    let began = -1, ended = -1;
    for (let day = 0; day <= last; day++) {
      const value = own[day];
      if (value === null) continue;
      values[day] = (values[day] ?? 0) + factor * value;
      if (began < 0) began = day;
      ended = day;
      if (day < recordedFrom) result.estimatedUntil = Math.max(result.estimatedUntil, day + 1);
    }
    if (began < 0) continue;
    if (began === 0 && ended === last) {
      result.change += factor * (own[last]! - own[0]!);
      result.from += factor * own[0]!;
    }
    if (began > 0) result.added.push({ name: account.name, date: dates[began] });
    if (ended < last) result.closed.push({ name: account.name, date: dates[ended + 1] });
  }
  return result;
}

/** A closed account still counts for the days it was open. */
export const netWorthSign = (account: Account) => account.exclude_from_net_worth ? 0 : account.class === "liability" ? -1 : 1;
