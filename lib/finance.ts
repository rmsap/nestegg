export const transfer = "Transfer";
export const uncategorized = "Uncategorized";
export const income = "Income";

const formatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

export function money(cents: number) {
  return formatter.format(cents / 100);
}

export function parseLimit(value: FormDataEntryValue | null) {
  if (typeof value !== "string" || !/^\d{1,7}(\.\d{1,2})?$/.test(value)) {
    return null;
  }
  const [whole, decimal = ""] = value.split(".");
  const cents = Number(whole) * 100 + Number(decimal.padEnd(2, "0"));
  return cents <= 100_000_000 ? cents : null;
}

/** Money in carries a plus sign; money out reads plain. */
export function signedMoney(cents: number) {
  return cents > 0 ? "+" + money(cents) : money(Math.abs(cents));
}

/** Percent change against a baseline, to one decimal, or null when there is no baseline. */
export function percentChange(change: number, from: number) {
  if (from === 0) return null;
  const tenths = Math.round(Math.abs(change) * 1000 / Math.abs(from));
  return (change < 0 ? -tenths : tenths) / 10;
}

/** How full a bar is, from 0 to 1, and whether the limit is passed. */
export function progress(value: number, limit: number) {
  const over = value > Math.max(limit, 0);
  const fraction = limit > 0 ? Math.min(Math.max(value / limit, 0), 1) : over ? 1 : 0;
  return { fraction, over };
}
