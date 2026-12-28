import type { DatabaseSync } from "node:sqlite";

export type ProviderRow = {
  key: string; name: string; enabled: number; sync_interval_minutes: number;
  min_sync_interval_minutes: number; configured: boolean;
};
export type ConnectionRow = {
  id: number; provider: string; label: string; status: string; enabled: number;
  last_synced_at: string | null; last_error: string | null; accounts: number;
  notices: string[];
  /** Whether offering to add investment and loan details still makes sense. */
  lacks_details: boolean;
};
export type SyncRunRow = {
  started_at: string; finished_at: string | null; status: string; trigger: string;
  transactions_added: number; transactions_updated: number; transactions_removed: number; error: string | null;
};
export type EventRow = { at: string; severity: string; type: string; message: string; connection: string | null };

function noticeList(value: unknown) {
  if (typeof value !== "string") return [];
  try {
    return (JSON.parse(value) as { message: string }[]).map((item) => String(item.message));
  } catch {
    return [];
  }
}

// SQLite rows have a null prototype. Client component props need plain objects.
export function providerList(db: DatabaseSync, userId: number) {
  return db.prepare(`
    SELECT p.key, p.name, COALESCE(u.enabled, 1) AS enabled,
      COALESCE(u.sync_interval_minutes, p.default_sync_interval_minutes) AS sync_interval_minutes,
      p.min_sync_interval_minutes, u.settings_encrypted IS NOT NULL AS configured
    FROM providers p LEFT JOIN user_providers u ON u.provider = p.key AND u.user_id = ?
    ORDER BY p.name
  `).all(userId).map((row) => ({ ...row, configured: Boolean(row.configured) })) as ProviderRow[];
}

export function connectionList(db: DatabaseSync, userId: number) {
  return db.prepare(`
    SELECT c.id, c.provider, c.label, c.status, c.enabled, c.last_synced_at, c.last_error,
      (SELECT COUNT(*) FROM accounts a WHERE a.connection_id = c.id AND a.user_id = c.user_id) AS accounts,
      c.notices, c.details_requested_at,
      EXISTS (SELECT 1 FROM accounts a WHERE a.connection_id = c.id AND a.user_id = c.user_id AND (a.provider_apr_bps IS NOT NULL
        OR a.provider_minimum_payment_cents IS NOT NULL OR a.next_due_date IS NOT NULL
        OR EXISTS (SELECT 1 FROM holdings h WHERE h.account_id = a.id))) AS detailed
    FROM connections c WHERE c.user_id = ? ORDER BY c.provider, c.id
  `).all(userId).map(({ notices, details_requested_at, detailed, ...row }) => {
    const found = noticeList(notices);
    return { ...row, notices: found, lacks_details: found.length > 0 || (!details_requested_at && !detailed) };
  }) as ConnectionRow[];
}

export type LinkedAccount = { name: string; kind: string; last_four: string | null; balance_cents: number | null };

export function connectionAccounts(db: DatabaseSync, userId: number) {
  const grouped = new Map<number, LinkedAccount[]>();
  const rows = db.prepare(`
    SELECT connection_id, COALESCE(display_name, name) AS name, kind, last_four, balance_cents FROM accounts
    WHERE user_id = ? AND connection_id IS NOT NULL AND closed_at IS NULL ORDER BY 2, id
  `).all(userId);
  for (const { connection_id, ...account } of rows) {
    const id = Number(connection_id);
    grouped.set(id, [...grouped.get(id) ?? [], account as LinkedAccount]);
  }
  return grouped;
}

export function readouts(db: DatabaseSync, userId: number) {
  const row = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM connections WHERE user_id = $user AND enabled = 1) AS connections,
      (SELECT COUNT(*) FROM accounts WHERE user_id = $user AND connection_id IS NOT NULL AND closed_at IS NULL) AS accounts,
      (SELECT MAX(last_synced_at) FROM connections WHERE user_id = $user) AS last_synced_at,
      (SELECT COUNT(*) FROM connections WHERE user_id = $user AND enabled = 1 AND status != 'active') AS need_attention
  `).get({ $user: userId });
  return {
    connections: Number(row?.connections), accounts: Number(row?.accounts),
    lastSyncedAt: row?.last_synced_at ? String(row.last_synced_at) : null, needAttention: Number(row?.need_attention),
  };
}

export function recentRuns(db: DatabaseSync, userId: number, connectionId: number, limit = 5) {
  return db.prepare(`
    SELECT s.started_at, s.finished_at, s.status, COALESCE(j.trigger, 'manual') AS trigger,
      s.transactions_added, s.transactions_updated, s.transactions_removed, s.error
    FROM sync_runs s JOIN connections c ON c.id = s.connection_id AND c.user_id = ?
    LEFT JOIN job_runs j ON j.id = s.job_run_id
    WHERE s.connection_id = ? ORDER BY s.started_at DESC, s.id DESC LIMIT ?
  `).all(userId, connectionId, limit).map((row) => ({ ...row })) as SyncRunRow[];
}

export function recentEvents(db: DatabaseSync, userId: number, limit = 20) {
  return db.prepare(`
    SELECT e.at, e.severity, e.type, e.message, c.label AS connection
    FROM events e LEFT JOIN connections c ON c.id = e.connection_id AND c.user_id = e.user_id
    WHERE e.user_id = ? AND e.type NOT LIKE 'auth.%'
    ORDER BY e.at DESC, e.id DESC LIMIT ?
  `).all(userId, limit).map((row) => ({ ...row })) as EventRow[];
}
