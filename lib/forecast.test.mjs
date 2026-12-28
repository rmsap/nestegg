import assert from "node:assert/strict";
import { test } from "node:test";
import { contributionFor, forecast, loanPayment } from "./forecast.ts";
import { payoff } from "./payoff.ts";

const flat = { cash: 0, investments: 0, property: 0, vehicles: 0, inflation: 0, incomeGrowth: 0 };
// Today is in December, so the first forecast year is a whole one.
const base = {
  today: "2026-12-15", years: 2, incomeCents: 0, spendingCents: 0, cashCents: 0, investmentsCents: 0, propertyCents: 0, vehiclesCents: 0,
  otherCents: 0, debts: [], payNowCents: 0, contributions: [], rates: flat, investShareBps: 0, events: [],
};
const adds = (row) => assert.equal(row.net,
  row.cash + row.investments + row.property + row.vehicles + row.other - row.debt - row.unfunded);
// Every run also checks that net worth is assets less debts less unfunded, on every row.
const run = (more = {}) => {
  const result = forecast({ ...base, ...more });
  for (const row of [result.start, ...result.years.flatMap((year) => [year.nominal, year.real])]) adds(row);
  return result;
};
const near = (actual, expected, within = 6) => assert.ok(Math.abs(actual - expected) <= within, `${actual} is not near ${expected}`);
const event = (more) => ({ type: "expense", name: "Event", cents: 100_000, repeat: "once", from: 2027, to: null, ...more });
const monthlyGoal = (cents, schedule = "month", start = "2026-01") =>
  ({ schedule, start, end: null, amounts: [{ from: start, cents }], pauses: [] });

test("with no growth every figure is a plain sum", () => {
  const { start, years } = run({ cashCents: 100_000, investmentsCents: 200_000, incomeCents: 500_000, spendingCents: 300_000, investShareBps: 5000 });
  assert.equal(start.net, 300_000);
  assert.deepEqual(years.map((row) => [row.year, row.months]), [[2027, 12], [2028, 12]]);
  assert.deepEqual([years[0].nominal.income, years[0].nominal.spending], [6_000_000, 3_600_000]);
  assert.deepEqual([years[0].nominal.cash, years[0].nominal.investments, years[0].nominal.net], [1_300_000, 1_400_000, 2_700_000]);
  assert.equal(years[1].nominal.net, 5_100_000);
  assert.deepEqual(years[1].real, years[1].nominal);
});

test("the first year holds only the months left in it", () => {
  const { years } = run({ today: "2026-10-03", years: 1, incomeCents: 100_000 });
  assert.deepEqual(years.map((row) => [row.year, row.months, row.nominal.income]), [[2026, 2, 200_000], [2027, 12, 1_200_000]]);
});

test("balances compound at their yearly rate", () => {
  const { years } = run({ investmentsCents: 10_000_000, propertyCents: 42_500_000, vehiclesCents: 2_000_000,
    rates: { ...flat, investments: 500, property: 200, vehicles: -1500 } });
  near(years[0].nominal.investments, 10_500_000);
  near(years[1].nominal.investments, 11_025_000, 12);
  near(years[0].nominal.property, 43_350_000);
  near(years[0].nominal.vehicles, 1_700_000);
  near(years[1].nominal.vehicles, 1_445_000, 12);
});

test("today's money takes inflation out of balances and flows", () => {
  const { years } = run({ cashCents: 1_000_000, spendingCents: 100_000, incomeCents: 100_000,
    rates: { ...flat, inflation: 1000, incomeGrowth: 1000 } });
  // Income and spending step up 10% each January.
  assert.deepEqual([years[0].nominal.income, years[1].nominal.income], [1_320_000, 1_452_000]);
  assert.deepEqual([years[0].real.income, years[1].real.spending], [1_200_000, 1_200_000]);
  assert.equal(years[0].real.cash, 909_091);
  assert.equal(years[1].real.cash, 826_446);
});

test("a loan is paid down to zero once and then payments stop", () => {
  const loan = { name: "Loan", balanceCents: 100_000, aprBps: 1200, paymentCents: 30_000 };
  const { start, years, milestones } = run({ cashCents: 500_000, debts: [loan] });
  assert.equal(start.net, 400_000);
  // Interest 10.00, 7.10, 4.17 and 1.21, so the fourth payment is 122.48.
  assert.equal(years[0].nominal.debtPayments, 102_248);
  assert.equal(years[0].nominal.debt, 0);
  assert.equal(years[0].nominal.cash, 397_752);
  assert.equal(years[1].nominal.debtPayments, 0);
  assert.equal(milestones.debtFree, "2027-04");
  const same = payoff([{ id: 1, name: "Loan", balance: 100_000, aprBps: 1200, payment: 30_000 }], "planned");
  assert.equal(same.months, 4);
  assert.equal(same.interest, 2248);
});

test("a loan with no payment keeps its balance, and one never cleared leaves no debt-free date", () => {
  const stuck = run({ cashCents: 100, debts: [{ name: "A", balanceCents: 5000, aprBps: 900, paymentCents: null }] });
  assert.equal(stuck.years[1].nominal.debt, 5000);
  assert.equal(stuck.years[1].nominal.debtPayments, 0);
  assert.equal(stuck.milestones.debtFree, null);
});

test("card balances are paid in full in the first month", () => {
  const { years, milestones } = run({ cashCents: 500_000, payNowCents: 245_000 });
  assert.deepEqual([years[0].nominal.cash, years[0].nominal.debtPayments, years[0].nominal.net], [255_000, 245_000, 255_000]);
  assert.equal(milestones.debtFree, "2027-01");
});

test("a gap draws cash, then investments, and the rest is a shortfall rather than debt", () => {
  const { years, milestones } = run({ cashCents: 100_000, investmentsCents: 50_000, spendingCents: 100_000 });
  assert.deepEqual([years[0].nominal.cash, years[0].nominal.investments, years[0].nominal.debt, years[0].nominal.net], [0, 0, 0, -1_050_000]);
  assert.equal(years[0].nominal.shortfall, 1_050_000);
  assert.equal(years[1].nominal.shortfall, 1_200_000);
  assert.equal(milestones.shortfall, "2027-02");
});

test("an overdraft is filled before anything is invested", () => {
  const { years } = run({ cashCents: -50_000, incomeCents: 100_000, investShareBps: 10_000, years: 1 });
  assert.deepEqual([years[0].nominal.cash, years[0].nominal.investments], [0, 1_150_000]);
});

test("retirement stops income from January of its year and starts the pension", () => {
  const { years } = run({ incomeCents: 500_000, spendingCents: 300_000, events: [{ type: "retirement", year: 2028, pensionCents: 100_000 }],
    contributions: [monthlyGoal(50_000)] });
  assert.deepEqual([years[0].nominal.income, years[1].nominal.income], [6_000_000, 1_200_000]);
  assert.equal(years[0].nominal.investments, 600_000);
  assert.equal(years[1].nominal.investments, 0);
  assert.equal(years[1].nominal.cash, 0);
});

test("goal contributions move money to investments without spending it", () => {
  const given = { cashCents: 1_000_000, incomeCents: 500_000, spendingCents: 300_000, years: 1 };
  const without = run(given).years[0].nominal;
  const withGoal = run({ ...given, contributions: [monthlyGoal(700_000, "year", "2026")] }).years[0].nominal;
  assert.equal(withGoal.investments, 700_000);
  assert.equal(withGoal.cash, without.cash - 700_000);
  assert.equal(withGoal.net, without.net);
  assert.equal(withGoal.spending, without.spending);
});

test("goal contributions never exceed the cash there is", () => {
  const { years } = run({ cashCents: 25_000, contributions: [monthlyGoal(10_000)], years: 1 });
  assert.deepEqual([years[0].nominal.cash, years[0].nominal.investments, years[0].nominal.shortfall], [0, 25_000, 0]);
});

test("a goal's months add up to its amount and follow its end and pauses", () => {
  const year = monthlyGoal(100_000, "year", "2027");
  const months = Array.from({ length: 12 }, (_, at) => `2027-${String(at + 1).padStart(2, "0")}`);
  assert.equal(months.reduce((sum, month) => sum + contributionFor(year, month), 0), 100_000);
  assert.equal(["2027-01", "2027-02", "2027-03"].reduce((sum, month) => sum + contributionFor(monthlyGoal(1000, "quarter", "2027-Q1"), month), 0), 1000);
  assert.equal(contributionFor(year, "2026-12"), 0);
  assert.equal(contributionFor({ ...year, pauses: [{ from: "2027", until: null }] }, "2027-05"), 0);
});

test("one-time, monthly and yearly events fall in their years, in today's money", () => {
  const { years } = run({ cashCents: 100_000_000, years: 3, rates: { ...flat, inflation: 1000 }, events: [
    event({ cents: 100_000 }), event({ repeat: "month", cents: 10_000, from: 2028, to: 2028 }),
    event({ type: "income", repeat: "year", cents: 50_000, from: 2028 }),
  ] });
  assert.deepEqual(years.map((row) => row.real.spending), [100_000, 120_000, 0]);
  assert.deepEqual(years.map((row) => row.real.income), [0, 50_000, 50_000]);
  assert.equal(years[0].nominal.spending, 110_000);
});

test("a loan payment amortizes over its term", () => {
  assert.equal(loanPayment(30_000_000, 600, 360), 179_865);
  assert.equal(loanPayment(1000, 0, 3), 334);
  assert.equal(loanPayment(0, 600, 360), 0);
});

test("buying a home takes the down payment, adds the home and its loan, and ends the rent", () => {
  const home = { type: "home", name: "New home", year: 2027, valueCents: 40_000_000, downCents: 8_000_000, loanCents: 32_000_000,
    aprBps: 0, termYears: 10, replacesCents: 100_000 };
  const { years, milestones } = run({ cashCents: 9_000_000, incomeCents: 500_000, spendingCents: 200_000, years: 11, events: [home] });
  const first = years[0].nominal;
  assert.deepEqual([first.property, first.debt, first.debtPayments, first.spending], [40_000_000, 28_799_996, 3_200_004, 1_200_000]);
  // 90,000 - 80,000 down + 60,000 income - 12,000 spending - 32,000.04 loan
  assert.equal(first.cash, 2_599_996);
  assert.equal(years[9].nominal.debt, 0);
  assert.equal(years[10].nominal.debtPayments, 0);
  assert.equal(milestones.debtFree, "2036-12");
});

test("the first million is noted only when the forecast reaches it", () => {
  const given = { cashCents: 99_000_000, incomeCents: 500_000 };
  assert.equal(run(given).milestones.million.nominal, "2027-02");
  assert.equal(run({ cashCents: 100_000_000 }).milestones.million.nominal, null);
  assert.equal(run().milestones.million.nominal, null);
});

test("the longest horizon at the largest rates stays a safe number", () => {
  const { years } = run({ years: 50, investmentsCents: 10_000_000_000, rates: { ...flat, investments: 3000 } });
  assert.equal(years.length, 50);
  assert.ok(Number.isSafeInteger(years[49].nominal.net));
});

test("a worked year that can be checked on paper", () => {
  const { start, years } = run({
    years: 1, cashCents: 1_000_000, investmentsCents: 5_000_000, vehiclesCents: 2_000_000, incomeCents: 500_000, spendingCents: 300_000,
    debts: [{ name: "Loan", balanceCents: 100_000, aprBps: 1200, paymentCents: 30_000 }],
    rates: { ...flat, investments: 500, vehicles: -1500 },
  });
  const end = years[0].nominal;
  // 80,000 assets less 1,000 owed
  assert.equal(start.net, 7_900_000);
  // 10,000 + 60,000 - 36,000 - 1,022.48
  assert.equal(end.cash, 3_297_752);
  near(end.investments, 5_250_000);
  near(end.vehicles, 1_700_000);
  near(end.net, 10_247_752, 12);
});

test("a gap that lasts builds up as unfunded and lowers net worth every year", () => {
  const { years, milestones } = run({ cashCents: 100_000, investmentsCents: 50_000, propertyCents: 9_000_000, spendingCents: 100_000 });
  assert.deepEqual(years.map((row) => [row.nominal.shortfall, row.nominal.unfunded, row.nominal.net]),
    [[1_050_000, 1_050_000, 7_950_000], [1_200_000, 2_250_000, 6_750_000]]);
  assert.equal(years[1].nominal.property, 9_000_000);
  assert.deepEqual(milestones.peak, { nominal: 2_250_000, real: 2_250_000 });
  assert.equal(milestones.debtFree, null);
});

test("later surplus makes up unfunded money before goals, cash or investing", () => {
  const given = { years: 1, incomeCents: 100_000, events: [event({ cents: 500_000 })], contributions: [monthlyGoal(50_000)] };
  const { years, milestones } = run(given);
  // 4,000 short in January, made up by May, then 500 of each 1,000 goes to the goal.
  const end = years[0].nominal;
  assert.deepEqual([end.shortfall, end.unfunded, end.investments, end.cash, end.net], [400_000, 0, 350_000, 350_000, 700_000]);
  assert.equal(milestones.peak.nominal, 400_000);
  assert.equal(milestones.shortfall, "2027-01");
  const invested = run({ ...given, contributions: [], investShareBps: 10_000 }).years[0].nominal;
  assert.deepEqual([invested.investments, invested.cash], [700_000, 0]);
});

test("unfunded money is converted to today's money", () => {
  const { years, milestones } = run({ spendingCents: 100_000, rates: { ...flat, inflation: 1000 } });
  // 12 x 1,100 then 12 x 1,210, divided by 1.1 and 1.21.
  assert.deepEqual(years.map((row) => [row.nominal.unfunded, row.real.unfunded, row.real.net]),
    [[1_320_000, 1_200_000, -1_200_000], [2_772_000, 2_290_909, -2_290_909]]);
  assert.deepEqual(milestones.peak, { nominal: 2_772_000, real: 2_290_909 });
});
