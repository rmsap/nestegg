import { periodOf, periodRange, shiftPeriod } from "./periods.ts";

export const schedules = { month: "Every month", quarter: "Every quarter", year: "Every calendar year" } as const;
export type Schedule = keyof typeof schedules;

export type Plan = {
  schedule: Schedule;
  start: string;
  end: string | null;
  amounts: { from: string; cents: number }[];
  pauses: { from: string; until: string | null }[];
};

export type Counted = { period: string; cents: number; date?: string };

/** The newest amount that applies by this period; before the first, the first. */
export function amountFor(amounts: Plan["amounts"], period: string) {
  const sorted = [...amounts].sort((a, b) => a.from.localeCompare(b.from));
  return sorted.reduce((found, item) => item.from <= period ? item.cents : found, sorted[0]?.cents ?? 0);
}

export const pausedIn = (pauses: Plan["pauses"], period: string) =>
  pauses.some((pause) => period >= pause.from && (pause.until === null || period < pause.until));

export const inRange = (plan: Pick<Plan, "start" | "end">, period: string) => period >= plan.start && (plan.end === null || period <= plan.end);

const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

export type PeriodResult = { period: string; target: number; counted: number; state: "met" | "partly" | "missed" | "paused" | "open" };

export type CurrentStatus = "done" | "on-track" | "behind" | "not-started" | "paused";
export const currentStatuses: Record<CurrentStatus, string> = { done: "Done", "on-track": "On track", behind: "Behind", "not-started": "Not started", paused: "Paused" };

export type Current = {
  period: string; target: number; counted: number; left: number; over: number; status: CurrentStatus;
  /** Counting today. */
  daysLeft: number;
  /** How far through the period today is, from 0 to 1. */
  pace: number;
  /** What each remaining month, or week of a monthly goal, needs to finish on time. */
  each: number;
  per: "month" | "week";
};

const total = (items: Counted[], period: string) => items.reduce((sum, item) => item.period === period ? sum + item.cents : sum, 0);

function currentPeriod(plan: Plan, items: Counted[], today: string): Current {
  const period = periodOf(today, plan.schedule);
  const { start, end } = periodRange(period, plan.schedule);
  const target = amountFor(plan.amounts, period), counted = total(items, period);
  const left = Math.max(0, target - counted), over = Math.max(0, counted - target);
  const daysLeft = days(today, end) + 1;
  const pace = (days(start, today) + 1) / (days(start, end) + 1);
  const per = plan.schedule === "month" ? "week" : "month";
  const remaining = per === "week" ? Math.ceil(daysLeft / 7)
    : (Number(end.slice(0, 4)) - Number(today.slice(0, 4))) * 12 + Number(end.slice(5, 7)) - Number(today.slice(5, 7)) + 1;
  const status: CurrentStatus = pausedIn(plan.pauses, period) ? "paused" : counted >= target ? "done"
    : counted === 0 ? "not-started" : counted >= Math.floor(target * pace) ? "on-track" : "behind";
  return { period, target, counted, left, over, status, daysLeft, pace, each: Math.ceil(left / remaining), per };
}

/** Every period from the start to now or the end, the run of periods met, and everything counted. */
export function progressOf(plan: Plan, items: Counted[], today: string) {
  const now = periodOf(today, plan.schedule);
  const last = plan.end !== null && plan.end < now ? plan.end : now;
  const periods: PeriodResult[] = [];
  for (let period = plan.start; period <= last && periods.length < 600; period = shiftPeriod(period, plan.schedule, 1)) {
    const target = amountFor(plan.amounts, period), counted = total(items, period);
    const state = pausedIn(plan.pauses, period) ? "paused" : counted >= target ? "met"
      : period === now ? "open" : counted > 0 ? "partly" : "missed";
    periods.push({ period, target, counted, state });
  }
  let streak = 0;
  for (const item of [...periods].reverse()) {
    if (item.state === "met") streak++;
    else if (item.state !== "paused" && item.state !== "open") break;
  }
  const current = now >= plan.start && now === last ? currentPeriod(plan, items, today) : null;
  const ended = plan.end !== null && plan.end < now;
  return { periods, current, streak, ended, total: periods.reduce((sum, item) => sum + item.counted, 0) };
}

export type Progress = ReturnType<typeof progressOf>;

/**
 * What a month's budget should set aside: the monthly amount, a third of a quarterly one, or for a yearly goal
 * what is left spread over the months left.
 */
export function plannedFor(plan: Plan, items: Counted[], month: string, today: string) {
  const period = periodOf(month + "-01", plan.schedule);
  if (!inRange(plan, period) || pausedIn(plan.pauses, period)) return 0;
  const target = amountFor(plan.amounts, period);
  if (plan.schedule === "month") return target;
  if (plan.schedule === "quarter") {
    const index = (Number(month.slice(5, 7)) - 1) % 3;
    return Math.floor(target / 3) + (index < target % 3 ? 1 : 0);
  }
  // A later month is planned as this month would be, so the figure stays level.
  const now = today.slice(0, 7);
  const from = month > now && now.slice(0, 4) === month.slice(0, 4) ? now : month > now ? `${period}-01` : month;
  const before = items.reduce((sum, item) => item.period === period && (item.date ?? "") < from + "-01" ? sum + item.cents : sum, 0);
  return Math.max(0, Math.ceil((target - before) / (13 - Number(from.slice(5, 7)))));
}
