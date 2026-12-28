import { addDays, addMonths, earliestDate, latestDate, monthRange } from "./dates.ts";

export const units = ["week", "month", "quarter", "year"] as const;
export type Unit = typeof units[number];

/** A week is named by its Monday, a month YYYY-MM, a quarter YYYY-Qn, a year YYYY. */
export function periodOf(date: string, unit: Unit) {
  if (unit === "week") return addDays(date, -((new Date(date + "T00:00:00Z").getUTCDay() + 6) % 7));
  if (unit === "month") return date.slice(0, 7);
  if (unit === "quarter") return `${date.slice(0, 4)}-Q${Math.ceil(Number(date.slice(5, 7)) / 3)}`;
  return date.slice(0, 4);
}

const quarterStart = (key: string) => `${key.slice(0, 4)}-${String(Number(key.slice(6)) * 3 - 2).padStart(2, "0")}`;

export function periodRange(key: string, unit: Unit) {
  if (unit === "week") return { start: key, end: addDays(key, 6) };
  if (unit === "month") return monthRange(key);
  if (unit === "quarter") return { start: `${quarterStart(key)}-01`, end: monthRange(addMonths(quarterStart(key), 2)).end };
  return { start: `${key}-01-01`, end: `${key}-12-31` };
}

export function shiftPeriod(key: string, unit: Unit, count: number) {
  if (unit === "week") return addDays(key, count * 7);
  if (unit === "month") return addMonths(key, count);
  if (unit === "quarter") return periodOf(addMonths(quarterStart(key), count * 3) + "-01", "quarter");
  return String(Number(key) + count);
}

export function parsePeriod(value: unknown, unit: Unit) {
  const patterns = { week: /^[12]\d{3}-\d{2}-\d{2}$/, month: /^[12]\d{3}-(0[1-9]|1[0-2])$/, quarter: /^[12]\d{3}-Q[1-4]$/, year: /^[12]\d{3}$/ };
  if (typeof value !== "string" || !patterns[unit].test(value)) return null;
  if (value.slice(0, 4) < earliestDate.slice(0, 4) || value.slice(0, 4) > latestDate().slice(0, 4)) return null;
  return unit === "week" && !(Number.isFinite(Date.parse(value)) && periodOf(value, "week") === value) ? null : value;
}

const words = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(new Date(date + "T00:00:00Z"));

export function periodLabel(key: string, unit: Unit, short = false) {
  if (unit === "week") return words(key, short ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
  if (unit === "month") return words(key + "-01", short ? { month: "short", year: "2-digit" } : { month: "long", year: "numeric" });
  if (unit === "quarter") return `Q${key.slice(6)} ${short ? key.slice(2, 4) : key.slice(0, 4)}`;
  return key;
}

/** Every period that touches the inclusive dates, oldest first. */
export function periodsBetween(start: string, end: string, unit: Unit) {
  const keys: string[] = [];
  for (let key = periodOf(start, unit); key <= periodOf(end, unit) && keys.length < 1200; key = shiftPeriod(key, unit, 1)) keys.push(key);
  return keys;
}
