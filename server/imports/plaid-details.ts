import { today } from "../../lib/dates.ts";
import { formatDecimal, parseDecimal, valueCents, type SecurityType } from "../../lib/investments.ts";
import { call, cents, invalid, negate, object, text, type Json } from "./plaid-client.ts";
import { ProviderError } from "./transaction-provider.ts";
import type {
  Activity, FetchWindow, ProviderAccount, ProviderContext, ProviderHolding, ProviderLiability, ProviderNotice, ProviderTransaction,
} from "./transaction-provider.ts";

// Investments and liabilities are extras: nothing here may fail a sync.

export const detailProducts = ["investments", "liabilities"];

const PAGE = 500;
const MAX_PAGES = 40;
// The bank or the item does not offer this, which is not a fault to report.
const UNSUPPORTED = /: (PRODUCTS_NOT_SUPPORTED|NO_INVESTMENT_ACCOUNTS|NO_LIABILITY_ACCOUNTS|NO_INVESTMENT_AUTH_ACCOUNTS)$/;

const TYPES: Record<string, SecurityType> = {
  cash: "cash", cryptocurrency: "crypto", derivative: "option", equity: "stock", etf: "etf", "fixed income": "bond", loan: "other",
  "mutual fund": "mutual_fund", other: "other",
};

type Build = (raw: unknown) => ProviderAccount;

export function itemProducts(item: unknown) {
  const value = object(item);
  const lists = [value?.products, value?.billed_products, value?.consented_products];
  return new Set(lists.flatMap((list) => Array.isArray(list) ? list.filter((entry): entry is string => typeof entry === "string") : []));
}

const list = (value: unknown) => {
  if (!Array.isArray(value)) throw invalid("Plaid returned an unreadable response");
  return value as unknown[];
};

const day = (value: unknown) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;

const decimal = (value: unknown) => {
  const scaled = typeof value === "number" && Number.isFinite(value) ? parseDecimal(value.toFixed(10)) : null;
  if (scaled === null) throw invalid("Plaid returned an invalid number");
  return formatDecimal(scaled);
};

const optionalCents = (value: unknown) => value === null || value === undefined ? undefined : cents(value);

/** The response's accounts of one sort, added to the list when the transactions call did not name them. */
function merge(response: Json, accounts: Map<string, ProviderAccount>, build: Build, wanted: ProviderAccount["kind"]) {
  const found: ProviderAccount[] = [];
  for (const raw of list(response.accounts)) {
    let built: ProviderAccount;
    try {
      built = build(raw);
    } catch {
      // An account that cannot be read, such as one with no ISO currency, is left out.
      continue;
    }
    if (built.kind !== wanted) continue;
    let target = accounts.get(built.externalId);
    if (!target) accounts.set(built.externalId, target = { ...built, supplementary: true });
    found.push(target);
  }
  return found;
}

function securities(response: Json) {
  return new Map(list(response.securities).flatMap((raw) => {
    const row = object(raw), id = text(row?.security_id);
    return row && id ? [[id, row] as const] : [];
  }));
}

async function holdings(ctx: ProviderContext, accessToken: string, accounts: Map<string, ProviderAccount>, build: Build) {
  const response = await call(ctx, "/investments/holdings/get", { access_token: accessToken });
  const known = securities(response);
  const byAccount = new Map<string, Map<string, ProviderHolding>>();
  for (const raw of list(response.holdings)) {
    const row = object(raw), accountId = text(row?.account_id), securityId = text(row?.security_id);
    if (!row || !accountId || !securityId) throw invalid("Plaid returned an invalid holding");
    const account = object(list(response.accounts).find((item) => object(item)?.account_id === accountId));
    // Another currency cannot be added up with the account's; its value shows in the unmatched remainder.
    if (!row.iso_currency_code || row.iso_currency_code !== object(account?.balances)?.iso_currency_code) continue;
    const security = known.get(securityId);
    const quantity = decimal(row.quantity), price = decimal(row.institution_price);
    const value = optionalCents(row.institution_value) ?? valueCents(quantity, price);
    if (value === null) throw invalid("Plaid returned an invalid holding");
    const cost = optionalCents(row.cost_basis);
    const held = byAccount.get(accountId) ?? new Map<string, ProviderHolding>();
    byAccount.set(accountId, held);
    const before = held.get(securityId);
    const ticker = text(security?.ticker_symbol);
    // One security can be listed more than once in an account.
    held.set(securityId, {
      securityId, ...(ticker ? { ticker } : {}), name: text(security?.name) ?? ticker ?? "Unnamed security",
      // Plaid marks some coins as cash equivalents too.
      type: security?.is_cash_equivalent === true && security.type !== "cryptocurrency" ? "cash" : TYPES[String(security?.type)] ?? "other",
      quantity: before ? formatDecimal(parseDecimal(before.quantity)! + parseDecimal(quantity)!) : quantity,
      price, valueCents: value + (before?.valueCents ?? 0),
      costBasisCents: before && (before.costBasisCents === null || cost === undefined) ? null : cost === undefined ? null : cost + (before?.costBasisCents ?? 0),
      asOf: day(row.institution_price_as_of) ?? today(ctx.now),
    });
  }
  for (const account of merge(response, accounts, build, "investment")) {
    account.holdings = [...byAccount.get(account.externalId)?.values() ?? []];
  }
}

const CASH: Record<string, Activity> = {
  contribution: "contribution", deposit: "contribution", withdrawal: "withdrawal", dividend: "dividend", "qualified dividend": "dividend",
  "non-qualified dividend": "dividend", "long-term capital gain": "dividend", "short-term capital gain": "dividend", interest: "interest",
  "interest receivable": "interest", tax: "tax", "tax withheld": "tax", "non-resident tax": "tax",
  "account fee": "fee", "fund fee": "fee", "legal fee": "fee", "management fee": "fee", "margin expense": "fee", "miscellaneous fee": "fee",
  "transfer fee": "fee", "trust fee": "fee",
};

function activityOf(type: string, subtype: string, amountCents: number): Activity {
  // A payroll contribution can arrive as the purchase it paid for.
  if (subtype === "contribution") return "contribution";
  if (type === "buy" || type === "sell") return "trade";
  if (CASH[subtype]) return CASH[subtype];
  if (type === "fee") return "fee";
  if (["split", "merger", "spin off", "stock distribution", "adjustment", "return of principal", "trade", "exercise", "assignment", "expire"].includes(subtype)) return "trade";
  return amountCents > 0 ? "contribution" : "withdrawal";
}

function filed(activity: Activity, amountCents: number): Pick<ProviderTransaction, "kind" | "categoryKey"> {
  if (activity === "dividend") return { kind: "income", categoryKey: "dividends" };
  if (activity === "interest") return { kind: "income", categoryKey: "interest" };
  if (activity === "fee") return { kind: "expense", categoryKey: "fees" };
  if (activity === "tax") return { kind: "expense", categoryKey: "taxes" };
  return { kind: "transfer", categoryKey: activity === "trade" ? amountCents < 0 ? "buy" : "sell" : "transfer" };
}

type Moved = { accountId: string; type: string; subtype: string; row: ProviderTransaction };

function movement(raw: unknown): Moved | null {
  const row = object(raw);
  const externalId = text(row?.investment_transaction_id), accountId = text(row?.account_id), date = day(row?.date);
  if (!row || !externalId || !accountId || !date) throw invalid("Plaid returned an invalid investment transaction");
  const type = String(row.type), subtype = String(row.subtype);
  // Plaid's amount is positive when cash leaves the account.
  let amountCents = negate(cents(row.amount));
  if (type === "cancel" || amountCents === 0) return null;
  const activity = activityOf(type, subtype, amountCents);
  if (activity === "contribution") amountCents = Math.abs(amountCents);
  return {
    accountId, type, subtype,
    row: {
      externalId: "investment:" + externalId, date, description: text(row.name) ?? "Investment transaction", amountCents,
      pending: false, activity, ...filed(activity, amountCents),
    },
  };
}

const near = (a: Moved, b: Moved) => a.accountId === b.accountId && a.row.amountCents === b.row.amountCents &&
  Math.abs(Date.parse(a.row.date) - Date.parse(b.row.date)) <= 5 * 86_400_000;

async function activity(ctx: ProviderContext, accessToken: string, window: FetchWindow, accounts: Map<string, ProviderAccount>, build: Build) {
  const raw: unknown[] = [];
  let first: Json | undefined;
  for (let page = 0; ; page++) {
    if (page >= MAX_PAGES) throw invalid("Plaid returned too many pages of investment transactions");
    const response = await call(ctx, "/investments/transactions/get", {
      access_token: accessToken, start_date: window.historyStart ?? window.start, end_date: window.end, options: { count: PAGE, offset: raw.length },
    });
    first ??= response;
    const batch = list(response.investment_transactions), total = Number(response.total_investment_transactions);
    if (!Number.isSafeInteger(total) || total < 0) throw invalid("Plaid returned an unreadable response");
    raw.push(...batch);
    if (raw.length >= total) break;
    if (!batch.length) throw invalid("Plaid returned fewer transactions than it reported");
  }
  const seen = new Set<string>();
  const moved: Moved[] = [];
  for (const item of raw) {
    const found = movement(item);
    if (!found || seen.has(found.row.externalId)) continue;
    seen.add(found.row.externalId);
    moved.push(found);
  }
  // Money reported both as arriving and as the purchase it paid for counts once.
  const cash = moved.filter((item) => item.type !== "buy" && item.row.activity === "contribution");
  for (const item of moved) {
    if (item.type !== "buy" || item.row.activity !== "contribution") continue;
    const match = cash.findIndex((other) => near(item, other));
    if (match < 0) continue;
    cash.splice(match, 1);
    const amountCents = -item.row.amountCents;
    Object.assign(item.row, { activity: "trade", amountCents, ...filed("trade", amountCents) });
  }
  const targets = new Map(merge(first!, accounts, build, "investment").map((account) => [account.externalId, account]));
  for (const item of moved) {
    const target = targets.get(item.accountId) ?? accounts.get(item.accountId);
    if (target?.kind !== "investment") continue;
    if (!target.transactions.some((row) => row.externalId === item.row.externalId)) target.transactions.push(item.row);
  }
}

// A rate is a percentage with two decimals, which in hundredths is basis points.
const rate = (value: unknown) => typeof value === "number" && value >= 0 && value <= 1000 ? cents(value) : undefined;

function terms(fields: Record<keyof ProviderLiability, unknown>): ProviderLiability {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined && value !== null)) as ProviderLiability;
}

async function liabilities(ctx: ProviderContext, accessToken: string, accounts: Map<string, ProviderAccount>) {
  const response = await call(ctx, "/liabilities/get", { access_token: accessToken });
  const found = object(response.liabilities);
  if (!found) throw invalid("Plaid returned an unreadable response");
  const parsed: [string, ProviderLiability][] = [];
  // Only the fields named here are read: the response also carries account numbers and addresses.
  for (const sort of ["credit", "mortgage", "student"] as const) {
    for (const raw of list(found[sort] ?? [])) {
      const row = object(raw), accountId = text(row?.account_id);
      if (!row || !accountId) continue;
      const aprs = sort === "credit" && Array.isArray(row.aprs) ? row.aprs.map(object) : [];
      const apr = aprs.find((item) => item?.apr_type === "purchase_apr") ?? aprs[0];
      parsed.push([accountId, terms({
        aprBps: rate(sort === "credit" ? apr?.apr_percentage : sort === "mortgage" ? object(row.interest_rate)?.percentage : row.interest_rate_percentage),
        minimumPaymentCents: optionalCents(sort === "mortgage" ? row.next_monthly_payment : row.minimum_payment_amount),
        statementBalanceCents: optionalCents(row.last_statement_balance),
        statementDate: day(row.last_statement_issue_date),
        nextDueDate: day(row.next_payment_due_date),
        overdue: typeof row.is_overdue === "boolean" ? row.is_overdue
          : typeof row.past_due_amount === "number" ? row.past_due_amount > 0 : undefined,
      })]);
    }
  }
  for (const [accountId, liability] of parsed) {
    const account = accounts.get(accountId);
    if (account) account.liability = liability;
  }
}

async function attempt(part: ProviderNotice["part"], what: string, affected: () => ProviderAccount[], work: () => Promise<void>) {
  try {
    await work();
  } catch (error) {
    const message = error instanceof ProviderError ? error.message : "";
    if (UNSUPPORTED.test(message)) return;
    const reason = message.startsWith("Plaid") ? ` (${message})` : "";
    for (const account of affected()) account.notices = [...account.notices ?? [], { part, message: `${what} could not be fetched${reason}` }];
  }
}

export async function addDetails(ctx: ProviderContext, accessToken: string, window: FetchWindow, accounts: Map<string, ProviderAccount>,
  products: Set<string>, build: Build) {
  const of = (...kinds: ProviderAccount["kind"][]) => () => [...accounts.values()].filter((account) => kinds.includes(account.kind));
  // A notice needs an account to ride on, even when the failed call was the one that would have listed it.
  const affected = (...kinds: ProviderAccount["kind"][]) => () => of(...kinds)().length ? of(...kinds)() : [...accounts.values()].slice(0, 1);
  if (products.has("investments")) {
    await attempt("holdings", "Investment holdings", affected("investment"), () => holdings(ctx, accessToken, accounts, build));
    await attempt("activity", "Investment transactions", affected("investment"), () => activity(ctx, accessToken, window, accounts, build));
  }
  if (products.has("liabilities") && of("credit_card", "loan")().length) {
    await attempt("liability", "Card and loan details", affected("credit_card", "loan"), () => liabilities(ctx, accessToken, accounts));
  }
}
