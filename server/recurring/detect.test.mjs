import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays } from "../../lib/dates.ts";
import { dayOf, dueDates, statusOf } from "../../lib/recurring.ts";
import { detect } from "./detect.ts";

const TODAY = "2026-11-15";
let next = 0;
const rows = (dates, amount, extra = {}) => dates.map((date, index) => ({
  id: ++next, merchant_id: 1, account_id: 1, account_class: "asset", date, amount_cents: typeof amount === "function" ? amount(index) : amount,
  category_id: 1, category_key: "subscriptions", type: "expense", ...extra,
}));
const monthly = (count, day, from = "2026-01") => Array.from({ length: count }, (_, i) => {
  const index = Number(from.slice(0, 4)) * 12 + Number(from.slice(5)) - 1 + i;
  return dayOf(`${Math.floor(index / 12)}-${String(index % 12 + 1).padStart(2, "0")}`, day);
});
const every = (days, count, last = "2026-11-10") => Array.from({ length: count }, (_, i) => addDays(last, -days * (count - 1 - i)));
const found = (list, today = TODAY) => detect(list, today).map((item) => [item.cadence, item.expected_cents, item.amount_varies]);

test("each cadence is recognised", () => {
  assert.deepEqual(found(rows(every(7, 6), -1200)), [["weekly", -1200, false]]);
  assert.deepEqual(found(rows(every(14, 6), 210000, { type: "income", category_key: "paychecks" })), [["biweekly", 210000, false]]);
  const [pay] = detect(rows([...monthly(5, 1, "2026-07"), ...monthly(5, 15, "2026-07")].sort().filter((date) => date <= TODAY), 180000, { type: "income" }), TODAY);
  assert.deepEqual([pay.cadence, Number(pay.anchor_date.slice(8)), pay.second_day], ["semimonthly", 1, 15]);
  assert.deepEqual(found(rows(monthly(8, 7, "2026-04"), -1599)), [["monthly", -1599, false]]);
  assert.deepEqual(found(rows(["2026-02-12", "2026-05-11", "2026-08-13", "2026-11-12"], -9000)), [["quarterly", -9000, false]]);
  assert.deepEqual(found(rows(["2025-05-03", "2025-11-01", "2026-05-04", "2026-11-02"], -30000)), [["semiannual", -30000, false]]);
  assert.deepEqual(found(rows(["2025-11-09", "2026-11-09"], -12900)), [["yearly", -12900, false]]);
});

test("pay on the 15th and the last day of each month keeps both days", () => {
  const dates = [7, 8, 9, 10].flatMap((month) => [`2026-${String(month).padStart(2, "0")}-15`, dayOf(`2026-${String(month).padStart(2, "0")}`, 31)]);
  const [item] = detect(rows(dates, 250000, { type: "income" }), TODAY);
  assert.deepEqual([item.cadence, item.second_day], ["semimonthly", 31]);
  assert.deepEqual(dueDates(item, "2027-02-01", "2027-02-28"), ["2027-02-15", "2027-02-28"]);
});

test("month ends and leap years clamp, then return to the day", () => {
  const [item] = detect(rows(["2025-12-31", "2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"], -5000), "2026-05-02");
  assert.equal(item.cadence, "monthly");
  assert.deepEqual(dueDates(item, "2026-05-01", "2026-07-31"), ["2026-05-31", "2026-06-30", "2026-07-31"]);
  assert.deepEqual(dueDates({ cadence: "monthly", anchor_date: "2027-12-30", second_day: null }, "2028-02-01", "2028-03-31"), ["2028-02-29", "2028-03-30"]);
  const leap = { cadence: "yearly", anchor_date: "2028-02-29", second_day: null };
  assert.deepEqual(dueDates(leap, "2029-01-01", "2032-12-31"), ["2029-02-28", "2030-02-28", "2031-02-28", "2032-02-29"]);
  assert.deepEqual(dueDates({ cadence: "biweekly", anchor_date: "2026-03-02", second_day: null }, "2026-02-01", "2026-03-20"),
    ["2026-02-02", "2026-02-16", "2026-03-02", "2026-03-16"]);
});

test("a bill whose amount moves is one varying item", () => {
  const amounts = [-6200, -9100, -12800, -11000, -7400, -6900, -10500, -13100];
  const [item, ...rest] = detect(rows(monthly(8, 18, "2026-03").filter((date) => date <= TODAY), (i) => amounts[i], { category_key: "gas_electric" }), "2026-10-20");
  assert.equal(rest.length, 0);
  assert.deepEqual([item.cadence, item.amount_varies], ["monthly", true]);
});

test("two subscriptions at one merchant stay apart", () => {
  const list = [...rows(monthly(6, 1, "2026-06"), -999), ...rows(monthly(6, 15, "2026-05"), -1999)];
  assert.deepEqual(found(list).sort((a, b) => b[1] - a[1]), [["monthly", -999, false], ["monthly", -1999, false]]);
});

test("a subscription is picked out from shopping at the same merchant", () => {
  const shopping = rows(["2026-04-03", "2026-04-27", "2026-06-11", "2026-06-13", "2026-09-30", "2026-10-02"], (i) => -[2310, 8840, 560, 4125, 17000, 3333][i],
    { category_key: "general_shopping" });
  assert.deepEqual(found([...shopping, ...rows(monthly(8, 8, "2026-04"), -1499)]), [["monthly", -1499, false]]);
});

test("a price rise stays one item at the new price", () => {
  const list = [...rows(monthly(6, 5, "2026-04"), -999), ...rows(["2026-10-05", "2026-11-05"], -1299)];
  assert.deepEqual(found(list), [["monthly", -1299, false]]);
  assert.deepEqual(found([...rows(monthly(7, 5, "2026-04"), -999), ...rows(["2026-11-05"], -1299)]), [["monthly", -1299, false]]);
});

test("one missed month is allowed, two are not", () => {
  assert.equal(detect(rows(["2026-05-04", "2026-06-04", "2026-08-04", "2026-09-04", "2026-10-04", "2026-11-04"], -800), TODAY).length, 1);
  assert.equal(detect(rows(["2026-02-04", "2026-04-04", "2026-06-04", "2026-07-04", "2026-11-04"], -800), TODAY).length, 0);
});

test("irregular groceries and daily coffee are never bills", () => {
  const groceries = { category_key: "groceries" };
  // Weekly trips with amounts that wander.
  assert.deepEqual(found(rows(every(7, 20), (i) => -(4000 + (i * 2711) % 9000), groceries)), []);
  // The same coffee, several times a week, then exactly weekly.
  const often = Array.from({ length: 40 }, (_, i) => addDays("2026-08-01", i * 2 + (i % 3 === 0 ? 1 : 0)));
  assert.deepEqual(found(rows(often, -475, { category_key: "coffee" })), []);
  assert.deepEqual(found(rows(every(7, 10), -475, { category_key: "coffee" })), []);
  // Once a month to the same shop, never the same total.
  assert.deepEqual(found(rows(monthly(6, 3, "2026-06"), (i) => -[6120, 6480, 5990, 6300, 6050, 6410][i], groceries)), []);
});

test("random shopping across many merchants suggests nothing", () => {
  let seed = 7;
  const random = (limit) => (seed = (seed * 48271) % 2147483647) % limit;
  const list = [];
  for (let day = 0; day < 700; day++) {
    for (let i = random(4); i > 0; i--) {
      const merchant = random(20);
      list.push(...rows([addDays(TODAY, -day)], -(500 + random(9500)), { merchant_id: merchant, category_key: merchant % 2 ? "entertainment" : null }));
    }
  }
  assert.deepEqual(found(list), []);
});

test("transfers count only as card and loan payments from the paying side", () => {
  const dates = monthly(6, 10, "2026-06");
  const transfer = (amount, key, extra) => rows(dates, amount, { type: "transfer", category_key: key, ...extra });
  assert.deepEqual(found(transfer(-40000, "transfer")), []);
  assert.deepEqual(found(transfer(40000, "credit_card_payment", { account_class: "liability" })), []);
  assert.equal(detect(transfer(-40000, "credit_card_payment"), TODAY)[0].type, "transfer");
});

test("a series that stopped, or lies beyond 800 days, is not offered", () => {
  assert.deepEqual(found(rows(monthly(5, 2, "2026-01"), -700)), []);
  assert.deepEqual(found(rows(["2023-11-09", "2024-11-09"], -700)), []);
});

test("statuses follow the due date, with five days of grace", () => {
  const status = (due_date, extra = {}) => statusOf({ state: "expected", due_date, expected_cents: -100, paid_cents: null, varies: false, ...extra }, TODAY);
  assert.deepEqual(["2026-11-16", "2026-11-15", "2026-11-10", "2026-11-09"].map((date) => status(date)), ["upcoming", "today", "due", "overdue"]);
  assert.equal(status("2026-11-01", { state: "paid", paid_cents: -101 }), "different");
  assert.equal(status("2026-11-01", { state: "paid", paid_cents: -101, varies: true }), "paid");
  assert.equal(status("2026-11-01", { state: "skipped" }), "skipped");
});
