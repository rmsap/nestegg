import type { DatabaseSync } from "node:sqlite";
import { validSubtype } from "../../lib/accounts.ts";
import { addDays, localDate, today } from "../../lib/dates.ts";
import { optimize } from "../db/migrations.ts";
import { recordEvent } from "../events.ts";
import { ensureCategories } from "../categories/defaults.ts";
import { classifyTransaction } from "../classification/classify.ts";
import { applyHoldings, applyLiability } from "../investments/store.ts";
import { allocateGoalFunds } from "../goals/goals.ts";
import { cleanMerchant } from "../merchants/clean.ts";
import { resolveMerchant } from "../merchants/resolve.ts";
import { refreshRecurring } from "../recurring/run.ts";
import { activeRules, applyRules } from "../rules/apply.ts";
import { decrypt } from "../secrets.ts";
import { tracked, type RuleNames } from "../transactions/changes.ts";
import { followParent, reconcileSplit } from "../transactions/splits.ts";
import { preferences } from "../users/preferences.ts";
import { providerSettings } from "./provider-settings.ts";
import { ProviderError } from "./transaction-provider.ts";
import type { FetchWindow, ProviderAccount, ProviderAdapter, ProviderContext, ProviderNotice, ProviderTransaction } from "./transaction-provider.ts";

type Options = { trigger?: "schedule" | "manual"; jobRunId?: number; now?: Date; request?: typeof fetch };

const STALE = 15 * 60_000;

class SyncError extends Error {}

const limit = (cents: number | null | undefined) => typeof cents === "number" && Number.isSafeInteger(cents) && cents >= 0 ? cents : null;

function begin(db: DatabaseSync, connectionId: number, adapter: ProviderAdapter, jobRunId: number | null, now: Date) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const row = db.prepare(`
      SELECT c.user_id, c.provider, c.enabled, c.credential_encrypted, c.last_synced_at,
        COALESCE(u.enabled, 1) AS provider_enabled, p.lookback_days
      FROM connections c JOIN providers p ON p.key = c.provider
      LEFT JOIN user_providers u ON u.user_id = c.user_id AND u.provider = c.provider WHERE c.id = ?
    `).get(connectionId);
    if (!row) throw new SyncError("Unknown connection");
    if (!row.enabled) throw new SyncError("This connection is disabled");
    if (!row.credential_encrypted) throw new SyncError("This connection has no credential");
    if (!row.provider_enabled) throw new SyncError("This provider is disabled");
    if (adapter.key !== row.provider) throw new SyncError("The adapter does not match the connection provider");
    db.prepare("UPDATE sync_runs SET status = 'failed', finished_at = ?, error = 'Interrupted' WHERE connection_id = ? AND status = 'running' AND started_at < ?")
      .run(now.toISOString(), connectionId, new Date(now.getTime() - STALE).toISOString());
    if (db.prepare("SELECT 1 FROM sync_runs WHERE connection_id = ? AND status = 'running'").get(connectionId)) {
      throw new SyncError("A sync is already running for this connection");
    }
    const end = today(now);
    const historyStart = addDays(end, -730);
    const window = {
      start: row.last_synced_at ? addDays(localDate(String(row.last_synced_at)), -Number(row.lookback_days)) : historyStart,
      end,
      historyStart,
    };
    const run = db.prepare(`
      INSERT INTO sync_runs (connection_id, job_run_id, started_at, window_start, window_end)
      VALUES (?, ?, ?, ?, ?) RETURNING id
    `).get(connectionId, jobRunId, now.toISOString(), window.start, window.end);
    db.exec("COMMIT");
    return { userId: Number(row.user_id), syncRunId: Number(run?.id), encrypted: String(row.credential_encrypted), window };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function apply(db: DatabaseSync, userId: number, connectionId: number, adapter: string, syncRunId: number, accounts: ProviderAccount[], window: FetchWindow,
  actor: "owner" | "scheduler", now: Date, secrets: string[]) {
  db.exec("BEGIN IMMEDIATE");
  try {
    if (!db.prepare("SELECT 1 FROM sync_runs WHERE id = ? AND status = 'running'").get(syncRunId)) {
      throw new SyncError("This sync was interrupted");
    }
    if (!Array.isArray(accounts)) throw new SyncError("Invalid provider response");
    const at = now.toISOString();
    const onDay = today(now);
    const currency = String(db.prepare("SELECT currency FROM users WHERE id = ?").get(userId)?.currency);
    const upsertAccount = db.prepare(`
      INSERT INTO accounts (user_id, name, kind, class, currency, balance_cents, balance_as_of, connection_id, external_id, institution, last_four,
        provider_subtype, provider_credit_limit_cents)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(connection_id, external_id) DO UPDATE SET
        name = excluded.name, kind = excluded.kind, currency = excluded.currency,
        institution = excluded.institution, last_four = excluded.last_four,
        provider_subtype = excluded.provider_subtype,
        provider_credit_limit_cents = COALESCE(excluded.provider_credit_limit_cents, accounts.provider_credit_limit_cents),
        balance_cents = COALESCE(excluded.balance_cents, accounts.balance_cents),
        balance_as_of = COALESCE(excluded.balance_as_of, accounts.balance_as_of)
      RETURNING id
    `);
    const find = db.prepare(`SELECT id, date, amount_cents, kind, pending, removed_at, original_description, merchant_id,
      counterparty, provider_category, provider_confidence, provider_merchant_id, authorized_date, merchant_locked, activity FROM transactions WHERE account_id = ? AND external_id = ?`);
    const insert = db.prepare(`
      INSERT INTO transactions (date, merchant, original_description, account_id, amount_cents, kind, pending, external_id, first_seen_sync_run_id,
        counterparty, provider_category, provider_confidence, provider_merchant_id, authorized_date, activity)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id
    `);
    const update = db.prepare(`UPDATE transactions SET external_id = ?, date = ?, merchant = ?, original_description = ?, amount_cents = ?, kind = ?, pending = ?,
      counterparty = ?, provider_category = ?, provider_confidence = ?, provider_merchant_id = ?, authorized_date = ?, activity = ?, removed_at = NULL WHERE id = ?`);
    const setMerchant = db.prepare("UPDATE transactions SET merchant_id = ? WHERE id = ?");
    const rules = activeRules(db, userId);
    // What a rule can match on. When one of these changes the rules look at the row again.
    const inputsChanged = (entry: ProviderTransaction, previous: Record<string, unknown>) =>
      previous.original_description !== entry.description || previous.counterparty !== (entry.counterparty ?? null) ||
      previous.provider_merchant_id !== (entry.merchantId ?? null) || previous.amount_cents !== entry.amountCents ||
      previous.provider_category !== (entry.category ?? null);
    const write = (id: number, entry: ProviderTransaction, previous?: Record<string, unknown>) => {
      const counterparty = entry.counterparty ?? null, merchantId = entry.merchantId ?? null;
      const again = previous !== undefined && inputsChanged(entry, previous);
      // A row keeps its merchant until what it is matched on changes, and for good once the user has chosen it.
      if (!previous || previous.merchant_id === null || (!previous.merchant_locked && again)) {
        setMerchant.run(resolveMerchant(db, userId, { description: entry.description, counterparty, providerMerchantId: merchantId }), id);
      }
      classifyTransaction(db, userId, id, { ...entry, lowConfidence: entry.lowConfidence && reviewMode !== "none", reclassify: again });
    };
    const save = (id: number, entry: ProviderTransaction, previous: Record<string, unknown>) => {
      const parts = db.prepare("SELECT id FROM transactions WHERE split_parent_id = ?").all(id).map((part) => Number(part.id));
      const names: RuleNames = new Map();
      tracked(db, userId, [id, ...parts], "sync", () => {
        update.run(entry.externalId, entry.date, cleanMerchant(entry.description), entry.description, entry.amountCents, entry.kind, Number(entry.pending),
          entry.counterparty ?? null, entry.category ?? null, entry.confidence ?? null, entry.merchantId ?? null, entry.authorizedDate ?? null, entry.activity ?? null, id);
        write(id, entry, previous);
        if (parts.length) {
          followParent(db, id, previous.merchant_id as number | null);
          reconcileSplit(db, userId, id);
        }
        if (inputsChanged(entry, previous)) applyRules(db, userId, rules, id, { names, now })?.split?.();
      }, now, names);
    };
    const { reviewMode } = preferences(db, userId);
    // Which new rows ask to be looked at is the user's choice.
    const flag = db.prepare(`UPDATE transactions SET reviewed = CASE WHEN ? = 'all'
      OR (? = 'uncertain' AND (category_id IS NULL OR (? AND category_source IS NOT 'rule'))) THEN 0 ELSE 1 END WHERE id = ?`);
    ensureCategories(db, userId);
    const vanished = db.prepare(`
      SELECT id, external_id FROM transactions
      WHERE account_id = ? AND pending = 1 AND external_id IS NOT NULL AND removed_at IS NULL AND date BETWEEN ? AND ?
    `);
    const remove = db.prepare("UPDATE transactions SET removed_at = ? WHERE id = ?");
    const snapshot = db.prepare(`
      INSERT INTO balance_snapshots (account_id, date, balance_cents, source) VALUES (?, ?, ?, 'synced')
      ON CONFLICT(account_id, date) DO UPDATE SET balance_cents = excluded.balance_cents, source = excluded.source
      WHERE balance_snapshots.source <> 'manual'
    `);
    let added = 0, updated = 0, removed = 0;
    const notices = new Map<string, ProviderNotice>();
    const notice = (item: ProviderNotice) => notices.set(item.part + item.message, item);
    let seenAccounts = 0;
    for (const account of accounts) {
      for (const item of account.notices ?? []) notice(item);
      if (account.supplementary && account.currency !== currency) {
        notice({ part: "holdings", message: "An account in another currency was left out" });
        continue;
      }
      seenAccounts++;
      if (!account.externalId || account.currency !== currency ||
        (account.balanceCents !== null && !Number.isSafeInteger(account.balanceCents))) {
        throw new SyncError("Invalid provider account or unsupported currency");
      }
      const accountId = Number(upsertAccount.get(userId, account.name, account.kind,
        account.kind === "credit_card" || account.kind === "loan" ? "liability" : "asset", account.currency,
        account.balanceCents, account.balanceCents === null ? null : at, connectionId, account.externalId,
        account.institution ?? null, account.lastFour ?? null, validSubtype(account.kind, account.subtype),
        limit(account.creditLimitCents))?.id);
      if (account.holdings && !applyHoldings(db, userId, accountId, adapter, account.holdings, onDay)) {
        notice({ part: "holdings", message: "Some holdings could not be read" });
      }
      if (account.liability) applyLiability(db, accountId, account.liability);
      if (account.balanceCents !== null) {
        snapshot.run(accountId, onDay, account.balanceCents);
        if (account.kind === "bank") allocateGoalFunds(db, userId, accountId);
      }
      const seen = new Set<string>();
      for (const entry of account.transactions) {
        const date = new Date(entry.date + "T00:00:00Z");
        if (!entry.externalId || !Number.isSafeInteger(entry.amountCents) ||
          !/^\d{4}-\d{2}-\d{2}$/.test(entry.date) || !Number.isFinite(date.getTime()) ||
          date.toISOString().slice(0, 10) !== entry.date) {
          throw new SyncError("Invalid provider transaction");
        }
        seen.add(entry.externalId);
        const pending = Number(entry.pending);
        const existing = find.get(accountId, entry.externalId);
        const old = entry.replaces && entry.replaces !== entry.externalId ? find.get(accountId, entry.replaces) : undefined;
        if (entry.replaces) seen.add(entry.replaces);
        if (!existing && old) {
          save(Number(old.id), entry, old);
          updated++;
          continue;
        }
        if (existing && old && old.pending === 1 && old.removed_at === null) {
          remove.run(at, old.id);
          removed++;
        }
        if (!existing) {
          const id = Number(insert.get(entry.date, cleanMerchant(entry.description), entry.description, accountId, entry.amountCents, entry.kind, pending,
            entry.externalId, syncRunId, entry.counterparty ?? null, entry.category ?? null, entry.confidence ?? null, entry.merchantId ?? null,
            entry.authorizedDate ?? null, entry.activity ?? null)?.id);
          write(id, entry);
          const names: RuleNames = new Map();
          const ruled = tracked(db, userId, [id], "rule", () => applyRules(db, userId, rules, id, { names, now }), now, names);
          if (!ruled?.reviewSet) flag.run(reviewMode, reviewMode, Number(Boolean(entry.lowConfidence)), id);
          // Parts take the row's review state, so they are made once it is settled.
          ruled?.split?.();
          added++;
        } else if (existing.pending === 1 || pending === 0) {
          const changed = existing.date !== entry.date || existing.original_description !== entry.description ||
            existing.amount_cents !== entry.amountCents || existing.kind !== entry.kind || existing.pending !== pending ||
            existing.counterparty !== (entry.counterparty ?? null) || existing.provider_category !== (entry.category ?? null) ||
            existing.provider_confidence !== (entry.confidence ?? null) || existing.provider_merchant_id !== (entry.merchantId ?? null) ||
            existing.authorized_date !== (entry.authorizedDate ?? null) || existing.activity !== (entry.activity ?? null);
          if (changed || existing.removed_at !== null) {
            save(Number(existing.id), entry, existing);
            updated++;
          }
        }
      }
      for (const row of vanished.all(accountId, window.start, window.end)) {
        if (seen.has(String(row.external_id))) continue;
        remove.run(at, row.id);
        removed++;
      }
    }
    const found = [...notices.values()].slice(0, 6).map(({ part, message }) => ({ part, message: redact(message, secrets).slice(0, 200) }));
    const stored = found.length ? JSON.stringify(found) : null;
    const before = db.prepare("SELECT notices FROM connections WHERE id = ?").get(connectionId)?.notices ?? null;
    db.prepare(`
      UPDATE connections SET last_synced_at = ?, status = 'active', last_error = NULL, notices = ? WHERE id = ?
    `).run(at, stored, connectionId);
    if (stored && stored !== before) {
      recordEvent(db, {
        severity: "warning", type: "sync.partial", actor, userId, connectionId, syncRunId,
        message: "Some details could not be fetched", detail: { parts: found.map((item) => item.part) },
      });
    }
    db.prepare(`
      UPDATE sync_runs SET status = 'ok', finished_at = ?, accounts_seen = ?,
        transactions_added = ?, transactions_updated = ?, transactions_removed = ? WHERE id = ?
    `).run(at, seenAccounts, added, updated, removed, syncRunId);
    recordEvent(db, {
      severity: "info", type: "sync.completed", actor, userId, connectionId, syncRunId,
      message: "Sync completed", detail: { accounts: seenAccounts, added, updated, removed },
    });
    db.exec("COMMIT");
    return { syncRunId, accounts: seenAccounts, added, updated, removed };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

const redact = (message: string, secrets: string[]) =>
  secrets.reduce((text, secret) => secret ? text.split(secret).join("[redacted]") : text, message);

/** Every secret, and every string inside one that is JSON, such as a token within a stored credential. */
function hidden(secrets: string[]) {
  const found = new Set(secrets);
  const walk = (value: unknown) => {
    if (typeof value === "string" && value.length >= 6) found.add(value);
    else if (value && typeof value === "object") Object.values(value).forEach(walk);
  };
  for (const secret of secrets) {
    try {
      walk(JSON.parse(secret));
    } catch {}
  }
  return [...found].sort((a, b) => b.length - a.length);
}

function describe(error: unknown, secrets: string[]) {
  const text = error instanceof Error ? error.stack ?? `${error.name}: ${error.message}` : String(error);
  // A URL may carry its own sign-in.
  return redact(text, hidden(secrets)).replace(/\/\/[^/\s@]+@/g, "//[redacted]@").slice(0, 4000);
}

function fail(db: DatabaseSync, userId: number, connectionId: number, syncRunId: number, error: unknown, secrets: string[],
  actor: "owner" | "scheduler", now: Date) {
  const known = error instanceof ProviderError || error instanceof SyncError;
  const message = known ? redact(error.message, secrets) : "Sync failed";
  // The stored message says nothing, so the server's own log gets the cause.
  if (!known) console.error(`Sync ${syncRunId} failed:`, describe(error, secrets));
  const auth = error instanceof ProviderError && error.kind === "auth";
  db.exec("BEGIN IMMEDIATE");
  try {
    const run = db.prepare("UPDATE sync_runs SET status = 'failed', finished_at = ?, error = ? WHERE id = ? AND status = 'running'")
      .run(now.toISOString(), message, syncRunId);
    if (run.changes) {
      db.prepare("UPDATE connections SET status = ?, last_error = ? WHERE id = ?")
        .run(auth ? "needs_reauth" : "error", message, connectionId);
      recordEvent(db, {
        severity: "error", type: auth ? "connection.needs_reauth" : "sync.failed", actor, userId, connectionId, syncRunId,
        message: auth ? "Connection needs to be re-authorized" : "Sync failed", detail: { error: message },
      });
    }
    db.exec("COMMIT");
  } catch (failure) {
    db.exec("ROLLBACK");
    throw failure;
  }
  return error instanceof ProviderError ? new ProviderError(error.kind, message) : new SyncError(message);
}

export async function syncConnection(db: DatabaseSync, key: Buffer, connectionId: number, adapter: ProviderAdapter, options: Options = {}) {
  const now = options.now ?? new Date();
  const actor = options.trigger === "schedule" ? "scheduler" : "owner";
  const { userId, syncRunId, encrypted, window } = begin(db, connectionId, adapter, options.jobRunId ?? null, now);
  const secrets: string[] = [];
  try {
    let credential: string;
    try {
      credential = decrypt(key, "connection-credential", encrypted);
    } catch {
      throw new SyncError("Could not decrypt stored secret");
    }
    secrets.push(credential);
    let settings: Record<string, string>;
    try {
      settings = providerSettings(db, userId, key, adapter.key);
    } catch {
      throw new SyncError("Could not decrypt stored secret");
    }
    for (const field of adapter.settings) {
      if ((field.kind === "secret" || field.kind === "file") && settings[field.name]) secrets.push(settings[field.name]);
    }
    const ctx: ProviderContext = { settings, request: options.request ?? adapter.transport?.(settings) ?? fetch, now };
    // Complete network work before taking a write lock.
    const accounts = await adapter.fetchAccounts(ctx, credential, window);
    const result = apply(db, userId, connectionId, adapter.key, syncRunId, accounts, window, actor, now, secrets);
    optimize(db);
    // Swallows its own errors: the sync has already succeeded.
    refreshRecurring(db, userId, today(now));
    return result;
  } catch (error) {
    throw fail(db, userId, connectionId, syncRunId, error, secrets, actor, now);
  }
}
