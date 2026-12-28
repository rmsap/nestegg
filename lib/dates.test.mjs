import assert from "node:assert/strict";
import { test } from "node:test";
import { addMonths, ago, dateTime, daysInMonth, intervalWords, monthRange, monthsBetween, today } from "./dates.ts";

test("connection timestamps use local time and preserve invalid input", () => {
  assert.equal(dateTime("2026-11-08T13:30:00"), "Nov 8, 2026, 1:30 PM");
  assert.equal(dateTime("unknown"), "unknown");
});

test("ago and intervalWords read in plain words", () => {
  const now = new Date("2026-11-10T12:00:00.000Z");
  const before = (ms) => new Date(now.getTime() - ms).toISOString();
  assert.deepEqual([0, 59_000, 60_000, 12 * 60_000, 59 * 60_000, 3_600_000, 3 * 3_600_000, 86_400_000, 2 * 86_400_000]
    .map((ms) => ago(before(ms), now)), ["just now", "just now", "1 min ago", "12 min ago", "59 min ago", "1 hr ago", "3 hr ago", "1 day ago", "2 days ago"]);
  assert.equal(ago(before(-5000), now), "just now");
  assert.equal(ago("2026-10-01T12:00:00.000Z", now), "Oct 1, 2026");
  assert.equal(ago("garbage", now), "garbage");
  assert.deepEqual([1, 30, 60, 360, 90, 1440, 10080].map(intervalWords),
    ["1 minute", "30 minutes", "1 hour", "6 hours", "90 minutes", "1 day", "7 days"]);
});

test("today is the local date unless NESTEGG_TODAY pins it", (t) => {
  const saved = process.env.NESTEGG_TODAY;
  t.after(() => {
    if (saved === undefined) delete process.env.NESTEGG_TODAY;
    else process.env.NESTEGG_TODAY = saved;
  });
  delete process.env.NESTEGG_TODAY;
  assert.equal(today(new Date(2026, 0, 5, 23, 59)), "2026-01-05");
  assert.equal(today(new Date(2026, 11, 31, 0, 0)), "2026-12-31");
  process.env.NESTEGG_TODAY = "2026-11-15";
  assert.equal(today(new Date(2030, 0, 1)), "2026-11-15");
  process.env.NESTEGG_TODAY = "soon";
  assert.equal(today(new Date(2026, 2, 1)), "2026-03-01");
});

test("month helpers cross years and clamp to month ends", () => {
  assert.equal(addMonths("2026-11", 1), "2026-12");
  assert.equal(addMonths("2026-12", 1), "2027-01");
  assert.equal(addMonths("2026-01", -1), "2025-12");
  assert.equal(addMonths("2026-05", -29), "2023-12");
  assert.deepEqual([daysInMonth("2026-02"), daysInMonth("2028-02"), daysInMonth("2100-02"), daysInMonth("2026-04")], [28, 29, 28, 30]);
  assert.deepEqual(monthRange("2028-02"), { start: "2028-02-01", end: "2028-02-29" });
  assert.equal(monthsBetween("2025-11", "2026-02"), 3);
  assert.equal(monthsBetween("2026-02", "2025-11"), -3);
  assert.equal(monthsBetween("2026-02", "2026-02"), 0);
});
