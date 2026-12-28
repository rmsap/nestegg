import type { DatabaseSync } from "node:sqlite";
import { isSecurityType, parseDecimal, formatDecimal, valueCents } from "../../lib/investments.ts";
import { AccountError, stateValue } from "../accounts/mutations.ts";
import { writeTransaction } from "../transactions/store.ts";
import { saveHolding, saveSecurity } from "./store.ts";

const LIMIT = 10_000_000_000;

function manualAccount(db: DatabaseSync, userId: number, id: number) {
  const row = db.prepare("SELECT kind, connection_id, balance_cents, closed_at FROM accounts WHERE id = ? AND user_id = ?").get(id, userId);
  if (!row) throw new AccountError("This account is no longer available.");
  if (row.kind !== "investment") throw new AccountError("Choose an investment account.");
  if (row.connection_id !== null) throw new AccountError("A connected account gets its holdings from its bank.");
  if (row.closed_at !== null) throw new AccountError("Reopen the account first.");
  return { balance: row.balance_cents === null ? 0 : Number(row.balance_cents) };
}

const itemized = (db: DatabaseSync, accountId: number) => {
  const row = db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(value_cents), 0) AS total FROM holdings WHERE account_id = ?").get(accountId);
  return { count: Number(row?.n), total: Number(row?.total) };
};

const held = (db: DatabaseSync, accountId: number, securityId: number) =>
  db.prepare("SELECT value_cents FROM holdings WHERE account_id = ? AND security_id = ?").get(accountId, securityId);

export type ManualHolding = {
  accountId: number;
  /** The holding being edited. */
  securityId?: number;
  ticker: string;
  name: string;
  type: string;
  quantity: string;
  price: string;
  costCents: number | null;
};

const number = (value: string, what: string) => {
  const scaled = parseDecimal(value.replace(/^\$/, "").replace(/,(?=\d{3})/g, ""));
  if (scaled === null || scaled < 0n) throw new AccountError(`Enter a valid ${what}.`);
  return formatDecimal(scaled);
};

/** The account's value moves by what the holdings moved, so cash not itemized stays. */
export function saveManualHolding(db: DatabaseSync, userId: number, input: ManualHolding, today: string) {
  writeTransaction(db, () => {
    const account = manualAccount(db, userId, input.accountId);
    const ticker = input.ticker.trim().toUpperCase(), name = input.name.trim();
    if (ticker.length > 20) throw new AccountError("Enter a ticker of up to 20 characters.");
    if (!name || name.length > 120) throw new AccountError("Enter a name of up to 120 characters.");
    if (!isSecurityType(input.type)) throw new AccountError("Choose a type.");
    const quantity = number(input.quantity, "quantity"), price = number(input.price, "price");
    if (quantity === "0") throw new AccountError("Enter a quantity greater than zero.");
    const value = valueCents(quantity, price);
    if (value === null || value > LIMIT) throw new AccountError("That holding is too large.");
    const cost = input.costCents;
    if (cost !== null && (!Number.isSafeInteger(cost) || cost < 0 || cost > LIMIT)) throw new AccountError("Enter a valid cost.");
    if (input.securityId && !held(db, input.accountId, input.securityId)) throw new AccountError("That holding is no longer there.");

    const before = itemized(db, input.accountId);
    const securityId = saveSecurity(db, userId, `manual:${(ticker || name).toLowerCase()}`, ticker || null, name, input.type);
    if (securityId !== input.securityId) {
      if (held(db, input.accountId, securityId)) throw new AccountError("This account already has that holding.");
      if (input.securityId) db.prepare("DELETE FROM holdings WHERE account_id = ? AND security_id = ?").run(input.accountId, input.securityId);
    }
    saveHolding(db, input.accountId, { securityId, quantity, price, valueCents: value, costBasisCents: cost, asOf: today }, today);
    const after = itemized(db, input.accountId).total;
    stateValue(db, userId, input.accountId, { date: today, valueCents: before.count ? account.balance + after - before.total : after }, today);
  });
}

export function removeManualHolding(db: DatabaseSync, userId: number, accountId: number, securityId: number, today: string) {
  writeTransaction(db, () => {
    const account = manualAccount(db, userId, accountId);
    const holding = held(db, accountId, securityId);
    if (!holding) throw new AccountError("That holding is no longer there.");
    db.prepare("DELETE FROM holdings WHERE account_id = ? AND security_id = ?").run(accountId, securityId);
    stateValue(db, userId, accountId, { date: today, valueCents: account.balance - Number(holding.value_cents) }, today);
  });
}
