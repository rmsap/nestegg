import assert from "node:assert/strict";
import { test } from "node:test";
import { initials, nameSlot } from "./marks.ts";

test("initials come from the first two words and never fail", () => {
  assert.equal(initials("Greenleaf Market"), "GM");
  assert.equal(initials("basil & brine"), "BB");
  assert.equal(initials("Payroll"), "PA");
  assert.equal(initials("Q"), "Q");
  assert.equal(initials("  "), "?");
  assert.equal(initials("Éclair Shop"), "ÉS");
});

test("a name keeps its color slot", () => {
  assert.equal(nameSlot("Greenleaf Market"), nameSlot(" greenleaf market "));
  for (const name of ["", "a", "Corner Pantry", "Éclair"]) assert.ok(nameSlot(name) >= 0 && nameSlot(name) < 8);
  assert.ok(new Set(["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot"].map(nameSlot)).size > 2);
});
