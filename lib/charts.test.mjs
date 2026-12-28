import assert from "node:assert/strict";
import { test } from "node:test";
import {
  areaPath, average, axisMoney, chartColor, foldSegments, labelIndexes, linePath, nearestTarget, niceScale, ringPath, scale, shares, spread,
} from "./charts.ts";

const covers = (result, values) => {
  assert.ok(result.ticks.length >= 2 && result.ticks.length <= 8, `${result.ticks.length} ticks`);
  assert.equal(result.ticks[0], result.min);
  assert.equal(result.ticks.at(-1), result.max);
  assert.ok(result.max > result.min);
  for (const tick of result.ticks) assert.ok(Number.isInteger(tick));
  for (const value of values) assert.ok(value >= result.min && value <= result.max, `${value} outside ${result.min}..${result.max}`);
};

test("nice scales cover awkward series", () => {
  for (const values of [
    [], [0], [500], [-500], [700, 700, 700], [0, 0], [-900, -100, -400], [-12345, 6789], [1, 2], [9e14, 9.5e14], [-9e14, 9e14],
  ]) {
    covers(niceScale(values), values);
    covers(niceScale(values, { zero: true }), [...values, 0]);
  }
  assert.deepEqual(niceScale([0, 1000]).ticks, [0, 250, 500, 750, 1000]);
  assert.deepEqual(niceScale([-300, 700], { zero: true }).ticks, [-500, -250, 0, 250, 500, 750]);
  assert.equal(niceScale([700, 900], { zero: true }).min, 0);
  assert.equal(niceScale([-900, -100], { zero: true }).max, 0);
});

test("nice scales accept very long series", () => {
  assert.equal(niceScale(Array.from({ length: 300_000 }, (_, index) => index), {}).min, 0);
});

test("scales and spreads handle empty domains and single items", () => {
  assert.equal(scale(5, 0, 10, 100, 0), 50);
  assert.equal(scale(5, 5, 5, 0, 100), 50);
  assert.deepEqual(spread(0), []);
  assert.deepEqual(spread(1), [50]);
  assert.deepEqual(spread(3), [0, 50, 100]);
});

test("paths are empty for no data and visible for one point", () => {
  assert.equal(linePath([]), "");
  assert.equal(linePath([{ x: 50, y: 10 }]), "M50 10L50 10");
  assert.equal(linePath([{ x: 0, y: 1 / 3 }, { x: 100, y: 2 }]), "M0 0.33L100 2");
  assert.equal(areaPath([{ x: 50, y: 10 }], 100), "");
  assert.equal(areaPath([{ x: 0, y: 10 }, { x: 100, y: 20 }], 100), "M0 10L100 20L100 100L0 100Z");
});

test("shares ignore what cannot be drawn", () => {
  assert.deepEqual(shares([]), []);
  assert.deepEqual(shares([0, -5]), [0, 0]);
  assert.deepEqual(shares([30, -5, 10]), [0.75, 0, 0.25]);
});

test("ring segments stay finite, including a full turn", () => {
  assert.doesNotMatch(ringPath(50, 48, 34, 0, 1), /NaN/);
  assert.equal(ringPath(50, 48, 34, 0, 1).match(/Z/g).length, 2);
  assert.equal(ringPath(50, 48, 34, 0, 0.25), "M50 2A48 48 0 0 1 98 50L84 50A34 34 0 0 0 50 16Z");
});

test("extra segments fold into one Other so colors are not reused", () => {
  const list = Array.from({ length: 10 }, (_, index) => ({ name: `Item ${index}`, value: 10 }));
  const folded = foldSegments(list);
  assert.equal(folded.length, 8);
  assert.deepEqual(folded.at(-1), { name: "Other", value: 30 });
  assert.equal(foldSegments(list.slice(0, 8)).length, 8);
  assert.equal(chartColor(0), "var(--color-chart-1)");
  assert.equal(chartColor(8), "var(--color-chart-1)");
});

test("averages, axis labels and label steps", () => {
  assert.equal(average([]), 0);
  assert.equal(average([1, 2]), 2);
  assert.equal(average([-1, -2]), -2);
  assert.equal(axisMoney(1_250_000), "$12.5K");
  assert.equal(axisMoney(-350_000), "-$3.5K");
  assert.equal(axisMoney(0), "$0");
  assert.deepEqual(labelIndexes(0), []);
  assert.deepEqual(labelIndexes(4), [0, 1, 2, 3]);
  assert.deepEqual(labelIndexes(30), [0, 5, 10, 15, 20, 25]);
});

test("the readout picks a span first, then the closest target", () => {
  assert.equal(nearestTarget([], 1, 1), -1);
  const bars = [{ x: 40, span: [0, 80] }, { x: 90, span: [80, 100] }];
  assert.equal(nearestTarget(bars, 75, 0), 0);
  assert.equal(nearestTarget(bars, 81, 0), 1);
  assert.equal(nearestTarget([{ x: 0 }, { x: 100 }], 60, 0), 1);
  assert.equal(nearestTarget([{ x: 50, y: 10 }, { x: 50, y: 90 }], 50, 70), 1);
});
