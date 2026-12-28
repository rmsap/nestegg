import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { history, netWorthSign, total } from "../accounts/history.ts";
import { createAccount, deleteAccount, deleteValue, moveAccount, secureLoan, setClosed, setValue, updateAccount } from "../accounts/mutations.ts";
import { accountContents, accounts, findAccount, valueHistory } from "../accounts/queries.ts";
import { createSession, findSession, revokeSession, sessionList } from "../auth/sessions.ts";
import { budgetIncome, categories, loadBudget, uncategorizedSpending } from "../budget/queries.ts";
import { insertCategory, removeCategory, updateCategories } from "../budget/mutations.ts";
import { applyForward, clearMonth, moveMoney, repeating, saveCategorySettings, setFlex, setLimit, setMode, setRollover, startMonth } from "../budget/plan.ts";
import {
  beginConnection, completeConnection, createConnection, deleteConnection, disconnectAndDelete, replaceCredential, setConnectionEnabled,
} from "../connections/mutations.ts";
import { connectionAccounts, connectionList, providerList, readouts, recentEvents, recentRuns } from "../connections/queries.ts";
import { initialize } from "../db/migrations.ts";
import { demo } from "../imports/demo.ts";
import {
  describeProviderSettings, providerSettings, setProviderEnabled, setProviderSettings, setSyncInterval,
} from "../imports/provider-settings.ts";
import { syncConnection } from "../imports/sync.ts";
import { syncDueConnections } from "../schedule/sync-job.ts";
import { decrypt } from "../secrets.ts";
import { dayNets, listTransactions, matchingIds, summarize, transactionDetail, transactions } from "../transactions/queries.ts";
import { parseFilter } from "../../lib/transaction-filters.ts";
import { spendFromGoal } from "../goals/spending.ts";
import { backingAccounts, editGoal, insertGoal, savingsGoals } from "../goals/goals.ts";
import { debtExtra, liabilities, saveDebtTerms, setDebtExtra } from "../goals/paydown.ts";
import { plannedContributions } from "../goals/planned.ts";
import {
  addEntry, archiveRecurring, assignPeriod, candidates, createRecurring, deleteRecurring, excludeTransaction, findRecurring, includeTransaction,
  recurringProgress, removeEntry, renameRecurring, restoreTransaction, setAmount, setPaused,
} from "../goals/recurring.ts";
import { archiveGoal, contribute, deleteGoal, goalEntries, moveGoal, withdraw } from "../goals/savings.ts";
import { createTag, deleteTag, editTag, tagList } from "../tags/tags.ts";
import { changeHistory } from "../transactions/changes.ts";
import { accountChoices, merchantChoices } from "../transactions/choices.ts";
import { addTransaction, bulkEdit, deleteTransactions, updateTransaction } from "../transactions/mutations.ts";
import { saveSplit, unsplit } from "../transactions/splits.ts";
import { preferences, setPreferences } from "./preferences.ts";
import { dismissVersion, setCheckUpdates, updateStatus } from "../updates/updates.ts";
import { categoryList, createCategory, editCategory, moveCategory } from "../categories/categories.ts";
import { addDefaultCategories, missingDefaults } from "../categories/defaults.ts";
import { backfillUser } from "../classification/backfill.ts";
import { classifyTransaction } from "../classification/classify.ts";
import { findMerchant, editMerchant, merchantList, merchantUsage, mergeMerchants } from "../merchants/merchants.ts";
import { resolveMerchant } from "../merchants/resolve.ts";
import { saveReview } from "../transactions/mutations.ts";
import { previewRule, saveRule } from "../rules/apply.ts";
import { deleteRule, orderRules, ruleList, setRuleEnabled } from "../rules/rules.ts";
import { reportRows, tagRows } from "../reports/reports.ts";
import { createReport, deleteReport, savedReports, updateReport } from "../reports/saved.ts";
import { forecastData } from "../forecast/data.ts";
import { createScenario, deleteScenario, findScenario, renameScenario, saveScenario, scenarios } from "../forecast/scenarios.ts";
import { emptyScenario } from "../../lib/forecast-scenario.ts";
import { createUser, deleteUser, userAppearance } from "./users.ts";
import * as figures from "../dashboard/data.ts";
import { loadLayout, resetLayout, saveLayout } from "../dashboard/layout.ts";
import { finishReview, review, reviewMonth, reviewOffer } from "../review/review.ts";
import { search } from "../search/search.ts";
import { defaultLayout } from "../../lib/dashboard.ts";
import { removeManualHolding, saveManualHolding } from "../investments/manual.ts";
import { contributions, holdings, movers, portfolio } from "../investments/queries.ts";
import { bills } from "../recurring/bills.ts";
import {
  accept, dismiss, end, itemDetail, itemForTransaction, link, linkChoices, monthEntries, restore, saveItem, setSkipped, suggestionCount, summaries,
  unlink,
} from "../recurring/items.ts";
import { runRecurring } from "../recurring/run.ts";

const key = randomBytes(32);
const T0 = new Date("2026-11-10T12:00:00.000Z");
const MONTH = "2026-11";
const EXPIRED = "This link attempt has expired. Start again.";
const GONE = 999_999;

const rows = (db, sql, ...args) => db.prepare(sql).all(...args).map((row) => ({ ...row }));
const count = (db, sql, ...args) => Number(db.prepare(sql).get(...args).n);
let next = 0;
function addUser(db) {
  const id = createUser(db, { username: "user" + ++next, password: "correct horse battery" });
  db.prepare("DELETE FROM events WHERE user_id = ? AND type = 'user.created'").run(id);
  // These cases count categories exactly, so they start without the defaults.
  db.prepare("DELETE FROM categories WHERE user_id = ?").run(id);
  return id;
}
const message = (work) => {
  try {
    work();
  } catch (error) {
    return error.message;
  }
  assert.fail("expected an error");
};
const messageAsync = async (work) => {
  try {
    await work();
  } catch (error) {
    return error.message;
  }
  assert.fail("expected an error");
};

function open(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  return db;
}

function household(db, user, tag, income) {
  const credential = JSON.stringify({ name: tag + " Bank", scenario: "healthy", seed: tag.repeat(6) });
  const connection = createConnection(db, user, key, { provider: "demo", label: tag + " Bank", credential });
  setConnectionEnabled(db, user, connection, true);
  const account = Number(db.prepare(`INSERT INTO accounts (user_id, name, kind, class, balance_cents, connection_id, external_id)
    VALUES (?, ?, 'bank', 'asset', 1000, ?, 'x') RETURNING id`).get(user, tag + " Checking", connection).id);
  insertCategory(db, user, tag + " Food", MONTH, 5000, "#336699");
  const category = Number(db.prepare("SELECT id FROM categories WHERE user_id = ?").get(user).id);
  db.prepare("UPDATE budget_months SET expected_income_cents = ? WHERE user_id = ? AND month = ?").run(income, user, MONTH);
  const add = (merchant, amount, categoryId) => Number(db.prepare(`INSERT INTO transactions (date, merchant, account_id, amount_cents, category_id, kind)
    VALUES ('2026-11-05', ?, ?, ?, ?, 'expense') RETURNING id`).get(tag + " " + merchant, account, amount, categoryId).id);
  const transaction = add("Market", -700, category);
  const loose = add("Cash", -300, null);
  db.prepare("INSERT INTO sync_runs (connection_id, status) VALUES (?, 'ok')").run(connection);
  db.prepare("INSERT INTO balance_snapshots (account_id, date, balance_cents) VALUES (?, '2026-11-05', 1000)").run(account);
  return { user, tag, income, connection, account, category, transaction, loose };
}

function world(t) {
  const db = open(t);
  const a = household(db, addUser(db), "Alpha", 111_000);
  const b = household(db, addUser(db), "Bravo", 222_000);
  return { db, a, b };
}

function owned(db, user) {
  const through = (table, parent, column) => rows(db, `SELECT * FROM ${table} WHERE ${column} IN (SELECT id FROM ${parent} WHERE user_id = ?) ORDER BY 1, 2`, user);
  return JSON.stringify({
    user: rows(db, "SELECT id, currency, primary_color FROM users WHERE id = ?", user),
    connections: rows(db, "SELECT * FROM connections WHERE user_id = ? ORDER BY id", user),
    accounts: rows(db, "SELECT * FROM accounts WHERE user_id = ? ORDER BY id", user),
    transactions: through("transactions", "accounts", "account_id"),
    snapshots: through("balance_snapshots", "accounts", "account_id"),
    runs: through("sync_runs", "connections", "connection_id"),
    categories: rows(db, "SELECT * FROM categories WHERE user_id = ? ORDER BY id", user),
    months: rows(db, "SELECT * FROM budget_months WHERE user_id = ? ORDER BY month", user),
    limits: rows(db, "SELECT * FROM budget_limits WHERE user_id = ? ORDER BY month, category_id", user),
    defaults: rows(db, "SELECT * FROM budget_defaults WHERE user_id = ? ORDER BY category_id, from_month", user),
    events: rows(db, "SELECT * FROM events WHERE user_id = ? ORDER BY id", user),
    providers: rows(db, "SELECT * FROM user_providers WHERE user_id = ? ORDER BY provider", user),
    matchers: rows(db, "SELECT * FROM notification_matchers WHERE user_id = ? ORDER BY id", user),
  });
}

test("every read returns only the asking user's rows", (t) => {
  const { db, a, b } = world(t);
  db.exec(`INSERT INTO accounts (user_id, name, kind, class, closed_at) VALUES (${a.user}, 'Alpha Closed', 'bank', 'asset', '2026-01-01')`);
  // A transaction whose category belongs to someone else must not count towards, or be named after, that category.
  db.prepare("INSERT INTO transactions (date, merchant, account_id, amount_cents, category_id, kind) VALUES ('2026-11-06', 'Stray', ?, -5000, ?, 'expense')").run(b.account, a.category);
  for (const [me, other] of [[a, b], [b, a]]) {
    const ids = (list) => list.map((item) => item.id);
    assert.deepEqual(ids(accounts(db, me.user)), rows(db, "SELECT id FROM accounts WHERE user_id = ? ORDER BY id", me.user).map((row) => row.id));
    assert.ok(!ids(accounts(db, me.user)).includes(other.account));
    assert.equal(findAccount(db, me.user, other.account), null);
    assert.deepEqual(valueHistory(db, me.user, other.account), []);
    assert.equal(accountContents(db, me.user, other.account), null);
    const past = history(db, me.user, { today: "2026-11-30" });
    assert.deepEqual(past.accounts.map((item) => item.account.id).sort(), ids(accounts(db, me.user)).sort());
    assert.equal(total(past, netWorthSign).values.at(-1), 1000);
    const list = categories(db, me.user, MONTH);
    assert.deepEqual(list.map((item) => [item.id, item.name, item.limit_cents, item.spent, item.activity]),
      me === a ? [[a.category, "Alpha Food", 5000, 700, 1]] : [[b.category, "Bravo Food", 5000, 700, 1]]);
    assert.equal(budgetIncome(db, me.user, MONTH), me.income);
    assert.equal(budgetIncome(db, me.user, "2026-09"), 0);
    // A row pointing at someone else's category counts as uncategorized, as the list shows it.
    assert.equal(uncategorizedSpending(db, me.user, MONTH), me === b ? 5300 : 300);
    const listed = transactions(db, me.user, MONTH);
    assert.ok(listed.every((item) => item.merchant.startsWith(me.tag) || item.merchant === "Stray"));
    assert.equal(listed.some((item) => item.id === other.transaction), false);
    assert.equal(listed.find((item) => item.merchant === "Stray")?.category, me === b ? "Uncategorized" : undefined);
    assert.deepEqual(connectionList(db, me.user).map((item) => item.id), [me.connection]);
    assert.deepEqual([...connectionAccounts(db, me.user).keys()], [me.connection]);
    assert.deepEqual(readouts(db, me.user), { connections: 1, accounts: 1, lastSyncedAt: null, needAttention: 0 });
    assert.equal(recentRuns(db, me.user, me.connection).length, 1);
    assert.deepEqual(recentRuns(db, me.user, other.connection), []);
    const events = recentEvents(db, me.user, 50);
    assert.equal(events.length, count(db, "SELECT COUNT(*) AS n FROM events WHERE user_id = ?", me.user));
    assert.ok(events.every((event) => event.connection === me.tag + " Bank"));
    assert.deepEqual(providerList(db, me.user).map((row) => row.key), ["demo", "plaid", "simplefin"]);
    assert.deepEqual(providerSettings(db, me.user, key, "demo"), {});
    assert.equal(userAppearance(db, me.user).color, "#245e49");
  }
  assert.deepEqual(accounts(db, GONE), []);
  assert.deepEqual(history(db, GONE, { today: "2026-11-30" }).accounts, []);
  assert.deepEqual(categories(db, GONE, MONTH), []);
  assert.deepEqual(transactions(db, GONE, MONTH), []);
  assert.deepEqual(connectionList(db, GONE), []);
  assert.deepEqual(recentEvents(db, GONE), []);
  assert.equal(budgetIncome(db, GONE, MONTH), 0);
});

test("every by-id write on another user's row behaves like a missing id and changes nothing", async (t) => {
  const { db, a, b } = world(t);
  const issued = await beginConnection(db, b.user, key, demo, { now: T0 });
  const repair = await beginConnection(db, b.user, key, demo, { connectionId: b.connection, now: T0 });
  const payload = { name: "Hijack", scenario: "healthy" };
  assert.equal(await completeConnection(db, b.user, key, demo, issued.state, { ...payload, name: "Bravo Second" }, { now: T0 }) > 0, true);
  // A state completes one attempt, so it cannot be replayed within its half hour.
  assert.equal(await messageAsync(() => completeConnection(db, b.user, key, demo, issued.state, payload, { now: T0 })), EXPIRED);
  const before = owned(db, b.user);
  const stored = db.prepare("SELECT credential_encrypted FROM connections WHERE id = ?").get(b.connection).credential_encrypted;

  assert.equal(saveReview(db, a.user, b.transaction, { memo: "mine now" }), false);
  assert.equal(saveReview(db, a.user, GONE, { memo: "mine now" }), false);
  assert.equal(saveReview(db, a.user, b.transaction, { categoryId: a.category }), false);
  assert.equal(saveReview(db, a.user, b.transaction, { categoryId: null }), false);
  assert.equal(saveReview(db, a.user, a.transaction, { categoryId: b.category }), false);
  assert.equal(saveReview(db, a.user, a.transaction, { categoryId: GONE }), false);
  assert.deepEqual(rows(db, "SELECT category_id, reviewed, memo FROM transactions WHERE id = ?", a.transaction), [{ category_id: a.category, reviewed: 0, memo: null }]);

  assert.equal(removeCategory(db, a.user, b.category, a.category), "missing");
  assert.equal(removeCategory(db, a.user, GONE, a.category), "missing");
  assert.equal(removeCategory(db, a.user, a.category, b.category), "replacement-required");
  assert.equal(removeCategory(db, a.user, a.category, GONE), "replacement-required");
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM categories WHERE id = ?", a.category), 1);

  assert.equal(updateCategories(db, a.user, MONTH, [{ id: b.category, limit: 1, color: "#aa5500" }]), undefined);
  assert.equal(updateCategories(db, a.user, MONTH, [{ id: GONE, limit: 1, color: "#aa5500" }]), undefined);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM budget_limits WHERE category_id = ?", b.category), 1);

  const missing = "Connection not found";
  for (const work of [
    (id) => setConnectionEnabled(db, a.user, id, false),
    (id) => setConnectionEnabled(db, a.user, id, true),
    (id) => replaceCredential(db, a.user, key, id, "stolen"),
    (id) => deleteConnection(db, a.user, id),
  ]) {
    assert.equal(message(() => work(b.connection)), missing);
    assert.equal(message(() => work(GONE)), missing);
  }
  assert.equal(await messageAsync(() => disconnectAndDelete(db, a.user, key, demo, b.connection)), missing);
  assert.equal(await messageAsync(() => disconnectAndDelete(db, a.user, key, demo, GONE)), missing);
  assert.equal(await messageAsync(() => beginConnection(db, a.user, key, demo, { connectionId: b.connection, now: T0 })), missing);
  assert.equal(await messageAsync(() => beginConnection(db, a.user, key, demo, { connectionId: GONE, now: T0 })), missing);

  const expected = await messageAsync(() => completeConnection(db, a.user, key, demo, "garbage", payload, { now: T0 }));
  assert.equal(expected, EXPIRED);
  assert.equal(await messageAsync(() => completeConnection(db, a.user, key, demo, issued.state, payload, { now: T0 })), EXPIRED);
  assert.equal(await messageAsync(() => completeConnection(db, a.user, key, demo, repair.state, payload, { now: T0 })), EXPIRED);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM connections WHERE label = 'Hijack'"), 0);
  assert.equal(decrypt(key, "connection-credential", db.prepare("SELECT credential_encrypted FROM connections WHERE id = ?").get(b.connection).credential_encrypted),
    decrypt(key, "connection-credential", stored));
  assert.equal(owned(db, b.user), before);
});

test("another user's account cannot be changed, valued, linked, closed, moved or deleted", (t) => {
  const { db, a, b } = world(t);
  const home = createAccount(db, b.user, { name: "Bravo home", kind: "property", valueCents: 500 }, "2026-11-15");
  const loan = createAccount(db, b.user, { name: "Bravo loan", kind: "loan", valueCents: 100 }, "2026-11-15");
  const mine = createAccount(db, a.user, { name: "Alpha loan", kind: "loan", valueCents: 100 }, "2026-11-15");
  const before = owned(db, b.user);
  const gone = /no longer available/;
  const change = { name: "Mine now", subtype: null, institution: null, notes: null, hidden: true, excludeFromNetWorth: true,
    excludeTransactions: true, creditLimitCents: null, aprBps: null, minimumPaymentCents: null, plannedPaymentCents: null, dueDay: null,
    statementBalanceCents: null, statementDate: null, securedById: null };
  for (const id of [home, GONE]) {
    for (const work of [
      () => updateAccount(db, a.user, id, change),
      () => setValue(db, a.user, id, { date: "2026-11-01", valueCents: 1 }, "2026-11-15"),
      () => deleteValue(db, a.user, id, "2026-11-15"),
      () => setClosed(db, a.user, id, true, "2026-11-15"),
      () => deleteAccount(db, a.user, id, 0),
      () => moveAccount(db, a.user, id, "up"),
      () => secureLoan(db, a.user, mine, id),
      () => updateAccount(db, a.user, mine, { ...change, securedById: id }),
      () => createAccount(db, a.user, { name: "Sneak", kind: "loan", valueCents: 1, securedById: id }, "2026-11-15"),
    ]) assert.throws(work, gone);
  }
  assert.throws(() => secureLoan(db, a.user, loan, null), gone);
  assert.equal(owned(db, b.user), before);
  deleteUser(db, b.user);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM accounts WHERE user_id = ?", b.user), 0);
});

test("two users can each have a category with the same name and a budget for the same month", (t) => {
  const db = open(t);
  const [a, b] = [addUser(db), addUser(db)];
  assert.equal(insertCategory(db, a, "Food", MONTH, 10_000, "#336699"), true);
  assert.equal(insertCategory(db, b, "food", MONTH, 20_000, "#336699"), true);
  assert.equal(insertCategory(db, a, "FOOD", MONTH, 30_000, "#336699"), false);
  assert.deepEqual(categories(db, a, MONTH).map((item) => [item.name, item.limit_cents]), [["Food", 10_000]]);
  assert.deepEqual(categories(db, b, MONTH).map((item) => [item.name, item.limit_cents]), [["food", 20_000]]);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM budget_months WHERE month = ?", MONTH), 2);
  const [first] = categories(db, a, MONTH);
  updateCategories(db, b, MONTH, [{ id: first.id, limit: 1, color: "#aa5500" }]);
  assert.equal(categories(db, a, MONTH)[0].limit_cents, 10_000);
  assert.equal(categories(db, a, MONTH)[0].color, "#336699");
  updateCategories(db, a, MONTH, [{ id: first.id, limit: 11_000, color: "#aa5500" }]);
  assert.deepEqual([categories(db, a, MONTH)[0].limit_cents, categories(db, b, MONTH)[0].limit_cents], [11_000, 20_000]);
  assert.equal(removeCategory(db, a, first.id, 0), "deleted");
  assert.equal(categories(db, b, MONTH).length, 1);
  assert.throws(() => db.prepare("INSERT INTO budget_limits (user_id, month, category_id, limit_cents) VALUES (?, '2030-01', 1, 1)").run(a), /FOREIGN KEY/);
});

const field = { name: "token", label: "Token", kind: "secret", required: true };

function fixture(extra = {}) {
  const adapter = {
    key: "fixture", settings: [field], calls: [], currency: "USD",
    async fetchAccounts(ctx, credential) {
      adapter.calls.push(credential);
      return [{ externalId: "acc-" + credential, name: "Account " + credential, kind: "bank", currency: adapter.currency, balanceCents: 100,
        transactions: [{ externalId: "t-" + credential, date: "2026-11-08", description: "Shop " + credential, amountCents: -500, kind: "expense", pending: false }] }];
    },
    ...extra,
  };
  return adapter;
}

function pair(t) {
  const db = open(t);
  db.exec("INSERT INTO providers (key, name, default_sync_interval_minutes, min_sync_interval_minutes, lookback_days) VALUES ('fixture', 'Fixture', 360, 15, 10)");
  const a = addUser(db), b = addUser(db);
  const connect = (user, credential) => {
    const id = createConnection(db, user, key, { provider: "fixture", label: "Conn " + credential, credential });
    setConnectionEnabled(db, user, id, true);
    return id;
  };
  const run = (adapter, now = T0) => {
    const jobRunId = Number(db.prepare("INSERT INTO job_runs (job_key, trigger) VALUES ('sync-connections', 'schedule') RETURNING id").get().id);
    return syncDueConnections(db, key, new Map([["fixture", adapter]]), { jobRunId, trigger: "schedule", now });
  };
  return { db, a, b, connect, run };
}

test("provider settings, enabled state and sync interval belong to one user", async (t) => {
  const { db, a, b, connect, run } = pair(t);
  const adapter = fixture();
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM user_providers WHERE user_id IN (?, ?)", a, b), 0);
  const effective = (user) => providerList(db, user).find((row) => row.key === "fixture");
  assert.deepEqual(effective(b), { key: "fixture", name: "Fixture", enabled: 1, sync_interval_minutes: 360, min_sync_interval_minutes: 15, configured: false });

  setProviderSettings(db, a, key, adapter, { token: "a-secret-token" });
  assert.equal(effective(a).configured, true);
  assert.equal(effective(b).configured, false);
  assert.deepEqual(providerSettings(db, a, key, "fixture"), { token: "a-secret-token" });
  assert.deepEqual(providerSettings(db, b, key, "fixture"), {});
  assert.deepEqual(describeProviderSettings(db, b, key, adapter), [{ ...field, set: false }]);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM user_providers WHERE user_id = ?", b), 0);

  assert.throws(() => setSyncInterval(db, a, "fixture", 14), /15 to 10080/);
  assert.throws(() => setSyncInterval(db, b, "fixture", 20_000), /10080/);
  setSyncInterval(db, a, "fixture", 30);
  assert.deepEqual([effective(a).sync_interval_minutes, effective(b).sync_interval_minutes], [30, 360]);
  assert.equal(providerSettings(db, a, key, "fixture").token, "a-secret-token");
  setSyncInterval(db, b, "fixture", 45);
  assert.deepEqual([effective(a).sync_interval_minutes, effective(b).sync_interval_minutes], [30, 45]);
  assert.equal(effective(b).configured, false);

  const connectionA = connect(a, "A"), connectionB = connect(b, "B");
  setProviderEnabled(db, a, "fixture", false);
  assert.deepEqual([effective(a).enabled, effective(b).enabled], [0, 1]);
  assert.equal(message(() => createConnection(db, a, key, { provider: "fixture", label: "Nope", credential: "x" })), "This provider is disabled");
  assert.ok(createConnection(db, b, key, { provider: "fixture", label: "Fine", credential: "x" }) > 0);
  assert.deepEqual(await run(adapter), { synced: 1, failed: 0 });
  assert.deepEqual(rows(db, "SELECT connection_id FROM sync_runs"), [{ connection_id: connectionB }]);
  assert.deepEqual(adapter.calls, ["B"]);
  assert.equal(await messageAsync(() => syncConnection(db, key, connectionA, adapter, { now: T0 })), "This provider is disabled");

  setProviderEnabled(db, a, "fixture", true);
  assert.deepEqual(await run(adapter, new Date(T0.getTime() + 31 * 60_000)), { synced: 1, failed: 0 });
  assert.deepEqual(adapter.calls, ["B", "A"]);
  assert.deepEqual(await run(adapter, new Date(T0.getTime() + 46 * 60_000)), { synced: 1, failed: 0 });
  assert.deepEqual(adapter.calls, ["B", "A", "B"]);
});

test("one scheduled run syncs both users and attributes accounts and events to each", async (t) => {
  const { db, a, b, connect, run } = pair(t);
  const adapter = fixture();
  const connectionA = connect(a, "A"), connectionB = connect(b, "B");
  assert.deepEqual(await run(adapter), { synced: 2, failed: 0 });
  assert.deepEqual(rows(db, "SELECT user_id, external_id, connection_id FROM accounts ORDER BY id"), [
    { user_id: a, external_id: "acc-A", connection_id: connectionA }, { user_id: b, external_id: "acc-B", connection_id: connectionB },
  ]);
  assert.deepEqual(rows(db, "SELECT user_id, connection_id, actor FROM events WHERE type = 'sync.completed' ORDER BY id"), [
    { user_id: a, connection_id: connectionA, actor: "scheduler" }, { user_id: b, connection_id: connectionB, actor: "scheduler" },
  ]);
  assert.deepEqual(rows(db, "SELECT a.user_id, t.merchant FROM transactions t JOIN accounts a ON a.id = t.account_id ORDER BY t.id"), [
    { user_id: a, merchant: "Shop A" }, { user_id: b, merchant: "Shop B" },
  ]);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM events WHERE type LIKE 'connection.%' AND user_id IS NOT NULL"), 4);
  assert.deepEqual(recentEvents(db, a).map((event) => event.connection), ["Conn A", "Conn A", "Conn A"]);
});

test("a sync fails when the account currency differs from its user's currency, whatever another user has", async (t) => {
  const { db, a, b, connect, run } = pair(t);
  const adapter = fixture();
  db.prepare("UPDATE users SET currency = 'EUR' WHERE id = ?").run(a);
  const connectionA = connect(a, "A"), connectionB = connect(b, "B");
  assert.deepEqual(await run(adapter), { synced: 1, failed: 1 });
  assert.deepEqual(rows(db, "SELECT connection_id, status, error FROM sync_runs ORDER BY connection_id"), [
    { connection_id: connectionA, status: "failed", error: "Invalid provider account or unsupported currency" },
    { connection_id: connectionB, status: "ok", error: null },
  ]);
  assert.deepEqual(rows(db, "SELECT user_id FROM accounts"), [{ user_id: b }]);
  assert.deepEqual(rows(db, "SELECT user_id, type FROM events WHERE type IN ('sync.failed', 'sync.completed') ORDER BY id"), [
    { user_id: a, type: "sync.failed" }, { user_id: b, type: "sync.completed" },
  ]);
  adapter.currency = "EUR";
  assert.deepEqual(await run(adapter, new Date(T0.getTime() + 361 * 60_000)), { synced: 1, failed: 1 });
  assert.deepEqual(rows(db, "SELECT user_id, currency FROM accounts ORDER BY id"), [{ user_id: b, currency: "USD" }, { user_id: a, currency: "EUR" }]);
});

test("one user's signed-in devices are invisible to and untouchable by another", (t) => {
  const db = open(t);
  const [first, second] = [addUser(db), addUser(db)];
  const theirs = createSession(db, second, "Their phone", T0);
  createSession(db, first, "My laptop", T0);
  assert.deepEqual(sessionList(db, first, T0).map((session) => session.device), ["My laptop"]);
  assert.equal(revokeSession(db, first, theirs.id), false);
  assert.equal(findSession(db, theirs.token, T0).userId, second);
});

test("categories and merchants of one user are invisible to and unchangeable by another", (t) => {
  const { db, a, b } = world(t);
  const merchant = (who, name) => {
    const made = resolveMerchant(db, who.user, { description: name });
    db.prepare("UPDATE transactions SET merchant_id = ? WHERE id = ?").run(made, who.transaction);
    return made;
  };
  const mine = merchant(a, "Shared Name"), theirs = merchant(b, "Shared Name");
  const other = resolveMerchant(db, b.user, { description: "Second Shop" });
  assert.notEqual(mine, theirs);
  assert.deepEqual(categoryList(db, a.user).map((item) => item.id), [a.category]);
  assert.deepEqual(categoryList(db, GONE), []);
  assert.deepEqual(merchantList(db, a.user).map((item) => [item.id, item.count, item.total_cents]), [[mine, 1, -700]]);
  assert.deepEqual(merchantList(db, GONE), []);
  assert.equal(findMerchant(db, a.user, theirs), undefined);
  assert.deepEqual(merchantUsage(db, a.user, theirs), { transactions: 0, open: 0, aliases: 0 });
  assert.equal(missingDefaults(db, a.user).length, missingDefaults(db, b.user).length);

  const state = () => owned(db, b.user) + JSON.stringify([
    rows(db, "SELECT * FROM merchants WHERE user_id = ? ORDER BY id", b.user), rows(db, "SELECT * FROM merchant_aliases WHERE user_id = ? ORDER BY match_key", b.user),
  ]);
  const before = state();
  const values = { name: "Hijack", icon: "tag", color: "#aa5500", parentId: null };
  for (const id of [b.category, GONE]) {
    assert.match(message(() => editCategory(db, a.user, id, { ...values, disabled: true, excludeFromBudget: true })), /no longer available/);
    assert.equal(moveCategory(db, a.user, id, "up"), false);
  }
  assert.match(message(() => createCategory(db, a.user, "expense", { ...values, parentId: b.category })), /your categories/);
  assert.match(message(() => editCategory(db, a.user, a.category, { ...values, parentId: b.category, disabled: false, excludeFromBudget: false })), /your categories/);
  for (const id of [theirs, GONE]) {
    assert.match(message(() => editMerchant(db, a.user, id, { name: "Hijack", categoryId: a.category, applyToExisting: true })), /no longer available/);
    assert.match(message(() => mergeMerchants(db, a.user, id, mine)), /no longer available/);
    assert.match(message(() => mergeMerchants(db, a.user, mine, id)), /no longer available/);
  }
  assert.match(message(() => editMerchant(db, a.user, mine, { name: "Shared Name", categoryId: b.category, applyToExisting: true })), /your categories/);
  assert.equal(classifyTransaction(db, a.user, b.loose, { categoryKey: "groceries" }), false);
  assert.equal(removeCategory(db, a.user, a.category, b.category), "replacement-required");
  editMerchant(db, a.user, mine, { name: "Renamed", categoryId: a.category, applyToExisting: true });
  addDefaultCategories(db, a.user);
  backfillUser(db, a.user);
  assert.equal(state(), before);
  assert.ok(other);
});

test("one user's ledger, tags, history and settings are closed to another", (t) => {
  const { db, a, b } = world(t);
  const today = "2026-11-15";
  const tag = (user) => tagList(db, user).find((item) => item.name === "Tax").id;
  const theirs = addTransaction(db, b.user, { accountId: b.account, date: "2026-11-07", merchant: "Bravo Manual", amountCents: -900,
    categoryId: b.category, memo: null, tagIds: [tag(b.user)], adjust: true }, today);
  updateTransaction(db, b.user, theirs, { memo: "private" }, today);
  const merchant = Number(db.prepare("SELECT merchant_id FROM transactions WHERE id = ?").get(theirs).merchant_id);

  for (const query of ["", `category=${b.category}`, `account=${b.account}`, `merchant=${merchant}`, `tag=${tag(b.user)}`, "q=Bravo"]) {
    const filter = parseFilter(query);
    const mine = listTransactions(db, a.user, filter, { today }).rows;
    assert.ok(mine.every((row) => row.merchant.startsWith("Alpha") && row.tags.length === 0), query);
    assert.equal(summarize(db, a.user, filter, today).count, mine.length, query);
    assert.equal(matchingIds(db, a.user, filter, today).length, mine.length, query);
  }
  assert.deepEqual(dayNets(db, a.user, parseFilter(""), today, ["2026-11-07"]), {});
  assert.equal(transactionDetail(db, a.user, theirs), null);
  assert.deepEqual(changeHistory(db, a.user, theirs), []);
  assert.ok(changeHistory(db, b.user, theirs).length);
  assert.deepEqual(accountChoices(db, a.user).map((item) => item.id), [a.account]);
  assert.ok(!merchantChoices(db, a.user).some((item) => item.id === merchant));
  assert.ok(tagList(db, a.user).every((item) => item.count === 0));

  const state = () => owned(db, b.user) + JSON.stringify([
    rows(db, "SELECT * FROM tags WHERE user_id = ? ORDER BY id", b.user), rows(db, "SELECT * FROM transaction_tags ORDER BY 1, 2"),
    rows(db, "SELECT * FROM transaction_changes WHERE user_id = ? ORDER BY id", b.user), preferences(db, b.user),
  ]);
  const before = state();
  const gone = /no longer available/;
  const half = { amountCents: -450, categoryId: null, memo: null };
  for (const id of [theirs, GONE]) {
    assert.match(message(() => updateTransaction(db, a.user, id, { memo: "x", hidden: true }, today)), gone);
    assert.match(message(() => deleteTransactions(db, a.user, [a.loose, id], today)), gone);
    assert.match(message(() => bulkEdit(db, a.user, [a.loose, id], { memo: "x" })), /selection changed/);
    assert.match(message(() => saveSplit(db, a.user, id, [half, half])), gone);
    assert.match(message(() => unsplit(db, a.user, id)), gone);
  }
  assert.throws(() => spendFromGoal(db, a.user, GONE, theirs));
  const values = { accountId: a.account, date: today, merchant: "Mine", amountCents: -1, categoryId: null, memo: null, tagIds: [], adjust: true };
  assert.match(message(() => addTransaction(db, a.user, { ...values, accountId: b.account }, today)), /your accounts/);
  assert.match(message(() => addTransaction(db, a.user, { ...values, categoryId: b.category }, today)), gone);
  assert.match(message(() => addTransaction(db, a.user, { ...values, tagIds: [tag(b.user)] }, today)), gone);
  assert.match(message(() => updateTransaction(db, a.user, a.loose, { tagIds: [tag(b.user)] }, today)), gone);
  assert.match(message(() => updateTransaction(db, a.user, a.loose, { categoryId: b.category }, today)), gone);
  assert.match(message(() => bulkEdit(db, a.user, [a.loose], { addTagIds: [tag(b.user)] })), gone);
  assert.match(message(() => bulkEdit(db, a.user, [a.loose], { categoryId: b.category })), gone);
  assert.match(message(() => editTag(db, a.user, tag(b.user), "Hijack", "#112233")), gone);
  assert.match(message(() => deleteTag(db, a.user, tag(b.user))), gone);
  createTag(db, a.user, "Shared", "#112233");
  setPreferences(db, a.user, { reviewMode: "none", countPending: false });
  assert.equal(state(), before);

  updateTransaction(db, a.user, a.loose, { tagIds: [tag(a.user)], memo: "mine" }, today);
  deleteUser(db, a.user);
  assert.equal(state(), before);
  assert.deepEqual(rows(db, "PRAGMA foreign_key_check"), []);
});

test("one user's rules, and every id inside them, are closed to another", (t) => {
  const { db, a, b } = world(t);
  const tag = (user) => tagList(db, user).find((item) => item.name === "Tax").id;
  const anything = { amount: { direction: "out", op: "gt", cents: 0 } };
  const theirs = saveRule(db, b.user, null, anything, { memo: "theirs" }, { apply: false, overwrite: false }).id;
  const mine = saveRule(db, a.user, null, anything, { memo: "mine" }, { apply: false, overwrite: false }).id;
  const state = () => owned(db, b.user) + JSON.stringify(rows(db, "SELECT * FROM rules WHERE user_id = ?", b.user));
  const before = state();

  assert.deepEqual(ruleList(db, a.user).map((item) => item.id), [mine]);
  assert.deepEqual(ruleList(db, GONE), []);
  const preview = previewRule(db, a.user, null, anything, { hide: true });
  assert.equal(preview.matches, 2);
  assert.ok(preview.rows.every((row) => row.before.merchant.startsWith("Alpha")));

  for (const id of [theirs, GONE]) {
    assert.match(message(() => saveRule(db, a.user, id, anything, { hide: true }, { apply: true, overwrite: true })), /no longer available/);
    assert.match(message(() => setRuleEnabled(db, a.user, id, false)), /no longer available/);
    assert.match(message(() => deleteRule(db, a.user, id)), /no longer available/);
    assert.match(message(() => orderRules(db, a.user, [id])), /changed/);
  }
  const foreign = [
    [{ category: { op: "is", ids: [b.category] } }, { hide: true }],
    [{ account: { op: "is", ids: [b.account] } }, { hide: true }],
    [anything, { category: b.category }],
    [anything, { tags: [tag(b.user)] }],
    [anything, { split: { mode: "percent", parts: [{ value: 5000, category: b.category }, { value: 5000, category: null }] } }],
  ];
  for (const [conditions, actions] of foreign) {
    assert.match(message(() => saveRule(db, a.user, null, conditions, actions, { apply: true, overwrite: true })), /deleted/);
    assert.match(message(() => previewRule(db, a.user, null, conditions, actions)), /deleted/);
  }
  // Ids that reach the table some other way are skipped, not followed.
  db.prepare("UPDATE rules SET actions = ? WHERE id = ?").run(JSON.stringify({ category: b.category }), mine);
  assert.ok(ruleList(db, a.user)[0].problem);
  saveRule(db, a.user, null, anything, { memo: "run" }, { apply: true, overwrite: true });
  assert.equal(state(), before);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM transactions WHERE category_id = ? AND account_id = ?", b.category, a.account), 0);

  deleteUser(db, a.user);
  assert.equal(state(), before);
  assert.deepEqual(rows(db, "PRAGMA foreign_key_check"), []);
});

test("one user's report figures and saved reports are closed to another", (t) => {
  const db = open(t);
  const first = addUser(db), second = addUser(db);
  db.prepare("INSERT INTO accounts (id, user_id, name, kind, class) VALUES (900, ?, 'Theirs', 'bank', 'asset')").run(first);
  db.prepare("INSERT INTO transactions (id, date, merchant, account_id, amount_cents, kind) VALUES (900, '2026-11-02', 'Shop', 900, -500, 'expense')").run();
  const everything = parseFilter("account=900");
  assert.equal(reportRows(db, first, everything, "2026-11-15").length, 1);
  assert.deepEqual(reportRows(db, second, everything, "2026-11-15"), []);
  assert.deepEqual(tagRows(db, second, everything, "2026-11-15"), []);

  const id = createReport(db, first, "Mine", "tab=spending");
  assert.deepEqual(savedReports(db, second), []);
  assert.equal(message(() => updateReport(db, second, id, "Taken", "tab=income")), message(() => updateReport(db, second, GONE, "Taken", "tab=income")));
  assert.equal(message(() => deleteReport(db, second, id)), message(() => deleteReport(db, second, GONE)));
  assert.deepEqual(savedReports(db, first).map((item) => [item.name, item.params]), [["Mine", "tab=spending&chart=bars&by=category"]]);
  createReport(db, second, "Mine", "tab=income");
  deleteUser(db, first);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM saved_reports"), 1);
});

test("budget reads and writes stay with their user", (t) => {
  const { db, a, b } = world(t);
  applyForward(db, b.user, b.category, MONTH, 5000);
  setLimit(db, b.user, b.category, "2026-10", 100);
  const before = owned(db, b.user);

  const mine = loadBudget(db, a.user);
  assert.deepEqual(mine.categories.map((item) => item.id), [a.category]);
  assert.deepEqual([...mine.limits.values()].flatMap((month) => [...month.keys()]), [a.category]);
  assert.deepEqual(mine.months.get(MONTH), { income: a.income, flex: null });
  assert.equal(mine.actuals.get(MONTH).categories.has(b.category), false);
  assert.equal(repeating(db, a.user, MONTH).size, 0);
  assert.deepEqual(loadBudget(db, GONE).categories, []);

  const settings = { bucket: "fixed", rollover: true, start: MONTH, opening: 1, target: null, targetMonths: null };
  for (const id of [b.category, GONE]) {
    assert.match(message(() => setLimit(db, a.user, id, MONTH, 1)), /no longer available/);
    assert.match(message(() => applyForward(db, a.user, id, MONTH, 1)), /no longer available/);
    assert.match(message(() => saveCategorySettings(db, a.user, id, settings)), /no longer available/);
    assert.match(message(() => setRollover(db, a.user, id, true, MONTH)), /no longer available/);
    assert.match(message(() => moveMoney(db, a.user, MONTH, a.category, id, 1)), /no longer available/);
    assert.match(message(() => moveMoney(db, a.user, MONTH, id, a.category, 1)), /no longer available/);
  }
  setFlex(db, a.user, MONTH, 4200);
  setMode(db, a.user, "flex");
  clearMonth(db, a.user, "2026-10");
  clearMonth(db, a.user, MONTH);
  startMonth(db, a.user, "2026-12", "average", "2026-12-15");
  assert.equal(owned(db, b.user), before);
  assert.equal(loadBudget(db, b.user).mode, "category");
});

test("recurring items and bills belong to one user", (t) => {
  const { db, a, b } = world(t);
  const merchant = resolveMerchant(db, b.user, { description: "Bravo TV" });
  const today = "2026-11-15";
  db.prepare("UPDATE accounts SET kind = 'credit_card', class = 'liability', due_day = 20, minimum_payment_cents = 100 WHERE id = ?").run(b.account);
  const input = { merchant: "Bravo TV", name: null, accountId: b.account, paysId: null, categoryId: null, type: "expense", cadence: "monthly",
    nextDate: "2026-11-05", secondDay: null, amountCents: 700, varies: false };
  db.prepare("UPDATE transactions SET merchant_id = ? WHERE id = ?").run(merchant, b.transaction);
  const item = saveItem(db, b.user, null, input, today);
  const all = () => JSON.stringify([rows(db, "SELECT * FROM recurring_items"), rows(db, "SELECT * FROM recurring_occurrences")]);
  const before = all();

  assert.equal(monthEntries(db, b.user, MONTH, today)[0].transaction_id, b.transaction);
  assert.deepEqual(monthEntries(db, a.user, MONTH, today), []);
  assert.deepEqual(summaries(db, a.user, today, ["active", "suggested", "ended", "dismissed"]), []);
  assert.equal(itemDetail(db, a.user, item, today), null);
  assert.equal(suggestionCount(db, a.user), 0);
  assert.equal(itemForTransaction(db, a.user, b.transaction), null);
  assert.deepEqual(linkChoices(db, a.user, item, "2026-11-05", today), []);
  assert.deepEqual(bills(db, a.user, MONTH, today), []);
  assert.equal(bills(db, b.user, MONTH, today).length, 1);

  const mine = saveItem(db, a.user, null, { ...input, merchant: "Alpha TV", accountId: a.account }, today);
  const snapshot = all();
  for (const work of [
    () => accept(db, a.user, item, today),
    () => dismiss(db, a.user, item, { merchant: true }),
    () => end(db, a.user, item),
    () => restore(db, a.user, item, today),
    () => setSkipped(db, a.user, item, "2026-11-05", true),
    () => unlink(db, a.user, item, "2026-11-05"),
    () => link(db, a.user, item, "2026-11-05", a.transaction),
    () => link(db, a.user, mine, "2026-11-05", b.transaction),
    () => saveItem(db, a.user, item, { ...input, accountId: a.account }, today),
    () => saveItem(db, a.user, null, input, today),
    () => saveItem(db, a.user, null, { ...input, accountId: a.account, categoryId: b.category }, today),
    () => saveItem(db, a.user, null, { ...input, accountId: a.account, paysId: b.account }, today),
    () => saveItem(db, a.user, mine, { ...input, merchant: "Alpha TV", accountId: a.account, paysId: b.account }, today),
  ]) assert.throws(work, /no longer available/);
  assert.equal(all(), snapshot);
  runRecurring(db, a.user, today);
  assert.equal(JSON.stringify(rows(db, "SELECT * FROM recurring_items WHERE user_id = ?", b.user)), JSON.stringify(JSON.parse(before)[0]));

  deleteUser(db, b.user);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM recurring_items WHERE user_id = ?", b.user), 0);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM recurring_occurrences WHERE item_id = ?", item), 0);
});

test("one user's goals, their history and their debt terms are closed to another", (t) => {
  const { db, a, b } = world(t);
  const today = "2026-11-15";
  db.prepare("UPDATE accounts SET balance_cents = 100000 WHERE id IN (?, ?)").run(a.account, b.account);
  const goal = insertGoal(db, b.user, { name: "Bravo goal", target_cents: 5000, account_id: b.account, funding: "manual", monthly_cents: 100 });
  contribute(db, b.user, goal, 500, today, today);
  const recurring = createRecurring(db, b.user, { name: "Bravo yearly", schedule: "year", amountCents: 1000, start: "2026", source: "manual" });
  addEntry(db, b.user, recurring, { date: "2026-11-01", cents: 100 }, today);
  const entry = recurringProgress(db, b.user, today)[0].contributions[0].id;
  const mine = createRecurring(db, a.user, { name: "Alpha yearly", schedule: "year", amountCents: 1000, start: "2026", source: "manual" });
  setDebtExtra(db, b.user, 700);
  const theirs = () => JSON.stringify([
    savingsGoals(db, b.user), goalEntries(db, b.user, goal), recurringProgress(db, b.user, today), debtExtra(db, b.user), owned(db, b.user),
  ]);
  const before = theirs();

  assert.deepEqual(savingsGoals(db, a.user), []);
  assert.deepEqual(goalEntries(db, a.user, goal), []);
  assert.deepEqual(backingAccounts(db, a.user).map((account) => account.id), [a.account]);
  assert.deepEqual(recurringProgress(db, a.user, today).map((item) => item.goal.id), [mine]);
  assert.equal(candidates(db, a.user, today, "Bravo").length, 0);
  assert.deepEqual(liabilities(db, a.user), []);
  assert.equal(debtExtra(db, a.user), 0);
  assert.deepEqual(plannedContributions(db, a.user, "2026-11", today).map((item) => item.name), ["Alpha yearly"]);

  const missing = /could not be found/;
  for (const id of [goal, GONE]) {
    for (const work of [
      () => contribute(db, a.user, id, 1, today, today),
      () => withdraw(db, a.user, id, 1, today, today),
      () => archiveGoal(db, a.user, id, true, today),
      () => deleteGoal(db, a.user, id),
      () => moveGoal(db, a.user, id, "up"),
      () => editGoal(db, a.user, id, "one-time"),
    ]) assert.throws(work, missing);
  }
  for (const id of [recurring, GONE]) {
    for (const work of [
      () => findRecurring(db, a.user, id),
      () => renameRecurring(db, a.user, id, { name: "Mine", icon: "tag", end: null }),
      () => setAmount(db, a.user, id, 1, "2026", today),
      () => setPaused(db, a.user, id, true, today),
      () => archiveRecurring(db, a.user, id, true, today),
      () => deleteRecurring(db, a.user, id),
      () => addEntry(db, a.user, id, { date: today, cents: 1 }, today),
      () => removeEntry(db, a.user, id, entry),
      () => includeTransaction(db, a.user, id, a.transaction, today),
      () => excludeTransaction(db, a.user, id, a.transaction),
      () => restoreTransaction(db, a.user, id, a.transaction),
      () => assignPeriod(db, a.user, id, { entryId: entry }, "2025"),
    ]) assert.throws(work, missing);
  }
  assert.throws(() => removeEntry(db, a.user, mine, entry), /no longer there/);
  assert.throws(() => assignPeriod(db, a.user, mine, { entryId: entry }, "2026"), /no longer there/);
  for (const id of [b.transaction, GONE]) {
    assert.throws(() => includeTransaction(db, a.user, mine, id, today), /no longer available/);
    assert.throws(() => excludeTransaction(db, a.user, mine, id), /no longer available/);
  }
  const merchant = Number(db.prepare("INSERT INTO merchants (user_id, name) VALUES (?, 'Bravo Fund') RETURNING id").get(b.user).id);
  for (const [source, sourceId] of [["account", b.account], ["category", b.category], ["merchant", merchant]]) {
    assert.throws(() => createRecurring(db, a.user, { name: "Sneak", schedule: "year", amountCents: 1, start: "2026", source, sourceId }), /Choose/);
  }
  assert.throws(() => saveDebtTerms(db, a.user, b.account, 100, 100), missing);
  assert.equal(theirs(), before);
  deleteUser(db, b.user);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM recurring_goals WHERE user_id = ?", b.user), 0);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM goals WHERE user_id = ?", b.user), 0);
});

test("one user's holdings and securities are closed to another", (t) => {
  const { db, a, b } = world(t);
  const today = "2026-11-10";
  const own = (user) => createAccount(db, user, { name: "Invest", kind: "investment", valueCents: 0 }, today);
  const mine = own(a.user), theirs = own(b.user);
  const input = { ticker: "TMF", name: "Total Market Fund", type: "etf", quantity: "2", price: "50", costCents: null };
  saveManualHolding(db, a.user, { ...input, accountId: mine }, today);
  saveManualHolding(db, b.user, { ...input, accountId: theirs, quantity: "3" }, today);
  const securityOf = (accountId) => Number(db.prepare("SELECT security_id AS n FROM holdings WHERE account_id = ?").get(accountId).n);
  assert.notEqual(securityOf(mine), securityOf(theirs));

  for (const [me, account, value] of [[a.user, mine, 10_000], [b.user, theirs, 15_000]]) {
    assert.deepEqual(holdings(db, me).map((row) => row.account_id), [account]);
    const found = portfolio(db, me, { today, start: null, accountId: account === mine ? theirs : mine });
    assert.deepEqual([found.total, found.holdings.length, found.all.length], [value, 1, 1]);
    assert.deepEqual(movers(db, me, [mine, theirs]), []);
    assert.ok(contributions(db, me).every((row) => row.account_id === account));
  }
  const before = () => JSON.stringify([rows(db, "SELECT * FROM holdings ORDER BY account_id"), rows(db, "SELECT * FROM securities ORDER BY id"),
    rows(db, "SELECT id, balance_cents FROM accounts ORDER BY id")]);
  const snapshot = before();
  const gone = "This account is no longer available.";
  for (const id of [theirs, GONE]) {
    assert.equal(message(() => saveManualHolding(db, a.user, { ...input, accountId: id }, today)), gone);
    assert.equal(message(() => removeManualHolding(db, a.user, id, securityOf(theirs), today)), gone);
  }
  for (const securityId of [securityOf(theirs), GONE]) {
    assert.equal(message(() => saveManualHolding(db, a.user, { ...input, accountId: mine, securityId }, today)), "That holding is no longer there.");
    assert.equal(message(() => removeManualHolding(db, a.user, mine, securityId, today)), "That holding is no longer there.");
  }
  assert.equal(before(), snapshot);

  deleteUser(db, b.user);
  assert.deepEqual(rows(db, "SELECT account_id FROM holdings"), [{ account_id: mine }]);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM securities"), 1);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM holding_snapshots"), 1);
});

test("one user's forecast figures and scenarios are closed to another", (t) => {
  const { db, a, b } = world(t);
  const today = "2026-12-15";
  db.prepare("UPDATE accounts SET balance_cents = 7000 WHERE id = ?").run(b.account);
  const theirs = createScenario(db, b.user, "Bravo plan", emptyScenario());

  const data = forecastData(db, a.user, today);
  assert.deepEqual([data.cashCents, data.spendingCents, data.goals], [1000, 1000, []]);
  assert.deepEqual(scenarios(db, a.user), []);
  const gone = "That scenario is no longer available";
  for (const id of [theirs, GONE]) {
    assert.equal(message(() => findScenario(db, a.user, id)), gone);
    assert.equal(message(() => saveScenario(db, a.user, id, emptyScenario())), gone);
    assert.equal(message(() => renameScenario(db, a.user, id, "Taken")), gone);
    assert.equal(message(() => deleteScenario(db, a.user, id)), gone);
  }
  assert.deepEqual(scenarios(db, b.user).map((item) => item.name), ["Bravo plan"]);

  createScenario(db, a.user, "Bravo plan", emptyScenario());
  deleteUser(db, b.user);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM forecast_scenarios"), 1);
});

test("one user's overview, review, search and layout are closed to another", (t) => {
  const { db, a, b } = world(t);
  const today = "2026-11-15";
  const merchant = resolveMerchant(db, b.user, { description: "Bravo Kites" });
  db.prepare("UPDATE transactions SET merchant_id = ?, date = '2026-10-04' WHERE id = ?").run(merchant, b.transaction);
  db.prepare("UPDATE accounts SET name = 'Bravo vault', balance_cents = 7000 WHERE id = ?").run(b.account);
  createTag(db, b.user, "Bravo tag", "#112233");
  createReport(db, b.user, "Bravo report", "tab=spending&chart=bars");

  assert.deepEqual(search(db, a.user, "bravo"), []);
  assert.ok(search(db, b.user, "bravo").length >= 4);

  const ctx = figures.overview(db, a.user, "2026-10", today);
  assert.equal(figures.spending(ctx, "last").total, 0);
  assert.ok(figures.recent(ctx).every((row) => row.account_id === a.account));
  assert.equal(figures.netWorth(ctx).value, 1000);
  assert.ok(!JSON.stringify(review(db, a.user, "2026-10", today)).includes("Bravo"));
  assert.equal(reviewMonth(db, a.user, "2026-10", today).oldest, "2026-10");
  assert.equal(reviewOffer(db, a.user, "2026-11-02"), null);
  assert.equal(reviewOffer(db, b.user, "2026-11-02"), "2026-10");
  finishReview(db, a.user, "2026-10", today);
  assert.equal(reviewOffer(db, b.user, "2026-11-02"), "2026-10");

  const hidden = defaultLayout().map((item) => ({ ...item, hidden: true }));
  saveLayout(db, b.user, hidden);
  assert.deepEqual(loadLayout(db, a.user), defaultLayout());
  saveLayout(db, a.user, defaultLayout());
  resetLayout(db, a.user);
  assert.ok(loadLayout(db, b.user).every((item) => item.hidden));

  deleteUser(db, b.user);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM dashboard_widgets"), 0);
});

test("one user's update choices leave another's notice alone", (t) => {
  const { db, a, b } = pair(t);
  db.exec("INSERT INTO update_check (id, latest_version, checked_at, ok) VALUES (1, '2.0.0', '2026-11-10T00:00:00Z', 1)");
  setCheckUpdates(db, a, false);
  dismissVersion(db, a, "2.0.0");
  assert.equal(updateStatus(db, a, "1.0.0").notice, null);
  assert.deepEqual({ ...updateStatus(db, b, "1.0.0"), checkedAt: null },
    { version: "1.0.0", enabled: true, latest: "2.0.0", available: "2.0.0", notice: "2.0.0", checkedAt: null, failed: false });
});
