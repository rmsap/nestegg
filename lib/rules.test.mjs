import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyDraft, fromDraft, prefilledDraft, toDraft } from "./rule-draft.ts";
import { matcher, parseRule, ruleName, splitAmounts } from "./rules.ts";

const facts = (extra = {}) => ({ merchant: "Blue  Door Cafe", description: "POS BLUE DOOR 0042", amountCents: -1500, categoryId: 2, accountId: 1, ...extra });
const matches = (conditions, extra) => matcher(conditions)(facts(extra));

test("text conditions ignore case and spacing, need any positive value and no negative one", () => {
  const cases = [
    [[{ op: "is", value: "blue door cafe" }], true],
    [[{ op: "is", value: "blue door" }], false],
    [[{ op: "contains", value: "DOOR CAF" }], true],
    [[{ op: "contains", value: "cafe door" }], false],
    [[{ op: "contains", value: "d.or" }], false],
    [[{ op: "is_not", value: "blue door cafe" }], false],
    [[{ op: "not_contains", value: "green" }], true],
    [[{ op: "contains", value: "green" }, { op: "contains", value: "blue" }], true],
    [[{ op: "contains", value: "blue" }, { op: "not_contains", value: "cafe" }], false],
  ];
  for (const [merchant, expected] of cases) assert.equal(matches({ merchant }), expected, JSON.stringify(merchant));
  assert.equal(matches({ description: [{ op: "contains", value: "0042" }] }), true);
});

test("amounts compare by size in one direction, and every condition has to hold", () => {
  const amount = (op, cents, max, direction = "out") => matches({ amount: { direction, op, cents, max } });
  assert.deepEqual([amount("eq", 1500), amount("gt", 1500), amount("gt", 1499), amount("lt", 1501), amount("lt", 1500)],
    [true, false, true, true, false]);
  assert.deepEqual([amount("between", 1500, 1500), amount("between", 1000, 1499), amount("eq", 1500, undefined, "in")], [true, false, false]);
  assert.equal(matches({ amount: { direction: "out", op: "lt", cents: 100 } }, { amountCents: 0 }), false);
  assert.equal(matches({ category: { op: "is", ids: [2] }, account: { op: "is_not", ids: [1] } }), false);
  assert.equal(matches({ category: { op: "is", ids: [0] } }, { categoryId: null }), true);
  assert.equal(matches({ category: { op: "is_not", ids: [2] } }, { categoryId: null }), true);
  assert.equal(matcher({ category: { op: "is", ids: [1] } }, (id) => [id, 2])(facts()), true);
});

test("splits add up exactly and the last percentage part takes the rounding", () => {
  const percent = (...values) => ({ mode: "percent", parts: values.map((value) => ({ value, category: null })) });
  assert.deepEqual(splitAmounts(-1001, percent(5000, 5000)), [-501, -500]);
  assert.deepEqual(splitAmounts(1000, percent(3333, 3333, 3334)), [333, 333, 334]);
  assert.equal(splitAmounts(-1, percent(5000, 5000)), null);
  assert.equal(splitAmounts(0, percent(5000, 5000)), null);
  const fixed = { mode: "amount", parts: [{ value: 600, category: 1 }, { value: 400, category: null }] };
  assert.deepEqual(splitAmounts(-1000, fixed), [-600, -400]);
  assert.equal(splitAmounts(-999, fixed), null);
});

test("an invalid rule is refused with its reason", () => {
  const merchant = { merchant: [{ op: "is", value: "x" }] };
  const exact = { amount: { direction: "out", op: "eq", cents: 1000 } };
  const parts = (mode, ...values) => ({ split: { mode, parts: values.map((value) => ({ value, category: null })) } });
  const cases = [
    [{}, { hide: true }, /condition/],
    [merchant, {}, /action/],
    [{ merchant: [] }, { hide: true }, /merchant values/],
    [{ merchant: [{ op: "matches", value: "x" }] }, { hide: true }, /cannot be read/],
    [merchant, { delete: true }, /cannot be read/],
    [{ amount: { direction: "out", op: "between", cents: 5, max: 4 } }, { hide: true }, /second amount/],
    [exact, { hide: true, ...parts("percent", 5000, 5000) }, /hide and split/],
    [exact, parts("percent", 5000, 4999), /add up to 100/],
    [exact, parts("amount", 500, 400), /add up to the amount/],
    [merchant, parts("amount", 500, 500), /equals one value/],
    [exact, parts("percent", 10000), /2 to 20/],
  ];
  for (const [conditions, actions, reason] of cases) assert.match(parseRule(conditions, actions).error, reason, JSON.stringify(actions));
  assert.equal(parseRule(null, null).error, "This rule cannot be read.");
  assert.ok(parseRule(exact, parts("amount", 500, 500)).rule);
});

test("a rule survives a round trip through the editor and is named by its conditions", () => {
  const { rule } = parseRule(
    { merchant: [{ op: "contains", value: "door" }], amount: { direction: "out", op: "between", cents: 100, max: 2550 }, account: { op: "is", ids: [4] } },
    { merchant: "Cafe", tags: [1], memo: "note", review: "needs", split: { mode: "percent", parts: [{ value: 2550, category: 3 }, { value: 7450, category: null }] } });
  const built = fromDraft(toDraft(rule));
  assert.deepEqual(parseRule(built.conditions, built.actions).rule, rule);
  const names = { category: new Map(), account: new Map([[4, "Checking"]]), tag: new Map() };
  assert.equal(ruleName(rule, names), "Merchant contains door and money out between $1.00 and $25.50 and account is Checking");
  assert.ok(parseRule(...Object.values(fromDraft(emptyDraft()))).error);
  const offered = fromDraft(prefilledDraft({ when: "Corner Shop", category: "7" }));
  assert.deepEqual(parseRule(offered.conditions, offered.actions).rule,
    { conditions: { merchant: [{ op: "is", value: "Corner Shop" }] }, actions: { category: 7 } });
});
