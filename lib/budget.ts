import { addMonths, daysInMonth } from "./dates.ts";

export const budgetModes = { category: "Category", flex: "Flex" } as const;
export type BudgetMode = keyof typeof budgetModes;
export const buckets = { fixed: "Fixed", flexible: "Flexible", non_monthly: "Non-monthly" } as const;
export type Bucket = keyof typeof buckets;

export type BudgetCategory = {
  id: number; name: string; color: string; icon: string; type: "income" | "expense"; parent_id: number | null;
  system_key: string | null; disabled: number; exclude_from_budget: number; activity: number;
  budget_bucket: Bucket | null; rollover: number; rollover_start: string | null; rollover_opening_cents: number;
  target_cents: number | null; target_months: number | null;
};

export type MonthActuals = {
  /** Cents by category: spent for an expense category, received for an income one. */
  categories: Map<number, number>;
  uncategorized: { income: number; expense: number };
};

export type BudgetData = {
  mode: BudgetMode;
  categories: BudgetCategory[];
  limits: Map<string, Map<number, number>>;
  months: Map<string, { income: number; flex: number | null }>;
  actuals: Map<string, MonthActuals>;
};

export type BudgetNode = {
  category: BudgetCategory;
  bucket: Bucket;
  children: BudgetNode[];
  /** The limit stored for this category and month. */
  limit: number | null;
  setAside: number | null;
  /** The limit, else the set-aside, else the sum of the children's, else null. */
  planned: number | null;
  fromChildren: boolean;
  /** Planned here beyond what the children have; null unless both exist. */
  unallocated: number | null;
  actual: number;
  carry: number;
  rolls: boolean;
  remaining: number;
  /** Has a plan, activity or a carried amount, here or below. */
  active: boolean;
};

export type BudgetSection = { roots: BudgetNode[]; planned: number; actual: number; carry: number; remaining: number; uncategorized: number };

export type MonthView = {
  month: string;
  mode: BudgetMode;
  hasPlan: boolean;
  income: BudgetSection & { expected: boolean };
  expense: BudgetSection;
  /** Set in flex mode. */
  flex: null | {
    fixed: BudgetSection; nonMonthly: BudgetSection;
    flexible: BudgetSection & { amount: number | null; unallocated: number | null };
  };
  goals: number;
  leftToBudget: number;
};

const fixedGroups = new Set(["housing", "bills"]);
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

/** The category's own choice, else the nearest ancestor's, else what its top group suggests. */
export function bucketOf(category: BudgetCategory, byId: Map<number, BudgetCategory>): Bucket {
  let current = category;
  for (let step = 0; step < 100; step++) {
    if (current.budget_bucket) return current.budget_bucket;
    const parent = current.parent_id === null ? undefined : byId.get(current.parent_id);
    if (!parent) break;
    current = parent;
  }
  return fixedGroups.has(current.system_key ?? "") ? "fixed" : "flexible";
}

/** A target spread evenly over its months, rounded up to the cent. */
export function setAside(target: number | null, months: number | null) {
  return target && months ? Math.ceil(target / months) : null;
}

/** How far through the month today is, or undefined for any other month. */
export function monthPace(month: string, today: string) {
  return today.slice(0, 7) === month ? Number(today.slice(8, 10)) / daysInMonth(month) : undefined;
}

export function hasPlan(data: BudgetData, month: string) {
  return (data.limits.get(month)?.size ?? 0) > 0 || (data.months.get(month)?.flex ?? null) !== null;
}

/** Categories that take part in the budget: not excluded, nor under one that is. */
function budgeted(data: BudgetData) {
  const byId = new Map(data.categories.map((category) => [category.id, category]));
  return data.categories.filter((category) => {
    for (let current: BudgetCategory | undefined = category, step = 0; current && step < 100; step++) {
      if (current.exclude_from_budget) return false;
      current = current.parent_id === null ? undefined : byId.get(current.parent_id);
    }
    return true;
  });
}

function tree(data: BudgetData, month: string, list: BudgetCategory[], bucket: Bucket | null) {
  const byId = new Map(data.categories.map((category) => [category.id, category]));
  const bucketById = new Map(list.map((category) => [category.id, bucketOf(category, byId)]));
  const members = list.filter((category) => bucket === null || bucketById.get(category.id) === bucket);
  const ids = new Set(members.map((category) => category.id));
  const childrenOf = new Map<number | null, BudgetCategory[]>();
  for (const category of members) {
    const parent = category.parent_id !== null && ids.has(category.parent_id) ? category.parent_id : null;
    childrenOf.set(parent, [...childrenOf.get(parent) ?? [], category]);
  }
  const own = (category: BudgetCategory) => bucketById.get(category.id) === "non_monthly"
    ? setAside(category.target_cents, category.target_months) : null;
  const plannedIn = (category: BudgetCategory, at: string): number | null => {
    const value = data.limits.get(at)?.get(category.id) ?? own(category);
    if (value !== null) return value;
    const below = (childrenOf.get(category.id) ?? []).map((child) => plannedIn(child, at)).filter((limit) => limit !== null);
    return below.length ? sum(below) : null;
  };
  const actualIn = (category: BudgetCategory, at: string): number =>
    (data.actuals.get(at)?.categories.get(category.id) ?? 0) + sum((childrenOf.get(category.id) ?? []).map((child) => actualIn(child, at)));

  function node(category: BudgetCategory): BudgetNode | null {
    const children = (childrenOf.get(category.id) ?? []).map(node).filter((child) => child !== null);
    const limit = data.limits.get(month)?.get(category.id) ?? null;
    const aside = own(category);
    const below = children.map((child) => child.planned).filter((value) => value !== null);
    const childPlanned = below.length ? sum(below) : null;
    const planned = limit ?? aside ?? childPlanned;
    const actual = actualIn(category, month);
    const rolls = category.type === "expense" && category.rollover === 1 && category.rollover_start !== null;
    let carry = sum(children.map((child) => child.carry));
    if (rolls) {
      carry = 0;
      const start = category.rollover_start!;
      if (month >= start) {
        carry = category.rollover_opening_cents;
        for (let at = start, step = 0; at < month && step < 1200; at = addMonths(at, 1), step++) {
          carry += (plannedIn(category, at) ?? 0) - actualIn(category, at);
        }
      }
    }
    const active = limit !== null || aside !== null || actual !== 0 || rolls || carry !== 0 || children.some((child) => child.active);
    if (category.disabled && actual === 0 && limit === null && !children.length) return null;
    return {
      category, bucket: bucketById.get(category.id)!, children, limit, setAside: aside, planned,
      fromChildren: limit === null && aside === null && planned !== null,
      unallocated: (limit ?? aside) !== null && childPlanned !== null ? planned! - childPlanned : null,
      actual, carry, rolls, remaining: (planned ?? 0) + carry - actual, active,
    };
  }
  return (childrenOf.get(null) ?? []).map(node).filter((item) => item !== null);
}

function section(roots: BudgetNode[], uncategorized = 0): BudgetSection {
  const planned = sum(roots.map((node) => node.planned ?? 0));
  const carry = sum(roots.map((node) => node.carry));
  const actual = sum(roots.map((node) => node.actual)) + uncategorized;
  return { roots, planned, actual, carry, remaining: planned + carry - actual, uncategorized };
}

export function monthView(data: BudgetData, month: string, goals = 0): MonthView {
  const list = budgeted(data);
  const actuals = data.actuals.get(month);
  const loose = actuals?.uncategorized ?? { income: 0, expense: 0 };
  const incomeRoots = tree(data, month, list.filter((category) => category.type === "income"), null);
  const expenses = list.filter((category) => category.type === "expense");
  const stored = data.months.get(month);

  const income = section(incomeRoots, loose.income);
  // Until an income category has a limit, the month's expected income stands as the plan.
  const expected = !incomeRoots.some((node) => node.planned !== null);
  if (expected) {
    income.planned = stored?.income ?? 0;
    income.remaining = income.planned - income.actual;
  }

  let expense: BudgetSection, flex: MonthView["flex"] = null;
  if (data.mode === "flex") {
    const fixed = section(tree(data, month, expenses, "fixed"));
    const nonMonthly = section(tree(data, month, expenses, "non_monthly"));
    const flexible = section(tree(data, month, expenses, "flexible"), loose.expense);
    const amount = stored?.flex ?? null;
    const unallocated = amount === null ? null : amount - flexible.planned;
    if (amount !== null) {
      flexible.planned = amount;
      flexible.remaining = amount + flexible.carry - flexible.actual;
    }
    flex = { fixed, nonMonthly, flexible: { ...flexible, amount, unallocated } };
    const parts = [fixed, flexible, nonMonthly];
    expense = {
      roots: parts.flatMap((part) => part.roots), planned: sum(parts.map((part) => part.planned)),
      actual: sum(parts.map((part) => part.actual)), carry: sum(parts.map((part) => part.carry)),
      remaining: sum(parts.map((part) => part.remaining)), uncategorized: loose.expense,
    };
  } else expense = section(tree(data, month, expenses, null), loose.expense);

  return {
    month, mode: data.mode, hasPlan: hasPlan(data, month), income: { ...income, expected }, expense, flex, goals,
    leftToBudget: income.planned - expense.planned - goals,
  };
}

/** A node and everything under it, parents first. */
export function flatten(nodes: BudgetNode[], depth = 0): { node: BudgetNode; depth: number }[] {
  return nodes.flatMap((node) => [{ node, depth }, ...flatten(node.children, depth + 1)]);
}

export const averageMonths = 6;

/** The months an average is taken over: complete ones before the planned month that have any activity. */
export function historyMonths(data: BudgetData, month: string, today: string) {
  const end = month < today.slice(0, 7) ? month : today.slice(0, 7);
  return Array.from({ length: averageMonths }, (_, index) => addMonths(end, -index - 1)).filter((at) => data.actuals.has(at));
}

/**
 * Limits from average activity, rounded to the dollar. A category with its own activity and children
 * gets the average of the whole group, and never less than its children add up to.
 */
export function suggestLimits(data: BudgetData, month: string, today: string) {
  const months = historyMonths(data, month, today);
  const suggested = new Map<number, number>();
  if (!months.length) return suggested;
  const list = budgeted(data).filter((category) => !category.disabled);
  const direct = (id: number) => sum(months.map((at) => data.actuals.get(at)!.categories.get(id) ?? 0));
  const average = (total: number) => Math.sign(total) * Math.round(Math.abs(total) / months.length / 100) * 100;
  const visit = (category: BudgetCategory): { total: number; planned: number } => {
    const below = list.filter((child) => child.parent_id === category.id).map(visit);
    const mine = direct(category.id);
    const total = mine + sum(below.map((child) => child.total));
    let planned = sum(below.map((child) => child.planned));
    const amount = mine !== 0 ? average(total) : 0;
    if (amount > 0) {
      planned = Math.max(amount, planned);
      suggested.set(category.id, planned);
    }
    return { total, planned };
  };
  const ids = new Set(list.map((category) => category.id));
  list.filter((category) => category.parent_id === null || !ids.has(category.parent_id)).forEach(visit);
  return suggested;
}
