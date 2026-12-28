import type { DatabaseSync } from "node:sqlite";
import { isSecurityType, parseDecimal } from "../../lib/investments.ts";
import type { ProviderHolding, ProviderLiability } from "../imports/transaction-provider.ts";

// Statements only, so these run inside the caller's transaction.

const date = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(value + "T00:00:00Z").toJSON()?.slice(0, 10) === value;
const whole = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value);

const valid = (item: ProviderHolding) => Boolean(item.securityId) && item.securityId.length <= 150 && isSecurityType(item.type) &&
  parseDecimal(item.quantity) !== null && parseDecimal(item.price) !== null && whole(item.valueCents) &&
  (item.costBasisCents === undefined || item.costBasisCents === null || whole(item.costBasisCents)) && date(item.asOf);

export type StoredHolding = {
  securityId: number; quantity: string; price: string; valueCents: number; costBasisCents: number | null; asOf: string;
};

export function saveSecurity(db: DatabaseSync, userId: number, key: string, ticker: string | null, name: string, type: string) {
  return Number(db.prepare(`INSERT INTO securities (user_id, key, ticker, name, type) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, key) DO UPDATE SET ticker = excluded.ticker, name = excluded.name, type = excluded.type RETURNING id`)
    .get(userId, key, ticker, name, type)?.id);
}

export function saveHolding(db: DatabaseSync, accountId: number, holding: StoredHolding, today: string) {
  db.prepare(`INSERT INTO holdings (account_id, security_id, quantity, price, value_cents, cost_basis_cents, as_of) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(account_id, security_id) DO UPDATE SET quantity = excluded.quantity, price = excluded.price,
      value_cents = excluded.value_cents, cost_basis_cents = excluded.cost_basis_cents, as_of = excluded.as_of`)
    .run(accountId, holding.securityId, holding.quantity, holding.price, holding.valueCents, holding.costBasisCents, holding.asOf);
  db.prepare(`INSERT INTO holding_snapshots (account_id, security_id, date, quantity, price, value_cents) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(account_id, security_id, date) DO UPDATE SET quantity = excluded.quantity, price = excluded.price, value_cents = excluded.value_cents`)
    .run(accountId, holding.securityId, today, holding.quantity, holding.price, holding.valueCents);
}

/** Replaces an account's current holdings. Returns false, changing nothing, when any of them cannot be stored. */
export function applyHoldings(db: DatabaseSync, userId: number, accountId: number, provider: string, list: ProviderHolding[], today: string) {
  if (!list.every(valid) || new Set(list.map((item) => item.securityId)).size !== list.length) return false;
  const held = new Set<number>();
  for (const item of list) {
    const securityId = saveSecurity(db, userId, `${provider}:${item.securityId}`, item.ticker?.trim().slice(0, 20) || null,
      item.name.trim().slice(0, 120) || "Unnamed security", item.type);
    held.add(securityId);
    saveHolding(db, accountId, {
      securityId, quantity: item.quantity, price: item.price, valueCents: item.valueCents,
      costBasisCents: item.costBasisCents ?? null, asOf: item.asOf,
    }, today);
  }
  const remove = db.prepare("DELETE FROM holdings WHERE account_id = ? AND security_id = ?");
  for (const row of db.prepare("SELECT security_id FROM holdings WHERE account_id = ?").all(accountId)) {
    if (!held.has(Number(row.security_id))) remove.run(accountId, row.security_id);
  }
  return true;
}

/** What the bank says about a debt. The user's own columns are never written here. */
export function applyLiability(db: DatabaseSync, accountId: number, terms: ProviderLiability) {
  const amount = (value: unknown) => whole(value) && (value as number) >= 0 ? value as number : null;
  const apr = amount(terms.aprBps);
  const due = date(terms.nextDueDate) ? terms.nextDueDate : null;
  db.prepare(`UPDATE accounts SET provider_apr_bps = ?, provider_minimum_payment_cents = ?, provider_statement_balance_cents = ?,
    provider_statement_date = ?, next_due_date = ?, provider_due_day = COALESCE(?, provider_due_day), overdue = ? WHERE id = ?`).run(
    apr !== null && apr <= 100_000 ? apr : null, amount(terms.minimumPaymentCents),
    whole(terms.statementBalanceCents) ? terms.statementBalanceCents! : null, date(terms.statementDate) ? terms.statementDate : null,
    due, due ? Number(due.slice(8)) : null, typeof terms.overdue === "boolean" ? Number(terms.overdue) : null, accountId);
}
