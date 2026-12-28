import { addDays } from "../lib/dates.ts";
import { valueCents } from "../lib/investments.ts";
import { saveHolding, saveSecurity } from "../server/investments/store.ts";

// Account, ticker, name, type, quantity, price a week ago, price now, total cost in cents.
const HOLDINGS = [
  [4, "BRDX", "Broadfield Total Market Index", "mutual_fund", "28.5", "111.80", "113.25", 268000],
  [4, "QRY", "Quarry Tool Works", "stock", "9", "188.10", "181.40", 140000],
  [4, "HRBD", "Hearthside Bond Fund", "etf", "12", "73.05", "73.20", 89500],
  [8, "BRDX", "Broadfield Total Market Index", "mutual_fund", "74", "111.80", "113.25", 702000],
  [8, "LMNW", "Lumen Works", "stock", "41.25", "59.30", "63.85", 279000],
];

/** Each account keeps some value that no holding covers, as cash would. */
export function seedHoldings(db, today) {
  for (const [account, ticker, name, type, quantity, before, price, cost] of HOLDINGS) {
    const securityId = saveSecurity(db, 1, "manual:" + ticker.toLowerCase(), ticker, name, type);
    const save = (date, at) => saveHolding(db, account,
      { securityId, quantity, price: at, valueCents: valueCents(quantity, at), costBasisCents: cost, asOf: date }, date);
    save(addDays(today, -7), before);
    save(today, price);
  }
}
