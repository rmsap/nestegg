import { addDays, daysInMonth } from "../../lib/dates.ts";
import { cadences, cycleDays, dayOf, daysApart, matchWindow, type Cadence } from "../../lib/recurring.ts";

export type DetectRow = {
  id: number; merchant_id: number; account_id: number; account_class: string; date: string; amount_cents: number;
  category_id: number | null; category_key: string | null; type: string;
};

export type Candidate = {
  merchant_id: number; account_id: number; category_id: number | null; type: "income" | "expense" | "transfer"; cadence: Cadence;
  anchor_date: string; second_day: number | null; start_date: string; expected_cents: number; amount_varies: boolean; rows: DetectRow[];
};

export const lookbackDays = 800;

// Where people shop as they like; a repeat there counts only when it is monthly or slower and to the cent.
const everyday = new Set(["groceries", "restaurants", "coffee", "fuel", "taxi", "parking_tolls", "general_shopping", "clothing", "cash_atm"]);
/** Categories that pay down a card or a loan. */
export const paymentCategories = new Set(["credit_card_payment", "loan_repayment", "auto_payment", "student_loans", "mortgage"]);
const gaps: Record<Exclude<Cadence, "semimonthly">, [number, number]> = {
  weekly: [7, 2], biweekly: [14, 3], monthly: [30, 4], quarterly: [91, 10], semiannual: [182, 12], yearly: [365, 15],
};

function typeOf(row: DetectRow): Candidate["type"] | null {
  if (row.type === "transfer") {
    // Only the paying side of a card or loan payment.
    return row.amount_cents < 0 && row.account_class === "asset" && paymentCategories.has(row.category_key ?? "") ? "transfer" : null;
  }
  if (row.type === "income") return row.amount_cents > 0 ? "income" : null;
  return row.amount_cents < 0 ? "expense" : null;
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b), half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half] : Math.round((sorted[half - 1] + sorted[half]) / 2);
}

/** Within 7.5 percent of the middle amount, in whole cents. */
export const near = (amount: number, middle: number) => Math.abs(Math.abs(amount) - Math.abs(middle)) * 1000 <= Math.abs(middle) * 75;

function clusters(rows: DetectRow[]) {
  const out: DetectRow[][] = [];
  for (const row of [...rows].sort((a, b) => Math.abs(a.amount_cents) - Math.abs(b.amount_cents) || a.date.localeCompare(b.date))) {
    const last = out.at(-1);
    if (last && near(row.amount_cents, median([...last, row].map((each) => Math.abs(each.amount_cents))))) last.push(row);
    else out.push([row]);
  }
  return out.map((cluster) => cluster.sort(byDate));
}

const byDate = (a: DetectRow, b: DetectRow) => a.date.localeCompare(b.date) || a.id - b.id;
const datesOf = (rows: DetectRow[]) => [...new Set(rows.map((row) => row.date))].sort();

function monthStep(from: string, to: string) {
  return (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7));
}

/** The two days of the month a twice-a-month series keeps to, month ends counted as 31. */
function twoDays(dates: string[]): [number, number] | null {
  if (dates.length < 4) return null;
  const days = dates.map((date) => Number(date.slice(8)) === daysInMonth(date.slice(0, 7)) ? 31 : Number(date.slice(8)));
  const sorted = [...days].sort((a, b) => a - b);
  let cut = 1;
  for (let i = 2; i < sorted.length; i++) if (sorted[i] - sorted[i - 1] > sorted[cut] - sorted[cut - 1]) cut = i;
  const low = median(sorted.slice(0, cut)), high = median(sorted.slice(cut));
  if (cut < 2 || sorted.length - cut < 2 || high - low < 10) return null;
  const close = days.filter((day) => Math.abs(day - low) <= 2 || Math.abs(day - high) <= 2).length;
  // Every two weeks also lands near two days for a while, but its gaps average 14, not half a month.
  const kept = dates.slice(1).map((date, index) => daysApart(dates[index], date)).filter((gap) => gap <= 19);
  const sum = kept.reduce((total, gap) => total + gap, 0);
  return close * 4 >= days.length * 3 && sum * 10 >= kept.length * 146 ? [low, high] : null;
}

/** How many gaps were a skipped cycle, or null when the dates do not keep this cadence. */
function misses(dates: string[], cadence: Cadence) {
  if (dates.length < (cadence === "yearly" ? 2 : 3)) return null;
  if (cadence === "semimonthly" && !twoDays(dates)) return null;
  let hit = 0, missed = 0;
  for (let i = 1; i < dates.length; i++) {
    const gap = daysApart(dates[i - 1], dates[i]);
    if (cadence === "semimonthly") {
      if (gap >= 12 && gap <= 19) hit++;
      else if (gap >= 26 && gap <= 35) missed++;
      continue;
    }
    const [size, slack] = gaps[cadence];
    const sameDay = cadence === "monthly" && monthStep(dates[i - 1], dates[i]) === 1 &&
      dates[i] === dayOf(dates[i].slice(0, 7), Number(dates[i - 1].slice(8)));
    if (sameDay || Math.abs(gap - size) <= slack) hit++;
    else if (Math.abs(gap - size * 2) <= slack + 1) missed++;
  }
  const total = dates.length - 1;
  // A skipped cycle is only believable beside enough kept ones.
  if (missed > 1 || (missed && dates.length < 4) || (hit + missed) * 4 < total * 3 || !hit) return null;
  return missed;
}

function cadenceOf(rows: DetectRow[]): Cadence | null {
  const dates = datesOf(rows);
  let best: { cadence: Cadence; missed: number } | null = null;
  for (const cadence of ["semimonthly", ...cadences.filter((each) => each !== "semimonthly")] as Cadence[]) {
    const missed = misses(dates, cadence);
    if (missed !== null && (!best || missed < best.missed)) best = { cadence, missed };
  }
  return best?.cadence ?? null;
}

const slow = new Set<Cadence>(["monthly", "quarterly", "semiannual", "yearly"]);
const identical = (rows: DetectRow[]) => rows.every((row) => row.amount_cents === rows[0].amount_cents);
const isEveryday = (rows: DetectRow[]) => rows.filter((row) => everyday.has(row.category_key ?? "")).length * 2 > rows.length;

type Series = { rows: DetectRow[]; cadence: Cadence; varies: boolean };

/** One steady price, from one cluster of amounts. */
function fixedSeries(rows: DetectRow[], type: string): Series | null {
  const cadence = cadenceOf(rows);
  if (!cadence) return null;
  const distinct = new Set(rows.map((row) => row.amount_cents)).size;
  const moving = distinct > Math.max(2, Math.floor(rows.length / 2));
  if (type !== "income") {
    if (isEveryday(rows) && (!slow.has(cadence) || !identical(rows))) return null;
    // Amounts that are merely close, never repeated, are ordinary shopping.
    if (moving) return null;
    if (datesOf(rows).length < 3 && !identical(rows)) return null;
  }
  return { rows, cadence, varies: moving };
}

/** A bill or pay that keeps its dates while the amount moves. */
function varyingSeries(rows: DetectRow[], type: string): Series | null {
  const cadence = cadenceOf(rows);
  if (!cadence || datesOf(rows).length < 3) return null;
  if (type !== "income") {
    const sizes = rows.map((row) => Math.abs(row.amount_cents));
    if (!slow.has(cadence) || isEveryday(rows) || Math.max(...sizes) > Math.min(...sizes) * 3) return null;
  }
  // Two charges on one day are two things, not one bill.
  if (datesOf(rows).length !== rows.length) return null;
  return { rows, cadence, varies: !identical(rows) };
}

/** A later price carries an earlier one on: it starts where the old one stopped, on the same beat. */
function joinPriceChanges(series: Series[], rest: DetectRow[][]) {
  const spare = [...rest];
  for (const current of series.sort((a, b) => a.rows[0].date.localeCompare(b.rows[0].date))) {
    for (let joined = true; joined;) {
      joined = false;
      const last = current.rows.at(-1)!;
      const [size, slack] = [cycleDays[current.cadence], matchWindow[current.cadence]];
      const index = spare.findIndex((cluster) => {
        const first = cluster[0], ratio = Math.abs(first.amount_cents) / Math.abs(last.amount_cents);
        return first.date > last.date && ratio <= 2 && ratio >= 0.5 && Math.abs(daysApart(last.date, first.date) - size) <= slack &&
          cadenceFits([...current.rows, ...cluster], current.cadence) && (cluster.length === 1 || identical(cluster));
      });
      if (index >= 0) {
        current.rows = [...current.rows, ...spare.splice(index, 1)[0]].sort(byDate);
        joined = true;
      }
    }
  }
  return series;
}

const cadenceFits = (rows: DetectRow[], cadence: Cadence) => misses(datesOf(rows), cadence) !== null;

function seriesIn(rows: DetectRow[], type: string) {
  const groups = clusters(rows);
  const found: Series[] = [], rest: DetectRow[][] = [];
  for (const cluster of groups) {
    const series = fixedSeries(cluster, type);
    if (series) found.push(series);
    else rest.push(cluster);
  }
  if (found.length === 1 && groups.length > 1 && identical(found[0].rows)) {
    const [joined] = joinPriceChanges([{ ...found[0] }], rest);
    if (joined.rows.length === rows.length) return [joined];
  }
  if (found.length < 2) {
    const whole = varyingSeries(rows, type);
    // A steady beat across all of it wins over one price that happens to repeat inside it.
    if (whole && (!found.length || found[0].rows.length < rows.length)) {
      return groups.length === 1 && found.length ? found : [whole];
    }
  }
  // A price that changed before either side had enough history on its own.
  if (!found.length && groups.length === 2) {
    const [first, second] = [...groups].sort((a, b) => a[0].date.localeCompare(b[0].date));
    const cadence = first.length >= 2 && identical(first) && identical(second) && first.at(-1)!.date < second[0].date ? cadenceOf(rows) : null;
    const ratio = Math.abs(second[0].amount_cents / first[0].amount_cents);
    if (cadence && slow.has(cadence) && !isEveryday(rows) && ratio <= 2 && ratio >= 0.5) return [{ rows: [...rows].sort(byDate), cadence, varies: false }];
  }
  return joinPriceChanges(found, rest);
}

/** The day of the month to expect, and a date that falls on it. */
export function anchorOf(dates: string[], cadence: Cadence) {
  const last = dates.at(-1)!;
  if (cadence === "weekly" || cadence === "biweekly") return { anchor_date: last, second_day: null };
  if (cadence === "semimonthly") {
    const [low, high] = twoDays(dates) ?? [1, 15];
    return { anchor_date: dayOf(last.slice(0, 4) + "-01", low), second_day: high };
  }
  const recent = dates.slice(-4);
  const day = Math.max(...recent.map((date) => Number(date.slice(8))));
  // Month ends: 28 Feb and 30 April both stand for the 31st.
  const clamped = recent.every((date) => date === dayOf(date.slice(0, 7), day));
  const anchor = clamped ? recent.findLast((date) => Number(date.slice(8)) === day)! : last;
  return { anchor_date: anchor, second_day: null };
}

/** Rows countable and visible, for merchants with detection on; `today` bounds how far back and how stale. */
export function detect(rows: DetectRow[], today: string): Candidate[] {
  const from = addDays(today, -lookbackDays);
  const groups = new Map<string, DetectRow[]>();
  for (const row of rows) {
    const type = typeOf(row);
    if (!type || row.date < from || row.date > today) continue;
    const key = `${row.merchant_id}:${row.account_id}:${type}`;
    groups.set(key, [...groups.get(key) ?? [], row]);
  }
  const candidates: Candidate[] = [];
  for (const [key, group] of groups) {
    const type = key.split(":")[2] as Candidate["type"];
    for (const series of seriesIn(group.sort(byDate), type)) {
      const dates = datesOf(series.rows), last = series.rows.at(-1)!;
      // A series that stopped two cycles ago is history, not a bill.
      if (daysApart(dates.at(-1)!, today) > cycleDays[series.cadence] * 2 + matchWindow[series.cadence]) continue;
      const recent = series.rows.slice(-6).map((row) => Math.abs(row.amount_cents));
      candidates.push({
        merchant_id: last.merchant_id, account_id: last.account_id, category_id: last.category_id, type, cadence: series.cadence,
        ...anchorOf(dates, series.cadence), start_date: dates[0], amount_varies: series.varies, rows: series.rows,
        expected_cents: series.varies ? Math.sign(last.amount_cents) * median(recent) : last.amount_cents,
      });
    }
  }
  return candidates;
}
