const formatter = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });

const dayFormatter = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });

export function ago(value: string, now = new Date()) {
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return value;
  const minutes = Math.floor((now.getTime() - time) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} ${days === 1 ? "day" : "days"} ago`;
  return dayFormatter.format(time);
}

export function intervalWords(minutes: number) {
  const [size, unit] = minutes % 1440 === 0 ? [minutes / 1440, "day"] : minutes % 60 === 0 ? [minutes / 60, "hour"] : [minutes, "minute"];
  return `${size} ${unit}${size === 1 ? "" : "s"}`;
}

export function dateTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : formatter.format(date);
}

const pad = (value: number) => String(value).padStart(2, "0");

/** The server's local date. NESTEGG_TODAY pins it for tests. */
export function today(now = new Date()) {
  const pinned = process.env.NESTEGG_TODAY;
  if (pinned && /^\d{4}-\d{2}-\d{2}$/.test(pinned)) return pinned;
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function addMonths(month: string, count: number) {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + count;
  return `${String(Math.floor(index / 12)).padStart(4, "0")}-${pad((index % 12) + 1)}`;
}

export function daysInMonth(month: string) {
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
}

/** First and last date of a month, inclusive. */
export function monthRange(month: string) {
  return { start: `${month}-01`, end: `${month}-${pad(daysInMonth(month))}` };
}

/** Whole months from one month to another, negative when `to` is earlier. */
export function monthsBetween(from: string, to: string) {
  return (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7));
}

export function addDays(date: string, count: number) {
  return new Date(Date.parse(date + "T00:00:00Z") + count * 86_400_000).toISOString().slice(0, 10);
}

const calendar = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

/** A stored date as words, without a time zone moving it. */
export const dateWords = (date: string) => calendar.format(new Date(date + "T00:00:00Z"));

/** The oldest date a person may enter, and the newest: the end of the tenth year ahead. */
export const earliestDate = "1950-01-01";
export const latestDate = (now = new Date()) => `${Number(today(now).slice(0, 4)) + 10}-12-31`;
export const inDateRange = (date: string, now = new Date()) => date >= earliestDate && date <= latestDate(now);

/** The server's local date of an instant, never the pinned one. A stored date comes back as it is. */
export function localDate(value: Date | string) {
  if (typeof value === "string" && value.length === 10) return value;
  const date = new Date(value);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
