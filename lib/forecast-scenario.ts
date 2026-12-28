import type { ForecastEvent, Rates } from "./forecast.ts";

// What a saved scenario holds. Anything left out follows the user's own data.

export const limits = { scenarios: 5, events: 30, years: 50, yearsAhead: 60, cents: 10_000_000_000, data: 8000 };

export type Overrides = Partial<Rates> & { years?: number; income?: number; spending?: number; investShare?: number };
export type Scenario = { overrides: Overrides; events: ForecastEvent[] };

export const emptyScenario = (): Scenario => ({ overrides: {}, events: [] });

export const defaultAssumptions = {
  years: 30, cash: 0, investments: 500, property: 200, vehicles: -1500, inflation: 250, incomeGrowth: 250, investShare: 5000,
};

type Kind = "money" | "rate" | "years";
/** Rates and the share are in hundredths of a percent. */
export const assumptions: Record<keyof Overrides, { label: string; kind: Kind; min: number; max: number }> = {
  years: { label: "Years ahead", kind: "years", min: 1, max: limits.years },
  income: { label: "Monthly income", kind: "money", min: 0, max: limits.cents },
  spending: { label: "Monthly spending without loans", kind: "money", min: 0, max: limits.cents },
  investShare: { label: "Share of what is left that is invested", kind: "rate", min: 0, max: 10_000 },
  cash: { label: "Cash growth", kind: "rate", min: -5000, max: 3000 },
  investments: { label: "Investment growth", kind: "rate", min: -5000, max: 3000 },
  property: { label: "Property growth", kind: "rate", min: -5000, max: 3000 },
  vehicles: { label: "Vehicle growth", kind: "rate", min: -5000, max: 3000 },
  inflation: { label: "Inflation", kind: "rate", min: -500, max: 2000 },
  incomeGrowth: { label: "Income growth", kind: "rate", min: -2000, max: 2000 },
};

const whole = (value: unknown, min: number, max: number): value is number => Number.isInteger(value) && Number(value) >= min && Number(value) <= max;
const money = (value: unknown) => whole(value, 0, limits.cents);
const year = (value: unknown) => whole(value, 1950, 2200);
const named = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0 && value.length <= 60;

/** One event with only its own fields, or null when anything about it is out of range. */
export function cleanEvent(value: unknown): ForecastEvent | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Record<string, unknown>;
  if (item.type === "retirement") {
    return year(item.year) && money(item.pensionCents) ? { type: "retirement", year: item.year, pensionCents: item.pensionCents as number } : null;
  }
  if (!named(item.name)) return null;
  const name = item.name.trim();
  if (item.type === "income" || item.type === "expense") {
    const { cents, repeat, from, to } = item;
    if (!money(cents) || !year(from) || (to !== null && !year(to)) || (year(to) && to < from)) return null;
    if (repeat !== "once" && repeat !== "month" && repeat !== "year") return null;
    return { type: item.type, name, cents: cents as number, repeat, from, to: repeat === "once" ? null : to as number | null };
  }
  if (item.type === "home") {
    const { valueCents, downCents, loanCents, aprBps, termYears, replacesCents } = item;
    if (!year(item.year) || ![valueCents, downCents, loanCents, replacesCents].every(money)) return null;
    if (!whole(aprBps, 0, 3000) || !whole(termYears, 1, 40)) return null;
    return {
      type: "home", name, year: item.year, valueCents: valueCents as number, downCents: downCents as number, loanCents: loanCents as number,
      aprBps, termYears, replacesCents: replacesCents as number,
    };
  }
  return null;
}

/** Reads stored data, dropping whatever is not as it should be. */
export function readScenario(text: string): Scenario {
  let data: { overrides?: Record<string, unknown>; events?: unknown[] };
  try {
    data = JSON.parse(text) ?? {};
  } catch {
    return emptyScenario();
  }
  const overrides: Overrides = {};
  for (const [name, rule] of Object.entries(assumptions) as [keyof Overrides, typeof assumptions[keyof Overrides]][]) {
    const value = data.overrides?.[name];
    if (whole(value, rule.min, rule.max)) overrides[name] = value;
  }
  const events = Array.isArray(data.events) ? data.events.slice(0, limits.events).map(cleanEvent).filter((item) => item !== null) : [];
  return { overrides, events };
}

/** A typed percent, such as "-15" or "2.5", in hundredths. */
export function parsePercent(value: string) {
  const match = /^(-?)(\d{1,3})(?:\.(\d{0,2}))?%?$/.exec(value.trim());
  if (!match) return null;
  const size = Number(match[2]) * 100 + Number((match[3] ?? "").padEnd(2, "0"));
  return match[1] && size ? -size : size;
}

export const percentText = (bps: number) => String(bps / 100);
