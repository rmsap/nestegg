import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { updateAccount } from "../accounts/mutations.ts";
import { findAccount } from "../accounts/queries.ts";
import { beginConnection, completeConnection, createConnection, setConnectionEnabled } from "../connections/mutations.ts";
import { connectionList } from "../connections/queries.ts";
import { initialize } from "../db/migrations.ts";
import { createRecurring, recurringProgress } from "../goals/recurring.ts";
import { portfolio } from "../investments/queries.ts";
import { demo } from "./demo.ts";
import { plaid } from "./plaid.ts";
import { setProviderSettings } from "./provider-settings.ts";
import { syncConnection } from "./sync.ts";

const T0 = new Date("2026-11-10T12:00:00.000Z");
const settings = { clientId: "cid_abc123", secret: "sec_xyz789", environment: "sandbox" };
const credential = JSON.stringify({ accessToken: "access-sandbox-tok1", itemId: "item1", institution: "First Platypus" });
const ACCOUNT_NUMBER = "1111222233330000";

const acct = (id, type, subtype, current) => ({
  account_id: id, name: id, official_name: null, mask: "1234", type, subtype, balances: { current, available: null, iso_currency_code: "USD" },
});
const BANK = acct("checking", "depository", "checking", 100);
const CARD = acct("card", "credit", "credit card", 410);
const HOME = acct("home", "loan", "mortgage", 250000);
const SCHOOL = acct("school", "loan", "student", 9000);
const BROKER = acct("broker", "investment", "brokerage", 5000);

const bankRow = {
  transaction_id: "b1", account_id: "checking", date: "2026-11-05", name: "Market", merchant_name: null, amount: 12.34, pending: false,
  pending_transaction_id: null, personal_finance_category: { primary: "FOOD_AND_DRINK", detailed: "FOOD_AND_DRINK_GROCERIES" },
};
const holding = (security_id, quantity, price, value, cost = null) => ({
  account_id: "broker", security_id, quantity, institution_price: price, institution_value: value, cost_basis: cost,
  institution_price_as_of: "2026-11-09", iso_currency_code: "USD",
});
const SECURITIES = [
  { security_id: "s1", name: "Total Market Fund", ticker_symbol: "TMF", type: "mutual fund", is_cash_equivalent: false },
  { security_id: "s2", name: "Money Fund", ticker_symbol: null, type: "cash", is_cash_equivalent: true },
];
const HOLDINGS = [holding("s1", 10.5, 100, 1050, 900), holding("s2", 250, 1, 250)];
const moved = (investment_transaction_id, type, subtype, amount, date = "2026-11-02", name = `${type} ${subtype}`) =>
  ({ investment_transaction_id, account_id: "broker", security_id: "s1", date, name, quantity: 1, amount, price: 1, fees: 0, type, subtype });
const MOVES = [
  moved("i1", "cash", "contribution", -500, "2026-11-02", "Contribution"),
  moved("i2", "buy", "buy", 500, "2026-11-03", "Total Market Fund"),
  moved("i3", "sell", "sell", -200),
  moved("i4", "cash", "dividend", -25),
  moved("i5", "fee", "management fee", 3),
  moved("i6", "cash", "withdrawal", 40),
  moved("i7", "transfer", "split", 0),
  moved("i8", "buy", "contribution", 75, "2026-10-01", "Payroll purchase"),
];
const LIABILITIES = {
  credit: [{ account_id: "card", account_number: ACCOUNT_NUMBER, aprs: [{ apr_type: "cash_apr", apr_percentage: 29.99 }, { apr_type: "purchase_apr", apr_percentage: 21.49 }],
    is_overdue: false, last_statement_balance: 388.5, last_statement_issue_date: "2026-10-27", minimum_payment_amount: 35, next_payment_due_date: "2026-11-21" }],
  mortgage: [{ account_id: "home", account_number: ACCOUNT_NUMBER, interest_rate: { percentage: 5.875, type: "fixed" }, next_monthly_payment: 1850,
    next_payment_due_date: "2026-12-01", past_due_amount: 120, property_address: { street: "1 Private Lane" } }],
  student: [{ account_id: "school", account_number: ACCOUNT_NUMBER, interest_rate_percentage: 4.5, minimum_payment_amount: 90, is_overdue: null,
    next_payment_due_date: null, last_statement_balance: null, servicer_address: { street: "1 Private Lane" } }],
};

const failure = (code, type = "ITEM_ERROR") => () => ({ status: 400, json: { error_type: type, error_code: code, error_message: "free text" } });

function bank(t, { products = ["transactions", "investments", "liabilities"], accounts = [BANK, CARD, HOME, SCHOOL, BROKER] } = {}) {
  const calls = [];
  const state = { products, accounts, holdings: HOLDINGS, moves: MOVES, liabilities: LIABILITIES, routes: {} };
  const routes = {
    "/transactions/get": () => ({ json: { accounts: state.accounts, transactions: [bankRow], total_transactions: 1, item: { products: state.products } } }),
    "/investments/holdings/get": () => ({ json: { accounts: [BROKER], holdings: state.holdings, securities: SECURITIES } }),
    "/investments/transactions/get": (body) => ({ json: {
      accounts: [BROKER], securities: SECURITIES, total_investment_transactions: state.moves.length,
      investment_transactions: state.moves.slice(body.options.offset, body.options.offset + 3),
    } }),
    "/liabilities/get": () => ({ json: { accounts: [CARD, HOME, SCHOOL], liabilities: state.liabilities } }),
  };
  const request = async (url, init) => {
    const path = new URL(url).pathname, body = JSON.parse(init.body);
    calls.push({ path, body });
    const out = (state.routes[path] ?? routes[path])(body);
    return new Response(JSON.stringify(out.json), { status: out.status ?? 200 });
  };
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  const key = randomBytes(32);
  setProviderSettings(db, 1, key, plaid, settings);
  const id = createConnection(db, 1, key, { provider: "plaid", label: "First Platypus", credential });
  setConnectionEnabled(db, 1, id, true);
  const sync = (days = 0) => syncConnection(db, key, id, plaid, { now: new Date(T0.getTime() + days * 86_400_000), request });
  const rows = (sql) => db.prepare(sql).all().map((row) => ({ ...row }));
  const connection = () => connectionList(db, 1)[0];
  const account = (externalId) => findAccount(db, 1, Number(db.prepare("SELECT id FROM accounts WHERE external_id = ?").get(externalId).id));
  return { db, key, id, request, calls, state, sync, rows, connection, account };
}

const stored = (world) => ({
  holdings: world.rows(`SELECT s.ticker, s.name, s.type, h.quantity, h.price, h.value_cents, h.cost_basis_cents, h.as_of
    FROM holdings h JOIN securities s ON s.id = h.security_id ORDER BY s.name`),
  terms: ["card", "home", "school"].map((id) => {
    const a = world.account(id);
    return [a.apr_bps, a.minimum_payment_cents, a.statement_balance_cents, a.statement_date, a.due_day, a.next_due_date, a.overdue];
  }),
  activity: world.rows(`SELECT external_id, amount_cents, kind, activity FROM transactions WHERE activity IS NOT NULL ORDER BY external_id`),
});

test("holdings, investment transactions and debt terms are stored with our sign", async (t) => {
  const world = bank(t);
  const result = await world.sync();
  assert.equal(result.accounts, 5);
  const found = stored(world);
  assert.deepEqual(found.holdings, [
    { ticker: null, name: "Money Fund", type: "cash", quantity: "250", price: "1", value_cents: 25000, cost_basis_cents: null, as_of: "2026-11-09" },
    { ticker: "TMF", name: "Total Market Fund", type: "mutual_fund", quantity: "10.5", price: "100", value_cents: 105000, cost_basis_cents: 90000, as_of: "2026-11-09" },
  ]);
  assert.deepEqual(found.activity.map((row) => [row.external_id.slice(11), row.amount_cents, row.kind, row.activity]), [
    ["i1", 50000, "transfer", "contribution"], ["i2", -50000, "transfer", "trade"], ["i3", 20000, "transfer", "trade"],
    ["i4", 2500, "income", "dividend"], ["i5", -300, "expense", "fee"], ["i6", -4000, "transfer", "withdrawal"], ["i8", 7500, "transfer", "contribution"],
  ]);
  assert.deepEqual(found.terms, [
    [2149, 3500, 38850, "2026-10-27", 21, "2026-11-21", 0],
    [588, 185000, null, null, 1, "2026-12-01", 1],
    [450, 9000, null, null, null, null, null],
  ]);
  assert.equal(world.connection().notices.length, 0);
  const pages = world.calls.filter((call) => call.path === "/investments/transactions/get");
  assert.deepEqual(pages.map((call) => call.body.options.offset), [0, 3, 6]);
  assert.deepEqual([pages[0].body.start_date, pages[0].body.end_date], ["2024-11-10", "2026-11-10"]);
  const everything = world.rows("SELECT name FROM sqlite_master WHERE type = 'table'")
    .map(({ name }) => JSON.stringify(world.rows(`SELECT * FROM "${name}"`))).join();
  assert.ok(!everything.includes(ACCOUNT_NUMBER) && !everything.includes("Private Lane"));
  const again = await world.sync(1);
  assert.deepEqual([again.added, again.updated, again.removed], [0, 0, 0]);
  assert.equal(world.calls.filter((call) => call.path === "/investments/transactions/get").at(-1).body.start_date, "2024-11-11");
});

test("the same contribution reported as cash and as a purchase counts once", async (t) => {
  const world = bank(t);
  world.state.moves = [moved("c", "cash", "contribution", -75), moved("p", "buy", "contribution", 75)];
  await world.sync();
  assert.deepEqual(stored(world).activity.map((row) => [row.amount_cents, row.activity]), [[7500, "contribution"], [-7500, "trade"]]);
});

test("only contributions count toward a recurring goal on the brokerage account", async (t) => {
  const world = bank(t);
  await world.sync();
  const accountId = world.account("broker").id;
  createRecurring(world.db, 1, { name: "Yearly", schedule: "year", amountCents: 700000, start: "2026", source: "account", sourceId: accountId });
  const [goal] = recurringProgress(world.db, 1, "2026-11-10");
  assert.deepEqual(goal.contributions.map((item) => item.cents).sort((a, b) => a - b), [-4000, 7500, 50000]);
});

test("performance leaves contributions out", async (t) => {
  const world = bank(t);
  await world.sync();
  world.state.accounts = [BANK, CARD, HOME, SCHOOL, acct("broker", "investment", "brokerage", 5800)];
  world.state.routes["/investments/holdings/get"] = () => ({ json: { accounts: [], holdings: [], securities: [] } });
  world.state.moves = [...MOVES, moved("i9", "cash", "deposit", -600, "2026-11-12"), moved("later", "cash", "deposit", -900, "2026-12-01")];
  await world.sync(5);
  const found = portfolio(world.db, 1, { today: "2026-11-15", start: "2026-11-10" });
  assert.deepEqual([found.change, found.contributed, found.performance, found.total], [80000, 60000, 20000, 580000]);
  assert.equal(found.accounts[0].remainder, 580000 - 130000);
});

for (const [name, path, respond, part] of [
  ["holdings", "/investments/holdings/get", failure("ACCESS_NOT_GRANTED"), "Investment holdings"],
  ["investment transactions", "/investments/transactions/get", failure("PRODUCT_NOT_READY"), "Investment transactions"],
  ["liabilities", "/liabilities/get", failure("ITEM_LOGIN_REQUIRED"), "Card and loan details"],
  ["a rate limit", "/liabilities/get", failure("LIABILITIES_LIMIT", "RATE_LIMIT_EXCEEDED"), "Card and loan details"],
  ["an unreadable reply", "/investments/holdings/get", () => ({ json: { nothing: true } }), "Investment holdings"],
  ["a bad number", "/investments/holdings/get", () => ({ json: { accounts: [BROKER], holdings: [holding("s1", null, 1, 1)], securities: [] } }), "Investment holdings"],
]) {
  test(`a failure of ${name} keeps what was stored, records a notice and leaves the connection working`, async (t) => {
    const world = bank(t);
    await world.sync();
    const before = stored(world);
    world.state.routes[path] = respond;
    const result = await world.sync(1);
    assert.equal(result.accounts, 5);
    assert.deepEqual(stored(world), before);
    const { status, last_error, notices } = world.connection();
    assert.deepEqual([status, last_error, notices.length], ["active", null, 1]);
    assert.ok(notices[0].startsWith(part + " could not be fetched"), notices[0]);
    assert.ok(!notices[0].includes("free text"));
    assert.equal(world.rows("SELECT id FROM events WHERE type = 'sync.partial'").length, 1);
    await world.sync(2);
    assert.equal(world.rows("SELECT id FROM events WHERE type = 'sync.partial'").length, 1);
    delete world.state.routes[path];
    await world.sync(3);
    assert.equal(world.connection().notices.length, 0);
  });
}

test("a bank without the products is neither called nor warned about", async (t) => {
  const plain = bank(t, { products: ["transactions"] });
  await plain.sync();
  assert.deepEqual(plain.calls.map((call) => call.path), ["/transactions/get"]);
  const unsupported = bank(t);
  unsupported.state.routes["/investments/holdings/get"] = failure("PRODUCTS_NOT_SUPPORTED", "INVALID_INPUT");
  unsupported.state.routes["/investments/transactions/get"] = failure("NO_INVESTMENT_ACCOUNTS");
  unsupported.state.routes["/liabilities/get"] = failure("NO_LIABILITY_ACCOUNTS");
  await unsupported.sync();
  assert.deepEqual([unsupported.connection().status, unsupported.connection().notices], ["active", []]);
});

test("an account only the investments call lists is added, and one in another currency is left out", async (t) => {
  const world = bank(t, { accounts: [BANK] });
  await world.sync();
  assert.equal(world.account("broker").balance_cents, 500000);
  const foreign = bank(t, { accounts: [BANK] });
  foreign.state.routes["/investments/holdings/get"] = () => ({ json: {
    accounts: [{ ...BROKER, balances: { current: 1, iso_currency_code: "CAD" } }], holdings: [], securities: [],
  } });
  foreign.state.moves = [];
  foreign.state.routes["/investments/transactions/get"] = failure("PRODUCTS_NOT_SUPPORTED");
  assert.equal((await foreign.sync()).accounts, 1);
  assert.deepEqual([foreign.connection().status, foreign.connection().notices], ["active", ["An account in another currency was left out"]]);
});

test("a holding that is gone leaves the current list and stays in the snapshots", async (t) => {
  const world = bank(t);
  await world.sync();
  world.state.holdings = [HOLDINGS[0]];
  await world.sync(1);
  assert.deepEqual(stored(world).holdings.map((row) => row.name), ["Total Market Fund"]);
  assert.equal(world.rows("SELECT date FROM holding_snapshots").length, 3);
});

test("what the user typed about a debt wins over what the bank says", async (t) => {
  const world = bank(t);
  await world.sync();
  const card = world.account("card");
  const details = {
    name: card.name, subtype: card.subtype, institution: null, notes: null, hidden: false, excludeFromNetWorth: false, excludeTransactions: false,
    creditLimitCents: null, aprBps: card.apr_bps, minimumPaymentCents: 5000, plannedPaymentCents: null, dueDay: card.due_day,
    statementBalanceCents: card.statement_balance_cents, statementDate: card.statement_date, securedById: null,
  };
  updateAccount(world.db, 1, card.id, details);
  world.state.liabilities = { ...LIABILITIES, credit: [{ ...LIABILITIES.credit[0], aprs: [{ apr_type: "purchase_apr", apr_percentage: 19 }], minimum_payment_amount: 40 }] };
  await world.sync(1);
  const after = world.account("card");
  assert.deepEqual([after.apr_bps, after.minimum_payment_cents], [1900, 5000]);
});

function linkTransport(routes) {
  const calls = [];
  const request = async (url, init) => {
    const path = new URL(url).pathname, body = JSON.parse(init.body);
    calls.push({ path, body });
    const out = (routes[path] ?? (() => ({ json: { link_token: "link-1" } })))(body);
    return new Response(JSON.stringify(out.json), { status: out.status ?? 200 });
  };
  return { request, calls, ctx: { settings, request, now: T0 } };
}

test("a new link still opens when the optional products are refused", async () => {
  const { ctx, calls } = linkTransport({ "/link/token/create": (body) => body.optional_products
    ? { status: 400, json: { error_type: "INVALID_INPUT", error_code: "INVALID_PRODUCT" } } : { json: { link_token: "link-1" } } });
  assert.equal((await plaid.beginConnect(ctx)).params.linkToken, "link-1");
  assert.equal(calls.length, 2);
  assert.ok(!("optional_products" in calls[1].body));
});

test("adding details asks only for consent the item lacks, and a repair asks for nothing", async () => {
  const { ctx, calls } = linkTransport({ "/item/get": () => ({ json: { item: { products: ["transactions", "liabilities"] } } }) });
  await plaid.beginConnect(ctx, credential, { details: true });
  const link = calls.at(-1).body;
  assert.deepEqual([link.additional_consented_products, link.update, link.products], [["investments"], { account_selection_enabled: true }, undefined]);
  await plaid.beginConnect(ctx, credential);
  assert.ok(!("additional_consented_products" in calls.at(-1).body) && !("update" in calls.at(-1).body));
  const blind = linkTransport({ "/item/get": () => ({ status: 500, json: {} }) });
  await plaid.beginConnect(blind.ctx, credential, { details: true });
  assert.deepEqual(blind.calls.at(-1).body.additional_consented_products, ["investments", "liabilities"]);
});

test("finishing the added details is remembered, so the offer goes away", async (t) => {
  const world = bank(t, { products: ["transactions"] });
  await world.sync();
  assert.equal(world.connection().lacks_details, true);
  world.state.routes["/item/get"] = () => ({ json: { item: { products: ["transactions"] } } });
  world.state.routes["/link/token/create"] = () => ({ json: { link_token: "link-1" } });
  const options = { connectionId: world.id, details: true, now: T0, request: world.request };
  const { state } = await beginConnection(world.db, 1, world.key, plaid, options);
  await completeConnection(world.db, 1, world.key, plaid, state, { publicToken: "public-1" }, { now: T0, request: world.request });
  assert.equal(world.connection().lacks_details, false);
});

test("the demo bank fills holdings and debt terms, and its trades never count as contributions", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  const key = randomBytes(32);
  const id = createConnection(db, 1, key, { provider: "demo", label: "Demo", credential: JSON.stringify({ name: "Demo", scenario: "healthy", seed: "abcdefabcdef" }) });
  setConnectionEnabled(db, 1, id, true);
  await syncConnection(db, key, id, demo, { now: T0 });
  const found = portfolio(db, 1, { today: "2026-11-10", start: null });
  assert.equal(found.holdings.length, 5);
  assert.equal(found.accounts[0].remainder, 0);
  const mortgage = db.prepare("SELECT provider_apr_bps AS apr, next_due_date AS due FROM accounts WHERE provider_subtype = 'mortgage'").get();
  assert.deepEqual({ ...mortgage }, { apr: 585, due: "2026-12-03" });
  createRecurring(db, 1, { name: "Monthly", schedule: "month", amountCents: 100000, start: "2026-01", source: "account", sourceId: found.accounts[0].account.id });
  const [goal] = recurringProgress(db, 1, "2026-11-10");
  assert.ok(goal.contributions.length > 0 && goal.contributions.every((item) => item.cents === 50000));
});

test("a coin the bank calls a cash equivalent is still crypto, while a money fund is cash", async (t) => {
  const world = bank(t);
  world.state.routes["/investments/holdings/get"] = () => ({ json: {
    accounts: [BROKER], holdings: [holding("coin", 0.00293644, 39358.09375, 115.57268), holding("fund", 250, 1, 250)],
    securities: [
      { security_id: "coin", name: "Example Coin", ticker_symbol: "XCN", type: "cryptocurrency", is_cash_equivalent: true },
      { security_id: "fund", name: "Money Fund", ticker_symbol: null, type: "mutual fund", is_cash_equivalent: true },
    ],
  } });
  await world.sync();
  assert.deepEqual(stored(world).holdings.map((row) => [row.name, row.type, row.value_cents]), [["Example Coin", "crypto", 11557], ["Money Fund", "cash", 25000]]);
});
