import { createHash } from "node:crypto";
import { valueCents, type SecurityType } from "../../lib/investments.ts";
import { addDays, addMonths, today as localDay } from "../../lib/dates.ts";
import { ProviderError } from "./transaction-provider.ts";
import type { ConnectStart, ProviderAccount, ProviderAdapter, ProviderHolding, ProviderTransaction, StoredRow } from "./transaction-provider.ts";

const SCENARIOS = ["healthy", "reauth", "outage"];
const DAY = 86_400_000;

const MERCHANTS: [string, string][] = [
  ["Greenleaf Market", "groceries"], ["Corner Pantry", "groceries"], ["Harvest Basket", "groceries"], ["Fresh Fork Grocers", "groceries"],
  ["Copper Kettle Cafe", "dining"], ["Basil & Brine", "dining"], ["Noodle Lantern", "dining"], ["Union Street Pizza", "dining"],
  ["Ridgeline Fuel", "fuel"], ["Pumpkin Road Gas", "fuel"], ["Northstar Petrol", "fuel"],
  ["Birchwood Goods", "shopping"], ["Lumen Home Supply", "shopping"], ["Paperkite Books", "shopping"], ["Tandem Outfitters", "shopping"],
  ["Metro Transit Pass", "transport"], ["Swift Cab", "taxi"], ["Parkwell Garage", "parking"],
  ["Brightwater Utilities", "water"], ["Skyline Internet", "internet"], ["Evergreen Power", "utilities"],
  ["Starlight Cinema", "entertainment"], ["Playbox Streaming", "entertainment"], ["Quarry Climbing Gym", "entertainment"], ["Velvet Vinyl Records", "entertainment"],
];

// Fixed day of the month and amount, so that they read as recurring charges.
const SUBSCRIPTIONS: { id: string; dom: number; name: string; category: string; cents: number }[] = [
  { id: "gym", dom: 2, name: "Ironclad Fitness", category: "fitness", cents: 3900 },
  { id: "stream-video", dom: 7, name: "Moonbeam TV", category: "entertainment", cents: 1599 },
  { id: "stream-music", dom: 12, name: "Tidepool Music", category: "entertainment", cents: 1099 },
  { id: "phone", dom: 18, name: "Signal Peak Mobile", category: "phone", cents: 6500 },
  { id: "insurance", dom: 22, name: "Harborline Insurance", category: "insurance", cents: 11850 },
];

// Fictional securities: quantity, price in cents at the start of 2026, cost per unit in cents, yearly drift and daily swing in thousandths.
const SECURITIES: { id: string; ticker: string; name: string; type: SecurityType; quantity: string; price: number; cost: number; drift: number; swing: number }[] = [
  { id: "broad", ticker: "BRDX", name: "Broadfield Total Market Index", type: "mutual_fund", quantity: "412.5", price: 11240, cost: 9480, drift: 90, swing: 8 },
  { id: "bond", ticker: "HRBD", name: "Hearthside Bond Fund", type: "etf", quantity: "180", price: 7315, cost: 7460, drift: 20, swing: 3 },
  { id: "quarry", ticker: "QRY", name: "Quarry Tool Works", type: "stock", quantity: "36", price: 18450, cost: 14200, drift: 140, swing: 24 },
  { id: "lumen", ticker: "LMNW", name: "Lumen Works", type: "stock", quantity: "52.25", price: 6210, cost: 7050, drift: -60, swing: 30 },
  { id: "cash", ticker: "CASH", name: "Settlement cash", type: "cash", quantity: "1840.55", price: 100, cost: 100, drift: 0, swing: 0 },
];

function demoHoldings(seed: string, now: Date): ProviderHolding[] {
  const today = localDay(now);
  const elapsed = (Date.parse(today) - Date.parse("2026-01-01")) / DAY;
  return SECURITIES.map((item) => {
    const noise = item.swing ? hash(seed, item.id, today) % (2 * item.swing + 1) - item.swing : 0;
    const cents = Math.max(1, Math.round(item.price * (1000 + item.drift * elapsed / 365 + noise) / 1000));
    const price = (cents / 100).toFixed(2);
    return {
      securityId: item.id, ticker: item.ticker, name: item.name, type: item.type, quantity: item.quantity, price,
      valueCents: valueCents(item.quantity, price)!, costBasisCents: valueCents(item.quantity, (item.cost / 100).toFixed(2)), asOf: today,
    };
  });
}

// The demo's own category words, as default category system keys.
const KEYS: Record<string, string> = {
  groceries: "groceries", dining: "restaurants", fuel: "fuel", shopping: "general_shopping", transport: "public_transit", taxi: "taxi",
  parking: "parking_tolls", water: "water", internet: "internet_cable", utilities: "gas_electric", phone: "phone", entertainment: "entertainment",
  fitness: "fitness", buy: "buy", dividend: "dividends", fee: "fees", insurance: "insurance", mortgage: "mortgage", rent: "rent", paycheck: "paychecks", interest: "interest",
  "card payment": "credit_card_payment", "loan payment": "auto_payment", transfer: "transfer",
};

function classified(category: string, { accountKind, amountCents }: StoredRow) {
  // The loan account's side of a payment is a transfer; the spending is on the paying account.
  const categoryKey = category === "loan payment" && accountKind === "loan" && amountCents > 0 ? "transfer" : KEYS[category];
  if (!categoryKey) return undefined;
  const kind: ProviderTransaction["kind"] = categoryKey === "transfer" || categoryKey === "buy" || categoryKey === "credit_card_payment" ? "transfer"
    : categoryKey === "paychecks" || categoryKey === "interest" || categoryKey === "dividends" ? "income" : "expense";
  return { kind, categoryKey };
}

function hash(...parts: (string | number)[]) {
  let h = 2166136261;
  for (const char of parts.join("|")) h = Math.imul(h ^ char.charCodeAt(0), 16777619);
  h ^= h >>> 15;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  return h >>> 0;
}

const day = (date: Date) => date.toISOString().slice(0, 10);

function credentialOf(text: string) {
  try {
    const value = JSON.parse(text);
    if (typeof value.name === "string" && typeof value.seed === "string" && SCENARIOS.includes(value.scenario)) return value;
  } catch {}
  throw new ProviderError("invalid", "The demo credential is not valid");
}

function form(): ConnectStart {
  return {
    kind: "form",
    fields: [
      { name: "name", label: "Bank name", kind: "text", required: true },
      {
        name: "scenario", label: "Scenario", kind: "choice", required: true,
        choices: [
          { value: "healthy", label: "Healthy" }, { value: "reauth", label: "Needs re-authorization" }, { value: "outage", label: "Provider outage" },
        ],
      },
    ],
  };
}

function transactions(seed: string, start: string, end: string, now: Date) {
  const out = { checking: [] as ProviderTransaction[], savings: [] as ProviderTransaction[], card: [] as ProviderTransaction[], loan: [] as ProviderTransaction[],
    brokerage: [] as ProviderTransaction[], mortgage: [] as ProviderTransaction[] };
  const today = localDay(now);
  const prefix = seed.slice(0, 12) + ":";
  const todayMs = Date.parse(today + "T00:00:00Z");
  const first = Date.parse(start + "T00:00:00Z"), last = Math.min(Date.parse(end + "T00:00:00Z"), todayMs);
  for (let ms = first; ms <= last; ms += DAY) {
    const date = day(new Date(ms));
    const dom = Number(date.slice(8));
    const pending = (todayMs - ms) / DAY < 2;
    const add = (to: ProviderTransaction[], id: string, description: string, amountCents: number, kind: ProviderTransaction["kind"], extra: Partial<ProviderTransaction> = {}) =>
      to.push({ externalId: `${prefix}${id}:${date}`, date, description, amountCents, kind, pending: pending && !extra.activity, ...extra });
    if (dom === 15 || dom === 28) add(out.checking, "pay" + dom, "Acme Corp Payroll", 245000 + (hash(seed, "pay") % 50) * 100, "income", { category: "paycheck" });
    if (dom === 1) add(out.checking, "rent", "Maple Court Rent", -(150000 + (hash(seed, "rent") % 10) * 5000), "expense", { category: "rent" });
    if (dom === 10) {
      const amount = 40000 + (hash(seed, date, "card") % 30) * 1000;
      add(out.checking, "cardpay-out", "Card payment", -amount, "transfer", { category: "card payment" });
      add(out.card, "cardpay-in", "Payment received", amount, "transfer", { category: "card payment" });
    }
    if (dom === 5) {
      add(out.checking, "loanpay-out", "Auto loan payment", -32000, "expense", { category: "loan payment" });
      add(out.loan, "loanpay-in", "Payment received", 32000, "transfer", { category: "loan payment" });
    }
    for (const item of SUBSCRIPTIONS) {
      if (dom === item.dom) add(out.card, item.id, item.name, -item.cents, "expense", { counterparty: item.name, category: item.category });
    }
    if (date.slice(5) === "11-09") {
      add(out.card, "membership", "Summit Club annual membership", -12900, "expense", { counterparty: "Summit Club", category: "shopping" });
    }
    if (dom === 3) {
      const payment = 120000 + (hash(seed, "mortgage") % 20) * 1000;
      add(out.checking, "mortgage", "Hearthstone Home Loan", -payment, "expense", { counterparty: "Hearthstone Home Loan", category: "mortgage" });
      add(out.mortgage, "mortgage-in", "Payment received", payment, "transfer", { category: "loan payment" });
    }
    if (dom === 20) {
      add(out.checking, "invest-out", "Transfer to brokerage", -50000, "transfer", { category: "transfer" });
      add(out.brokerage, "invest-in", "Contribution", 50000, "transfer", { category: "transfer", activity: "contribution" });
    }
    if (dom === 21) add(out.brokerage, "buy", "Buy Broadfield Total Market Index", -45000, "transfer", { category: "buy", activity: "trade" });
    if (dom === 26 && Number(date.slice(5, 7)) % 3 === 0) {
      add(out.brokerage, "dividend", "Broadfield dividend", 9000 + (hash(seed, date, "dividend") % 3000), "income", { category: "dividend", activity: "dividend" });
      add(out.brokerage, "fee", "Account fee", -500, "expense", { category: "fee", activity: "fee" });
    }
    if (dom === 16) {
      const amount = 20000 + (hash(seed, "save") % 6) * 5000;
      add(out.checking, "save-out", "Transfer to savings", -amount, "transfer", { category: "transfer" });
      add(out.savings, "save-in", "Transfer from checking", amount, "transfer", { category: "transfer" });
    }
    if (dom === 27 && Number(date.slice(5, 7)) % 3 === 0) {
      add(out.savings, "interest", "Interest paid", 1800 + (hash(seed, date, "interest") % 900), "income", { category: "interest" });
    }
    const count = hash(seed, date, "count") % 5;
    for (let i = 0; i < count; i++) {
      const [name, category] = MERCHANTS[hash(seed, date, i, "merchant") % MERCHANTS.length];
      add(out.card, "buy" + i, name, -(500 + hash(seed, date, i, "amount") % 9500), "expense", { counterparty: name, category });
    }
    if (hash(seed, date, "refund") % 40 === 0) {
      const [name, category] = MERCHANTS[hash(seed, date, "refund-merchant") % MERCHANTS.length];
      add(out.card, "refund", name + " refund", 500 + hash(seed, date, "refund-amount") % 4000, "expense", { counterparty: name, category });
    }
  }
  if (start <= today && today <= end) {
    out.card.push({ externalId: `${prefix}hold:${today}`, date: today, description: "Pending hold", amountCents: -5000, kind: "expense", pending: true });
  }
  const kinds = { checking: "bank", savings: "bank", card: "credit_card", loan: "loan", brokerage: "investment", mortgage: "loan" } as const;
  for (const name of Object.keys(kinds) as (keyof typeof kinds)[]) {
    for (const row of out[name]) {
      if (row.category) row.categoryKey = classified(row.category, { accountKind: kinds[name], amountCents: row.amountCents })?.categoryKey;
    }
  }
  return out;
}

export const demo: ProviderAdapter = {
  key: "demo",
  settings: [],
  classifyStored: classified,
  async beginConnect() {
    return form();
  },
  async completeConnect(_ctx, payload, existingCredential) {
    const input = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (name.length < 1 || name.length > 60) throw new ProviderError("invalid", "Bank name must be 1 to 60 characters");
    if (typeof input.scenario !== "string" || !SCENARIOS.includes(input.scenario)) throw new ProviderError("invalid", "Choose a scenario");
    const seed = existingCredential ? credentialOf(existingCredential).seed : createHash("sha256").update(name).digest("hex");
    return { credential: JSON.stringify({ name, scenario: input.scenario, seed }), label: name };
  },
  async fetchAccounts(ctx, credential, window): Promise<ProviderAccount[]> {
    const { name, scenario, seed } = credentialOf(credential);
    if (scenario === "reauth") throw new ProviderError("auth", "The demo bank needs to be re-authorized");
    if (scenario === "outage") throw new ProviderError("unavailable", "The demo bank is unavailable");
    const id = (kind: string) => `${seed.slice(0, 12)}-${kind}`;
    const rows = transactions(seed, window.start, window.end, ctx.now);
    const four = (kind: string) => String(hash(seed, kind, "four") % 10000).padStart(4, "0");
    const base = (kind: string, floor: number, span: number) => floor + (hash(seed, kind, "balance") % span) * 100;
    const account = (externalId: string, label: string, kind: ProviderAccount["kind"], subtype: string, balanceCents: number,
      list: ProviderTransaction[], creditLimitCents?: number): ProviderAccount =>
      ({ externalId, name: label, kind, subtype, currency: "USD", balanceCents, institution: name, lastFour: four(externalId),
        transactions: list, ...(creditLimitCents ? { creditLimitCents } : {}) });
    // Debt terms move with the calendar, so the next due date is always ahead.
    const today = localDay(ctx.now);
    const dueOn = (dom: number) => {
      const month = Number(today.slice(8)) <= dom ? today.slice(0, 7) : addMonths(today.slice(0, 7), 1);
      return `${month}-${String(dom).padStart(2, "0")}`;
    };
    const cardBalance = base("card", 40000, 1500);
    const holdings = demoHoldings(seed, ctx.now);
    const invested = holdings.reduce((sum, item) => sum + item.valueCents, 0);
    return [
      account(id("checking"), "Everyday Checking", "bank", "checking", base("checking", 300000, 2000), rows.checking),
      account(id("savings"), "Rainy Day Savings", "bank", "savings", base("savings", 1200000, 5000), rows.savings),
      { ...account(id("card"), "Rewards Card", "credit_card", "credit_card", cardBalance, rows.card, 750000), liability: {
        aprBps: 2199, minimumPaymentCents: 3500, statementBalanceCents: cardBalance, statementDate: addDays(dueOn(21), -25), nextDueDate: dueOn(21), overdue: false,
      } },
      account(id("loan"), "Auto Loan", "loan", "auto", base("loan", 1500000, 3000), rows.loan),
      { ...account(id("brokerage"), "Brokerage", "investment", "brokerage", invested, rows.brokerage), holdings },
      { ...account(id("mortgage"), "Home Mortgage", "loan", "mortgage", base("mortgage", 24000000, 5000), rows.mortgage), liability: {
        aprBps: 585, minimumPaymentCents: 120000 + (hash(seed, "mortgage") % 20) * 1000, nextDueDate: dueOn(3), overdue: false,
      } },
    ];
  },
};
