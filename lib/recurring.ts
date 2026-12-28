import { addDays, addMonths, daysInMonth, monthsBetween } from "./dates.ts";

export const cadences = ["weekly", "biweekly", "semimonthly", "monthly", "quarterly", "semiannual", "yearly"] as const;
export type Cadence = (typeof cadences)[number];

export const cadenceLabels: Record<Cadence, string> = {
  weekly: "Weekly", biweekly: "Every 2 weeks", semimonthly: "Twice a month", monthly: "Monthly",
  quarterly: "Every 3 months", semiannual: "Twice a year", yearly: "Yearly",
};

/** Days in one cycle, how far a payment may land from its date, and payments a year. */
export const cycleDays: Record<Cadence, number> = { weekly: 7, biweekly: 14, semimonthly: 15, monthly: 30, quarterly: 91, semiannual: 182, yearly: 365 };
export const matchWindow: Record<Cadence, number> = { weekly: 3, biweekly: 5, semimonthly: 5, monthly: 6, quarterly: 10, semiannual: 14, yearly: 20 };
export const perYear: Record<Cadence, number> = { weekly: 52, biweekly: 26, semimonthly: 24, monthly: 12, quarterly: 4, semiannual: 2, yearly: 1 };

export const graceDays = 5;

export type Schedule = { cadence: Cadence; anchor_date: string; second_day: number | null };

export const daysApart = (from: string, to: string) => Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86_400_000);

/** A day of the month, clamped to the month's length. */
export const dayOf = (month: string, day: number) => `${month}-${String(Math.min(day, daysInMonth(month))).padStart(2, "0")}`;

/** Every scheduled date from `from` to `to`, inclusive. */
export function dueDates({ cadence, anchor_date, second_day }: Schedule, from: string, to: string) {
  const dates: string[] = [];
  if (from > to) return dates;
  if (cadence === "weekly" || cadence === "biweekly") {
    const step = cycleDays[cadence];
    let date = addDays(anchor_date, Math.ceil(daysApart(anchor_date, from) / step) * step);
    for (; date <= to; date = addDays(date, step)) dates.push(date);
    return dates;
  }
  const anchorMonth = anchor_date.slice(0, 7), day = Number(anchor_date.slice(8));
  const step = cadence === "quarterly" ? 3 : cadence === "semiannual" ? 6 : cadence === "yearly" ? 12 : 1;
  const days = cadence === "semimonthly" ? [day, second_day ?? (day <= 15 ? day + 15 : day - 15)] : [day];
  let count = Math.floor(monthsBetween(anchorMonth, from.slice(0, 7)) / step);
  for (;; count++) {
    const month = addMonths(anchorMonth, count * step);
    if (month > to.slice(0, 7)) break;
    for (const date of [...new Set(days.map((each) => dayOf(month, each)))].sort()) {
      if (date >= from && date <= to) dates.push(date);
    }
  }
  return dates;
}

export function nextDue(schedule: Schedule, from: string) {
  return dueDates(schedule, from, addDays(from, 800))[0] ?? null;
}

/** For twice a month, the day that is not the one `next` falls on. */
export function otherDay({ anchor_date, second_day }: Schedule, next: string | null) {
  if (second_day === null) return null;
  return next !== null && dayOf(next.slice(0, 7), second_day) === next ? Number(anchor_date.slice(8)) : second_day;
}

export type OccurrenceState = "expected" | "paid" | "skipped";
export type Status = "paid" | "different" | "skipped" | "upcoming" | "today" | "due" | "overdue" | "passed";

export function statusOf(entry: { state: OccurrenceState; due_date: string; expected_cents: number | null; paid_cents: number | null; varies: boolean },
  today: string): Status {
  if (entry.state === "skipped") return "skipped";
  if (entry.state === "paid") {
    return !entry.varies && entry.expected_cents !== null && entry.paid_cents !== null && entry.paid_cents !== entry.expected_cents ? "different" : "paid";
  }
  const late = daysApart(entry.due_date, today);
  return late < 0 ? "upcoming" : late === 0 ? "today" : late <= graceDays ? "due" : "overdue";
}

export function statusWords(status: Status, income: boolean) {
  return {
    paid: income ? "Received" : "Paid",
    different: income ? "Received, different amount" : "Paid, different amount",
    skipped: "Skipped",
    upcoming: income ? "Expected" : "Upcoming",
    today: income ? "Expected today" : "Due today",
    due: income ? "Expected" : "Due",
    overdue: income ? "Late" : "Overdue",
    passed: "Due",
  }[status];
}
