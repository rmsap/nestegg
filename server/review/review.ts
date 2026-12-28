import type { DatabaseSync } from "node:sqlite";
import { historyMonths, monthView, flatten } from "../../lib/budget.ts";
import { average } from "../../lib/charts.ts";
import { addDays, addMonths, monthRange } from "../../lib/dates.ts";
import { breakdown, dated, itemHref, totals, type Row, type Totals } from "../../lib/reports.ts";
import { parseMonth } from "../../lib/reporting.ts";
import { emptyFilter, parseFilter, transactionsHref } from "../../lib/transaction-filters.ts";
import { history, netWorthSign } from "../accounts/history.ts";
import { loadBudget } from "../budget/queries.ts";
import { categoryList } from "../categories/categories.ts";
import { summaries } from "../recurring/items.ts";
import { reportRows } from "../reports/reports.ts";
import { summarize } from "../transactions/queries.ts";

const earliestMonth = (db: DatabaseSync, userId: number) => {
  const row = db.prepare("SELECT MIN(date) AS date FROM ledger WHERE user_id = ?").get(userId);
  return row?.date ? String(row.date).slice(0, 7) : null;
};

/** The complete month to show: the one asked for, when it is one, else the last. Never further back than ten years. */
export function reviewMonth(db: DatabaseSync, userId: number, asked: unknown, today: string) {
  const last = addMonths(today.slice(0, 7), -1);
  const floor = addMonths(last, -119), first = earliestMonth(db, userId);
  const oldest = first && first > floor ? first : first ? floor : last;
  const month = parseMonth(asked);
  return { month: month && month >= oldest && month <= last ? month : last, oldest: oldest < last ? oldest : last, last };
}

/** Last month's review, offered in the first ten days of a month until it is finished or dismissed. */
export function reviewOffer(db: DatabaseSync, userId: number, today: string) {
  if (Number(today.slice(8)) > 10) return null;
  const month = addMonths(today.slice(0, 7), -1), { start, end } = monthRange(month);
  const done = db.prepare("SELECT review_done_month AS month FROM users WHERE id = ?").get(userId)?.month;
  if (done && String(done) >= month) return null;
  return db.prepare("SELECT 1 FROM ledger WHERE user_id = ? AND date BETWEEN ? AND ? LIMIT 1").get(userId, start, end) ? month : null;
}

export function finishReview(db: DatabaseSync, userId: number, value: unknown, today: string) {
  const month = parseMonth(value);
  if (!month || month >= today.slice(0, 7)) return;
  db.prepare("UPDATE users SET review_done_month = MAX(COALESCE(review_done_month, ''), ?) WHERE id = ?").run(month, userId);
}

function meanTotals(list: Totals[]): Totals | null {
  if (!list.length) return null;
  const income = average(list.map((item) => item.income)), expense = average(list.map((item) => item.expense));
  return { income, expense, net: income - expense };
}

export function review(db: DatabaseSync, userId: number, month: string, today: string) {
  const previous = addMonths(month, -1), { start, end } = monthRange(month);
  const data = loadBudget(db, userId);
  const rows = reportRows(db, userId, dated(emptyFilter(), `${addMonths(month, -6)}-01`, end), today);
  const of = (at: string): Row[] => rows.filter((row) => row.date.startsWith(at));
  const current = totals(of(month));
  const months = historyMonths(data, month, today);
  const filter = { ...emptyFilter(), month };

  const view = monthView(data, month);
  const lines = flatten(view.expense.roots).map(({ node }) => node).filter((node) => node.planned !== null && !node.fromChildren);

  const categories = categoryList(db, userId);
  const now = breakdown(of(month), "expense", "category", categories), before = breakdown(of(previous), "expense", "category", categories);
  const changes = [...new Set([...now, ...before].map((item) => item.key))].map((key) => {
    const here = now.find((item) => item.key === key), there = before.find((item) => item.key === key);
    const item = here ?? there!;
    return {
      key, name: item.name, color: item.color, icon: item.icon, value: here?.value ?? 0, before: there?.value ?? 0,
      change: (here?.value ?? 0) - (there?.value ?? 0), href: itemHref(filter, "expense", "category", item),
    };
  }).filter((item) => item.change !== 0).sort((a, b) => Math.abs(b.change) - Math.abs(a.change) || a.name.localeCompare(b.name)).slice(0, 6);

  // With nothing earlier on file every merchant would look new.
  const known = (earliestMonth(db, userId) ?? month) < month;
  const merchants = known ? db.prepare(`
    SELECT l.merchant_id AS id, l.merchant AS name, -SUM(l.amount_cents) AS cents, COUNT(*) AS count FROM ledger l
    WHERE l.user_id = $user AND l.type = 'expense' AND l.counted = 1 AND l.hidden = 0 AND l.merchant_id IS NOT NULL
      AND l.date BETWEEN $start AND $end
      AND NOT EXISTS (SELECT 1 FROM ledger o WHERE o.user_id = $user AND o.merchant_id = l.merchant_id AND o.date < $start)
    GROUP BY l.merchant_id HAVING cents > 0 ORDER BY cents DESC, name LIMIT 8
  `).all({ $user: userId, $start: start, $end: end }).map((row) => ({
    name: String(row.name), cents: Number(row.cents), count: Number(row.count),
    href: transactionsHref({ ...filter, merchant: { ids: [Number(row.id)], exclude: false } }),
  })) : [];

  // A repeat charge is only recognized after a few of them, so a new one started within three months.
  const since = `${addMonths(month, -2)}-01`;
  const firstCharge = db.prepare("SELECT MIN(date) AS date FROM ledger WHERE user_id = ? AND merchant_id = ? AND type = 'expense'");
  const subscriptions = known ? summaries(db, userId, today, ["active", "suggested"]).filter((item) => {
    if (item.type !== "expense") return false;
    const first = String(firstCharge.get(userId, item.merchant_id)?.date ?? "");
    return first >= since && first <= end && since > `${earliestMonth(db, userId)}-31`;
  }).map((item) => ({ name: item.title, cents: -item.expected_cents, cadence: item.cadence, href: `/recurring?item=${item.id}` })) : [];

  // Balances at the end of the month and of the one before, over accounts known on both days.
  const first = addDays(start, -1);
  const balances = history(db, userId, { today, start: first });
  const from = balances.dates.indexOf(first), to = balances.dates.indexOf(end);
  let worthBefore = 0, worthAfter = 0, compared = 0;
  const movers: { name: string; change: number; href: string }[] = [];
  for (const { account, values } of balances.accounts) {
    const sign = netWorthSign(account), a = values[from], b = values[to];
    if (!sign || a === null || a === undefined || b === null || b === undefined) continue;
    compared++;
    worthBefore += sign * a;
    worthAfter += sign * b;
    if (a !== b) movers.push({ name: account.name, change: sign * (b - a), href: `/accounts/${account.id}` });
  }

  const count = (extra: string) => summarize(db, userId, parseFilter(`month=${month}&${extra}`), today).count;

  return {
    month, previous, totals: current, rows: of(month).length,
    before: of(previous).length ? totals(of(previous)) : null,
    mean: meanTotals(months.map((at) => totals(of(at)))), meanMonths: months.length,
    hrefs: {
      income: transactionsHref({ ...filter, type: "income" }), expense: transactionsHref({ ...filter, type: "expense" }),
      net: transactionsHref(filter),
    },
    budget: view.hasPlan ? {
      planned: view.expense.planned + view.expense.carry, actual: view.expense.actual, remaining: view.expense.remaining,
      lines: lines.length, over: lines.filter((node) => node.remaining < 0).sort((a, b) => a.remaining - b.remaining)
        .map((node) => ({ name: node.category.name, color: node.category.color, icon: node.category.icon, over: -node.remaining })),
    } : null,
    changes, merchants, subscriptions,
    worth: compared ? { before: worthBefore, after: worthAfter, movers: movers.sort((a, b) => Math.abs(b.change) - Math.abs(a.change)).slice(0, 5) } : null,
    toReview: count("review=needs"), uncategorized: count("uncategorized=1&type=expense"),
  };
}
