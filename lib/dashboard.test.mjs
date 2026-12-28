import assert from "node:assert/strict";
import { test } from "node:test";
import { commands, goKeys, goTarget, matchingCommands } from "./commands.ts";
import { attempt, column, completeLayout, defaultLayout, placeWidget, shiftWidget, widgetNames } from "./dashboard.ts";
import { footerPages, mainPages } from "./navigation.ts";

const keys = (list, side) => column(list, side).map((item) => item.key);

test("the default layout places every widget once", () => {
  assert.deepEqual(defaultLayout().map((item) => item.key).sort(), Object.keys(widgetNames).sort());
  assert.equal(defaultLayout().find((item) => item.key === "attention").side, "right");
});

test("a stored layout drops unknown and repeated widgets and keeps the missing ones", () => {
  const list = completeLayout([{ key: "debt", side: "left", hidden: 1 }, { key: "weather", side: "left" }, { key: "debt", side: "right" },
    null, { key: "__proto__" }, { key: "goals", side: "sideways" }]);
  assert.equal(list.length, Object.keys(widgetNames).length);
  assert.deepEqual(list.slice(0, 2), [{ key: "debt", side: "left", hidden: true }, { key: "goals", side: "left", hidden: false }]);
  assert.deepEqual(completeLayout("nonsense"), defaultLayout());
});

test("widgets move within and across columns", () => {
  const start = defaultLayout();
  assert.deepEqual(keys(shiftWidget(start, "transactions", -1), "left").slice(0, 2), ["transactions", "spending"]);
  assert.deepEqual(shiftWidget(start, "spending", -1), start);
  assert.deepEqual(shiftWidget(start, "debt", 1), start);
  const across = placeWidget(start, "debt", "left", "spending");
  assert.deepEqual(keys(across, "left").slice(0, 2), ["debt", "spending"]);
  assert.ok(!keys(across, "right").includes("debt"));
  assert.equal(keys(placeWidget(start, "spending", "right"), "right").at(-1), "spending");
  assert.deepEqual(placeWidget(start, "budget", "right", "budget"), start);
});

test("a figure that cannot be read is reported as missing and does not throw", (t) => {
  t.mock.method(console, "error", () => {});
  assert.equal(attempt("Debt", () => { throw new Error("broken"); }), null);
  assert.deepEqual(attempt("Debt", () => 0), { value: 0 });
});

test("every page has its own letter and every command is findable by its words", () => {
  const letters = Object.values(goKeys);
  assert.equal(new Set(letters).size, letters.length);
  for (const { href } of [...mainPages, ...footerPages]) assert.equal(goTarget(goKeys[href]), href);
  assert.equal(goTarget("T"), "/transactions");
  assert.equal(goTarget("Shift"), null);
  assert.deepEqual(matchingCommands("  goal add ").map((item) => item.label), ["Add goal", "Add recurring goal"]);
  assert.ok(matchingCommands("").some((item) => item.label === "Sync all"));
  assert.ok(commands.filter((item) => !item.href).every((item) => item.label === "Sync all"));
});
