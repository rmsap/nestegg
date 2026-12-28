import type { DatabaseSync } from "node:sqlite";
import { parseDecimal, type SecurityType } from "../../lib/investments.ts";
import { history, total } from "../accounts/history.ts";
import type { Account } from "../accounts/queries.ts";

export type Holding = {
  account_id: number; account_name: string; manual: boolean; security_id: number; ticker: string | null; name: string; type: SecurityType;
  quantity: string; price: string; value_cents: number; cost_basis_cents: number | null; as_of: string;
};

/** Open, visible investment accounts are what the page adds up. */
const listed = (account: Account) => account.kind === "investment" && !account.closed_at && !account.hidden;

export function holdings(db: DatabaseSync, userId: number) {
  return db.prepare(`
    SELECT h.account_id, COALESCE(a.display_name, a.name) AS account_name, a.connection_id IS NULL AS manual, h.security_id,
      s.ticker, s.name, s.type, h.quantity, h.price, h.value_cents, h.cost_basis_cents, h.as_of
    FROM holdings h
    JOIN accounts a ON a.id = h.account_id
    JOIN securities s ON s.id = h.security_id AND s.user_id = a.user_id
    WHERE a.user_id = ? AND a.kind = 'investment' AND a.closed_at IS NULL AND a.hidden = 0
    ORDER BY h.value_cents DESC, s.name, h.account_id
  `).all(userId).map((row) => ({ ...row, manual: Boolean(row.manual) })) as Holding[];
}

export type Mover = { security_id: number; ticker: string | null; name: string; price: string; since: string; percent: number };

/** Securities whose price differs from the snapshot before their latest one, largest moves first. */
export function movers(db: DatabaseSync, userId: number, accountIds: number[], limit = 5) {
  const rows = db.prepare(`
    SELECT h.account_id, h.security_id, s.ticker, s.name, h.price, p.price AS before, p.date AS since
    FROM holdings h
    JOIN accounts a ON a.id = h.account_id
    JOIN securities s ON s.id = h.security_id AND s.user_id = a.user_id
    JOIN holding_snapshots p ON p.account_id = h.account_id AND p.security_id = h.security_id AND p.date = (
      SELECT MAX(date) FROM holding_snapshots WHERE account_id = h.account_id AND security_id = h.security_id AND date < (
        SELECT MAX(date) FROM holding_snapshots WHERE account_id = h.account_id AND security_id = h.security_id))
    WHERE a.user_id = ? AND s.type <> 'cash'
  `).all(userId);
  const found = new Map<number, Mover>();
  for (const row of rows) {
    if (!accountIds.includes(Number(row.account_id))) continue;
    const price = Number(parseDecimal(row.price)), before = Number(parseDecimal(row.before));
    if (!before || price === before) continue;
    found.set(Number(row.security_id), {
      security_id: Number(row.security_id), ticker: row.ticker as string | null, name: String(row.name), price: String(row.price),
      since: String(row.since), percent: Math.round((price - before) / before * 10_000) / 100,
    });
  }
  return [...found.values()].sort((a, b) => Math.abs(b.percent) - Math.abs(a.percent) || a.name.localeCompare(b.name)).slice(0, limit);
}

/** Money put into (positive) or taken out of investment accounts: never trades, income or market movement. */
export function contributions(db: DatabaseSync, userId: number) {
  return db.prepare(`
    SELECT l.account_id, l.date, l.amount_cents
    FROM ledger l JOIN transactions t ON t.id = l.id
    LEFT JOIN categories c ON c.id = l.category_id AND c.user_id = l.user_id
    WHERE l.user_id = ? AND l.account_kind = 'investment' AND l.counted = 1 AND l.hidden = 0
      AND (t.activity IN ('contribution', 'withdrawal')
        OR (t.activity IS NULL AND l.type = 'transfer' AND COALESCE(c.system_key, '') NOT IN ('buy', 'sell', 'balance_adjustment')))
  `).all(userId).map((row) => ({ account_id: Number(row.account_id), date: String(row.date), cents: Number(row.amount_cents) }));
}

export function portfolio(db: DatabaseSync, userId: number, { today, start, accountId }: { today: string; start: string | null; accountId?: number }) {
  const data = history(db, userId, { today, start });
  const all = data.accounts.filter((item) => listed(item.account));
  const chosen = all.filter((item) => item.account.id === accountId);
  const selected = chosen.length ? chosen : all;
  const ids = selected.map((item) => item.account.id);
  const series = total({ dates: data.dates, accounts: selected }, () => 1);

  // Each account is measured from the first day of the range it has a value on.
  const moved = contributions(db, userId);
  let change = 0, from = 0, added = 0;
  for (const { account, values } of selected) {
    const first = values.findIndex((value) => value !== null);
    const last = values.at(-1);
    if (first < 0 || last === null || last === undefined) continue;
    change += last - values[first]!;
    from += values[first]!;
    for (const row of moved) if (row.account_id === account.id && row.date > data.dates[first] && row.date <= today) added += row.cents;
  }

  const held = holdings(db, userId).filter((row) => ids.includes(row.account_id));
  const invested = new Map<number, number>();
  for (const row of held) invested.set(row.account_id, (invested.get(row.account_id) ?? 0) + row.value_cents);
  const accounts = selected.map(({ account }) => ({
    account, balance: account.balance_cents ?? 0,
    /** The part of the balance no holding accounts for: cash, or value not itemized. */
    remainder: (account.balance_cents ?? 0) - (invested.get(account.id) ?? 0),
  }));

  return {
    all: all.map((item) => item.account), accounts, holdings: held, dates: data.dates, series,
    total: accounts.reduce((sum, item) => sum + item.balance, 0),
    change, from, contributed: added, performance: change - added,
    movers: movers(db, userId, ids),
  };
}
