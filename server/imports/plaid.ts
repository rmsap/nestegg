import { plaidCategory } from "./plaid-categories.ts";
import { call, cents, invalid, negate, NOT_READY, object, text, type Json } from "./plaid-client.ts";
import { addDetails, detailProducts, itemProducts } from "./plaid-details.ts";
import { ProviderError } from "./transaction-provider.ts";
import type { ProviderAccount, ProviderAdapter, ProviderContext, ProviderTransaction } from "./transaction-provider.ts";

type Credential = { accessToken: string; itemId: string; institution: string };

const PAGE = 500;
const MAX_PAGES = 60;
const KINDS: Record<string, ProviderAccount["kind"]> = { depository: "bank", credit: "credit_card", loan: "loan", investment: "investment", brokerage: "investment" };
const SUBTYPES: Record<string, string> = {
  checking: "checking", savings: "savings", "money market": "money_market", cd: "cd", "cash management": "checking",
  "credit card": "credit_card", "line of credit": "line_of_credit",
  brokerage: "brokerage", "401k": "retirement_401k", ira: "ira", roth: "roth_ira", hsa: "hsa", "529": "college_529", "crypto exchange": "crypto",
  mortgage: "mortgage", auto: "auto", student: "student", consumer: "personal", "home equity": "home_equity",
};
const LOW = new Set(["low", "unknown"]);

// Plaid answers PRODUCT_NOT_READY for a few seconds after a new link.
export const notReadyRetry = { attempts: 5, delayMs: 3000 };

async function firstPage(ctx: ProviderContext, body: Json) {
  for (let left = notReadyRetry.attempts; ; left--) {
    try {
      return await call(ctx, "/transactions/get", body);
    } catch (error) {
      if (!(error instanceof ProviderError) || error.message !== NOT_READY || left <= 0) throw error;
      await new Promise((resolve) => setTimeout(resolve, notReadyRetry.delayMs));
    }
  }
}

function credentialOf(value: string): Credential {
  try {
    const parsed = object(JSON.parse(value));
    const accessToken = text(parsed?.accessToken), itemId = text(parsed?.itemId), institution = text(parsed?.institution);
    if (accessToken && itemId && institution) return { accessToken, itemId, institution };
  } catch {}
  throw invalid("The Plaid credential is not valid");
}

function entry(raw: unknown, kind: ProviderAccount["kind"]): ProviderTransaction {
  const row = object(raw);
  const externalId = text(row?.transaction_id), date = text(row?.date);
  if (!row || !externalId || !date) throw invalid("Plaid returned an invalid transaction");
  const amountCents = negate(cents(row.amount));
  const primary = text(object(row.personal_finance_category)?.primary);
  const detailed = text(object(row.personal_finance_category)?.detailed);
  const pendingId = text(row.pending_transaction_id);
  const counterparty = text(row.merchant_name);
  const category = detailed ?? primary;
  const confidence = text(object(row.personal_finance_category)?.confidence_level)?.toLowerCase();
  const merchantId = text(row.merchant_entity_id), authorized = text(row.authorized_date);
  return {
    externalId, date, description: text(row.name) ?? counterparty ?? "Transaction", amountCents,
    ...plaidCategory(category, { accountKind: kind, amountCents }),
    pending: row.pending === true,
    ...(confidence ? { confidence, lowConfidence: LOW.has(confidence) } : {}),
    ...(merchantId ? { merchantId } : {}),
    ...(authorized && /^\d{4}-\d{2}-\d{2}$/.test(authorized) ? { authorizedDate: authorized } : {}),
    ...(counterparty ? { counterparty } : {}),
    ...(category ? { category } : {}),
    ...(pendingId && pendingId !== externalId ? { replaces: pendingId } : {}),
  };
}

function account(raw: unknown, institution: string): ProviderAccount {
  const row = object(raw), balances = object(row?.balances);
  const externalId = text(row?.account_id), name = text(row?.name) ?? text(row?.official_name);
  if (!row || !balances || !externalId || !name) throw invalid("Plaid returned an invalid account");
  const currency = text(balances.iso_currency_code);
  if (!currency) throw invalid("Plaid account has no ISO currency");
  const balance = balances.current ?? balances.available;
  const lastFour = text(row.mask);
  const subtype = SUBTYPES[String(row.subtype)];
  const kind = KINDS[String(row.type)] ?? "other";
  return {
    externalId, name, kind, currency, institution, transactions: [],
    balanceCents: balance === null || balance === undefined ? null : cents(balance),
    ...(lastFour ? { lastFour } : {}),
    ...(subtype ? { subtype } : {}),
    ...(kind === "credit_card" && typeof balances.limit === "number" && balances.limit >= 0 ? { creditLimitCents: cents(balances.limit) } : {}),
  };
}

// Products the item already has are not asked for again.
async function detailConsent(ctx: ProviderContext, accessToken: string) {
  let held = new Set<string>();
  try {
    held = itemProducts((await call(ctx, "/item/get", { access_token: accessToken })).item);
  } catch {}
  const wanted = detailProducts.filter((product) => !held.has(product));
  return { ...(wanted.length ? { additional_consented_products: wanted } : {}), update: { account_selection_enabled: true } };
}

export const plaid: ProviderAdapter = {
  key: "plaid",
  settings: [
    { name: "clientId", label: "Client ID", kind: "text", required: true },
    { name: "secret", label: "Secret", kind: "secret", required: true },
    {
      name: "environment", label: "Environment", kind: "choice", required: true,
      choices: [{ value: "sandbox", label: "Sandbox" }, { value: "production", label: "Production" }],
    },
    { name: "redirectUri", label: "OAuth redirect URI", kind: "text", required: false },
  ],
  addsDetails: true,
  removalNote: (settings) => settings.environment === "production"
    ? "Plaid's free plan does not give the slot back. Re-authorize instead to fix a sign-in" : null,
  async beginConnect(ctx, existingCredential, options) {
    const update = existingCredential !== undefined;
    const base = {
      client_name: "Nestegg", language: "en", country_codes: ["US"], user: { client_user_id: "nestegg-owner" },
      ...(ctx.settings.redirectUri ? { redirect_uri: ctx.settings.redirectUri } : {}),
    };
    let response: Json;
    if (update) {
      const access_token = credentialOf(existingCredential).accessToken;
      response = await call(ctx, "/link/token/create", { ...base, access_token, ...(options?.details ? await detailConsent(ctx, access_token) : {}) });
    } else {
      const create = { ...base, products: ["transactions"], transactions: { days_requested: 730 } };
      try {
        response = await call(ctx, "/link/token/create", { ...create, optional_products: detailProducts });
      } catch (error) {
        // A Plaid account without access to the optional products still has to be able to connect a bank.
        if (!(error instanceof ProviderError) || error.kind !== "invalid") throw error;
        response = await call(ctx, "/link/token/create", create);
      }
    }
    const linkToken = text(response.link_token);
    if (!linkToken) throw invalid("Plaid returned an unreadable response");
    return { kind: "widget", widget: "plaid-link", params: { linkToken, mode: update ? "update" : "create" } };
  },
  async completeConnect(ctx, payload, existingCredential) {
    const input = object(payload);
    const publicToken = text(input?.publicToken), name = input?.institutionName;
    if (!input || !publicToken || (name !== undefined && typeof name !== "string") || Object.keys(input).some((field) => field !== "publicToken" && field !== "institutionName")) {
      throw invalid("Plaid sign-in did not return a public token");
    }
    if (existingCredential !== undefined) return { credential: existingCredential, label: credentialOf(existingCredential).institution };
    const response = await call(ctx, "/item/public_token/exchange", { public_token: publicToken });
    const accessToken = text(response.access_token), itemId = text(response.item_id);
    if (!accessToken || !itemId) throw invalid("Plaid returned an unreadable response");
    const institution = (name ?? "").trim().slice(0, 80) || "Plaid";
    return { credential: JSON.stringify({ accessToken, itemId, institution }), label: institution };
  },
  async fetchAccounts(ctx, credential, window) {
    const { accessToken, institution } = credentialOf(credential);
    let accounts = new Map<string, ProviderAccount>();
    let products = new Set<string>();
    const raw: unknown[] = [];
    for (let page = 0, total = 0; ; page++) {
      if (page >= MAX_PAGES) throw invalid("Plaid returned too many pages of transactions");
      const body = {
        access_token: accessToken, start_date: window.start, end_date: window.end, options: { count: PAGE, offset: raw.length, personal_finance_category_version: "v2" },
      };
      const response = page === 0 ? await firstPage(ctx, body) : await call(ctx, "/transactions/get", body);
      const batch = response.transactions, listed = response.accounts;
      total = Number(response.total_transactions);
      if (!Array.isArray(batch) || !Array.isArray(listed) || !Number.isSafeInteger(total) || total < 0) throw invalid("Plaid returned an unreadable response");
      if (page === 0) {
        accounts = new Map(listed.map((item) => account(item, institution)).map((item) => [item.externalId, item]));
        products = itemProducts(response.item);
      }
      raw.push(...batch);
      if (raw.length >= total) break;
      if (!batch.length) throw invalid("Plaid returned fewer transactions than it reported");
    }
    const seen = new Set<string>();
    for (const item of raw) {
      const target = accounts.get(String(object(item)?.account_id));
      if (!target) throw invalid("Plaid returned a transaction for an unknown account");
      const row = entry(item, target.kind);
      if (seen.has(row.externalId)) continue;
      seen.add(row.externalId);
      target.transactions.push(row);
    }
    await addDetails(ctx, accessToken, window, accounts, products, (value) => account(value, institution));
    return [...accounts.values()];
  },
  classifyStored: plaidCategory,
  async disconnect(ctx, credential) {
    await call(ctx, "/item/remove", { access_token: credentialOf(credential).accessToken });
  },
};
