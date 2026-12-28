import type { DatabaseSync } from "node:sqlite";
import { classOf, isAccountKind, securable, validSubtype, type AccountKind } from "../../lib/accounts.ts";
import { localDate, today } from "../../lib/dates.ts";
import { isDate } from "../../lib/transaction-filters.ts";
import { recordEvent } from "../events.ts";
import { allocateGoalFunds } from "../goals/goals.ts";
import { keepAccountHistory } from "../goals/recurring.ts";
import { releasePurchase } from "../goals/spending.ts";
import { writeTransaction } from "../transactions/store.ts";

export class AccountError extends Error {}

const LIMIT = 10_000_000_000;

type Owned = { id: number; kind: AccountKind; connection_id: number | null; balance_cents: number | null; balance_as_of: string | null; closed_at: string | null };

function owned(db: DatabaseSync, userId: number, id: number) {
  const row = db.prepare("SELECT id, kind, connection_id, balance_cents, balance_as_of, closed_at FROM accounts WHERE id = ? AND user_id = ?")
    .get(id, userId) as Owned | undefined;
  if (!row) throw new AccountError("This account is no longer available.");
  return row;
}

function manual(db: DatabaseSync, userId: number, id: number) {
  const row = owned(db, userId, id);
  if (row.connection_id !== null) throw new AccountError("A connected account gets its balance from its bank.");
  return row;
}

function checkName(name: string) {
  const text = name.trim();
  if (!text || text.length > 80) throw new AccountError("Enter a name of up to 80 characters.");
  return text;
}

function checkValue(cents: number | null, date: string, today: string) {
  if (cents === null || !Number.isSafeInteger(cents) || Math.abs(cents) > LIMIT) throw new AccountError("Enter a valid amount.");
  if (!isDate(date) || date > today) throw new AccountError("Enter a date from 1950 to today.");
  return cents;
}

const record = (db: DatabaseSync, accountId: number, date: string, cents: number) =>
  db.prepare(`INSERT INTO balance_snapshots (account_id, date, balance_cents, source) VALUES (?, ?, ?, 'manual')
    ON CONFLICT(account_id, date) DO UPDATE SET balance_cents = excluded.balance_cents, source = 'manual', import_id = NULL`).run(accountId, date, cents);

/** Keeps the balance an account already shows before anything older is recorded beside it. */
export function keepCurrent(db: DatabaseSync, account: Owned, today: string) {
  if (account.balance_cents === null) return;
  if (db.prepare("SELECT 1 FROM balance_snapshots WHERE account_id = ?").get(account.id)) return;
  const asOf = account.balance_as_of && localDate(account.balance_as_of);
  record(db, account.id, asOf && asOf < today ? asOf : today, account.balance_cents);
}

/** A manual balance is the newest recorded one. */
export function settle(db: DatabaseSync, userId: number, account: Owned) {
  const latest = db.prepare("SELECT date, balance_cents FROM balance_snapshots WHERE account_id = ? ORDER BY date DESC LIMIT 1").get(account.id);
  if (!latest) return;
  db.prepare("UPDATE accounts SET balance_cents = ?, balance_as_of = ? WHERE id = ? AND user_id = ?")
    .run(latest.balance_cents, latest.date, account.id, userId);
  if (account.kind === "bank") allocateGoalFunds(db, userId, account.id);
}

export type NewAccount = {
  name: string;
  kind: string;
  subtype?: string | null;
  valueCents: number | null;
  earlier?: { date: string; valueCents: number | null } | null;
  securedById?: number | null;
};

export function createAccount(db: DatabaseSync, userId: number, input: NewAccount, today: string) {
  return writeTransaction(db, () => {
    const name = checkName(input.name);
    if (!isAccountKind(input.kind)) throw new AccountError("Choose a type of account.");
    const value = checkValue(input.valueCents, today, today);
    const id = Number(db.prepare(`INSERT INTO accounts (user_id, name, kind, class, currency, subtype)
      SELECT id, ?, ?, ?, currency, ? FROM users WHERE id = ? RETURNING id`)
      .get(name, input.kind, classOf(input.kind), validSubtype(input.kind, input.subtype), userId)?.id);
    if (input.kind === "loan" && input.securedById) {
      checkSecurity(db, userId, input.securedById);
      db.prepare("UPDATE accounts SET secured_by_account_id = ? WHERE id = ?").run(input.securedById, id);
    }
    record(db, id, today, value);
    if (input.earlier) {
      const before = checkValue(input.earlier.valueCents, input.earlier.date, today);
      if (input.earlier.date === today) throw new AccountError("Enter an earlier date for the earlier value.");
      record(db, id, input.earlier.date, before);
    }
    settle(db, userId, owned(db, userId, id));
    return id;
  });
}

/** setValue without its own transaction, for a caller already inside one. */
export function stateValue(db: DatabaseSync, userId: number, accountId: number,
  input: { date: string; valueCents: number | null; replaces?: string | null }, today: string) {
  const account = manual(db, userId, accountId);
  const value = checkValue(input.valueCents, input.date, today);
  keepCurrent(db, account, today);
  if (input.replaces && input.replaces !== input.date) {
    db.prepare("DELETE FROM balance_snapshots WHERE account_id = ? AND date = ?").run(accountId, input.replaces);
  }
  record(db, accountId, input.date, value);
  settle(db, userId, account);
}

/** States what a manual account was worth, or what was owed, on a date. It holds until the next one. */
export function setValue(db: DatabaseSync, userId: number, accountId: number,
  input: { date: string; valueCents: number | null; replaces?: string | null }, today: string) {
  writeTransaction(db, () => stateValue(db, userId, accountId, input, today));
}

export function deleteValue(db: DatabaseSync, userId: number, accountId: number, date: string) {
  writeTransaction(db, () => {
    const account = manual(db, userId, accountId);
    const count = Number(db.prepare("SELECT COUNT(*) AS n FROM balance_snapshots WHERE account_id = ?").get(accountId)?.n);
    if (!db.prepare("SELECT 1 FROM balance_snapshots WHERE account_id = ? AND date = ?").get(accountId, date)) {
      throw new AccountError("That value is no longer there.");
    }
    if (count < 2) throw new AccountError("An account keeps at least one value. Edit it instead.");
    db.prepare("DELETE FROM balance_snapshots WHERE account_id = ? AND date = ?").run(accountId, date);
    settle(db, userId, account);
  });
}

export type AccountDetails = {
  name: string;
  subtype: string | null;
  institution: string | null;
  notes: string | null;
  hidden: boolean;
  excludeFromNetWorth: boolean;
  excludeTransactions: boolean;
  creditLimitCents: number | null;
  aprBps: number | null;
  minimumPaymentCents: number | null;
  plannedPaymentCents: number | null;
  dueDay: number | null;
  statementBalanceCents: number | null;
  statementDate: string | null;
  securedById: number | null;
};

const money = (value: number | null, what: string, signed = false) => {
  if (value !== null && (!Number.isSafeInteger(value) || Math.abs(value) > LIMIT || (!signed && value < 0))) {
    throw new AccountError(`Enter a valid ${what}.`);
  }
  return value;
};

function checkSecurity(db: DatabaseSync, userId: number, id: number | null) {
  if (id !== null && !securable(owned(db, userId, id).kind)) throw new AccountError("A loan can be linked to a home or a vehicle.");
}

export function updateAccount(db: DatabaseSync, userId: number, id: number, input: AccountDetails) {
  writeTransaction(db, () => {
    const account = owned(db, userId, id);
    const linked = account.connection_id !== null;
    const name = input.name.trim() ? checkName(input.name) : null;
    if (!name && !linked) throw new AccountError("Enter a name of up to 80 characters.");
    const institution = input.institution?.trim() || null;
    const notes = input.notes?.trim() || null;
    if (institution && institution.length > 80) throw new AccountError("Enter an institution of up to 80 characters.");
    if (notes && notes.length > 1000) throw new AccountError("Enter notes of up to 1,000 characters.");
    if (input.aprBps !== null && (!Number.isSafeInteger(input.aprBps) || input.aprBps < 0 || input.aprBps > 100_000)) {
      throw new AccountError("Enter a valid rate.");
    }
    if (input.dueDay !== null && (!Number.isInteger(input.dueDay) || input.dueDay < 1 || input.dueDay > 31)) {
      throw new AccountError("Enter a due day from 1 to 31.");
    }
    if (input.statementDate !== null && !isDate(input.statementDate)) throw new AccountError("Enter a valid statement date.");
    const securedBy = account.kind === "loan" ? input.securedById : null;
    checkSecurity(db, userId, securedBy);
    // A connected account keeps the bank's name and institution underneath the user's choices.
    db.prepare(`UPDATE accounts SET
        name = CASE WHEN $linked THEN name ELSE $name END,
        display_name = CASE WHEN $linked THEN NULLIF($name, name) ELSE NULL END,
        institution = CASE WHEN $linked THEN institution ELSE $institution END,
        subtype = CASE WHEN $linked AND $subtype IS provider_subtype THEN NULL ELSE $subtype END,
        credit_limit_cents = CASE WHEN $linked AND $limit IS provider_credit_limit_cents THEN NULL ELSE $limit END,
        notes = $notes, hidden = $hidden, exclude_from_net_worth = $excluded, exclude_transactions = $muted,
        apr_bps = CASE WHEN $linked AND $apr IS provider_apr_bps THEN NULL ELSE $apr END,
        minimum_payment_cents = CASE WHEN $linked AND $minimum IS provider_minimum_payment_cents THEN NULL ELSE $minimum END,
        planned_payment_cents = $planned,
        due_day = CASE WHEN $linked AND $due IS provider_due_day THEN NULL ELSE $due END,
        statement_balance_cents = CASE WHEN $linked AND $statement IS provider_statement_balance_cents THEN NULL ELSE $statement END,
        statement_date = CASE WHEN $linked AND $statementDate IS provider_statement_date THEN NULL ELSE $statementDate END,
        secured_by_account_id = $secured
      WHERE id = $id AND user_id = $user`).run({
      $id: id, $user: userId, $linked: Number(linked), $name: name, $institution: institution,
      $subtype: validSubtype(account.kind, input.subtype), $limit: money(input.creditLimitCents, "credit limit"), $notes: notes,
      $hidden: Number(input.hidden), $excluded: Number(input.excludeFromNetWorth), $muted: Number(input.excludeTransactions),
      $apr: input.aprBps, $minimum: money(input.minimumPaymentCents, "minimum payment"),
      $planned: money(input.plannedPaymentCents, "planned payment"), $due: input.dueDay,
      $statement: money(input.statementBalanceCents, "statement balance", true), $statementDate: input.statementDate, $secured: securedBy,
    });
  });
}

/** Links a loan to the home or vehicle it was taken out on, or unlinks it. */
export function secureLoan(db: DatabaseSync, userId: number, loanId: number, assetId: number | null) {
  writeTransaction(db, () => {
    if (owned(db, userId, loanId).kind !== "loan") throw new AccountError("Choose a loan.");
    checkSecurity(db, userId, assetId);
    db.prepare("UPDATE accounts SET secured_by_account_id = ? WHERE id = ? AND user_id = ?").run(assetId, loanId, userId);
  });
}

export function setClosed(db: DatabaseSync, userId: number, id: number, closed: boolean, today: string) {
  writeTransaction(db, () => {
    const account = owned(db, userId, id);
    if (closed === Boolean(account.closed_at)) return;
    db.prepare("UPDATE accounts SET closed_at = ? WHERE id = ? AND user_id = ?").run(closed ? today : null, id, userId);
    if (!closed && account.kind === "bank") allocateGoalFunds(db, userId, id);
  });
}

/** `confirmed` is the number of transactions the user typed, so nothing is removed that they were not told about. */
export function deleteAccount(db: DatabaseSync, userId: number, id: number, confirmed: number | null) {
  writeTransaction(db, () => {
    const account = owned(db, userId, id);
    if (account.connection_id !== null) throw new AccountError("Remove the connection first, or the next sync brings this account back.");
    const rows = db.prepare("SELECT id, removed_at FROM transactions WHERE account_id = ?").all(id);
    const count = rows.filter((row) => row.removed_at === null).length;
    if (confirmed !== count) throw new AccountError(`Type ${count} to confirm.`);
    keepAccountHistory(db, userId, id, today());
    for (const row of rows) releasePurchase(db, userId, Number(row.id));
    db.prepare("DELETE FROM transactions WHERE account_id = ?").run(id);
    db.prepare("UPDATE goals SET account_id = NULL WHERE account_id = ? AND user_id = ?").run(id, userId);
    db.prepare("DELETE FROM balance_snapshots WHERE account_id = ?").run(id);
    db.prepare("DELETE FROM accounts WHERE id = ? AND user_id = ?").run(id, userId);
    recordEvent(db, { severity: "notice", type: "account.deleted", actor: "owner", userId, message: "Account deleted", detail: { transactions: count } });
  });
}

/** Swaps an account with its neighbour of the same kind. */
export function moveAccount(db: DatabaseSync, userId: number, id: number, direction: "up" | "down") {
  writeTransaction(db, () => {
    const account = owned(db, userId, id);
    const ids = db.prepare(`SELECT id FROM accounts WHERE user_id = ? AND kind = ? AND hidden = 0 AND closed_at IS NULL
      ORDER BY position = 0, position, id`).all(userId, account.kind).map((row) => Number(row.id));
    const at = ids.indexOf(id), to = at + (direction === "up" ? -1 : 1);
    if (at < 0 || to < 0 || to >= ids.length) return;
    [ids[at], ids[to]] = [ids[to], ids[at]];
    const place = db.prepare("UPDATE accounts SET position = ? WHERE id = ? AND user_id = ?");
    ids.forEach((item, index) => place.run(index + 1, item, userId));
  });
}

