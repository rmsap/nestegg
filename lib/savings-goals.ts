import { addMonths, monthsBetween } from "./dates.ts";

export const paceStates = { complete: "Complete", ahead: "Ahead", "on-track": "On track", behind: "Behind", "no-date": "No date" } as const;
export type PaceState = keyof typeof paceStates;

type Input = {
  target: number | null;
  saved: number;
  targetDate: string | null;
  /** The planned monthly contribution. */
  monthly: number | null;
  /** The goal's first entry, where its line to the target date starts. */
  first: { date: string; cents: number } | null;
};

/**
 * With a planned monthly amount, compares it with what the date needs. Without one, compares what is saved
 * with a straight line from the first entry to the target date, allowing a month's share either way.
 */
export function savingsPace({ target, saved, targetDate, monthly, first }: Input, today: string): { state: PaceState; needed: number | null } {
  if (target !== null && saved >= target) return { state: "complete", needed: 0 };
  if (target === null || targetDate === null) return { state: "no-date", needed: null };
  const months = Math.max(1, monthsBetween(today.slice(0, 7), targetDate.slice(0, 7)));
  const needed = Math.ceil((target - saved) / months);
  if (targetDate < today) return { state: "behind", needed };
  if (monthly !== null) return { state: monthly >= needed * 1.1 ? "ahead" : monthly >= needed ? "on-track" : "behind", needed };
  const start = first?.date ?? today, base = first?.cents ?? saved;
  const days = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000;
  const length = Math.max(1, days(start, targetDate));
  const expected = base + (target - base) * Math.min(1, Math.max(0, days(start, today) / length));
  const slack = Math.abs(target - base) * Math.min(1, 30 / length);
  return { state: saved > expected + slack ? "ahead" : saved < expected - slack ? "behind" : "on-track", needed };
}

export type Timeline = { months: string[]; saved: (number | null)[]; estimatedFrom: number };

/**
 * Month-end saved amounts up to now, then a projection at `rate` a month until the target is reached
 * or the target date, whichever is later.
 */
export function savingsTimeline(entries: { date: string; amount_cents: number }[], { today, rate, target, targetDate }: {
  today: string; rate: number; target: number | null; targetDate: string | null;
}): Timeline {
  const now = today.slice(0, 7);
  const earliest = entries.reduce((least, entry) => entry.date.slice(0, 7) < least ? entry.date.slice(0, 7) : least, now);
  const first = monthsBetween(earliest, now) > 35 ? addMonths(now, -35) : addMonths(earliest, earliest === now ? -1 : 0);
  const months: string[] = [], saved: (number | null)[] = [];
  for (let month = first; month <= now; month = addMonths(month, 1)) {
    months.push(month);
    saved.push(entries.reduce((total, entry) => entry.date.slice(0, 7) <= month ? total + entry.amount_cents : total, 0));
  }
  const estimatedFrom = months.length;
  let value = saved.at(-1) ?? 0;
  for (let step = 1; step <= 60 && rate > 0 && target !== null; step++) {
    const month = addMonths(now, step);
    const done = value >= target;
    if (done && !(targetDate && month <= targetDate.slice(0, 7))) break;
    if (!done) value = Math.min(target, value + rate);
    months.push(month);
    saved.push(value);
  }
  return { months, saved, estimatedFrom };
}
