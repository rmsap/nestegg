import assert from "node:assert/strict";
import { test } from "node:test";
import { monthHref, monthLabel, parseMonth, reportingMonth } from "./reporting.ts";

test("reporting months validate the calendar month and fall back to today's month", (t) => {
  const saved = process.env.NESTEGG_TODAY;
  process.env.NESTEGG_TODAY = "2027-03-09";
  t.after(() => {
    if (saved === undefined) delete process.env.NESTEGG_TODAY;
    else process.env.NESTEGG_TODAY = saved;
  });
  assert.equal(parseMonth("2024-02"), "2024-02");
  assert.equal(reportingMonth("2027-12"), "2027-12");
  assert.equal(monthLabel("2024-02"), "February 2024");
  for (const input of [undefined, ["2024-02"], "0999-01", "2024-2", "2024-00", "2024-13", "2024-02-01"]) {
    assert.equal(parseMonth(input), null);
    assert.equal(reportingMonth(input), "2027-03");
  }
});

test("month links keep the other filters and escape them", () => {
  assert.equal(monthHref("/budget", {}, "2026-10"), "/budget?month=2026-10");
  assert.equal(monthHref("/transactions", { q: "a & b", category: "" }, "2026-10"), "/transactions?q=a+%26+b&month=2026-10");
  assert.equal(monthHref("/transactions", { q: "" }), "/transactions");
});
