import assert from "node:assert/strict";
import { test } from "node:test";
import { cumulativeSpending } from "./spending.ts";

const row = (date, amount_cents, extra = {}) => ({ date, amount_cents, kind: "expense", pending: 0, ...extra });

test("spending accumulates posted expenses by day and nets refunds", () => {
  assert.deepEqual(cumulativeSpending([], 3), [0, 0, 0]);
  assert.deepEqual(cumulativeSpending([], 0), []);
  assert.deepEqual(cumulativeSpending([
    row("2026-11-03", -500), row("2026-11-01", -1000), row("2026-11-03", 200),
    row("2026-11-02", -900, { pending: 1 }), row("2026-11-02", 5000, { kind: "income" }),
    row("2026-11-02", -5000, { kind: "transfer" }), row("2026-11-04", -700),
  ], 3), [1000, 1000, 1300]);
});
