import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { initialize, migrations } from "./migrations.ts";

function connect(db) {
  db.exec("INSERT INTO providers (key, name, default_sync_interval_minutes, min_sync_interval_minutes, lookback_days) VALUES ('fixture', 'Fixture', 360, 15, 10)");
  return Number(db.prepare("INSERT INTO connections (user_id, provider, label) VALUES (1, 'fixture', 'Fixture') RETURNING id").get().id);
}

test("a fresh database reaches the latest version with its seeded user, providers and jobs", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, migrations.length);
  assert.deepEqual(db.prepare("SELECT id, currency, username, password_hash FROM users").all().map((row) => ({ ...row })),
    [{ id: 1, currency: "USD", username: null, password_hash: null }]);
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name = 'settings'").get(), undefined);
  assert.deepEqual(db.prepare("SELECT key FROM providers ORDER BY key").all().map((row) => row.key), ["demo", "plaid", "simplefin"]);
  assert.deepEqual({ ...db.prepare("SELECT name, default_sync_interval_minutes, min_sync_interval_minutes, lookback_days FROM providers WHERE key = 'plaid'").get() },
    { name: "Plaid", default_sync_interval_minutes: 360, min_sync_interval_minutes: 60, lookback_days: 14 });
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM user_providers").get().n, 3);
  assert.equal(db.prepare("SELECT schedule FROM jobs WHERE key = 'sync-connections'").get().schedule, "*/5 * * * *");
  assert.equal(db.prepare("PRAGMA foreign_keys").get().foreign_keys, 1);
});

test("upgrading a version 7 database preserves ids and links provider accounts", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const migration of migrations.slice(0, 7)) db.exec(migration.sql);
  db.exec("PRAGMA user_version = 7");
  db.exec(`
    INSERT INTO accounts (id, name, kind, balance_cents) VALUES (3, 'Manual checking', 'bank', 1000);
    INSERT INTO accounts (id, name, kind, balance_cents, provider, external_id)
      VALUES (7, 'Sandbox card', 'credit_card', 5000, 'legacy:sandbox', 'acc_1');
    INSERT INTO accounts (id, name, kind, balance_cents, provider, external_id)
      VALUES (8, 'Savings', 'bank', 8000, 'simplefin:main', 'sf_1');
    INSERT INTO categories (id, name) VALUES (1, 'Groceries');
    INSERT INTO transactions (id, date, merchant, account_id, amount_cents, category_id, kind, reviewed, external_id, memo) VALUES
      (10, '2026-11-01', 'Market', 3, -900, 1, 'expense', 1, NULL, 'Weekly shop'),
      (11, '2026-11-02', 'Payroll', 3, 5000, NULL, 'income', 0, NULL, NULL),
      (12, '2026-11-03', 'Cafe', 7, -400, 1, 'expense', 1, 'txn_1', NULL);
  `);
  initialize(db);
  const rows = (sql) => db.prepare(sql).all().map((row) => ({ ...row }));
  assert.deepEqual(rows("SELECT id FROM accounts ORDER BY id").map((row) => row.id), [3, 7, 8]);
  assert.deepEqual(rows("SELECT id FROM transactions ORDER BY id").map((row) => row.id), [10, 11, 12]);
  assert.deepEqual(rows("SELECT provider, label, enabled, status, credential_encrypted FROM connections"), [
    { provider: "simplefin", label: "simplefin:main", enabled: 0, status: "needs_reauth", credential_encrypted: null },
  ]);
  const card = db.prepare("SELECT class, external_id, balance_cents, connection_id FROM accounts WHERE id = 7").get();
  assert.deepEqual({ ...card }, { class: "liability", external_id: "acc_1", balance_cents: 5000, connection_id: null });
  const savings = db.prepare("SELECT class, external_id, balance_cents, connection_id FROM accounts WHERE id = 8").get();
  assert.deepEqual({ ...savings }, { class: "asset", external_id: "sf_1", balance_cents: 8000, connection_id: 1 });
  const manual = db.prepare("SELECT class, connection_id FROM accounts WHERE id = 3").get();
  assert.deepEqual({ ...manual }, { class: "asset", connection_id: null });
  assert.deepEqual(rows("SELECT id, category_id, reviewed, external_id, memo FROM transactions WHERE id IN (10, 12) ORDER BY id"), [
    { id: 10, category_id: 1, reviewed: 1, external_id: null, memo: "Weekly shop" },
    { id: 12, category_id: 1, reviewed: 1, external_id: "txn_1", memo: null },
  ]);
  const added = db.prepare("INSERT INTO accounts (user_id, name, kind, class) VALUES (1, 'New', 'bank', 'asset') RETURNING id").get();
  assert.ok(Number(added.id) > 7);
  assert.deepEqual(rows("PRAGMA foreign_key_check"), []);
});

test("upgrading a populated version 14 database keeps every row and marks chosen categories as the user's", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("PRAGMA foreign_keys = OFF");
  for (const migration of migrations.slice(0, 14)) db.exec(migration.sql);
  db.exec("PRAGMA user_version = 14; PRAGMA foreign_keys = ON");
  db.exec(`
    INSERT INTO categories (id, user_id, name, color) VALUES (4, 1, 'Food', '#112233');
    INSERT INTO categories (id, user_id, name, color, parent_id) VALUES (9, 1, 'Groceries', '#445566', 4);
    INSERT INTO accounts (id, user_id, name, kind, class) VALUES (1, 1, 'Checking', 'bank', 'asset');
    INSERT INTO transactions (id, date, merchant, account_id, amount_cents, category_id, kind, reviewed, memo, external_id, provider_category) VALUES
      (10, '2026-11-01', 'MARKET 55', 1, -900, 9, 'expense', 1, 'Weekly shop', 'a', 'FOOD'),
      (11, '2026-11-02', 'Payroll', 1, 5000, NULL, 'income', 0, NULL, NULL, NULL);
  `);
  initialize(db);
  const rows = (sql) => db.prepare(sql).all().map((row) => ({ ...row }));
  assert.deepEqual(rows("SELECT id, name, color, parent_id, type, system_key, icon, position, disabled, exclude_from_budget FROM categories ORDER BY id"), [
    { id: 4, name: "Food", color: "#112233", parent_id: null, type: "expense", system_key: null, icon: "tag", position: 4, disabled: 0, exclude_from_budget: 0 },
    { id: 9, name: "Groceries", color: "#445566", parent_id: 4, type: "expense", system_key: null, icon: "tag", position: 9, disabled: 0, exclude_from_budget: 0 },
  ]);
  assert.deepEqual(rows(`SELECT id, merchant, original_description, category_id, category_source, memo, reviewed, external_id, provider_category,
    hidden, source, merchant_id, split_parent_id FROM transactions ORDER BY id`), [
    { id: 10, merchant: "MARKET 55", original_description: "MARKET 55", category_id: 9, category_source: "user", memo: "Weekly shop", reviewed: 1,
      external_id: "a", provider_category: "FOOD", hidden: 0, source: "sync", merchant_id: null, split_parent_id: null },
    { id: 11, merchant: "Payroll", original_description: "Payroll", category_id: null, category_source: null, memo: null, reviewed: 0,
      external_id: null, provider_category: null, hidden: 0, source: "sync", merchant_id: null, split_parent_id: null },
  ]);
  assert.deepEqual(rows("SELECT id, user_id, type, category_name, merchant FROM ledger ORDER BY id"), [
    { id: 10, user_id: 1, type: "expense", category_name: "Groceries", merchant: "MARKET 55" },
    { id: 11, user_id: 1, type: "income", category_name: null, merchant: "Payroll" },
  ]);
  assert.deepEqual(rows("PRAGMA foreign_key_check"), []);
});

test("foreign keys are enforced after initialize", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  assert.throws(() => db.exec(
    "INSERT INTO transactions (date, merchant, account_id, amount_cents, kind) VALUES ('2026-11-01', 'Orphan', 999, 100, 'income')"
  ), /FOREIGN KEY/);
});

test("initialize on an up-to-date database changes nothing", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  db.exec("UPDATE users SET currency = 'EUR'");
  const schema = () => db.prepare("SELECT type, name, sql FROM sqlite_master ORDER BY name").all().map((row) => ({ ...row }));
  const before = schema();
  initialize(db);
  assert.deepEqual(schema(), before);
  assert.equal(db.prepare("SELECT currency FROM users").get().currency, "EUR");
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, migrations.length);
  assert.equal(db.prepare("PRAGMA foreign_keys").get().foreign_keys, 1);
});

test("deleting a connection keeps its accounts and transactions", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  const connectionId = connect(db);
  db.prepare("INSERT INTO accounts (id, user_id, name, kind, class, connection_id, external_id) VALUES (1, 1, 'Checking', 'bank', 'asset', ?, 'a')").run(connectionId);
  db.exec("INSERT INTO transactions (date, merchant, account_id, amount_cents, kind) VALUES ('2026-11-01', 'Payroll', 1, 100, 'income')");
  db.prepare("DELETE FROM connections WHERE id = ?").run(connectionId);
  assert.equal(db.prepare("SELECT connection_id FROM accounts WHERE id = 1").get().connection_id, null);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM transactions").get().count, 1);
});

test("upgrading a populated version 15 database keeps every row, adds default tags and counts pending rows", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("PRAGMA foreign_keys = OFF");
  for (const migration of migrations.slice(0, 15)) db.exec(migration.sql);
  db.exec("PRAGMA user_version = 15; PRAGMA foreign_keys = ON");
  db.exec(`
    INSERT INTO accounts (id, user_id, name, kind, class) VALUES (1, 1, 'Checking', 'bank', 'asset');
    INSERT INTO transactions (id, date, merchant, account_id, amount_cents, kind, pending, reviewed, memo, hidden) VALUES
      (10, '2026-11-01', 'Market', 1, -900, 'expense', 1, 1, 'Weekly shop', 0),
      (11, '2026-11-02', 'Payroll', 1, 5000, 'income', 0, 0, NULL, 1);
  `);
  initialize(db);
  const rows = (sql) => db.prepare(sql).all().map((row) => ({ ...row }));
  assert.deepEqual(rows(`SELECT id, date, amount_cents, pending, reviewed, memo, hidden, user_date, merchant_locked, balance_delta_cents
    FROM transactions ORDER BY id`), [
    { id: 10, date: "2026-11-01", amount_cents: -900, pending: 1, reviewed: 1, memo: "Weekly shop", hidden: 0,
      user_date: null, merchant_locked: 0, balance_delta_cents: null },
    { id: 11, date: "2026-11-02", amount_cents: 5000, pending: 0, reviewed: 0, memo: null, hidden: 1,
      user_date: null, merchant_locked: 0, balance_delta_cents: null },
  ]);
  assert.deepEqual(rows("SELECT review_mode, count_pending FROM users"), [{ review_mode: "uncertain", count_pending: 1 }]);
  assert.deepEqual(rows("SELECT name FROM tags ORDER BY name").map((row) => row.name), ["Reimburse", "Tax"]);
  assert.deepEqual(rows("SELECT id, date, synced_date, counted FROM ledger ORDER BY id"), [
    { id: 10, date: "2026-11-01", synced_date: "2026-11-01", counted: 1 }, { id: 11, date: "2026-11-02", synced_date: "2026-11-02", counted: 1 },
  ]);
  assert.deepEqual(rows("PRAGMA foreign_key_check"), []);
});

test("upgrading a version 16 database marks what was already set by hand", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("PRAGMA foreign_keys = OFF");
  for (const migration of migrations.slice(0, 16)) db.exec(migration.sql);
  db.exec("PRAGMA user_version = 16");
  db.exec(`
    INSERT INTO accounts (id, user_id, name, kind, class) VALUES (1, 1, 'Checking', 'bank', 'asset');
    INSERT INTO transactions (id, date, merchant, account_id, amount_cents, kind, memo, hidden, split_parent_id) VALUES
      (1, '2026-11-01', 'Plain', 1, -100, 'expense', NULL, 0, NULL), (2, '2026-11-01', 'Noted', 1, -100, 'expense', 'note', 0, NULL),
      (3, '2026-11-01', 'Tagged', 1, -100, 'expense', NULL, 1, NULL), (4, '2026-11-01', 'Seen', 1, -100, 'expense', NULL, 0, NULL),
      (5, '2026-11-01', 'Whole', 1, -200, 'expense', NULL, 0, NULL), (6, '2026-11-01', 'Half', 1, -100, 'expense', NULL, 0, 5);
    INSERT INTO transaction_tags (transaction_id, tag_id) SELECT 3, id FROM tags;
    INSERT INTO transaction_changes (user_id, transaction_id, field, old_value, new_value, actor, at) VALUES
      (1, 4, 'Reviewed', 'No', 'Yes', 'user', '2026-11-01T00:00:00Z'), (1, 4, 'Hidden', 'Yes', 'No', 'user', '2026-11-01T00:00:00Z'),
      (1, 1, 'Reviewed', 'No', 'Yes', 'sync', '2026-11-01T00:00:00Z');
  `);
  initialize(db);
  assert.deepEqual(db.prepare("SELECT user_fields FROM transactions ORDER BY id").all().map((row) => row.user_fields), [0, 1, 6, 12, 16, 0]);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM transaction_changes WHERE rule_name IS NULL").get().n, 3);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM rules").get().n, 0);
});

test("upgrading a populated version 17 database rebuilds accounts without losing anything that points at them", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("PRAGMA foreign_keys = OFF");
  for (const migration of migrations.slice(0, 17)) db.exec(migration.sql);
  db.exec("PRAGMA user_version = 17; PRAGMA foreign_keys = ON");
  const connection = connect(db);
  db.exec(`
    INSERT INTO accounts (id, user_id, name, kind, class, currency, balance_cents, balance_as_of, connection_id, external_id, institution,
        last_four, closed_at, created_at, goal_buffer_cents) VALUES
      (4, 1, 'Synced', 'bank', 'asset', 'USD', 1000, '2026-11-01T00:00:00Z', ${connection}, 'x', 'First', '1234', NULL, '2026-01-01T00:00:00Z', 50),
      (9, 1, 'Cash tin', 'other', 'asset', 'USD', 20, NULL, NULL, NULL, NULL, NULL, '2026-02-02', '2026-01-02T00:00:00Z', 0),
      (12, 1, 'Gone', 'bank', 'asset', 'USD', 0, NULL, NULL, NULL, NULL, NULL, NULL, '2026-01-03T00:00:00Z', 0);
    DELETE FROM accounts WHERE id = 12;
    INSERT INTO balance_snapshots (account_id, date, balance_cents) VALUES (4, '2026-11-01', 1000), (9, '2026-11-01', 20);
    INSERT INTO transactions (id, date, merchant, account_id, amount_cents, kind) VALUES (1, '2026-11-01', 'Market', 4, -900, 'expense');
    INSERT INTO goals (id, user_id, name, target_cents, account_id) VALUES (1, 1, 'Trip', 100, 4);
  `);
  const columns = `id, user_id, name, kind, class, currency, balance_cents, balance_as_of, connection_id, external_id, institution,
    last_four, closed_at, created_at, goal_buffer_cents`;
  const rows = (sql) => db.prepare(sql).all().map((row) => ({ ...row }));
  const before = rows(`SELECT ${columns} FROM accounts ORDER BY id`);
  initialize(db);
  assert.deepEqual(rows(`SELECT ${columns} FROM accounts ORDER BY id`), before);
  assert.deepEqual(rows("SELECT account_id, source FROM balance_snapshots ORDER BY account_id"),
    [{ account_id: 4, source: "synced" }, { account_id: 9, source: "manual" }]);
  assert.deepEqual(rows("SELECT account_id, account_name, hidden FROM ledger"), [{ account_id: 4, account_name: "Synced", hidden: 0 }]);
  assert.equal(rows("SELECT account_id FROM goals")[0].account_id, 4);
  assert.deepEqual(rows("PRAGMA foreign_key_check"), []);
  // Ids of deleted accounts are not handed out again.
  assert.equal(db.prepare("INSERT INTO accounts (user_id, name, kind, class) VALUES (1, 'Home', 'property', 'asset') RETURNING id").get().id, 13);
  assert.equal(rows("SELECT name FROM sqlite_master WHERE type = 'index' AND name IN ('account_user', 'account_secured_by')").length, 2);
  assert.throws(() => db.exec("INSERT INTO accounts (user_id, name, kind, class, connection_id, external_id) VALUES (1, 'Twin', 'bank', 'asset', "
    + connection + ", 'x')"), /UNIQUE/);
  db.exec("DELETE FROM connections");
  assert.equal(rows("SELECT connection_id FROM accounts WHERE id = 4")[0].connection_id, null);
});

test("upgrading a populated version 22 database adds investment storage and leaves what is there alone", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("PRAGMA foreign_keys = OFF");
  for (const migration of migrations.slice(0, 22)) db.exec(migration.sql);
  db.exec("PRAGMA user_version = 22; PRAGMA foreign_keys = ON");
  const connection = connect(db);
  db.exec(`INSERT INTO accounts (id, user_id, name, kind, class, apr_bps, due_day, connection_id, external_id)
      VALUES (4, 1, 'Card', 'credit_card', 'liability', 1999, 21, ${connection}, 'x');
    INSERT INTO transactions (id, date, merchant, account_id, amount_cents, kind) VALUES (1, '2026-11-01', 'Market', 4, -900, 'expense');`);
  initialize(db);
  const row = (sql) => ({ ...db.prepare(sql).get() });
  assert.deepEqual(row("SELECT apr_bps, due_day, provider_apr_bps, next_due_date, overdue FROM accounts WHERE id = 4"),
    { apr_bps: 1999, due_day: 21, provider_apr_bps: null, next_due_date: null, overdue: null });
  assert.deepEqual(row("SELECT amount_cents, activity FROM transactions WHERE id = 1"), { amount_cents: -900, activity: null });
  assert.deepEqual(row("SELECT notices, details_requested_at FROM connections"), { notices: null, details_requested_at: null });
  assert.equal(row("SELECT COUNT(*) AS n FROM holdings").n, 0);
});

test("upgrading a populated version 24 database adds overview storage and keeps every user", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("PRAGMA foreign_keys = OFF");
  for (const migration of migrations.slice(0, 24)) db.exec(migration.sql);
  db.exec("PRAGMA user_version = 24; PRAGMA foreign_keys = ON");
  connect(db);
  const rows = (sql) => db.prepare(sql).all().map((row) => ({ ...row }));
  const before = rows("SELECT * FROM users ORDER BY id");
  initialize(db);
  assert.deepEqual(rows("SELECT * FROM users ORDER BY id"), before.map((row) => ({ ...row, review_done_month: null, check_updates: 1, dismissed_version: null })));
  assert.deepEqual(rows("SELECT * FROM dashboard_widgets"), []);
  assert.throws(() => db.exec("INSERT INTO dashboard_widgets (user_id, widget, side, position) VALUES (1, 'budget', 'middle', 0)"), /CHECK/);
});

test("upgrading a populated version 26 database turns the update check on for every user", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("PRAGMA foreign_keys = OFF");
  for (const migration of migrations.slice(0, 26)) db.exec(migration.sql);
  db.exec("PRAGMA user_version = 26; PRAGMA foreign_keys = ON; INSERT INTO users (id, username) VALUES (2, 'second')");
  const rows = (sql) => db.prepare(sql).all().map((row) => ({ ...row }));
  const before = rows("SELECT * FROM users ORDER BY id");
  initialize(db);
  assert.deepEqual(rows("SELECT * FROM users ORDER BY id"), before.map((row) => ({ ...row, check_updates: 1, dismissed_version: null })));
  assert.deepEqual(rows("SELECT * FROM update_check"), []);
  assert.deepEqual(rows("SELECT enabled, next_run_at FROM jobs WHERE key = 'check-updates'"), [{ enabled: 1, next_run_at: null }]);
  assert.throws(() => db.exec("INSERT INTO update_check (id, checked_at, ok) VALUES (2, 'now', 1)"), /CHECK/);
});
