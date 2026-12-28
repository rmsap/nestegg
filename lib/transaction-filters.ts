import { addDays, addMonths, inDateRange, monthRange } from "./dates.ts";
import { money, parseAmount } from "./finance.ts";
import { monthLabel, parseMonth } from "./reporting.ts";

export const datePresets = {
  this_month: "This month", last_month: "Last month", this_quarter: "This quarter", last_12_months: "Last 12 months", last_30_days: "Last 30 days", last_90_days: "Last 90 days",
  this_year: "This year", last_year: "Last year",
} as const;
export type DatePreset = keyof typeof datePresets;

export const idDimensions = ["category", "merchant", "account"] as const;
export type IdDimension = typeof idDimensions[number];

/** Single-choice filters: parameter value to label. */
export const choiceFilters = {
  direction: { in: "Money in", out: "Money out" },
  type: { expense: "Expenses", income: "Income", transfer: "Transfers" },
  review: { needs: "Needs review", done: "Reviewed" },
  pending: { only: "Pending", no: "Posted" },
  hidden: { only: "Hidden only", all: "Including hidden" },
  split: { only: "Split parts", no: "Not split" },
  manual: { only: "Added by hand", no: "From a sync or import" },
} as const;
export type ChoiceName = keyof typeof choiceFilters;
export type Choices = { [K in ChoiceName]: keyof typeof choiceFilters[K] | null };

export type TransactionFilter = Choices & {
  q: string;
  month: string | null;
  preset: DatePreset | null;
  from: string | null;
  to: string | null;
  /** `exact` leaves out the categories under the ones listed. */
  category: { ids: number[]; exclude: boolean; exact?: boolean };
  merchant: { ids: number[]; exclude: boolean };
  account: { ids: number[]; exclude: boolean };
  tag: { ids: number[]; mode: "any" | "all" | "none" };
  /** Cents, compared with the amount whatever its sign. */
  min: number | null;
  max: number | null;
  uncategorized: boolean;
  /** A tag required on top of the tag filter. */
  hasTag: number | null;
  untagged: boolean;
};

export type Params = Record<string, string | string[] | undefined> | URLSearchParams | string;

export const maxIds = 500;

export function emptyFilter(): TransactionFilter {
  return {
    q: "", month: null, preset: null, from: null, to: null,
    category: { ids: [], exclude: false }, merchant: { ids: [], exclude: false }, account: { ids: [], exclude: false },
    tag: { ids: [], mode: "any" }, min: null, max: null, uncategorized: false, hasTag: null, untagged: false,
    direction: null, type: null, review: null, pending: null, hidden: null, split: null, manual: null,
  };
}

export function isDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^[12]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value && inDateRange(value);
}

function reader(params: Params) {
  if (typeof params === "string" || params instanceof URLSearchParams) {
    const search = new URLSearchParams(params);
    return (name: string) => search.getAll(name);
  }
  return (name: string) => [params[name] ?? []].flat();
}

/** Anything unknown or malformed is left out. */
export function parseFilter(params: Params): TransactionFilter {
  const all = reader(params);
  const one = (name: string) => all(name)[0] ?? "";
  // Merchant 0 stands for rows that have none.
  const ids = (name: string) => [...new Set(all(name)
    .filter((value) => /^[1-9]\d{0,14}$/.test(value) || (name === "merchant" && value === "0")).map(Number))].slice(0, maxIds);
  const amount = (name: string) => parseAmount(one(name));
  const filter = emptyFilter();
  filter.q = one("q").trim().slice(0, 100);
  filter.month = parseMonth(one("month"));
  const preset = one("date");
  if (!filter.month && Object.hasOwn(datePresets, preset)) filter.preset = preset as DatePreset;
  if (!filter.month && !filter.preset) {
    filter.from = isDate(one("from")) ? one("from") : null;
    filter.to = isDate(one("to")) ? one("to") : null;
  }
  for (const name of idDimensions) filter[name] = { ids: ids(name), exclude: one(name + "_mode") === "exclude" && ids(name).length > 0 };
  if (one("category_mode") === "exact" && filter.category.ids.length) filter.category.exact = true;
  filter.hasTag = ids("has_tag")[0] ?? null;
  filter.untagged = one("untagged") === "1";
  const mode = one("tag_mode");
  filter.tag = { ids: ids("tag"), mode: ids("tag").length && (mode === "all" || mode === "none") ? mode : "any" };
  filter.min = amount("min");
  filter.max = amount("max");
  filter.uncategorized = one("uncategorized") === "1";
  for (const name of Object.keys(choiceFilters) as ChoiceName[]) {
    const value = one(name);
    if (Object.hasOwn(choiceFilters[name], value)) Object.assign(filter, { [name]: value });
  }
  return filter;
}

const decimal = (cents: number) => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;

export function serializeFilter(filter: TransactionFilter) {
  const search = new URLSearchParams();
  const set = (name: string, value: string | null) => { if (value) search.set(name, value); };
  set("q", filter.q);
  set("month", filter.month);
  set("date", filter.preset);
  set("from", filter.from);
  set("to", filter.to);
  for (const name of idDimensions) {
    for (const id of filter[name].ids) search.append(name, String(id));
    if (filter[name].ids.length && filter[name].exclude) search.set(name + "_mode", "exclude");
  }
  if (filter.category.ids.length && filter.category.exact && !filter.category.exclude) search.set("category_mode", "exact");
  for (const id of filter.tag.ids) search.append("tag", String(id));
  if (filter.tag.ids.length && filter.tag.mode !== "any") search.set("tag_mode", filter.tag.mode);
  if (filter.min !== null) search.set("min", decimal(filter.min));
  if (filter.max !== null) search.set("max", decimal(filter.max));
  if (filter.uncategorized) search.set("uncategorized", "1");
  set("has_tag", filter.hasTag ? String(filter.hasTag) : null);
  if (filter.untagged) search.set("untagged", "1");
  for (const name of Object.keys(choiceFilters) as ChoiceName[]) set(name, filter[name]);
  return search;
}

export function transactionsHref(filter: TransactionFilter, extra: Record<string, string> = {}) {
  const search = serializeFilter(filter);
  for (const [name, value] of Object.entries(extra)) if (value) search.set(name, value);
  return search.size ? `/transactions?${search}` : "/transactions";
}

/** The inclusive dates a filter covers; a missing end is open. */
export function dateRange(filter: TransactionFilter, today: string): { start: string | null; end: string | null } {
  if (filter.month) return monthRange(filter.month);
  const month = today.slice(0, 7), year = Number(today.slice(0, 4));
  switch (filter.preset) {
    case "this_month": return monthRange(month);
    case "last_month": return monthRange(addMonths(month, -1));
    case "this_quarter": {
      const first = `${year}-${String(Math.floor((Number(month.slice(5)) - 1) / 3) * 3 + 1).padStart(2, "0")}`;
      return { start: `${first}-01`, end: monthRange(addMonths(first, 2)).end };
    }
    case "last_12_months": return { start: `${addMonths(month, -11)}-01`, end: monthRange(month).end };
    case "last_30_days": return { start: addDays(today, -29), end: today };
    case "last_90_days": return { start: addDays(today, -89), end: today };
    case "this_year": return { start: `${year}-01-01`, end: `${year}-12-31` };
    case "last_year": return { start: `${year - 1}-01-01`, end: `${year - 1}-12-31` };
    default: return { start: filter.from, end: filter.to };
  }
}

export type FilterNames = Record<IdDimension | "tag", Map<number, string>>;
export type FilterChip = { key: string; label: string; without: TransactionFilter };

const day = (date: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
  .format(new Date(date + "T00:00:00Z"));

/** One removable chip for each thing that narrows the list. */
export function describeFilter(filter: TransactionFilter, names: FilterNames): FilterChip[] {
  const chips: FilterChip[] = [];
  const add = (key: string, label: string, change: Partial<TransactionFilter>) => chips.push({ key, label, without: { ...filter, ...change } });
  if (filter.q) add("q", `Search: ${filter.q}`, { q: "" });
  if (filter.month) add("month", monthLabel(filter.month), { month: null });
  if (filter.preset) add("date", datePresets[filter.preset], { preset: null });
  if (filter.from) add("from", `From ${day(filter.from)}`, { from: null });
  if (filter.to) add("to", `To ${day(filter.to)}`, { to: null });
  for (const name of idDimensions) {
    const { ids, exclude } = filter[name];
    const exact = name === "category" && filter.category.exact;
    for (const id of ids) {
      const label = names[name].get(id) ?? (name === "merchant" && id === 0 ? "No merchant" : `Unknown ${name}`);
      add(`${name}-${id}`, exclude ? `Not ${label}` : exact ? `${label} only` : label,
        { [name]: { ids: ids.filter((other) => other !== id), exclude, ...(exact ? { exact } : {}) } });
    }
  }
  if (filter.uncategorized) add("uncategorized", "Uncategorized", { uncategorized: false });
  for (const id of filter.tag.ids) {
    const label = names.tag.get(id) ?? "Unknown tag";
    const prefix = filter.tag.mode === "none" ? "Not tagged" : filter.tag.mode === "all" ? "Tagged all" : "Tagged";
    add(`tag-${id}`, `${prefix} ${label}`, { tag: { ids: filter.tag.ids.filter((other) => other !== id), mode: filter.tag.mode } });
  }
  if (filter.hasTag) add("has_tag", `Tagged ${names.tag.get(filter.hasTag) ?? "Unknown tag"}`, { hasTag: null });
  if (filter.untagged) add("untagged", "No tags", { untagged: false });
  if (filter.min !== null) add("min", `At least ${money(filter.min)}`, { min: null });
  if (filter.max !== null) add("max", `At most ${money(filter.max)}`, { max: null });
  for (const name of Object.keys(choiceFilters) as ChoiceName[]) {
    const value = filter[name];
    if (value) add(name, (choiceFilters[name] as Record<string, string>)[value], { [name]: null });
  }
  return chips;
}
