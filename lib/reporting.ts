import { inDateRange, today } from "./dates.ts";

export function parseMonth(value: unknown) {
  return typeof value === "string" && /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(value) && inDateRange(value + "-01") ? value : null;
}

export function currentMonth() {
  return today().slice(0, 7);
}

export function reportingMonth(value: unknown) {
  return parseMonth(value) ?? currentMonth();
}

export function monthLabel(month: string) {
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(month + "-01T00:00:00Z"));
}

/** A path with the page's filters and, unless it is left out, a month. */
export function monthHref(path: string, filters: Record<string, string> | URLSearchParams, month?: string) {
  const query = new URLSearchParams();
  for (const [name, value] of filters instanceof URLSearchParams ? filters : Object.entries(filters)) if (value) query.append(name, value);
  if (month) query.set("month", month);
  return query.size ? `${path}?${query}` : path;
}
