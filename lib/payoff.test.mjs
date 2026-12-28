import assert from "node:assert/strict";
import { test } from "node:test";
import { maxMonths, monthlyInterest, payoff } from "./payoff.ts";

const debt = (id, balance, aprBps, payment) => ({ id, name: "Debt " + id, balance, aprBps, payment });

test("amortization matches the arithmetic worked by hand", () => {
  // $1,000 at 12% paying $500: interest 10.00 leaves 510.00; 5.10 leaves 15.10; 0.15 and a last payment of 15.25.
  const result = payoff([debt(1, 100000, 1200, 50000)], "planned");
  assert.equal(result.months, 3);
  assert.equal(result.interest, 1000 + 510 + 15);
  assert.deepEqual(result.balances, [100000, 51000, 1510, 0]);
});

test("interest rounds to the cent, halves up, once a month", () => {
  assert.equal(monthlyInterest(100, 6000), 5);
  assert.equal(monthlyInterest(10, 6000), 1);
  assert.equal(monthlyInterest(9, 6000), 0);
  assert.equal(monthlyInterest(29800000, 575), 142792);
});

test("zero percent ends with a part payment", () => {
  const result = payoff([debt(1, 1000, 0, 300)], "planned");
  assert.deepEqual([result.months, result.interest, result.balances], [4, 0, [1000, 700, 400, 100, 0]]);
});

test("a payment below the interest is stated, not looped", () => {
  const result = payoff([debt(1, 100000, 2400, 2000)], "planned");
  assert.deepEqual(result.debts, [{ id: 1, months: null, interest: 0, shortOfInterest: true }]);
  assert.equal(result.months, null);
  assert.equal(result.balances.length, 1);
  assert.ok(payoff([debt(1, 100000, 2400, 2000)], "avalanche").balances.length <= maxMonths + 1);
  assert.equal(payoff([debt(1, 100000, 0, 1)], "planned").months, null);
});

test("freed payments roll over, highest rate or smallest balance first", () => {
  const debts = [debt(1, 30000, 0, 10000), debt(2, 60000, 1200, 10000)];
  assert.deepEqual(payoff(debts, "planned").debts.map((item) => item.months), [3, 7]);
  const snowball = payoff(debts, "snowball", { extra: 10000 });
  assert.deepEqual(snowball.debts.map((item) => item.months), [2, 4]);
  const avalanche = payoff(debts, "avalanche", { extra: 10000 });
  assert.deepEqual(avalanche.debts.map((item) => item.months), [3, 4]);
  assert.ok(avalanche.interest < snowball.interest);
  assert.ok(avalanche.interest < payoff(debts, "planned").interest);
  // A one-time amount goes in with the first month.
  assert.equal(payoff(debts, "avalanche", { once: 90000 }).months, 1);
});
