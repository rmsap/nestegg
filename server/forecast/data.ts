import type { DatabaseSync } from "node:sqlite";
import { classOf } from "../../lib/accounts.ts";
import { average } from "../../lib/charts.ts";
import { addMonths, monthRange, monthsBetween } from "../../lib/dates.ts";
import type { ForecastDebt, ForecastInput } from "../../lib/forecast.ts";
import { defaultAssumptions, type Scenario } from "../../lib/forecast-scenario.ts";
import { totals } from "../../lib/reports.ts";
import { emptyFilter } from "../../lib/transaction-filters.ts";
import { accounts, inNetWorth } from "../accounts/queries.ts";
import { recurringProgress } from "../goals/recurring.ts";
import { reportRows } from "../reports/reports.ts";

export const historyMonths = 6;

/** Categories whose spending is a payment on a loan. */
const loanKeys = ["mortgage", "auto_payment", "student_loans", "loan_repayment"];

export type ForecastData = {
  /** Complete months the averages come from, 0 when there is no full month yet. */
  months: number;
  from: string | null;
  to: string | null;
  incomeCents: number;
  /** Average spending before anything is taken out of it. */
  grossSpendingCents: number;
  /** Loan payments found in spending and counted from the loans instead. */
  loanInSpendingCents: number;
  /** Goal contributions found in spending and moved to investments instead. */
  goalsInSpendingCents: number;
  spendingCents: number;
  cashCents: number; investmentsCents: number; propertyCents: number; vehiclesCents: number; otherCents: number;
  debts: (ForecastDebt & { id: number; rateKnown: boolean })[];
  payNowCents: number;
  goals: { id: number; name: string; plan: ForecastInput["contributions"][number] }[];
};

const marks = (items: unknown[]) => items.map(() => "?").join(", ");

export function forecastData(db: DatabaseSync, userId: number, today: string): ForecastData {
  const list = accounts(db, userId).filter(inNetWorth);
  const held = { cashCents: 0, investmentsCents: 0, propertyCents: 0, vehiclesCents: 0, otherCents: 0 };
  const debts: ForecastData["debts"] = [];
  let payNowCents = 0;
  for (const account of list) {
    const balance = account.balance_cents ?? 0;
    if (classOf(account.kind) === "liability" || account.class === "liability") {
      // Money a lender owes back is the user's own.
      if (balance <= 0) held.cashCents -= balance;
      // A card with no planned payment is taken to be paid in full.
      else if (account.kind === "credit_card" && account.planned_payment_cents === null) payNowCents += balance;
      else {
        const payment = account.planned_payment_cents ?? account.minimum_payment_cents;
        debts.push({ id: account.id, name: account.name, balanceCents: balance, aprBps: account.apr_bps ?? 0,
          rateKnown: account.apr_bps !== null, paymentCents: payment || null });
      }
    } else if (account.kind === "bank") held.cashCents += balance;
    else if (account.kind === "investment") held.investmentsCents += balance;
    else if (account.kind === "property") held.propertyCents += balance;
    else if (account.kind === "vehicle") held.vehiclesCents += balance;
    else held.otherCents += balance;
  }

  const current = today.slice(0, 7);
  const earliest = db.prepare("SELECT MIN(date) AS date FROM ledger WHERE user_id = ? AND counted = 1 AND hidden = 0").get(userId)?.date;
  const windowStart = addMonths(current, -historyMonths);
  const first = earliest === null || earliest === undefined ? current
    : String(earliest).slice(0, 7) > windowStart ? String(earliest).slice(0, 7) : windowStart;
  const months = Math.max(0, monthsBetween(first, current));
  const from = months ? `${first}-01` : null, to = months ? monthRange(addMonths(current, -1)).end : null;
  const goals = recurringProgress(db, userId, today).filter((item) => !item.goal.archived_at &&
    // Money saved into a bank account is still cash.
    !(item.goal.source === "account" && list.some((account) => account.id === item.goal.account_id && account.kind === "bank")));

  let incomeCents = 0, grossSpendingCents = 0, loanInSpendingCents = 0, goalsInSpendingCents = 0;
  if (months) {
    // Dividends and fees inside investment accounts are part of their growth.
    const invested = new Set(accounts(db, userId).filter((account) => account.kind === "investment").map((account) => account.id));
    const rows = reportRows(db, userId, { ...emptyFilter(), from, to }, today).filter((row) => !invested.has(row.account_id));
    const sum = totals(rows);
    const perMonth = (cents: number) => average([cents, ...Array<number>(months - 1).fill(0)]);
    incomeCents = Math.max(0, perMonth(sum.income));
    grossSpendingCents = Math.max(0, perMonth(sum.expense));

    const loanCategories = new Set(db.prepare(`SELECT id FROM categories WHERE user_id = ? AND system_key IN (${marks(loanKeys)})`)
      .all(userId, ...loanKeys).map((row) => Number(row.id)));
    const inLoans = perMonth(-rows.reduce((total, row) => row.type === "expense" && loanCategories.has(row.category_id!) ? total + row.cents : total, 0));
    const payments = debts.reduce((total, debt) => total + (debt.paymentCents ?? 0), 0);
    loanInSpendingCents = Math.max(0, Math.min(inLoans, payments, grossSpendingCents));

    const ids = goals.flatMap((item) => item.contributions.flatMap((entry) =>
      entry.transactionId !== null && entry.date >= from! && entry.date <= to! ? [entry.transactionId] : []));
    if (ids.length) {
      const spent = db.prepare(`SELECT category_id, amount_cents, account_id FROM ledger
        WHERE user_id = ? AND type = 'expense' AND counted = 1 AND hidden = 0 AND id IN (${marks(ids)})`).all(userId, ...ids)
        .reduce((total, row) => loanCategories.has(Number(row.category_id)) || invested.has(Number(row.account_id))
          ? total : total - Number(row.amount_cents), 0);
      goalsInSpendingCents = Math.max(0, Math.min(perMonth(spent), grossSpendingCents - loanInSpendingCents));
    }
  }

  return {
    months, from, to, incomeCents, grossSpendingCents, loanInSpendingCents, goalsInSpendingCents,
    spendingCents: grossSpendingCents - loanInSpendingCents - goalsInSpendingCents,
    ...held, debts, payNowCents,
    goals: goals.map((item) => ({ id: item.goal.id, name: item.goal.name, plan: item.plan })),
  };
}

/** The user's data with a scenario's own figures laid over it. */
export function forecastInput(data: ForecastData, { overrides, events }: Scenario, today: string): ForecastInput {
  const value = { ...defaultAssumptions, income: data.incomeCents, spending: data.spendingCents, ...overrides };
  return {
    today, years: value.years, incomeCents: value.income, spendingCents: value.spending,
    cashCents: data.cashCents, investmentsCents: data.investmentsCents, propertyCents: data.propertyCents,
    vehiclesCents: data.vehiclesCents, otherCents: data.otherCents, debts: data.debts, payNowCents: data.payNowCents,
    contributions: data.goals.map((goal) => goal.plan), investShareBps: value.investShare, events,
    rates: {
      cash: value.cash, investments: value.investments, property: value.property, vehicles: value.vehicles,
      inflation: value.inflation, incomeGrowth: value.incomeGrowth,
    },
  };
}
