import { earliestDate, latestDate } from "./dates.ts";
import { categoryHierarchy } from "./categories.ts";
import { periodOf, periodRange, periodsBetween, units, type Unit } from "./periods.ts";
import { dateRange, maxIds, parseFilter, serializeFilter, transactionsHref, type Params, type TransactionFilter } from "./transaction-filters.ts";

export type Side = "income" | "expense";

/** Counted, non-transfer ledger money, summed by everything a report can group on. */
export type Row = {
  date: string; type: Side; category_id: number | null; merchant_id: number | null; merchant: string;
  account_id: number; account: string;
  /** Signed: positive raises net worth. */
  cents: number;
};
export type TagRow = { type: Side; tag_id: number | null; name: string | null; cents: number };

export type CategoryInfo = { id: number; name: string; parent_id: number | null; color: string; icon: string };

export const dimensions = { category: "Category", group: "Group", merchant: "Merchant", account: "Account", tag: "Tag" } as const;
export type Dimension = keyof typeof dimensions;

export type Totals = { income: number; expense: number; net: number };

export type Item = {
  key: string; name: string;
  /** In the side's own sense: money received for income, spent for expenses. Below zero is a credit. */
  value: number;
  /** Category, merchant, account or tag ids. */
  ids: number[];
  /** Includes rows with no category, merchant id or tag. */
  none: boolean;
  color?: string; icon?: string;
};

const sense = (side: Side, cents: number) => (side === "income" ? cents : -cents) + 0;

export function totals(rows: Row[]): Totals {
  let income = 0, expense = 0;
  for (const row of rows) {
    if (row.type === "income") income += row.cents;
    else expense -= row.cents;
  }
  return { income, expense, net: income - expense };
}

/** Net as a percent of income to one decimal, or null when there is no income. */
export function savingsRate({ income, net }: Totals) {
  if (income <= 0) return null;
  const tenths = Math.round(Math.abs(net) * 1000 / income);
  return (net < 0 ? -tenths : tenths) / 10 + 0;
}

export const rateText = (rate: number | null) => rate === null ? "—" : `${rate.toFixed(1)}%`;

const byValue = (a: Item, b: Item) => b.value - a.value || a.name.localeCompare(b.name) || a.key.localeCompare(b.key);

export function breakdown(rows: Row[], side: Side, by: Exclude<Dimension, "tag">, categories: CategoryInfo[]): Item[] {
  const info = new Map(categories.map((category) => [category.id, category]));
  const tops = new Map(categoryHierarchy(categories).map(({ category, ancestors }) => [category.id, ancestors[0] ?? category.id]));
  const items = new Map<string, Item>();
  for (const row of rows) {
    if (row.type !== side) continue;
    let key: string, name: string, id: number | null, color: string | undefined, icon: string | undefined;
    if (by === "merchant") {
      [key, name, id] = [String(row.merchant_id ?? 0), row.merchant_id === null ? "No merchant" : row.merchant, row.merchant_id ?? 0];
    } else if (by === "account") {
      [key, name, id] = [String(row.account_id), row.account, row.account_id];
    } else {
      id = row.category_id;
      const shown = info.get((by === "group" && id !== null ? tops.get(id) : id) ?? 0);
      key = String(shown?.id ?? 0);
      name = shown?.name ?? "Uncategorized";
      color = shown?.color;
      icon = shown?.icon ?? "tag";
    }
    let item = items.get(key);
    if (!item) items.set(key, item = { key, name, value: 0, ids: [], none: false, color, icon });
    item.value += sense(side, row.cents);
    if (id === null) item.none = true;
    else if (!item.ids.includes(id)) item.ids.push(id);
  }
  return [...items.values()].sort(byValue);
}

export function tagBreakdown(rows: TagRow[], side: Side): Item[] {
  return rows.filter((row) => row.type === side).map((row) => ({
    key: String(row.tag_id ?? 0), name: row.name ?? "No tags", value: sense(side, row.cents),
    ids: row.tag_id === null ? [] : [row.tag_id], none: row.tag_id === null,
  })).sort(byValue);
}

/** Percent of the positive total, in tenths that add to exactly 100. Credits and zeros get null. */
export function percentages(values: number[]): (number | null)[] {
  const total = values.reduce((sum, value) => sum + Math.max(value, 0), 0);
  if (total <= 0) return values.map(() => null);
  const exact = values.map((value) => Math.max(value, 0) * 1000 / total);
  const tenths = exact.map(Math.floor);
  const short = 1000 - tenths.reduce((sum, value) => sum + value, 0);
  exact.map((value, index) => ({ index, rest: value - tenths[index] }))
    .sort((a, b) => b.rest - a.rest || a.index - b.index).slice(0, short).forEach(({ index }) => tenths[index]++);
  return values.map((value, index) => value > 0 ? tenths[index] / 10 : null);
}

/**
 * The Transactions filter that matches exactly one item's rows, or null when it cannot be said.
 * The report's rows already satisfy its own filter, so narrowing by an item's ids loses nothing.
 */
export function itemFilter(filter: TransactionFilter, side: Side, by: Dimension, item: Pick<Item, "ids" | "none">): TransactionFilter | null {
  const next: TransactionFilter = { ...filter, type: side };
  if (item.ids.length > maxIds) return null;
  if (by === "category" || by === "group") {
    next.category = { ids: item.ids, exclude: false, ...(item.ids.length ? { exact: true } : {}) };
    next.uncategorized = item.none;
  } else if (by === "merchant") {
    next.merchant = { ids: item.none && !item.ids.includes(0) ? [...item.ids, 0] : item.ids, exclude: false };
  } else if (by === "account") {
    next.account = { ids: item.ids, exclude: false };
  } else if (item.none) {
    next.untagged = true;
  } else if (item.ids.length === 1) {
    next.hasTag = item.ids[0];
  } else return null;
  return next;
}

export function itemHref(filter: TransactionFilter, side: Side, by: Dimension, item: Pick<Item, "ids" | "none">) {
  const next = itemFilter(filter, side, by, item);
  return next ? transactionsHref(next) : undefined;
}

/** The same filter over other dates. */
export const dated = (filter: TransactionFilter, from: string | null, to: string | null): TransactionFilter =>
  ({ ...filter, month: null, preset: null, from, to });

export type Bucket = Totals & { key: string; from: string; to: string; rows: number };

/** One entry per period in the filter's dates, stopping at today unless rows run later; open ends run to the first and last row. */
export function trend(rows: Row[], filter: TransactionFilter, today: string, unit: Unit): Bucket[] {
  const dates = rows.map((row) => row.date).sort();
  const range = dateRange(filter, today);
  // A row already stored from outside the range people may enter must not push recent ones off the end.
  const within = (date: string | undefined) => date === undefined ? date : [earliestDate, date, latestDate()].sort()[1];
  const start = within(range.start ?? dates[0]);
  let end = within(range.end ?? dates.at(-1));
  const reached = [today, dates.at(-1) ?? today].sort()[1];
  if (start && start <= reached && end && end > reached) end = reached;
  if (!start || !end || start > end) return [];
  const grouped = new Map<string, Row[]>();
  for (const row of rows) {
    const key = periodOf(row.date, unit);
    const list = grouped.get(key);
    if (list) list.push(row);
    else grouped.set(key, [row]);
  }
  return periodsBetween(start, end, unit).map((key) => {
    const { start: first, end: last } = periodRange(key, unit);
    const list = grouped.get(key) ?? [];
    return { key, from: first < start ? start : first, to: last > end ? end : last, rows: list.length, ...totals(list) };
  });
}

/** Weeks for short spans, then months, growing so that a chart stays readable. */
export function autoUnit(rows: Row[], filter: TransactionFilter, today: string): Unit {
  const dates = rows.map((row) => row.date).sort();
  const range = dateRange(filter, today);
  const start = range.start ?? dates[0] ?? today, end = range.end ?? dates.at(-1) ?? today;
  const days = (Date.parse(end) - Date.parse(start)) / 86_400_000 + 1;
  return days <= 62 ? "week" : days <= 1100 ? "month" : days <= 3300 ? "quarter" : "year";
}

export const tabs = { cashflow: "Cash flow", spending: "Spending", income: "Income" } as const;
export type Tab = keyof typeof tabs;
export const charts = { sankey: "Flow", trend: "Trend", bars: "Bars", donut: "Donut" } as const;
export type Chart = keyof typeof charts;

export const tabCharts: Record<Tab, Chart[]> = { cashflow: ["sankey", "trend"], spending: ["bars", "donut", "trend"], income: ["bars", "donut", "trend"] };

export function chartDimensions(chart: Chart): Dimension[] {
  if (chart === "sankey") return ["category", "group"];
  if (chart === "trend") return [];
  // Tags overlap, so they are not shares of one whole.
  if (chart === "donut") return ["category", "group", "merchant", "account"];
  return ["category", "group", "merchant", "account", "tag"];
}

export type ReportState = { tab: Tab; chart: Chart; by: Dimension; unit: Unit | null; filter: TransactionFilter };

/** The one reader of report parameters, for the address bar and for saved reports alike. */
export function parseReport(params: Params): ReportState {
  const search = typeof params === "string" || params instanceof URLSearchParams ? new URLSearchParams(params)
    : new URLSearchParams(Object.entries(params).flatMap(([name, value]) => [value ?? []].flat().map((item) => [name, item])));
  const pick = <T extends string>(name: string, allowed: readonly T[]) => allowed.find((item) => item === search.get(name));
  const tab = pick("tab", Object.keys(tabs) as Tab[]) ?? "cashflow";
  const chart = pick("chart", tabCharts[tab]) ?? tabCharts[tab][0];
  const by = pick("by", chartDimensions(chart)) ?? "category";
  const filter = parseFilter(search);
  // A bare visit opens on this year; any view the page links to names its tab and keeps its own dates.
  if (!search.has("tab") && !filter.month && !filter.preset && !filter.from && !filter.to) filter.preset = "this_year";
  return { tab, chart, by, unit: pick("interval", units) ?? null, filter };
}

export function serializeReport({ tab, chart, by, unit, filter }: ReportState) {
  const search = new URLSearchParams({ tab, chart });
  if (chartDimensions(chart).length) search.set("by", by);
  if (unit && chart === "trend") search.set("interval", unit);
  for (const [name, value] of serializeFilter(filter)) search.append(name, value);
  return search;
}

/** A link to a view; a tab or chart that cannot take the current choice falls back to its own default. */
export function reportHref(state: ReportState, change: Partial<ReportState> = {}, extra: Record<string, string> = {}) {
  const next = { ...state, ...change };
  if (!tabCharts[next.tab].includes(next.chart)) next.chart = tabCharts[next.tab][0];
  if (chartDimensions(next.chart).length && !chartDimensions(next.chart).includes(next.by)) next.by = "category";
  const search = serializeReport(next);
  for (const [name, value] of Object.entries(extra)) if (value) search.set(name, value);
  return `/reports?${search}`;
}
