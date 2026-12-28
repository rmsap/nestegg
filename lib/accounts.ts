import { addDays, addMonths, daysInMonth } from "./dates.ts";

export const accountKinds = ["bank", "credit_card", "investment", "property", "vehicle", "valuable", "loan", "other"] as const;
export type AccountKind = typeof accountKinds[number];

export const isAccountKind = (value: unknown): value is AccountKind => accountKinds.includes(value as AccountKind);

/** One per kind, in the order the Accounts page lists them. */
export const kinds: Record<AccountKind, { name: string; group: string }> = {
  bank: { name: "Bank account", group: "Cash" },
  credit_card: { name: "Credit card", group: "Credit cards" },
  investment: { name: "Investment", group: "Investments" },
  property: { name: "Home", group: "Property" },
  vehicle: { name: "Vehicle", group: "Vehicles" },
  valuable: { name: "Valuable", group: "Valuables" },
  loan: { name: "Loan", group: "Loans" },
  other: { name: "Other", group: "Other" },
};

export const subtypes: Record<AccountKind, Record<string, string>> = {
  bank: { checking: "Checking", savings: "Savings", money_market: "Money market", cd: "Certificate of deposit", cash: "Cash" },
  credit_card: { credit_card: "Credit card", charge_card: "Charge card", line_of_credit: "Line of credit" },
  investment: {
    brokerage: "Brokerage", retirement_401k: "401(k)", ira: "IRA", roth_ira: "Roth IRA", hsa: "Health savings", college_529: "529 plan",
    crypto: "Crypto",
  },
  property: { primary_home: "Primary home", rental: "Rental", land: "Land", other_property: "Other property" },
  vehicle: { car: "Car", motorcycle: "Motorcycle", boat: "Boat", rv: "RV" },
  valuable: { jewelry: "Jewelry", art: "Art", collectible: "Collectible" },
  loan: { mortgage: "Mortgage", auto: "Auto loan", student: "Student loan", personal: "Personal loan", home_equity: "Home equity" },
  other: {},
};

export const validSubtype = (kind: AccountKind, value: unknown) =>
  typeof value === "string" && Object.hasOwn(subtypes[kind], value) ? value : null;

export const typeName = (kind: AccountKind, subtype: string | null) => (subtype && subtypes[kind][subtype]) || kinds[kind].name;

export const classOf = (kind: AccountKind) => kind === "credit_card" || kind === "loan" ? "liability" as const : "asset" as const;

/** Balances before the first recorded one can be worked out from transactions. */
export const estimatable = (kind: AccountKind) => kind === "bank" || kind === "credit_card" || kind === "loan";

/** What a loan can be secured against. */
export const securable = (kind: AccountKind) => kind === "property" || kind === "vehicle";

export const ranges = { "1M": "1 month", "3M": "3 months", "6M": "6 months", YTD: "Year to date", "1Y": "1 year", All: "All time" } as const;
export type Range = keyof typeof ranges;

export const parseRange = (value: unknown): Range => typeof value === "string" && Object.hasOwn(ranges, value) ? value as Range : "3M";

function monthsBefore(date: string, count: number) {
  const month = addMonths(date.slice(0, 7), -count);
  return `${month}-${String(Math.min(Number(date.slice(8, 10)), daysInMonth(month))).padStart(2, "0")}`;
}

/** The first day a range shows, or null for everything. */
export function rangeStart(range: Range, today: string): string | null {
  if (range === "All") return null;
  if (range === "YTD") return today.slice(0, 4) + "-01-01";
  return monthsBefore(today, range === "1M" ? 1 : range === "3M" ? 3 : range === "6M" ? 6 : 12);
}

export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86_400_000);

export const dateList = (start: string, end: string) =>
  Array.from({ length: Math.max(daysBetween(start, end) + 1, 0) }, (_, index) => addDays(start, index));

/** At most `limit` evenly stepped indexes, always ending on the last. */
export function sampleIndexes(count: number, limit = 120) {
  const step = Math.max(1, Math.ceil((count - 1) / (limit - 1)));
  const indexes: number[] = [];
  for (let index = count - 1; index > 0; index -= step) indexes.push(index);
  if (count) indexes.push(0);
  return indexes.reverse();
}

export type ChartData = { labels: string[]; values: (number | null)[]; estimatedUntil: number };

const short = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const long = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** Daily figures thinned for drawing, starting at the first one known. */
export function chartData(dates: string[], values: (number | null)[], estimatedUntil: number): ChartData {
  const first = values.findIndex((value) => value !== null);
  if (first < 0) return { labels: [], values: [], estimatedUntil: 0 };
  const format = dates.length - first > 366 ? long : short;
  const picked = sampleIndexes(dates.length - first).map((index) => index + first);
  return {
    labels: picked.map((index) => format.format(new Date(dates[index] + "T00:00:00Z"))),
    values: picked.map((index) => values[index]),
    estimatedUntil: picked.filter((index) => index < estimatedUntil).length,
  };
}
