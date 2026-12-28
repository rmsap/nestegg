import type { DatabaseSync } from "node:sqlite";

const keepSequence = (table: string) => `
      INSERT INTO sqlite_sequence (name, seq) SELECT '${table}_v9', 0
        WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = '${table}_v9');
      UPDATE sqlite_sequence SET seq = max(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = '${table}'), 0))
        WHERE name = '${table}_v9';`;

export const migrations = [
  {
    version: 1,
    sql: `
      CREATE TABLE categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL COLLATE NOCASE UNIQUE,
        limit_cents INTEGER NOT NULL CHECK (limit_cents >= 0)
      ) STRICT;
      CREATE TABLE transactions (
        id INTEGER PRIMARY KEY,
        date TEXT NOT NULL,
        merchant TEXT NOT NULL,
        account TEXT NOT NULL,
        amount_cents INTEGER NOT NULL,
        category_id INTEGER REFERENCES categories(id),
        kind TEXT NOT NULL CHECK (kind IN ('expense', 'income', 'transfer')),
        pending INTEGER NOT NULL DEFAULT 0 CHECK (pending IN (0,1)),
        reviewed INTEGER NOT NULL DEFAULT 0 CHECK (reviewed IN (0,1)),
        CHECK ((kind = 'expense') = (category_id IS NOT NULL))
      ) STRICT;
      CREATE INDEX transaction_category_date ON transactions(category_id, date);
      CREATE INDEX transaction_date ON transactions(date);
    `,
  },
  {
    version: 2,
    sql: `
      CREATE TABLE accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('bank', 'credit_card', 'investment', 'other')),
        balance_cents INTEGER
      ) STRICT;
      INSERT INTO accounts (name, kind)
        SELECT DISTINCT account, 'other' FROM transactions ORDER BY account;

      CREATE TABLE budget_months (
        month TEXT PRIMARY KEY,
        expected_income_cents INTEGER NOT NULL DEFAULT 0 CHECK (expected_income_cents >= 0)
      ) STRICT;
      CREATE TABLE budget_limits (
        month TEXT NOT NULL REFERENCES budget_months(month) ON DELETE CASCADE,
        category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
        limit_cents INTEGER NOT NULL CHECK (limit_cents >= 0),
        PRIMARY KEY (month, category_id)
      ) STRICT;
      CREATE INDEX budget_limits_category ON budget_limits(category_id);
      -- The previous interface displayed all limits under November 2026.
      INSERT INTO budget_months (month, expected_income_cents)
        SELECT '2026-11', 680000 WHERE EXISTS (SELECT 1 FROM categories);
      INSERT INTO budget_limits
        SELECT '2026-11', id, limit_cents FROM categories;

      CREATE TABLE transactions_v2 (
        id INTEGER PRIMARY KEY,
        date TEXT NOT NULL,
        merchant TEXT NOT NULL,
        account_id INTEGER NOT NULL REFERENCES accounts(id),
        amount_cents INTEGER NOT NULL,
        category_id INTEGER REFERENCES categories(id),
        kind TEXT NOT NULL CHECK (kind IN ('expense', 'income', 'transfer')),
        pending INTEGER NOT NULL DEFAULT 0 CHECK (pending IN (0,1)),
        reviewed INTEGER NOT NULL DEFAULT 0 CHECK (reviewed IN (0,1)),
        CHECK ((kind = 'expense') = (category_id IS NOT NULL))
      ) STRICT;
      INSERT INTO transactions_v2
        SELECT t.id, t.date, t.merchant, a.id, t.amount_cents, t.category_id,
          t.kind, t.pending, t.reviewed
        FROM transactions t JOIN accounts a ON a.name = t.account;
      DROP TABLE transactions;
      ALTER TABLE transactions_v2 RENAME TO transactions;
      CREATE INDEX transaction_category_date ON transactions(category_id, date);
      CREATE INDEX transaction_date ON transactions(date);
      CREATE INDEX transaction_account_date ON transactions(account_id, date);
      ALTER TABLE categories DROP COLUMN limit_cents;
    `,
  },
  {
    version: 3,
    sql: `
      ALTER TABLE accounts ADD COLUMN provider TEXT;
      ALTER TABLE accounts ADD COLUMN external_id TEXT;
      CREATE UNIQUE INDEX accounts_provider_identity ON accounts(provider, external_id);

      CREATE TABLE transactions_v3 (
        id INTEGER PRIMARY KEY,
        date TEXT NOT NULL,
        merchant TEXT NOT NULL,
        account_id INTEGER NOT NULL REFERENCES accounts(id),
        amount_cents INTEGER NOT NULL,
        category_id INTEGER REFERENCES categories(id),
        kind TEXT NOT NULL CHECK (kind IN ('expense', 'income', 'transfer')),
        pending INTEGER NOT NULL DEFAULT 0 CHECK (pending IN (0,1)),
        reviewed INTEGER NOT NULL DEFAULT 0 CHECK (reviewed IN (0,1)),
        external_id TEXT,
        UNIQUE (account_id, external_id)
      ) STRICT;
      INSERT INTO transactions_v3
        (id, date, merchant, account_id, amount_cents, category_id, kind, pending, reviewed)
        SELECT id, date, merchant, account_id, amount_cents, category_id, kind, pending, reviewed
        FROM transactions;
      DROP TABLE transactions;
      ALTER TABLE transactions_v3 RENAME TO transactions;
      CREATE INDEX transaction_category_date ON transactions(category_id, date);
      CREATE INDEX transaction_date ON transactions(date);
    `,
  },
  {
    version: 4,
    sql: "ALTER TABLE transactions ADD COLUMN memo TEXT",
  },
  {
    version: 5,
    sql: `
      CREATE TABLE users (
        id INTEGER PRIMARY KEY,
        primary_color TEXT CHECK (
          length(primary_color) = 7 AND substr(primary_color, 1, 1) = '#'
          AND substr(primary_color, 2) NOT GLOB '*[^0-9a-f]*'
        )
      ) STRICT;
      INSERT INTO users (id) VALUES (1);
    `,
  },
  {
    version: 6,
    sql: `ALTER TABLE users ADD COLUMN color_mode TEXT NOT NULL DEFAULT 'system'
      CHECK (color_mode IN ('system', 'light', 'dark'))`,
  },
  {
    version: 7,
    sql: `ALTER TABLE categories ADD COLUMN color TEXT NOT NULL DEFAULT '#245e49'
      CHECK (length(color) = 7 AND substr(color, 1, 1) = '#'
        AND substr(color, 2) NOT GLOB '*[^0-9a-f]*')`,
  },
  {
    version: 8,
    sql: `
      CREATE TABLE settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        currency TEXT NOT NULL DEFAULT 'USD',
        password_hash TEXT,
        session_version INTEGER NOT NULL DEFAULT 1,
        setup_completed_at TEXT
      ) STRICT;
      INSERT INTO settings (id) VALUES (1);

      CREATE TABLE providers (
        key TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
        sync_interval_minutes INTEGER NOT NULL,
        min_sync_interval_minutes INTEGER NOT NULL,
        lookback_days INTEGER NOT NULL,
        CHECK (sync_interval_minutes >= min_sync_interval_minutes AND min_sync_interval_minutes > 0 AND lookback_days > 0)
      ) STRICT;
      INSERT INTO providers (key, name, enabled, sync_interval_minutes, min_sync_interval_minutes, lookback_days) VALUES
        ('simplefin', 'SimpleFIN Bridge', 1, 720, 60, 30);

      CREATE TABLE connections (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        provider TEXT NOT NULL REFERENCES providers(key),
        label TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'needs_reauth', 'error')),
        enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
        credential_encrypted TEXT,
        last_synced_at TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ) STRICT;

      CREATE TABLE jobs (
        key TEXT PRIMARY KEY,
        schedule TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
        next_run_at TEXT,
        last_run_at TEXT,
        locked_until TEXT
      ) STRICT;
      INSERT INTO jobs (key, schedule) VALUES ('sync-connections', '*/5 * * * *');

      CREATE TABLE job_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        job_key TEXT NOT NULL REFERENCES jobs(key) ON DELETE CASCADE,
        trigger TEXT NOT NULL CHECK (trigger IN ('schedule', 'manual')),
        started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        finished_at TEXT,
        status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'ok', 'failed')),
        error TEXT
      ) STRICT;
      CREATE INDEX job_run_job_started ON job_runs(job_key, started_at);

      CREATE TABLE sync_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        connection_id INTEGER NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
        job_run_id INTEGER REFERENCES job_runs(id) ON DELETE SET NULL,
        started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        finished_at TEXT,
        status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'ok', 'failed')),
        window_start TEXT,
        window_end TEXT,
        accounts_seen INTEGER NOT NULL DEFAULT 0,
        transactions_added INTEGER NOT NULL DEFAULT 0,
        transactions_updated INTEGER NOT NULL DEFAULT 0,
        transactions_removed INTEGER NOT NULL DEFAULT 0,
        error TEXT
      ) STRICT;
      CREATE INDEX sync_run_connection_started ON sync_runs(connection_id, started_at);

      CREATE TABLE events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        severity TEXT NOT NULL CHECK (severity IN ('info', 'notice', 'warning', 'error')),
        type TEXT NOT NULL,
        actor TEXT NOT NULL CHECK (actor IN ('owner', 'scheduler', 'system')),
        connection_id INTEGER REFERENCES connections(id) ON DELETE SET NULL,
        sync_run_id INTEGER REFERENCES sync_runs(id) ON DELETE SET NULL,
        job_run_id INTEGER REFERENCES job_runs(id) ON DELETE SET NULL,
        message TEXT NOT NULL,
        detail TEXT
      ) STRICT;
      CREATE INDEX event_at ON events(at);
      CREATE INDEX event_type_at ON events(type, at);

      CREATE TABLE notification_targets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        type TEXT NOT NULL CHECK (type IN ('smtp', 'webhook')),
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
        config TEXT NOT NULL,
        secret_encrypted TEXT
      ) STRICT;
      CREATE TABLE notification_matchers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
        match_severity TEXT NOT NULL,
        match_types TEXT NOT NULL DEFAULT '[]'
      ) STRICT;
      INSERT INTO notification_matchers (name, enabled, match_severity, match_types)
        VALUES ('default', 1, '["warning","error"]', '[]');
      CREATE TABLE notification_matcher_targets (
        matcher_id INTEGER NOT NULL REFERENCES notification_matchers(id) ON DELETE CASCADE,
        target_id INTEGER NOT NULL REFERENCES notification_targets(id) ON DELETE CASCADE,
        PRIMARY KEY (matcher_id, target_id)
      ) STRICT;
      CREATE TABLE notification_deliveries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
        target_id INTEGER NOT NULL REFERENCES notification_targets(id) ON DELETE CASCADE,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
        attempts INTEGER NOT NULL DEFAULT 0,
        sent_at TEXT,
        error TEXT
      ) STRICT;
      CREATE INDEX notification_delivery_status ON notification_deliveries(status);

      INSERT INTO connections (provider, label, enabled, status)
        SELECT key, label, 0, 'needs_reauth' FROM (
          SELECT DISTINCT provider AS label,
            substr(provider, 1, instr(provider || ':', ':') - 1) AS key
          FROM accounts WHERE provider IS NOT NULL
        ) WHERE key IN (SELECT key FROM providers) ORDER BY label;

      CREATE TABLE accounts_v6 (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('bank', 'credit_card', 'investment', 'loan', 'other')),
        class TEXT NOT NULL CHECK (class IN ('asset', 'liability')),
        currency TEXT NOT NULL DEFAULT 'USD',
        balance_cents INTEGER,
        balance_as_of TEXT,
        connection_id INTEGER REFERENCES connections(id) ON DELETE SET NULL,
        external_id TEXT,
        institution TEXT,
        last_four TEXT,
        closed_at TEXT,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        UNIQUE (connection_id, external_id)
      ) STRICT;
      INSERT INTO accounts_v6 (id, name, kind, class, balance_cents, connection_id, external_id)
        SELECT a.id, a.name, a.kind, CASE WHEN a.kind = 'credit_card' THEN 'liability' ELSE 'asset' END,
          a.balance_cents, (SELECT c.id FROM connections c WHERE c.label = a.provider), a.external_id
        FROM accounts a;
      UPDATE sqlite_sequence SET seq = max(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'accounts'), 0))
        WHERE name = 'accounts_v6';
      DROP TABLE accounts;
      ALTER TABLE accounts_v6 RENAME TO accounts;

      CREATE TABLE balance_snapshots (
        account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        date TEXT NOT NULL,
        balance_cents INTEGER NOT NULL,
        PRIMARY KEY (account_id, date)
      ) STRICT;

      CREATE TABLE transactions_v6 (
        id INTEGER PRIMARY KEY,
        date TEXT NOT NULL,
        merchant TEXT NOT NULL,
        account_id INTEGER NOT NULL REFERENCES accounts(id),
        amount_cents INTEGER NOT NULL,
        category_id INTEGER REFERENCES categories(id),
        kind TEXT NOT NULL CHECK (kind IN ('expense', 'income', 'transfer')),
        pending INTEGER NOT NULL DEFAULT 0 CHECK (pending IN (0,1)),
        reviewed INTEGER NOT NULL DEFAULT 0 CHECK (reviewed IN (0,1)),
        external_id TEXT,
        memo TEXT,
        removed_at TEXT,
        first_seen_sync_run_id INTEGER REFERENCES sync_runs(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        UNIQUE (account_id, external_id)
      ) STRICT;
      INSERT INTO transactions_v6
        (id, date, merchant, account_id, amount_cents, category_id, kind, pending, reviewed, external_id, memo)
        SELECT id, date, merchant, account_id, amount_cents, category_id, kind, pending, reviewed, external_id, memo
        FROM transactions;
      DROP TABLE transactions;
      ALTER TABLE transactions_v6 RENAME TO transactions;
      CREATE INDEX transaction_category_date ON transactions(category_id, date);
      CREATE INDEX transaction_date ON transactions(date);
      CREATE INDEX transaction_account_date ON transactions(account_id, date);
    `,
  },
  {
    version: 9,
    sql: `
      ALTER TABLE providers ADD COLUMN settings_encrypted TEXT;
      ALTER TABLE transactions ADD COLUMN counterparty TEXT;
      ALTER TABLE transactions ADD COLUMN provider_category TEXT;
      INSERT INTO providers (key, name, enabled, sync_interval_minutes, min_sync_interval_minutes, lookback_days) VALUES
        ('demo', 'Demo Bank', 1, 60, 1, 10);
    `,
  },
  {
    version: 10,
    sql: `
      INSERT INTO providers (key, name, enabled, sync_interval_minutes, min_sync_interval_minutes, lookback_days) VALUES
        ('plaid', 'Plaid', 1, 360, 60, 14);
    `,
  },
  {
    version: 11,
    sql: `
      CREATE TABLE users_v9 (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT COLLATE NOCASE UNIQUE,
        password_hash TEXT,
        session_version INTEGER NOT NULL DEFAULT 1,
        currency TEXT NOT NULL DEFAULT 'USD',
        primary_color TEXT CHECK (
          length(primary_color) = 7 AND substr(primary_color, 1, 1) = '#'
          AND substr(primary_color, 2) NOT GLOB '*[^0-9a-f]*'
        ),
        color_mode TEXT NOT NULL DEFAULT 'system' CHECK (color_mode IN ('system', 'light', 'dark')),
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ) STRICT;
      INSERT INTO users_v9 (id, password_hash, session_version, currency, primary_color, color_mode)
        SELECT u.id, s.password_hash,
          COALESCE(s.session_version, 1), COALESCE(s.currency, 'USD'), u.primary_color, u.color_mode
        FROM users u LEFT JOIN settings s ON s.id = 1;
      ${keepSequence("users")}
      DROP TABLE users;
      ALTER TABLE users_v9 RENAME TO users;
      DROP TABLE settings;

      CREATE TABLE user_providers (
        user_id INTEGER NOT NULL REFERENCES users(id),
        provider TEXT NOT NULL REFERENCES providers(key),
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
        settings_encrypted TEXT,
        sync_interval_minutes INTEGER NOT NULL,
        PRIMARY KEY (user_id, provider)
      ) STRICT;
      INSERT INTO user_providers (user_id, provider, enabled, settings_encrypted, sync_interval_minutes)
        SELECT 1, key, enabled, settings_encrypted, sync_interval_minutes FROM providers;
      CREATE TABLE providers_v9 (
        key TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        default_sync_interval_minutes INTEGER NOT NULL,
        min_sync_interval_minutes INTEGER NOT NULL,
        lookback_days INTEGER NOT NULL,
        CHECK (default_sync_interval_minutes >= min_sync_interval_minutes AND min_sync_interval_minutes > 0 AND lookback_days > 0)
      ) STRICT;
      INSERT INTO providers_v9 (key, name, default_sync_interval_minutes, min_sync_interval_minutes, lookback_days)
        SELECT key, name,
          CASE key WHEN 'simplefin' THEN 720 WHEN 'demo' THEN 60 WHEN 'plaid' THEN 360 ELSE sync_interval_minutes END,
          min_sync_interval_minutes, lookback_days
        FROM providers;
      DROP TABLE providers;
      ALTER TABLE providers_v9 RENAME TO providers;

      CREATE TABLE connections_v9 (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id),
        provider TEXT NOT NULL REFERENCES providers(key),
        label TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'needs_reauth', 'error')),
        enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
        credential_encrypted TEXT,
        last_synced_at TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ) STRICT;
      INSERT INTO connections_v9 (id, user_id, provider, label, status, enabled, credential_encrypted, last_synced_at, last_error, created_at)
        SELECT id, 1, provider, label, status, enabled, credential_encrypted, last_synced_at, last_error, created_at FROM connections;
      ${keepSequence("connections")}
      DROP TABLE connections;
      ALTER TABLE connections_v9 RENAME TO connections;
      CREATE INDEX connection_user ON connections(user_id);

      CREATE TABLE accounts_v9 (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id),
        name TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('bank', 'credit_card', 'investment', 'loan', 'other')),
        class TEXT NOT NULL CHECK (class IN ('asset', 'liability')),
        currency TEXT NOT NULL DEFAULT 'USD',
        balance_cents INTEGER,
        balance_as_of TEXT,
        connection_id INTEGER REFERENCES connections(id) ON DELETE SET NULL,
        external_id TEXT,
        institution TEXT,
        last_four TEXT,
        closed_at TEXT,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        UNIQUE (connection_id, external_id)
      ) STRICT;
      INSERT INTO accounts_v9 (id, user_id, name, kind, class, currency, balance_cents, balance_as_of, connection_id, external_id, institution, last_four, closed_at, created_at)
        SELECT id, 1, name, kind, class, currency, balance_cents, balance_as_of, connection_id, external_id, institution, last_four, closed_at, created_at FROM accounts;
      ${keepSequence("accounts")}
      DROP TABLE accounts;
      ALTER TABLE accounts_v9 RENAME TO accounts;
      CREATE INDEX account_user ON accounts(user_id);

      CREATE TABLE categories_v9 (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id),
        name TEXT NOT NULL COLLATE NOCASE,
        color TEXT NOT NULL DEFAULT '#245e49'
          CHECK (length(color) = 7 AND substr(color, 1, 1) = '#' AND substr(color, 2) NOT GLOB '*[^0-9a-f]*'),
        UNIQUE (user_id, name)
      ) STRICT;
      INSERT INTO categories_v9 (id, user_id, name, color) SELECT id, 1, name, color FROM categories;
      ${keepSequence("categories")}
      CREATE TABLE budget_months_v9 (
        user_id INTEGER NOT NULL REFERENCES users(id),
        month TEXT NOT NULL,
        expected_income_cents INTEGER NOT NULL DEFAULT 0 CHECK (expected_income_cents >= 0),
        PRIMARY KEY (user_id, month)
      ) STRICT;
      INSERT INTO budget_months_v9 (user_id, month, expected_income_cents) SELECT 1, month, expected_income_cents FROM budget_months;
      CREATE TABLE budget_limits_v9 (
        user_id INTEGER NOT NULL REFERENCES users(id),
        month TEXT NOT NULL,
        category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
        limit_cents INTEGER NOT NULL CHECK (limit_cents >= 0),
        PRIMARY KEY (user_id, month, category_id),
        FOREIGN KEY (user_id, month) REFERENCES budget_months(user_id, month) ON DELETE CASCADE
      ) STRICT;
      INSERT INTO budget_limits_v9 (user_id, month, category_id, limit_cents) SELECT 1, month, category_id, limit_cents FROM budget_limits;
      DROP TABLE budget_limits;
      DROP TABLE budget_months;
      DROP TABLE categories;
      ALTER TABLE categories_v9 RENAME TO categories;
      ALTER TABLE budget_months_v9 RENAME TO budget_months;
      ALTER TABLE budget_limits_v9 RENAME TO budget_limits;
      CREATE INDEX budget_limits_category ON budget_limits(category_id);

      ALTER TABLE events ADD COLUMN user_id INTEGER REFERENCES users(id);
      UPDATE events SET user_id = 1;
      CREATE INDEX event_user_at ON events(user_id, at);

      CREATE TABLE notification_targets_v9 (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id),
        name TEXT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('smtp', 'webhook')),
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
        config TEXT NOT NULL,
        secret_encrypted TEXT,
        UNIQUE (user_id, name)
      ) STRICT;
      INSERT INTO notification_targets_v9 (id, user_id, name, type, enabled, config, secret_encrypted)
        SELECT id, 1, name, type, enabled, config, secret_encrypted FROM notification_targets;
      ${keepSequence("notification_targets")}
      DROP TABLE notification_targets;
      ALTER TABLE notification_targets_v9 RENAME TO notification_targets;
      CREATE TABLE notification_matchers_v9 (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id),
        name TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
        match_severity TEXT NOT NULL,
        match_types TEXT NOT NULL DEFAULT '[]',
        UNIQUE (user_id, name)
      ) STRICT;
      INSERT INTO notification_matchers_v9 (id, user_id, name, enabled, match_severity, match_types)
        SELECT id, 1, name, enabled, match_severity, match_types FROM notification_matchers;
      ${keepSequence("notification_matchers")}
      DROP TABLE notification_matchers;
      ALTER TABLE notification_matchers_v9 RENAME TO notification_matchers;
    `,
  },
  {
    version: 12,
    sql: `
      CREATE TABLE goals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 60),
        target_cents INTEGER NOT NULL CHECK (target_cents > 0),
        saved_cents INTEGER NOT NULL DEFAULT 0 CHECK (saved_cents >= 0),
        account_id INTEGER REFERENCES accounts(id),
        funding_mode TEXT NOT NULL DEFAULT 'refillable' CHECK (funding_mode IN ('one-time', 'refillable')),
        state TEXT NOT NULL DEFAULT 'funding' CHECK (state IN ('funding', 'spending', 'closed'))
      ) STRICT;
      CREATE INDEX goals_user ON goals(user_id);
      CREATE INDEX goals_account ON goals(account_id);
      ALTER TABLE accounts ADD COLUMN goal_buffer_cents INTEGER NOT NULL DEFAULT 0 CHECK (goal_buffer_cents >= 0);
      CREATE TABLE goal_purchases (
        transaction_id INTEGER PRIMARY KEY REFERENCES transactions(id) ON DELETE CASCADE,
        goal_id INTEGER NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
        amount_cents INTEGER NOT NULL CHECK (amount_cents > 0)
      ) STRICT;
      CREATE INDEX goal_purchase_goal ON goal_purchases(goal_id);
    `,
  },
  {
    version: 13,
    sql: `
      ALTER TABLE categories ADD COLUMN parent_id INTEGER REFERENCES categories(id) ON DELETE SET NULL;
      CREATE INDEX category_parent ON categories(parent_id);
      CREATE TRIGGER category_parent_insert BEFORE INSERT ON categories
      WHEN NEW.parent_id IS NOT NULL
      BEGIN
        SELECT RAISE(ABORT, 'Invalid category parent') WHERE NOT EXISTS (
          SELECT 1 FROM categories WHERE id = NEW.parent_id AND user_id = NEW.user_id
        );
      END;
      CREATE TRIGGER category_parent_update BEFORE UPDATE OF parent_id, user_id ON categories
      WHEN NEW.parent_id IS NOT NULL
      BEGIN
        SELECT RAISE(ABORT, 'Invalid category parent') WHERE NOT EXISTS (
          SELECT 1 FROM categories WHERE id = NEW.parent_id AND user_id = NEW.user_id
        );
        SELECT RAISE(ABORT, 'Category hierarchy contains a cycle') WHERE NEW.id IN (
          WITH RECURSIVE ancestors(id) AS (
            SELECT NEW.parent_id UNION
            SELECT c.parent_id FROM categories c JOIN ancestors a ON c.id = a.id
            WHERE c.parent_id IS NOT NULL
          ) SELECT id FROM ancestors
        );
      END;
    `,
  },
  {
    version: 14,
    sql: `
      CREATE TABLE sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id),
        token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
        session_version INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        user_agent TEXT NOT NULL CHECK (length(user_agent) <= 80)
      ) STRICT;
      CREATE INDEX session_user ON sessions(user_id);
      CREATE TABLE sign_in_throttle (
        scope TEXT PRIMARY KEY,
        failures INTEGER NOT NULL CHECK (failures > 0),
        blocked_until TEXT NOT NULL,
        last_failure_at TEXT NOT NULL
      ) STRICT;
    `,
  },
  {
    version: 15,
    // A later rebuild of transactions, accounts, categories or merchants must drop the ledger view and create it again.
    sql: `
      ALTER TABLE categories ADD COLUMN type TEXT NOT NULL DEFAULT 'expense' CHECK (type IN ('income', 'expense', 'transfer'));
      ALTER TABLE categories ADD COLUMN system_key TEXT CHECK (length(system_key) BETWEEN 1 AND 40);
      ALTER TABLE categories ADD COLUMN icon TEXT NOT NULL DEFAULT 'tag' CHECK (length(icon) BETWEEN 1 AND 30);
      ALTER TABLE categories ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE categories ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0,1));
      ALTER TABLE categories ADD COLUMN exclude_from_budget INTEGER NOT NULL DEFAULT 0 CHECK (exclude_from_budget IN (0,1));
      UPDATE categories SET position = id;
      CREATE UNIQUE INDEX category_system_key ON categories(user_id, system_key) WHERE system_key IS NOT NULL;
      CREATE TRIGGER category_type_insert BEFORE INSERT ON categories
      WHEN NEW.parent_id IS NOT NULL
      BEGIN
        SELECT RAISE(ABORT, 'Category type differs from its parent') WHERE EXISTS (
          SELECT 1 FROM categories WHERE id = NEW.parent_id AND type <> NEW.type
        );
      END;
      CREATE TRIGGER category_type_update BEFORE UPDATE OF parent_id, type ON categories
      BEGIN
        SELECT RAISE(ABORT, 'Category type differs from its parent') WHERE EXISTS (
          SELECT 1 FROM categories WHERE id = NEW.parent_id AND type <> NEW.type
        ) OR EXISTS (SELECT 1 FROM categories WHERE parent_id = NEW.id AND type <> NEW.type);
      END;

      CREATE TABLE merchants (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id),
        name TEXT NOT NULL COLLATE NOCASE CHECK (length(trim(name)) BETWEEN 1 AND 80),
        default_category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
        detect_recurring INTEGER NOT NULL DEFAULT 1 CHECK (detect_recurring IN (0,1)),
        UNIQUE (user_id, name)
      ) STRICT;
      CREATE TABLE merchant_aliases (
        user_id INTEGER NOT NULL REFERENCES users(id),
        match_key TEXT NOT NULL CHECK (length(match_key) > 0),
        merchant_id INTEGER NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
        PRIMARY KEY (user_id, match_key)
      ) STRICT;
      CREATE INDEX merchant_alias_merchant ON merchant_aliases(merchant_id);

      ALTER TABLE transactions ADD COLUMN merchant_id INTEGER REFERENCES merchants(id) ON DELETE SET NULL;
      ALTER TABLE transactions ADD COLUMN original_description TEXT;
      ALTER TABLE transactions ADD COLUMN category_source TEXT CHECK (category_source IN ('provider', 'merchant', 'rule', 'user'));
      ALTER TABLE transactions ADD COLUMN provider_confidence TEXT;
      ALTER TABLE transactions ADD COLUMN provider_merchant_id TEXT;
      ALTER TABLE transactions ADD COLUMN authorized_date TEXT;
      ALTER TABLE transactions ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0,1));
      ALTER TABLE transactions ADD COLUMN split_parent_id INTEGER REFERENCES transactions(id) ON DELETE CASCADE;
      ALTER TABLE transactions ADD COLUMN source TEXT NOT NULL DEFAULT 'sync' CHECK (source IN ('sync', 'manual', 'import'));
      UPDATE transactions SET original_description = merchant;
      UPDATE transactions SET category_source = 'user' WHERE category_id IS NOT NULL;
      CREATE INDEX transaction_merchant ON transactions(merchant_id);
      CREATE INDEX transaction_split_parent ON transactions(split_parent_id) WHERE split_parent_id IS NOT NULL;

      CREATE VIEW ledger AS
      SELECT t.id, a.user_id, t.date, t.authorized_date, t.amount_cents, t.kind, COALESCE(c.type, t.kind) AS type,
        t.account_id, a.name AS account_name, a.kind AS account_kind, a.class AS account_class, a.currency,
        c.id AS category_id, c.name AS category_name,
        m.id AS merchant_id, COALESCE(m.name, t.merchant) AS merchant, t.original_description, t.category_source,
        t.pending, t.hidden, t.reviewed, t.memo, t.split_parent_id, t.source
      FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      LEFT JOIN categories c ON c.id = t.category_id AND c.user_id = a.user_id
      LEFT JOIN merchants m ON m.id = t.merchant_id AND m.user_id = a.user_id
      WHERE t.removed_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM transactions s WHERE s.split_parent_id = t.id AND s.removed_at IS NULL);
    `,
  },
  {
    version: 16,
    // The ledger view now reads users too, so rebuilding that table also means dropping and recreating it.
    sql: `
      DROP VIEW ledger;
      ALTER TABLE users ADD COLUMN review_mode TEXT NOT NULL DEFAULT 'uncertain' CHECK (review_mode IN ('all', 'uncertain', 'none'));
      ALTER TABLE users ADD COLUMN count_pending INTEGER NOT NULL DEFAULT 1 CHECK (count_pending IN (0,1));
      ALTER TABLE transactions ADD COLUMN user_date TEXT CHECK (length(user_date) = 10);
      ALTER TABLE transactions ADD COLUMN merchant_locked INTEGER NOT NULL DEFAULT 0 CHECK (merchant_locked IN (0,1));
      ALTER TABLE transactions ADD COLUMN balance_delta_cents INTEGER;
      CREATE INDEX transaction_shown_date ON transactions(COALESCE(user_date, date), id);

      CREATE TABLE tags (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id),
        name TEXT NOT NULL COLLATE NOCASE CHECK (length(trim(name)) BETWEEN 1 AND 40),
        color TEXT NOT NULL CHECK (length(color) = 7 AND color GLOB '#*'),
        UNIQUE (user_id, name)
      ) STRICT;
      CREATE TABLE transaction_tags (
        transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
        tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
        PRIMARY KEY (transaction_id, tag_id)
      ) STRICT;
      CREATE INDEX transaction_tag_tag ON transaction_tags(tag_id);
      CREATE TABLE transaction_changes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id),
        transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
        field TEXT NOT NULL CHECK (length(field) BETWEEN 1 AND 30),
        old_value TEXT NOT NULL,
        new_value TEXT NOT NULL,
        actor TEXT NOT NULL CHECK (actor IN ('user', 'sync', 'rule', 'import')),
        at TEXT NOT NULL
      ) STRICT;
      CREATE INDEX transaction_change_row ON transaction_changes(transaction_id);
      INSERT INTO tags (user_id, name, color) SELECT id, 'Tax', '#2f7d5b' FROM users;
      INSERT INTO tags (user_id, name, color) SELECT id, 'Reimburse', '#8a5a9e' FROM users;

      CREATE VIEW ledger AS
      SELECT t.id, a.user_id, COALESCE(t.user_date, t.date) AS date, t.date AS synced_date, t.authorized_date,
        t.amount_cents, t.kind, COALESCE(c.type, t.kind) AS type,
        t.account_id, a.name AS account_name, a.kind AS account_kind, a.class AS account_class, a.currency,
        c.id AS category_id, c.name AS category_name,
        m.id AS merchant_id, COALESCE(m.name, t.merchant) AS merchant, t.original_description, t.category_source,
        t.pending, t.hidden, t.reviewed, t.memo, t.split_parent_id, t.source,
        (t.pending = 0 OR u.count_pending = 1) AS counted
      FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      JOIN users u ON u.id = a.user_id
      LEFT JOIN categories c ON c.id = t.category_id AND c.user_id = a.user_id
      LEFT JOIN merchants m ON m.id = t.merchant_id AND m.user_id = a.user_id
      WHERE t.removed_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM transactions s WHERE s.split_parent_id = t.id AND s.removed_at IS NULL)
        AND (t.split_parent_id IS NULL OR EXISTS (SELECT 1 FROM transactions p WHERE p.id = t.split_parent_id AND p.removed_at IS NULL));
    `,
  },
  {
    version: 17,
    // user_fields marks what was set by hand: memo 1, tags 2, hidden 4, reviewed 8, split 16.
    // Category and merchant already say so through category_source and merchant_locked.
    sql: `
      CREATE TABLE rules (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id),
        position INTEGER NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
        conditions TEXT NOT NULL CHECK (json_valid(conditions)),
        actions TEXT NOT NULL CHECK (json_valid(actions))
      ) STRICT;
      CREATE INDEX rule_user ON rules(user_id, position);
      ALTER TABLE transaction_changes ADD COLUMN rule_name TEXT;
      ALTER TABLE transactions ADD COLUMN user_fields INTEGER NOT NULL DEFAULT 0 CHECK (user_fields BETWEEN 0 AND 31);
      UPDATE transactions SET user_fields =
        (memo IS NOT NULL)
        + 2 * EXISTS (SELECT 1 FROM transaction_tags g WHERE g.transaction_id = transactions.id)
        + 4 * (hidden = 1 OR EXISTS (SELECT 1 FROM transaction_changes c WHERE c.transaction_id = transactions.id AND c.actor = 'user' AND c.field = 'Hidden'))
        + 8 * EXISTS (SELECT 1 FROM transaction_changes c WHERE c.transaction_id = transactions.id AND c.actor = 'user' AND c.field = 'Reviewed')
        + 16 * EXISTS (SELECT 1 FROM transactions p WHERE p.split_parent_id = transactions.id);
    `,
  },
  {
    version: 18,
    // The kind list is a CHECK, so accounts is rebuilt, and the ledger view that reads it is recreated.
    // display_name, subtype and credit_limit_cents are the user's own; sync writes name and the provider_ columns.
    sql: `
      DROP VIEW ledger;
      CREATE TABLE accounts_v18 (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id),
        name TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('bank', 'credit_card', 'investment', 'loan', 'other', 'property', 'vehicle', 'valuable')),
        class TEXT NOT NULL CHECK (class IN ('asset', 'liability')),
        currency TEXT NOT NULL DEFAULT 'USD',
        balance_cents INTEGER,
        balance_as_of TEXT,
        connection_id INTEGER REFERENCES connections(id) ON DELETE SET NULL,
        external_id TEXT,
        institution TEXT,
        last_four TEXT,
        closed_at TEXT,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        goal_buffer_cents INTEGER NOT NULL DEFAULT 0 CHECK (goal_buffer_cents >= 0),
        subtype TEXT CHECK (length(subtype) BETWEEN 1 AND 30),
        provider_subtype TEXT CHECK (length(provider_subtype) BETWEEN 1 AND 30),
        display_name TEXT CHECK (length(trim(display_name)) BETWEEN 1 AND 80),
        notes TEXT CHECK (length(notes) <= 1000),
        position INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0),
        hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0,1)),
        exclude_from_net_worth INTEGER NOT NULL DEFAULT 0 CHECK (exclude_from_net_worth IN (0,1)),
        exclude_transactions INTEGER NOT NULL DEFAULT 0 CHECK (exclude_transactions IN (0,1)),
        credit_limit_cents INTEGER CHECK (credit_limit_cents >= 0),
        provider_credit_limit_cents INTEGER CHECK (provider_credit_limit_cents >= 0),
        apr_bps INTEGER CHECK (apr_bps BETWEEN 0 AND 100000),
        minimum_payment_cents INTEGER CHECK (minimum_payment_cents >= 0),
        planned_payment_cents INTEGER CHECK (planned_payment_cents >= 0),
        due_day INTEGER CHECK (due_day BETWEEN 1 AND 31),
        statement_balance_cents INTEGER,
        statement_date TEXT CHECK (length(statement_date) = 10),
        secured_by_account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
        UNIQUE (connection_id, external_id)
      ) STRICT;
      INSERT INTO accounts_v18 (id, user_id, name, kind, class, currency, balance_cents, balance_as_of, connection_id, external_id,
          institution, last_four, closed_at, created_at, goal_buffer_cents)
        SELECT id, user_id, name, kind, class, currency, balance_cents, balance_as_of, connection_id, external_id,
          institution, last_four, closed_at, created_at, goal_buffer_cents FROM accounts;
      INSERT INTO sqlite_sequence (name, seq) SELECT 'accounts_v18', 0
        WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'accounts_v18');
      UPDATE sqlite_sequence SET seq = max(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'accounts'), 0))
        WHERE name = 'accounts_v18';
      DROP TABLE accounts;
      ALTER TABLE accounts_v18 RENAME TO accounts;
      CREATE INDEX account_user ON accounts(user_id);
      CREATE INDEX account_secured_by ON accounts(secured_by_account_id) WHERE secured_by_account_id IS NOT NULL;

      ALTER TABLE balance_snapshots ADD COLUMN source TEXT NOT NULL DEFAULT 'synced' CHECK (source IN ('synced', 'estimated', 'manual'));
      UPDATE balance_snapshots SET source = 'manual'
        WHERE account_id IN (SELECT id FROM accounts WHERE connection_id IS NULL);

      CREATE VIEW ledger AS
      SELECT t.id, a.user_id, COALESCE(t.user_date, t.date) AS date, t.date AS synced_date, t.authorized_date,
        t.amount_cents, t.kind, COALESCE(c.type, t.kind) AS type,
        t.account_id, COALESCE(a.display_name, a.name) AS account_name, a.kind AS account_kind, a.class AS account_class, a.currency,
        c.id AS category_id, c.name AS category_name,
        m.id AS merchant_id, COALESCE(m.name, t.merchant) AS merchant, t.original_description, t.category_source,
        t.pending, max(t.hidden, a.exclude_transactions) AS hidden, t.reviewed, t.memo, t.split_parent_id, t.source,
        (t.pending = 0 OR u.count_pending = 1) AS counted
      FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      JOIN users u ON u.id = a.user_id
      LEFT JOIN categories c ON c.id = t.category_id AND c.user_id = a.user_id
      LEFT JOIN merchants m ON m.id = t.merchant_id AND m.user_id = a.user_id
      WHERE t.removed_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM transactions s WHERE s.split_parent_id = t.id AND s.removed_at IS NULL)
        AND (t.split_parent_id IS NULL OR EXISTS (SELECT 1 FROM transactions p WHERE p.id = t.split_parent_id AND p.removed_at IS NULL));
    `,
  },
  {
    version: 19,
    sql: `
      CREATE TABLE saved_reports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id),
        name TEXT NOT NULL COLLATE NOCASE CHECK (length(trim(name)) BETWEEN 1 AND 60),
        params TEXT NOT NULL CHECK (length(params) BETWEEN 1 AND 8000),
        UNIQUE (user_id, name)
      ) STRICT;
    `,
  },
  {
    version: 20,
    // A null bucket takes its default from the category's group. A null amount in budget_defaults means "no limit from that month on".
    sql: `
      ALTER TABLE users ADD COLUMN budget_mode TEXT NOT NULL DEFAULT 'category' CHECK (budget_mode IN ('category', 'flex'));
      ALTER TABLE categories ADD COLUMN budget_bucket TEXT CHECK (budget_bucket IN ('fixed', 'flexible', 'non_monthly'));
      ALTER TABLE categories ADD COLUMN rollover_start TEXT CHECK (rollover_start GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]');
      ALTER TABLE categories ADD COLUMN rollover INTEGER NOT NULL DEFAULT 0 CHECK (rollover IN (0,1) AND (rollover = 0 OR rollover_start IS NOT NULL));
      ALTER TABLE categories ADD COLUMN rollover_opening_cents INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE categories ADD COLUMN target_cents INTEGER CHECK (target_cents > 0);
      ALTER TABLE categories ADD COLUMN target_months INTEGER CHECK (target_months BETWEEN 1 AND 120);
      ALTER TABLE budget_months ADD COLUMN flex_cents INTEGER CHECK (flex_cents >= 0);
      CREATE TABLE budget_defaults (
        user_id INTEGER NOT NULL REFERENCES users(id),
        category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
        from_month TEXT NOT NULL,
        limit_cents INTEGER CHECK (limit_cents >= 0),
        PRIMARY KEY (user_id, category_id, from_month)
      ) STRICT;
      CREATE INDEX budget_default_category ON budget_defaults(category_id);
    `,
  },
  {
    version: 21,
    // expected_cents is signed like a transaction. An occurrence's manual flag keeps matching off a date the user settled.
    sql: `
      CREATE TABLE recurring_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id),
        merchant_id INTEGER NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
        account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
        pays_account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
        type TEXT NOT NULL CHECK (type IN ('income', 'expense', 'transfer')),
        cadence TEXT NOT NULL CHECK (cadence IN ('weekly', 'biweekly', 'semimonthly', 'monthly', 'quarterly', 'semiannual', 'yearly')),
        anchor_date TEXT NOT NULL CHECK (length(anchor_date) = 10),
        second_day INTEGER CHECK (second_day BETWEEN 1 AND 31),
        start_date TEXT NOT NULL CHECK (length(start_date) = 10),
        expected_cents INTEGER NOT NULL CHECK (expected_cents <> 0),
        amount_varies INTEGER NOT NULL DEFAULT 0 CHECK (amount_varies IN (0,1)),
        status TEXT NOT NULL CHECK (status IN ('suggested', 'active', 'dismissed', 'ended')),
        name TEXT CHECK (length(trim(name)) BETWEEN 1 AND 80),
        source TEXT NOT NULL CHECK (source IN ('detected', 'manual')),
        edited INTEGER NOT NULL DEFAULT 0 CHECK (edited IN (0,1))
      ) STRICT;
      CREATE INDEX recurring_item_user ON recurring_items(user_id, status);
      CREATE INDEX recurring_item_merchant ON recurring_items(merchant_id);
      CREATE INDEX recurring_item_account ON recurring_items(account_id);
      CREATE INDEX recurring_item_pays ON recurring_items(pays_account_id) WHERE pays_account_id IS NOT NULL;
      CREATE TABLE recurring_occurrences (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        item_id INTEGER NOT NULL REFERENCES recurring_items(id) ON DELETE CASCADE,
        due_date TEXT NOT NULL CHECK (length(due_date) = 10),
        expected_cents INTEGER NOT NULL,
        state TEXT NOT NULL DEFAULT 'expected' CHECK (state IN ('expected', 'paid', 'skipped')),
        transaction_id INTEGER UNIQUE REFERENCES transactions(id) ON DELETE SET NULL,
        manual INTEGER NOT NULL DEFAULT 0 CHECK (manual IN (0,1)),
        UNIQUE (item_id, due_date)
      ) STRICT;
    `,
  },
  {
    version: 22,
    // goals is rebuilt so that a manual goal can do without a target. goal_entries is the history of saved_cents.
    sql: `
      CREATE TABLE goals_v22 (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 60),
        target_cents INTEGER CHECK (target_cents > 0),
        saved_cents INTEGER NOT NULL DEFAULT 0 CHECK (saved_cents >= 0),
        account_id INTEGER REFERENCES accounts(id),
        funding_mode TEXT NOT NULL DEFAULT 'refillable' CHECK (funding_mode IN ('one-time', 'refillable')),
        state TEXT NOT NULL DEFAULT 'funding' CHECK (state IN ('funding', 'spending', 'closed')),
        funding TEXT NOT NULL DEFAULT 'automatic' CHECK (funding IN ('automatic', 'manual')),
        target_date TEXT CHECK (length(target_date) = 10),
        monthly_cents INTEGER CHECK (monthly_cents > 0),
        icon TEXT NOT NULL DEFAULT 'savings' CHECK (length(icon) BETWEEN 1 AND 30),
        position INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0),
        archived_at TEXT,
        CHECK (target_cents IS NOT NULL OR funding = 'manual')
      ) STRICT;
      INSERT INTO goals_v22 (id, user_id, name, target_cents, saved_cents, account_id, funding_mode, state)
        SELECT id, user_id, name, target_cents, saved_cents, account_id, funding_mode, state FROM goals;
      INSERT INTO sqlite_sequence (name, seq) SELECT 'goals_v22', 0
        WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'goals_v22');
      UPDATE sqlite_sequence SET seq = max(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'goals'), 0))
        WHERE name = 'goals_v22';
      DROP TABLE goals;
      ALTER TABLE goals_v22 RENAME TO goals;
      CREATE INDEX goals_user ON goals(user_id);
      CREATE INDEX goals_account ON goals(account_id);

      CREATE TABLE goal_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        goal_id INTEGER NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
        date TEXT NOT NULL CHECK (length(date) = 10),
        amount_cents INTEGER NOT NULL CHECK (amount_cents <> 0),
        source TEXT NOT NULL CHECK (source IN ('automatic', 'manual', 'purchase', 'release', 'adjustment')),
        transaction_id INTEGER REFERENCES transactions(id) ON DELETE SET NULL
      ) STRICT;
      CREATE INDEX goal_entry_goal ON goal_entries(goal_id, date);
      CREATE INDEX goal_entry_transaction ON goal_entries(transaction_id) WHERE transaction_id IS NOT NULL;
      INSERT INTO goal_entries (goal_id, date, amount_cents, source)
        SELECT id, date('now'), saved_cents, 'adjustment' FROM goals WHERE saved_cents > 0;

      CREATE TABLE recurring_goals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id),
        name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 60),
        icon TEXT NOT NULL DEFAULT 'savings' CHECK (length(icon) BETWEEN 1 AND 30),
        schedule TEXT NOT NULL CHECK (schedule IN ('month', 'quarter', 'year')),
        start_period TEXT NOT NULL CHECK (length(start_period) BETWEEN 4 AND 7),
        end_period TEXT CHECK (length(end_period) BETWEEN 4 AND 7),
        source TEXT NOT NULL CHECK (source IN ('account', 'merchant', 'category', 'manual')),
        account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
        merchant_id INTEGER REFERENCES merchants(id) ON DELETE SET NULL,
        category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
        source_label TEXT CHECK (length(source_label) <= 120),
        position INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0),
        archived_at TEXT
      ) STRICT;
      CREATE INDEX recurring_goal_user ON recurring_goals(user_id);
      CREATE TABLE goal_amounts (
        goal_id INTEGER NOT NULL REFERENCES recurring_goals(id) ON DELETE CASCADE,
        from_period TEXT NOT NULL CHECK (length(from_period) BETWEEN 4 AND 7),
        cents INTEGER NOT NULL CHECK (cents > 0),
        PRIMARY KEY (goal_id, from_period)
      ) STRICT;
      CREATE TABLE recurring_goal_pauses (
        goal_id INTEGER NOT NULL REFERENCES recurring_goals(id) ON DELETE CASCADE,
        from_period TEXT NOT NULL CHECK (length(from_period) BETWEEN 4 AND 7),
        until_period TEXT CHECK (length(until_period) BETWEEN 4 AND 7),
        PRIMARY KEY (goal_id, from_period)
      ) STRICT;
      -- A row is either a decision about a transaction or an entry made by hand.
      CREATE TABLE goal_contributions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        goal_id INTEGER NOT NULL REFERENCES recurring_goals(id) ON DELETE CASCADE,
        transaction_id INTEGER REFERENCES transactions(id) ON DELETE CASCADE,
        excluded INTEGER NOT NULL DEFAULT 0 CHECK (excluded IN (0,1)),
        date TEXT CHECK (length(date) = 10),
        amount_cents INTEGER CHECK (amount_cents <> 0),
        label TEXT CHECK (length(label) <= 120),
        period TEXT CHECK (length(period) BETWEEN 4 AND 7),
        CHECK ((transaction_id IS NULL) = (date IS NOT NULL AND amount_cents IS NOT NULL)),
        CHECK (excluded = 0 OR transaction_id IS NOT NULL),
        UNIQUE (goal_id, transaction_id)
      ) STRICT;
      CREATE UNIQUE INDEX goal_contribution_once ON goal_contributions(transaction_id) WHERE excluded = 0 AND transaction_id IS NOT NULL;

      ALTER TABLE users ADD COLUMN debt_extra_cents INTEGER NOT NULL DEFAULT 0 CHECK (debt_extra_cents >= 0);
    `,
  },
  {
    version: 23,
    // The provider_ columns hold what a bank reports; the plain columns beside them are the user's own and win.
    sql: `
      ALTER TABLE accounts ADD COLUMN provider_apr_bps INTEGER CHECK (provider_apr_bps BETWEEN 0 AND 100000);
      ALTER TABLE accounts ADD COLUMN provider_minimum_payment_cents INTEGER CHECK (provider_minimum_payment_cents >= 0);
      ALTER TABLE accounts ADD COLUMN provider_due_day INTEGER CHECK (provider_due_day BETWEEN 1 AND 31);
      ALTER TABLE accounts ADD COLUMN provider_statement_balance_cents INTEGER;
      ALTER TABLE accounts ADD COLUMN provider_statement_date TEXT CHECK (length(provider_statement_date) = 10);
      ALTER TABLE accounts ADD COLUMN next_due_date TEXT CHECK (length(next_due_date) = 10);
      ALTER TABLE accounts ADD COLUMN overdue INTEGER CHECK (overdue IN (0,1));
      ALTER TABLE transactions ADD COLUMN activity TEXT CHECK (activity IN ('contribution', 'withdrawal', 'trade', 'dividend', 'interest', 'fee', 'tax'));
      ALTER TABLE connections ADD COLUMN notices TEXT CHECK (length(notices) <= 4000);
      ALTER TABLE connections ADD COLUMN details_requested_at TEXT;

      CREATE TABLE securities (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id),
        key TEXT NOT NULL CHECK (length(key) BETWEEN 1 AND 200),
        ticker TEXT CHECK (length(ticker) BETWEEN 1 AND 20),
        name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
        type TEXT NOT NULL CHECK (type IN ('stock', 'etf', 'mutual_fund', 'bond', 'cash', 'crypto', 'option', 'other')),
        UNIQUE (user_id, key)
      ) STRICT;
      CREATE TABLE holdings (
        account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        security_id INTEGER NOT NULL REFERENCES securities(id) ON DELETE CASCADE,
        quantity TEXT NOT NULL,
        price TEXT NOT NULL,
        value_cents INTEGER NOT NULL,
        cost_basis_cents INTEGER,
        as_of TEXT NOT NULL CHECK (length(as_of) = 10),
        PRIMARY KEY (account_id, security_id)
      ) STRICT;
      CREATE INDEX holding_security ON holdings(security_id);
      CREATE TABLE holding_snapshots (
        account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        security_id INTEGER NOT NULL REFERENCES securities(id) ON DELETE CASCADE,
        date TEXT NOT NULL CHECK (length(date) = 10),
        quantity TEXT NOT NULL,
        price TEXT NOT NULL,
        value_cents INTEGER NOT NULL,
        PRIMARY KEY (account_id, security_id, date)
      ) STRICT;
      CREATE INDEX holding_snapshot_security ON holding_snapshots(security_id);
    `,
  },
  {
    version: 24,
    sql: `
      CREATE TABLE forecast_scenarios (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id),
        name TEXT NOT NULL COLLATE NOCASE CHECK (length(trim(name)) BETWEEN 1 AND 60),
        data TEXT NOT NULL CHECK (length(data) BETWEEN 2 AND 8000),
        UNIQUE (user_id, name)
      ) STRICT;
    `,
  },
  {
    version: 25,
    sql: `
      CREATE TABLE dashboard_widgets (
        user_id INTEGER NOT NULL REFERENCES users(id),
        widget TEXT NOT NULL CHECK (length(widget) BETWEEN 1 AND 40),
        side TEXT NOT NULL CHECK (side IN ('left', 'right')),
        position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 100),
        hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0,1)),
        PRIMARY KEY (user_id, widget)
      ) STRICT;
      ALTER TABLE users ADD COLUMN review_done_month TEXT CHECK (length(review_done_month) = 7);
    `,
  },
  {
    version: 26,
    // created lists the accounts, categories and tags an import made, so undoing it can take them away again.
    sql: `
      CREATE TABLE imports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id),
        kind TEXT NOT NULL CHECK (kind IN ('transactions', 'balances')),
        file_name TEXT NOT NULL CHECK (length(file_name) BETWEEN 1 AND 120),
        row_count INTEGER NOT NULL CHECK (row_count >= 0),
        created TEXT NOT NULL CHECK (json_valid(created)),
        created_at TEXT NOT NULL
      ) STRICT;
      CREATE INDEX import_user ON imports(user_id);
      ALTER TABLE transactions ADD COLUMN import_id INTEGER REFERENCES imports(id) ON DELETE SET NULL;
      ALTER TABLE balance_snapshots ADD COLUMN import_id INTEGER REFERENCES imports(id) ON DELETE SET NULL;
      CREATE INDEX transaction_import ON transactions(import_id) WHERE import_id IS NOT NULL;
      CREATE INDEX snapshot_import ON balance_snapshots(import_id) WHERE import_id IS NOT NULL;
      CREATE TABLE used_connect_states (
        nonce TEXT PRIMARY KEY CHECK (length(nonce) BETWEEN 1 AND 100),
        expires_at TEXT NOT NULL
      ) STRICT;
    `,
  },
  {
    version: 27,
    sql: `
      ALTER TABLE users ADD COLUMN check_updates INTEGER NOT NULL DEFAULT 1 CHECK (check_updates IN (0,1));
      ALTER TABLE users ADD COLUMN dismissed_version TEXT CHECK (length(dismissed_version) <= 40);
      CREATE TABLE update_check (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        latest_version TEXT CHECK (length(latest_version) <= 40),
        checked_at TEXT NOT NULL,
        ok INTEGER NOT NULL CHECK (ok IN (0,1))
      ) STRICT;
      INSERT INTO jobs (key, schedule) VALUES ('check-updates', '0 * * * *');
    `,
  },
];

/** Refreshes the planner's statistics where the tables have changed much; without them date ranges are read the slow way. */
export function optimize(db: DatabaseSync) {
  try {
    db.exec("PRAGMA analysis_limit = 1000; PRAGMA optimize = 0x10002");
  } catch {
    // Only speed is at stake, so it must not fail the sync or import it follows.
  }
}

export function initialize(db: DatabaseSync) {
  db.exec("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = OFF");
  try {
    db.exec("BEGIN IMMEDIATE");
    try {
      const version = Number(db.prepare("PRAGMA user_version").get()?.user_version);
      if (!Number.isInteger(version) || version > migrations.length || version < 0) {
        throw new Error("Unsupported Nestegg database schema");
      }
      let migrated = false;
      for (const migration of migrations) {
        if (migration.version <= version) continue;
        db.exec(migration.sql);
        db.exec("PRAGMA user_version = " + migration.version);
        migrated = true;
      }
      if (migrated && db.prepare("PRAGMA foreign_key_check").all().length) {
        throw new Error("Migration left foreign key violations");
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  } finally {
    db.exec("PRAGMA foreign_keys = ON");
  }
}
