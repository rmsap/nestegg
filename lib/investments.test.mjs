import assert from "node:assert/strict";
import { test } from "node:test";
import { addDecimals, formatDecimal, parseDecimal, valueCents } from "./investments.ts";

test("decimals are held exactly and anything else is refused", () => {
  for (const [input, output] of [["0", "0"], ["12", "12"], ["12.3400", "12.34"], ["-0.5", "-0.5"], ["0.0000000001", "0.0000000001"]]) {
    assert.equal(formatDecimal(parseDecimal(input)), output);
  }
  for (const bad of ["", "1e5", "1,000", "abc", ".5", "1.00000000001", "1234567890123456", 5, null]) assert.equal(parseDecimal(bad), null, String(bad));
  assert.equal(addDecimals("0.1", "0.2"), "0.3");
});

test("quantity times price rounds once, half away from zero", () => {
  assert.equal(valueCents("3", "0.335"), 101);
  assert.equal(valueCents("-3", "0.335"), -101);
  assert.equal(valueCents("1", "0.0049999999"), 0);
  assert.equal(valueCents("0.00012345", "64000.1"), 790);
  assert.equal(valueCents("412.5", "112.40"), 4636500);
  assert.equal(valueCents("999999999999999", "999999999"), null);
  assert.equal(valueCents("x", "1"), null);
});
