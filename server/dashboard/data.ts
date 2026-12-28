import type { DatabaseSync } from "node:sqlite";
import { chartData, rangeStart } from "../../lib/accounts.ts";
import { flatten, historyMonths, monthPace, monthView } from "../../lib/budget.ts";
import { average } from "../../lib/charts.ts";
import { addDays, addMonths, daysInMonth, monthRange } from "../../lib/dates.ts";
import { payoff } from "../../lib/payoff.ts";
import { dated, totals, type Row } from "../../lib/reports.ts";
import { emptyFilter, parseFilter, transactionsHref } from "../../lib/transaction-filters.ts";
import { history, netWorthSign, total } from "../accounts/history.ts";
import { accounts, inNetWorth, knownNetWorth } from "../accounts/queries.ts";
import { loadBudget, monthSpending } from "../budget/queries.ts";
import { readouts } from "../connections/queries.ts";
import { savingsGoals } from "../goals/goals.ts";
import { paceOf } from "../goals/pace.ts";
import { debtExtra, liabilities, paymentOf, projectable } from "../goals/paydown.ts";
import { recurringProgress } from "../goals/recurring.ts";
import { portfolio } from "../investments/queries.ts";
import { bills } from "../recurring/bills.ts";
import { monthEntries, otherBills, suggestionCount } from "../recurring/items.ts";
import { reportRows } from "../reports/reports.ts";
import { summarize, transactions } from "../transactions/queries.ts";

// Every figure here is read through the module that owns it, so it matches the page it links to.

export type Context = ReturnType<typeof overview>;

function once<T>(work: () => T) {
  let kept: { value: T } | undefined;
  return () => (kept ??= { value: work() }).value;
}

/** What several widgets share, read once per page. */
export function overview(db: DatabaseSync, userId: number, month: string, today: string) {
  return {
    db, userId, month, today,
    budget: once(() => loadBudget(db, userId)),
    progress: once(() => recurringProgress(db, userId, today)),
    accounts: once(() => accounts(db, userId)),
    worth: once(() => {
      const data = history(db, userId, { today, start: rangeStart("1M", today) });
      return { data, figure: total(data, netWorthSign) };
    }),
    /** Counted income and spending for the month shown and the six before it, or before now when it is still ahead. */
    rows: once(() => reportRows(db, userId, dated(emptyFilter(),
      `${addMonths(month < today.slice(0, 7) ? month : today.slice(0, 7), -6)}-01`, monthRange(month).end), today)),
  };
}

const inMonth = (rows: Row[], month: string) => rows.filter((row) => row.date.startsWith(month));

/** Days of a month that have happened: all of a past one, none of one still ahead. */
const elapsedDays = (month: string, today: string) =>
  month < today.slice(0, 7) ? daysInMonth(month) : month === today.slice(0, 7) ? Number(today.slice(8)) : 0;

/** Running spending at the end of each of `days` days. Refunds lower it. */
function running(rows: Row[], days: number) {
  const daily = new Array<number>(days).fill(0);
  for (const row of rows) {
    const day = Number(row.date.slice(8));
    if (row.type === "expense" && days) daily[Math.min(day, days) - 1] -= row.cents;
  }
  let sum = 0;
  return daily.map((amount) => sum += amount);
}

export function spending(ctx: Context, compare: "last" | "average") {
  const { month, today, db, userId } = ctx;
  const previous = addMonths(month, -1);
  const elapsed = elapsedDays(month, today);
  const rows = ctx.rows();
  // Months with nothing recorded at all would drag an average toward zero.
  const months = compare === "average" ? historyMonths(ctx.budget(), month, today) : [previous];
  const days = Math.max(daysInMonth(month), ...(months.length ? months : [previous]).map(daysInMonth));
  const lines = months.map((at) => {
    const values = running(inMonth(rows, at), daysInMonth(at));
    return Array.from({ length: days }, (_, index) => values[Math.min(index, values.length - 1)]);
  });
  const length = compare === "average" ? days : daysInMonth(previous);
  const other = Array.from({ length: days }, (_, index) => index < length && lines.length ? average(lines.map((line) => line[index])) : null);
  // Days after today carry nothing yet, and the line stops there; rows dated ahead still count in the total.
  const spent = running(inMonth(rows, month), daysInMonth(month));
  const current = Array.from({ length: days }, (_, index) => index < elapsed ? spent[index] : null);
  const totalSpent = monthSpending(db, userId, month);
  // A finished month is compared whole with whole; one in progress, to the same day.
  const whole = elapsed >= daysInMonth(month);
  const atPoint = !elapsed || !lines.length ? null : other[(whole ? length : Math.min(elapsed, length)) - 1];
  return {
    total: totalSpent, elapsed, days, current, other, months: months.length, previous,
    /** This month so far less the comparison, or null when there is nothing to compare. */
    change: atPoint === null ? null : (whole ? totalSpent : spent[elapsed - 1]) - atPoint,
    atPoint, whole,
    hasData: current.some((value) => value) || other.some((value) => value),
    href: transactionsHref({ ...emptyFilter(), month, type: "expense" }),
  };
}

export function budget(ctx: Context) {
  const view = monthView(ctx.budget(), ctx.month);
  const planned = view.expense.planned !== 0 || view.expense.carry !== 0 || view.hasPlan;
  const nodes = flatten(view.expense.roots).map(({ node }) => node);
  /** Lines with their own amount, so a group made of its children is not counted twice. */
  const lines = nodes.filter((node) => node.planned !== null && !node.fromChildren);
  const over = lines.filter((node) => node.remaining < 0);
  return {
    view, planned, over,
    closest: [...lines].filter((node) => node.actual > 0 || node.remaining < 0)
      .sort((a, b) => a.remaining - b.remaining || a.category.name.localeCompare(b.category.name)).slice(0, 4),
    pace: monthPace(ctx.month, ctx.today),
    href: `/budget?month=${ctx.month}`,
  };
}

export function income(ctx: Context) {
  const sum = totals(inMonth(ctx.rows(), ctx.month));
  return {
    ...sum, expected: monthView(ctx.budget(), ctx.month).income.planned,
    href: transactionsHref({ ...emptyFilter(), month: ctx.month, type: "income" }),
  };
}

export function netWorth(ctx: Context) {
  const { data, figure } = ctx.worth();
  const counted = ctx.accounts().filter(inNetWorth);
  const side = (kind: "asset" | "liability") => counted.filter((account) => account.class === kind)
    .reduce((sum, account) => sum + (account.balance_cents ?? 0), 0);
  return {
    known: counted.some((account) => account.balance_cents !== null),
    complete: counted.every((account) => account.balance_cents !== null),
    value: knownNetWorth(counted), change: figure.change, from: figure.from,
    assets: side("asset"), liabilities: side("liability"),
    chart: chartData(data.dates, figure.values, figure.estimatedUntil),
  };
}

export function cashFlow(ctx: Context) {
  const months = Array.from({ length: 6 }, (_, index) => addMonths(ctx.month, index - 5));
  const list = months.map((month) => ({ month, ...totals(inMonth(ctx.rows(), month)), rows: inMonth(ctx.rows(), month).length }));
  return { months: list, current: list[5], any: list.some((item) => item.rows) };
}

export function recent(ctx: Context) {
  return transactions(ctx.db, ctx.userId, ctx.month).slice(0, 6);
}

export type Due = {
  key: string; title: string; href: string; date: string; late: boolean;
  /** Null when the account does not say what is owed. */
  cents: number | null;
  varies: boolean;
};

/** Payments due in the next two weeks, and those already late. */
export function upcoming(ctx: Context) {
  const { db, userId, today } = ctx;
  const end = addDays(today, 14);
  const months = [...new Set([addMonths(today.slice(0, 7), -1), today.slice(0, 7), end.slice(0, 7)])];
  const wanted = (date: string, status: string) =>
    status === "overdue" || status === "due" || ((status === "upcoming" || status === "today") && date >= today && date <= end);
  const list: Due[] = months.flatMap((month) => {
    const entries = monthEntries(db, userId, month, today);
    const items = entries.filter((entry) => wanted(entry.due_date, entry.status) &&
      (entry.item.type === "expense" || (entry.item.type === "transfer" && entry.item.pays_account_id !== null && entry.expected_cents < 0)))
      .map((entry): Due => ({
        key: `${entry.item_id}-${entry.due_date}`, title: entry.item.title, href: `/recurring?item=${entry.item_id}`, date: entry.due_date,
        late: entry.due_date < today, cents: Math.abs(entry.expected_cents), varies: Boolean(entry.item.amount_varies),
      }));
    const owed = otherBills(bills(db, userId, month, today), entries).filter((bill) => wanted(bill.due_date, bill.status))
      .map((bill): Due => ({
        key: `bill-${bill.account_id}-${bill.due_date}`, title: `${bill.name} payment`, href: `/accounts/${bill.account_id}`, date: bill.due_date,
        late: bill.due_date < today, cents: bill.amount_cents === null ? null : -bill.amount_cents, varies: false,
      }));
    return [...items, ...owed];
  }).sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
  return { list, total: list.reduce((sum, item) => sum + (item.cents ?? 0), 0) };
}

export function goals(ctx: Context) {
  const saved = savingsGoals(ctx.db, ctx.userId).filter((goal) => !goal.archived_at && goal.state !== "closed")
    .map((goal) => ({ goal, pace: paceOf(ctx.db, ctx.userId, goal, ctx.today) }));
  const recurring = ctx.progress().filter((item) => !item.goal.archived_at && !item.ended);
  return { saved, recurring };
}

/** Recurring goals still short with less than a quarter of their period left. */
export const behindGoals = (ctx: Context) => ctx.progress().filter(({ goal, current }) =>
  !goal.archived_at && current && (current.status === "behind" || current.status === "not-started") && current.pace >= 0.75);

export function investments(ctx: Context) {
  return portfolio(ctx.db, ctx.userId, { today: ctx.today, start: rangeStart("3M", ctx.today) });
}

export function debt(ctx: Context) {
  const list = liabilities(ctx.db, ctx.userId);
  const debts = projectable(list);
  // The same plan the pay down page opens with.
  const plan = debts.length ? payoff(debts, "avalanche", { extra: debtExtra(ctx.db, ctx.userId), once: 0 }) : null;
  return {
    list: list.map((account) => ({ ...account, payment: paymentOf(account) })),
    total: list.reduce((sum, account) => sum + account.balance_cents, 0),
    months: plan?.months ?? null, projected: debts.length,
  };
}

export type Lane = {
  key: "connections" | "late" | "over" | "goals" | "review" | "uncategorized" | "recurring";
  /** Said of the lane when it holds work, and when it is clear. */
  text: string; clear: string;
  count: number; detail: string; href: string; tone: "critical" | "caution" | "plain";
};

const plural = (count: number, one: string, many = one + "s") => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

/** Everything waiting on the user, most urgent first. Always about today, whatever month is shown. */
export function attention(ctx: Context): Lane[] {
  const { db, userId, today } = ctx;
  const present = today.slice(0, 7);
  const count = (query: string) => summarize(db, userId, parseFilter(query), today).count;
  const review = count("review=needs"), uncategorized = count("uncategorized=1&type=expense"), suggested = suggestionCount(db, userId);
  const failed = readouts(db, userId).needAttention;
  const plan = budget({ ...ctx, month: present });
  const flexOver = plan.view.flex && plan.view.flex.flexible.amount !== null && plan.view.flex.flexible.remaining < 0;
  const overNames = [...(flexOver ? ["Flexible spending"] : []), ...plan.over.map((node) => node.category.name)];
  const late = upcoming(ctx).list.filter((item) => item.late);
  const behind = behindGoals(ctx);
  const names = (list: string[]) => list.length > 2 ? `${list.slice(0, 2).join(", ")} and ${list.length - 2} more` : list.join(", ");
  return [
    { key: "connections", count: failed, text: `${plural(failed, "connection")} stopped syncing`, clear: "Connections are syncing", detail: "", href: "/connections", tone: "critical" },
    { key: "late", count: late.length, text: `${plural(late.length, "payment")} past due`, clear: "No payments past due", detail: names(late.map((item) => item.title)), href: late.length === 1 ? late[0].href : "/recurring", tone: "critical" },
    { key: "over", count: overNames.length, text: `${plural(overNames.length, "budget line")} over`, clear: "Budget lines are within plan", detail: names(overNames), href: plan.href, tone: "critical" },
    { key: "goals", count: behind.length, text: `${plural(behind.length, "goal")} behind`, clear: "No goal is running late", detail: names(behind.map((item) => item.goal.name)), href: behind.length === 1 ? `/goals/recurring/${behind[0].goal.id}` : "/goals?tab=recurring", tone: "caution" },
    { key: "review", count: review, text: `${plural(review, "transaction")} to review`, clear: "Nothing to review", detail: "", href: "/transactions?review=needs", tone: "caution" },
    { key: "uncategorized", count: uncategorized, text: `${plural(uncategorized, "expense")} without a category`, clear: "Every expense has a category", detail: "", href: "/transactions?type=expense&uncategorized=1", tone: "caution" },
    { key: "recurring", count: suggested, text: `${plural(suggested, "recurring suggestion")}`, clear: "No recurring suggestions", detail: "", href: "/recurring?review=1", tone: "plain" },
  ];
}
