import assert from "node:assert/strict";
import { test } from "node:test";
import { money, parseLimit, percentChange, progress, signedMoney } from "./finance.ts";

test("currency formatting and budget inputs preserve integer cents", () => {
  assert.equal(money(-123456), "-$1,234.56");
  assert.equal(money(0), "$0.00");
  for (const [input, cents] of [["0", 0], ["0.01", 1], ["20.5", 2050], ["1000000", 100000000]]) {
    assert.equal(parseLimit(input), cents);
  }
  for (const input of [null, new File([], "limit"), "", "-1", "0.001", "1e4", " 1", "1000000.01"]) {
    assert.equal(parseLimit(input), null);
  }
});

test("signed money marks only money in", () => {
  assert.equal(signedMoney(1234), "+$12.34");
  assert.equal(signedMoney(-1234), "$12.34");
  assert.equal(signedMoney(0), "$0.00");
});

test("percent change rounds half away from zero and needs a baseline", () => {
  assert.equal(percentChange(50, 200), 25);
  assert.equal(percentChange(-50, 200), -25);
  assert.equal(percentChange(1, 800), 0.1);
  assert.equal(percentChange(-1, 800), -0.1);
  assert.equal(percentChange(100, -400), 25);
  assert.equal(percentChange(100, 0), null);
});

test("progress clamps the bar and reports going over", () => {
  assert.deepEqual(progress(50, 100), { fraction: 0.5, over: false });
  assert.deepEqual(progress(100, 100), { fraction: 1, over: false });
  assert.deepEqual(progress(101, 100), { fraction: 1, over: true });
  assert.deepEqual(progress(-20, 100), { fraction: 0, over: false });
  assert.deepEqual(progress(0, 0), { fraction: 0, over: false });
  assert.deepEqual(progress(1, 0), { fraction: 1, over: true });
});
