import { monthlyInterest } from "./payoff.ts";
import { periodOf } from "./periods.ts";
import { amountFor, inRange, pausedIn, type Plan } from "./recurring-goals.ts";
import { addMonths } from "./dates.ts";

export type FlowEvent = {
  type: "income" | "expense"; name: string;
  /** In today's money. */
  cents: number;
  repeat: "once" | "month" | "year";
  from: number;
  /** The last year, or null to the end. */
  to: number | null;
};
export type RetirementEvent = { type: "retirement"; year: number; pensionCents: number };
export type HomeEvent = {
  type: "home"; name: string; year: number;
  /** Price, down payment and loan are in today's money and rise with inflation until the year of purchase. */
  valueCents: number; downCents: number; loanCents: number;
  aprBps: number; termYears: number;
  /** Monthly spending, such as rent, that ends with the purchase. */
  replacesCents: number;
};
export type ForecastEvent = FlowEvent | RetirementEvent | HomeEvent;

export type Rates = { cash: number; investments: number; property: number; vehicles: number; inflation: number; incomeGrowth: number };

export type ForecastDebt = { name: string; balanceCents: number; aprBps: number; /** Null leaves the balance where it is. */ paymentCents: number | null };

export type ForecastInput = {
  today: string;
  /** Whole calendar years after this one. */
  years: number;
  /** Monthly, today's money. Spending leaves out loan payments and anything moved by `contributions`. */
  incomeCents: number;
  spendingCents: number;
  cashCents: number; investmentsCents: number; propertyCents: number; vehiclesCents: number; otherCents: number;
  debts: ForecastDebt[];
  /** Card balances paid in full in the first month. */
  payNowCents: number;
  contributions: Plan[];
  rates: Rates;
  /** The part of what is left over that is invested, in hundredths of a percent. */
  investShareBps: number;
  events: ForecastEvent[];
};

export type Balances = {
  cash: number; investments: number; property: number; vehicles: number; other: number; debt: number;
  /** Money that was needed and was not there, less what has since been made up. */
  unfunded: number;
  net: number;
};
export type Flows = { income: number; spending: number; debtPayments: number; shortfall: number };
export type Figures = Balances & Flows;
export type YearRow = { year: number; months: number; nominal: Figures; real: Figures };
/** Months as YYYY-MM. */
export type Milestones = {
  debtFree: string | null; million: { nominal: string | null; real: string | null }; shortfall: string | null;
  /** The most that is unfunded at the end of any month. */
  peak: { nominal: number; real: number };
};
export type Forecast = { start: Balances; years: YearRow[]; milestones: Milestones };

export const million = 100_000_000;
const ceiling = 1_000_000_000_000_000;

/** Half away from zero. */
const round = (value: number) => Math.sign(value) * Math.round(Math.abs(value)) + 0;
const clamp = (value: number) => Math.max(-ceiling, Math.min(ceiling, value));

/** The level monthly payment that clears a loan over its term. */
export function loanPayment(principal: number, aprBps: number, months: number) {
  if (principal <= 0 || months <= 0) return 0;
  const rate = aprBps / 120_000;
  return rate === 0 ? Math.ceil(principal / months) : Math.round(principal * rate / (1 - (1 + rate) ** -months));
}

/** A month's part of a goal's amount, so that the months of a quarter or a year add up to it exactly. */
export function contributionFor(plan: Plan, month: string) {
  const period = periodOf(month + "-01", plan.schedule);
  if (!inRange(plan, period) || pausedIn(plan.pauses, period)) return 0;
  const amount = amountFor(plan.amounts, period);
  const length = plan.schedule === "month" ? 1 : plan.schedule === "quarter" ? 3 : 12;
  const at = (Number(month.slice(5, 7)) - 1) % length;
  return Math.floor(amount * (at + 1) / length) - Math.floor(amount * at / length);
}

const balancesOf = (parts: Omit<Balances, "net">): Balances =>
  ({ ...parts, net: parts.cash + parts.investments + parts.property + parts.vehicles + parts.other - parts.debt - parts.unfunded });

const noFlows = (): Flows => ({ income: 0, spending: 0, debtPayments: 0, shortfall: 0 });

/**
 * One month at a time: assets grow, loans charge interest, then money comes in and goes out. What is left over
 * makes up unfunded money, then an overdraft, then goal contributions, then is split between cash and investments.
 * A gap draws cash, then investments. What neither covers is a shortfall, carried as unfunded without interest.
 */
export function forecast(input: ForecastInput): Forecast {
  const { rates, events } = input;
  const thisYear = Number(input.today.slice(0, 4)), thisMonth = input.today.slice(0, 7);
  const monthly = (bps: number) => (1 + bps / 10_000) ** (1 / 12) - 1;
  const growth = { cash: monthly(rates.cash), investments: monthly(rates.investments), property: monthly(rates.property), vehicles: monthly(rates.vehicles) };
  const grown = (balance: number, rate: number) => balance > 0 ? clamp(balance + round(balance * rate)) : balance;

  const held = { cash: input.cashCents, investments: input.investmentsCents, property: input.propertyCents, vehicles: input.vehiclesCents, other: input.otherCents };
  const debts: (ForecastDebt & { last?: number })[] = input.debts.filter((debt) => debt.balanceCents > 0).map((debt) => ({ ...debt }));
  let card = Math.max(0, input.payNowCents);
  const owed = () => card + debts.reduce((sum, debt) => sum + debt.balanceCents, 0);
  let unfunded = 0;
  const retirement = events.find((event) => event.type === "retirement");

  const start = balancesOf({ ...held, debt: owed(), unfunded });
  const years: YearRow[] = [];
  const milestones: Milestones = { debtFree: null, million: { nominal: null, real: null }, shortfall: null, peak: { nominal: 0, real: 0 } };
  const startsRich = start.net >= million;

  let month = addMonths(thisMonth, 1), elapsed = 0;
  const lastYear = thisYear + input.years;
  while (Number(month.slice(0, 4)) <= lastYear) {
    const year = Number(month.slice(0, 4));
    const inflation = (1 + rates.inflation / 10_000) ** (year - thisYear);
    const raise = (1 + rates.incomeGrowth / 10_000) ** (year - thisYear);
    const priced = (cents: number) => round(cents * inflation);
    let row = years[years.length - 1];
    const firstOfYear = row?.year !== year;
    if (firstOfYear) {
      row = { year, months: 0, nominal: { ...start, ...noFlows() }, real: { ...start, ...noFlows() } };
      years.push(row);
    }
    row.months++;
    elapsed++;

    held.cash = grown(held.cash, growth.cash);
    held.investments = grown(held.investments, growth.investments);
    held.property = grown(held.property, growth.property);
    held.vehicles = grown(held.vehicles, growth.vehicles);

    const retired = retirement !== undefined && year >= retirement.year;
    const flow = noFlows();
    flow.income = retired ? priced(retirement.pensionCents) : round(input.incomeCents * raise);
    let spending = priced(input.spendingCents), extra = 0, down = 0;
    for (const event of events) {
      if (event.type === "home") {
        if (year < event.year) continue;
        spending = Math.max(0, spending - priced(event.replacesCents));
        if (year !== event.year || !firstOfYear) continue;
        const loan = priced(event.loanCents);
        held.property = clamp(held.property + priced(event.valueCents));
        down += priced(event.downCents);
        if (loan > 0) {
          debts.push({ name: event.name, balanceCents: loan, aprBps: event.aprBps,
            paymentCents: loanPayment(loan, event.aprBps, event.termYears * 12), last: elapsed + event.termYears * 12 - 1 });
        }
      } else if (event.type !== "retirement") {
        const due = year >= event.from && (event.repeat === "once" ? year === event.from && firstOfYear
          : (event.to === null || year <= event.to) && (event.repeat === "month" || firstOfYear));
        if (!due) continue;
        if (event.type === "income") flow.income += priced(event.cents);
        else extra += priced(event.cents);
      }
    }
    flow.spending = spending + extra;

    flow.debtPayments = card;
    card = 0;
    for (const debt of debts) {
      if (debt.balanceCents <= 0 || debt.paymentCents === null) continue;
      debt.balanceCents += monthlyInterest(debt.balanceCents, debt.aprBps);
      const paid = debt.last !== undefined && elapsed >= debt.last ? debt.balanceCents : Math.min(debt.paymentCents, debt.balanceCents);
      debt.balanceCents = Math.min(debt.balanceCents - paid, ceiling);
      flow.debtPayments += paid;
    }

    let left = flow.income - flow.spending - flow.debtPayments - down;
    const planned = retired ? 0 : input.contributions.reduce((sum, plan) => sum + contributionFor(plan, month), 0);
    if (left < 0) {
      const fromCash = Math.min(-left, Math.max(held.cash, 0));
      held.cash -= fromCash;
      left += fromCash;
      const fromInvestments = Math.min(-left, Math.max(held.investments, 0));
      held.investments -= fromInvestments;
      left += fromInvestments;
      flow.shortfall = -left + 0;
      unfunded = clamp(unfunded + flow.shortfall);
      left = 0;
    }
    const madeUp = Math.min(left, unfunded);
    unfunded -= madeUp;
    left -= madeUp;
    const overdraft = Math.min(left, Math.max(-held.cash, 0));
    held.cash += overdraft;
    left -= overdraft;
    // Goal money comes out of what is left over first, then out of cash, never more than there is.
    const moved = Math.min(planned, left + Math.max(held.cash, 0));
    const fromLeft = Math.min(moved, left);
    held.cash -= moved - fromLeft;
    left -= fromLeft;
    const invested = round(left * input.investShareBps / 10_000);
    held.investments = clamp(held.investments + moved + invested);
    held.cash = clamp(held.cash + left - invested);

    const now = balancesOf({ ...held, debt: owed(), unfunded });
    const deflator = (1 + rates.inflation / 10_000) ** (elapsed / 12);
    const real = (value: number) => round(value / deflator);
    for (const name of Object.keys(flow) as (keyof Flows)[]) {
      row.nominal[name] += flow[name];
      row.real[name] += flow[name] / inflation;
    }
    Object.assign(row.nominal, now);
    Object.assign(row.real, balancesOf({
      cash: real(now.cash), investments: real(now.investments), property: real(now.property),
      vehicles: real(now.vehicles), other: real(now.other), debt: real(now.debt), unfunded: real(now.unfunded),
    }));

    if (now.debt > 0) milestones.debtFree = null;
    else if (milestones.debtFree === null && (start.debt > 0 || debts.length > 0)) milestones.debtFree = month;
    if (flow.shortfall > 0) milestones.shortfall ??= month;
    milestones.peak.nominal = Math.max(milestones.peak.nominal, now.unfunded);
    milestones.peak.real = Math.max(milestones.peak.real, row.real.unfunded);
    if (!startsRich) {
      if (now.net >= million) milestones.million.nominal ??= month;
      if (row.real.net >= million) milestones.million.real ??= month;
    }
    month = addMonths(month, 1);
  }
  for (const row of years) {
    for (const name of Object.keys(noFlows()) as (keyof Flows)[]) row.real[name] = round(row.real[name]);
  }
  return { start, years, milestones };
}
