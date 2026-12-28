import { money } from "./finance.ts";

export const textOps = { is: "is", contains: "contains", is_not: "is not", not_contains: "does not contain" } as const;
export const amountOps = { eq: "equals", gt: "more than", lt: "less than", between: "between" } as const;
export const setOps = { is: "is", is_not: "is not" } as const;
export const directions = { out: "Money out", in: "Money in" } as const;
export const reviewStates = { reviewed: "Reviewed", needs: "Needs review" } as const;
export const splitModes = { percent: "Percentage", amount: "Fixed amount" } as const;

export type TextMatch = { op: keyof typeof textOps; value: string };
export type SetMatch = { op: keyof typeof setOps; ids: number[] };
export type AmountMatch = { direction: keyof typeof directions; op: keyof typeof amountOps; cents: number; max?: number };
export type Conditions = {
  merchant?: TextMatch[];
  description?: TextMatch[];
  amount?: AmountMatch;
  /** An id of 0 stands for no category. */
  category?: SetMatch;
  account?: SetMatch;
};
/** `value` is cents, or hundredths of a percent. */
export type SplitPart = { value: number; category: number | null };
export type Split = { mode: keyof typeof splitModes; parts: SplitPart[] };
export type Actions = {
  merchant?: string;
  category?: number;
  tags?: number[];
  memo?: string;
  hide?: true;
  review?: keyof typeof reviewStates;
  split?: Split;
};
export type Rule = { conditions: Conditions; actions: Actions };

class Invalid extends Error {}

function check(good: unknown, message = "This rule cannot be read."): asserts good {
  if (!good) throw new Invalid(message);
}

function object(value: unknown, keys: string[]) {
  check(value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).every((key) => keys.includes(key)));
  return value as Record<string, unknown>;
}

function list(value: unknown, min: number, max: number, message: string) {
  check(Array.isArray(value) && value.length >= min && value.length <= max, message);
  return value as unknown[];
}

function option<T extends object>(value: unknown, options: T) {
  check(typeof value === "string" && Object.hasOwn(options, value));
  return value as keyof T & string;
}

function text(value: unknown, max: number, message: string) {
  check(typeof value === "string" && value.trim() && value.trim().length <= max, message);
  return value.trim();
}

function integer(value: unknown, min: number, max: number, message: string) {
  check(Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max, message);
  return value as number;
}

const limit = 10_000_000_000;
const id = (value: unknown, message: string, min = 1) => integer(value, min, Number.MAX_SAFE_INTEGER, message);

function textMatches(value: unknown, label: string): TextMatch[] {
  return list(value, 1, 20, `Enter 1 to 20 ${label} values.`).map((item) => {
    const entry = object(item, ["op", "value"]);
    return { op: option(entry.op, textOps), value: text(entry.value, 200, `Enter text for every ${label} value.`) };
  });
}

function setMatch(value: unknown, label: string, min: number): SetMatch {
  const entry = object(value, ["op", "ids"]);
  const message = `Choose ${label}.`;
  return { op: option(entry.op, setOps), ids: [...new Set(list(entry.ids, 1, 50, message).map((item) => id(item, message, min)))] };
}

function conditionsFrom(value: unknown): Conditions {
  const input = object(value, ["merchant", "description", "amount", "category", "account"]);
  const conditions: Conditions = {};
  if (input.merchant !== undefined) conditions.merchant = textMatches(input.merchant, "merchant");
  if (input.description !== undefined) conditions.description = textMatches(input.description, "description");
  if (input.amount !== undefined) {
    const entry = object(input.amount, ["direction", "op", "cents", "max"]);
    const op = option(entry.op, amountOps);
    const cents = integer(entry.cents, op === "lt" ? 1 : 0, limit, "Enter an amount.");
    conditions.amount = { direction: option(entry.direction, directions), op, cents };
    if (op === "between") conditions.amount.max = integer(entry.max, cents, limit, "Enter a second amount no smaller than the first.");
  }
  if (input.category !== undefined) conditions.category = setMatch(input.category, "a category", 0);
  if (input.account !== undefined) conditions.account = setMatch(input.account, "an account", 1);
  check(Object.keys(conditions).length, "Add at least one condition.");
  return conditions;
}

function splitFrom(value: unknown, amount: AmountMatch | undefined): Split {
  const input = object(value, ["mode", "parts"]);
  const mode = option(input.mode, splitModes);
  const parts = list(input.parts, 2, 20, "Use 2 to 20 parts.").map((item) => {
    const part = object(item, ["value", "category"]);
    return {
      value: integer(part.value, 1, limit, "Enter a value for every part."),
      category: part.category === null ? null : id(part.category, "Choose a category for every part."),
    };
  });
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  if (mode === "percent") check(total === 10_000, "Percentages must add up to 100.");
  else {
    check(amount?.op === "eq", "Splitting by amount needs an amount condition that equals one value.");
    check(total === amount.cents, "The parts must add up to the amount in the condition.");
  }
  return { mode, parts };
}

function actionsFrom(value: unknown, conditions: Conditions): Actions {
  const input = object(value, ["merchant", "category", "tags", "memo", "hide", "review", "split"]);
  const actions: Actions = {};
  if (input.merchant !== undefined) actions.merchant = text(input.merchant, 80, "Enter a merchant name of up to 80 characters.");
  if (input.category !== undefined) actions.category = id(input.category, "Choose a category to set.");
  if (input.tags !== undefined) actions.tags = [...new Set(list(input.tags, 1, 20, "Choose a tag to add.").map((item) => id(item, "Choose a tag to add.")))];
  if (input.memo !== undefined) actions.memo = text(input.memo, 500, "Enter a memo of up to 500 characters.");
  if (input.hide !== undefined) {
    check(input.hide === true);
    actions.hide = true;
  }
  if (input.review !== undefined) actions.review = option(input.review, reviewStates);
  if (input.split !== undefined) {
    check(!actions.hide, "A rule cannot both hide and split.");
    actions.split = splitFrom(input.split, conditions.amount);
  }
  check(Object.keys(actions).length, "Add at least one action.");
  return actions;
}

/** The one check a rule passes before it is stored and each time it is read. */
export function parseRule(conditions: unknown, actions: unknown): { rule: Rule; error?: never } | { rule?: never; error: string } {
  try {
    const when = conditionsFrom(conditions);
    return { rule: { conditions: when, actions: actionsFrom(actions, when) } };
  } catch (error) {
    if (error instanceof Invalid) return { error: error.message };
    throw error;
  }
}

export const normalizeText = (value: string) => value.toLowerCase().replace(/\s+/g, " ").trim();

export type Facts = { merchant: string; description: string; amountCents: number; categoryId: number | null; accountId: number };

/** A test for the conditions. `under` widens a category to everything beneath it. */
export function matcher(conditions: Conditions, under: (id: number) => number[] = (id) => [id]) {
  const words = (matches: TextMatch[]) => {
    const tests = matches.map(({ op, value }) => {
      const wanted = normalizeText(value);
      const exact = op === "is" || op === "is_not";
      return { negative: op === "is_not" || op === "not_contains", test: (text: string) => exact ? text === wanted : text.includes(wanted) };
    });
    const positive = tests.filter((entry) => !entry.negative), negative = tests.filter((entry) => entry.negative);
    return (value: string) => {
      const text = normalizeText(value);
      return (!positive.length || positive.some((entry) => entry.test(text))) && !negative.some((entry) => entry.test(text));
    };
  };
  const tests: ((facts: Facts) => boolean)[] = [];
  const { merchant, description, amount, category, account } = conditions;
  if (merchant) {
    const test = words(merchant);
    tests.push((facts) => test(facts.merchant));
  }
  if (description) {
    const test = words(description);
    tests.push((facts) => test(facts.description));
  }
  if (amount) {
    const { direction, op, cents, max = cents } = amount;
    tests.push(({ amountCents }) => {
      if (direction === "in" ? amountCents <= 0 : amountCents >= 0) return false;
      const size = Math.abs(amountCents);
      return op === "eq" ? size === cents : op === "gt" ? size > cents : op === "lt" ? size < cents : size >= cents && size <= max;
    });
  }
  if (category) {
    const ids = new Set(category.ids.flatMap((id) => id ? under(id) : [0]));
    tests.push((facts) => ids.has(facts.categoryId ?? 0) === (category.op === "is"));
  }
  if (account) {
    const ids = new Set(account.ids);
    tests.push((facts) => ids.has(facts.accountId) === (account.op === "is"));
  }
  return (facts: Facts) => tests.every((test) => test(facts));
}

/** Each part's signed cents, adding up to `total` exactly, or null when it cannot be split this way. */
export function splitAmounts(total: number, split: Split) {
  const size = Math.abs(total), sign = Math.sign(total);
  let parts: number[];
  if (split.mode === "amount") parts = split.parts.map((part) => part.value);
  else {
    // Whole-number half-up on the size, so large amounts lose nothing to floating point.
    parts = split.parts.slice(0, -1).map((part) => Number((BigInt(size) * BigInt(part.value) + 5000n) / 10000n));
    parts.push(size - parts.reduce((sum, cents) => sum + cents, 0));
  }
  const good = sign !== 0 && parts.every((cents) => cents > 0) && parts.reduce((sum, cents) => sum + cents, 0) === size;
  return good ? parts.map((cents) => sign * cents) : null;
}

export type Names = { category: Map<number, string>; account: Map<number, string>; tag: Map<number, string> };

export const percentText = (value: number) => `${value / 100}%`;

/** The rule as short phrases, one list for each condition and each action. */
export function describeRule({ conditions, actions }: Rule, names: Names) {
  const category = (id: number) => id ? names.category.get(id) ?? "Deleted category" : "Uncategorized";
  const when: string[][] = [];
  for (const field of ["merchant", "description"] as const) {
    const matches = conditions[field];
    if (matches) {
      const label = field === "merchant" ? "Merchant" : "Original description";
      for (const match of matches) when.push([label, textOps[match.op], match.value]);
    }
  }
  const { amount } = conditions;
  if (amount) {
    when.push([directions[amount.direction], amountOps[amount.op],
      amount.op === "between" ? `${money(amount.cents)} and ${money(amount.max ?? amount.cents)}` : money(amount.cents)]);
  }
  if (conditions.category) when.push(["Category", setOps[conditions.category.op], conditions.category.ids.map(category).join(" or ")]);
  if (conditions.account) {
    when.push(["Account", setOps[conditions.account.op], conditions.account.ids.map((id) => names.account.get(id) ?? "Deleted account").join(" or ")]);
  }
  const then: string[][] = [];
  if (actions.merchant !== undefined) then.push(["Rename to", actions.merchant]);
  if (actions.category !== undefined) then.push(["Set category", category(actions.category)]);
  if (actions.tags) then.push(["Add tags", actions.tags.map((id) => names.tag.get(id) ?? "Deleted tag").join(", ")]);
  if (actions.memo !== undefined) then.push(["Set memo", actions.memo]);
  if (actions.hide) then.push(["Hide"]);
  if (actions.review) then.push(["Mark", actions.review === "needs" ? "needs review" : "reviewed"]);
  if (actions.split) {
    const { mode, parts } = actions.split;
    then.push(["Split", ...parts.map((part) => `${mode === "percent" ? percentText(part.value) : money(part.value)} ${category(part.category ?? 0)}`)]);
  }
  return { when, then };
}

/** What history calls a rule. */
export function ruleName(rule: Rule, names: Names) {
  const text = describeRule(rule, names).when.map(([field, op, value]) => `${field.toLowerCase()} ${op} ${value}`).join(" and ");
  const name = text.charAt(0).toUpperCase() + text.slice(1);
  return name.length > 120 ? name.slice(0, 119) + "…" : name;
}
