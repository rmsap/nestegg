import assert from "node:assert/strict";
import { test } from "node:test";
import { dateRange, describeFilter, emptyFilter, parseFilter, serializeFilter, transactionsHref } from "./transaction-filters.ts";
import { parseAmount } from "./finance.ts";
import { evenParts } from "./splits.ts";

test("unknown and malformed parameters are left out", () => {
  assert.deepEqual(parseFilter({
    month: "2026-13", date: "forever", from: "2026-02-30", to: "nope", category: ["x", "-1", "0"], category_mode: "exclude",
    tag_mode: "all", min: "1.234", max: "-5", direction: "up", type: "toString", review: "", hidden: "yes", nonsense: "1",
  }), emptyFilter());
  assert.deepEqual(parseFilter(""), emptyFilter());
});

test("a filter survives a round trip through the address", () => {
  const search = "q=corner&from=2026-01-01&to=2026-03-31&category=3&category=4&category_mode=exclude&merchant=2&account=1&tag=5&tag=6&tag_mode=all"
    + "&min=1.50&max=200.00&uncategorized=1&direction=out&type=expense&review=needs&pending=no&hidden=only&split=no&manual=only";
  const filter = parseFilter(search);
  assert.deepEqual(filter.category, { ids: [3, 4], exclude: true });
  assert.equal(filter.min, 150);
  assert.equal(serializeFilter(filter).toString(), search);
  assert.equal(transactionsHref(emptyFilter()), "/transactions");
  assert.equal(transactionsHref(emptyFilter(), { select: "1", add: "" }), "/transactions?select=1");
});

test("a month wins over a preset, and a preset over a custom range", () => {
  const month = parseFilter("month=2026-02&date=last_30_days&from=2020-01-01");
  assert.deepEqual([month.preset, month.from], [null, null]);
  assert.deepEqual(dateRange(month, "2026-11-15"), { start: "2026-02-01", end: "2026-02-28" });
  const range = (query, today = "2026-01-15") => Object.values(dateRange(parseFilter(query), today));
  assert.deepEqual(range("date=last_month"), ["2025-12-01", "2025-12-31"]);
  assert.deepEqual(range("date=last_30_days"), ["2025-12-17", "2026-01-15"]);
  assert.deepEqual(range("date=last_year"), ["2025-01-01", "2025-12-31"]);
  assert.deepEqual(range("to=2026-01-02"), [null, "2026-01-02"]);
});

test("each narrowing has a chip that removes only itself", () => {
  const names = { category: new Map([[3, "Food"], [4, "Travel"]]), merchant: new Map(), account: new Map(), tag: new Map([[1, "Tax"]]) };
  const chips = describeFilter(parseFilter("q=x&category=3&category=4&category_mode=exclude&tag=1&min=5&hidden=all"), names);
  assert.deepEqual(chips.map((chip) => chip.label), ["Search: x", "Not Food", "Not Travel", "Tagged Tax", "At least $5.00", "Including hidden"]);
  assert.deepEqual(chips[1].without.category, { ids: [4], exclude: true });
  assert.equal(chips[1].without.q, "x");
});

test("typed amounts and even parts stay exact", () => {
  assert.deepEqual(["12", "$1,234.5", " 0.07 ", "1.005", "-3", "", "abc", "100000000.01"].map(parseAmount),
    [1200, 123450, 7, null, null, null, null, null]);
  assert.deepEqual(evenParts(100, 3), [34, 33, 33]);
  assert.deepEqual(evenParts(-101, 3), [-34, -34, -33]);
  assert.equal(evenParts(999_999, 20).reduce((a, b) => a + b), 999_999);
});
