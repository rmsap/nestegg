import { addDays, addMonths } from "../lib/dates.ts";

const MONTHS = 14;

/** Fictional recorded balances ending at `end`, so the charts have a past. Today's figure is each account's own. */
export function seedBalances(db, end) {
  const insert = db.prepare(`INSERT INTO balance_snapshots (account_id, date, balance_cents, source) VALUES (?, ?, ?, 'manual')
    ON CONFLICT(account_id, date) DO NOTHING`);
  const balances = new Map(db.prepare("SELECT id, balance_cents FROM accounts").all().map((row) => [row.id, row.balance_cents]));
  for (const id of balances.keys()) insert.run(id, end, balances.get(id));
  const monthAgo = (back) => addMonths(end.slice(0, 7), -back) + "-01";

  // Everyday checking: a wobble around today's balance for the whole history.
  for (let week = 1; week <= MONTHS * 4; week++) {
    insert.run(1, addDays(end, -7 * week), balances.get(1) + [38000, -52000, 14000, -21000][week % 4] - week * 900);
  }
  // Savings and the card were recorded for three months; before that they are worked out from transactions.
  const posted = db.prepare("SELECT COALESCE(SUM(amount_cents), 0) AS cents FROM transactions WHERE account_id = ? AND pending = 0 AND date > ? AND date <= ?");
  for (let week = 1; week <= 14; week++) {
    const date = addDays(end, -7 * week);
    insert.run(2, date, balances.get(2) - posted.get(2, date, end).cents);
    insert.run(3, date, balances.get(3) + posted.get(3, date, end).cents);
  }
  // [account, change for each month further back]
  for (const [id, step] of [[4, -8000], [8, -52000], [9, -20000], [5, -105000], [6, 21000], [7, 52000]]) {
    for (let back = 1; back < MONTHS; back++) {
      const wobble = id === 4 ? [0, 61000, -38000, 27000][back % 4] : 0;
      insert.run(id, monthAgo(back), balances.get(id) + step * back + wobble);
    }
  }
}
