import type { DatabaseSync } from "node:sqlite";
import { addDays, monthRange } from "../../lib/dates.ts";
import {
  cadences, cycleDays, dayOf, daysApart, dueDates, matchWindow, nextDue, otherDay, perYear, statusOf, type Cadence, type OccurrenceState, type Status,
} from "../../lib/recurring.ts";
import { checkCategory, namedMerchant, writeTransaction } from "../transactions/store.ts";
import { settle, type Item } from "./run.ts";

export class RecurringError extends Error {}

const gone = () => new RecurringError("This recurring item is no longer available.");

export type ItemView = Item & {
  title: string; merchant: string; account: string; category: string | null;
  /** The card or loan this pays, and what that account says is owed. */
  pays: string | null; pays_due_day: number | null; pays_statement_cents: number | null; pays_minimum_cents: number | null;
};

const view = `
  SELECT i.*, COALESCE(i.name, m.name) AS title, m.name AS merchant, COALESCE(a.display_name, a.name) AS account, c.name AS category,
    COALESCE(p.display_name, p.name) AS pays, COALESCE(p.due_day, p.provider_due_day) AS pays_due_day,
    COALESCE(p.statement_balance_cents, p.provider_statement_balance_cents) AS pays_statement_cents,
    COALESCE(p.minimum_payment_cents, p.provider_minimum_payment_cents) AS pays_minimum_cents
  FROM recurring_items i
  JOIN merchants m ON m.id = i.merchant_id AND m.user_id = i.user_id
  JOIN accounts a ON a.id = i.account_id AND a.user_id = i.user_id
  LEFT JOIN categories c ON c.id = i.category_id AND c.user_id = i.user_id
  LEFT JOIN accounts p ON p.id = i.pays_account_id AND p.user_id = i.user_id
  WHERE i.user_id = ?`;

const items = (db: DatabaseSync, userId: number, where = "", ...args: (string | number)[]) =>
  db.prepare(`${view} ${where} ORDER BY title COLLATE NOCASE, i.id`).all(userId, ...args).map((row) => ({ ...row })) as ItemView[];

function owned(db: DatabaseSync, userId: number, id: number) {
  const item = items(db, userId, "AND i.id = ?", id)[0];
  if (!item) throw gone();
  return item;
}

export type Entry = {
  item_id: number; due_date: string; state: OccurrenceState; expected_cents: number; transaction_id: number | null;
  paid_cents: number | null; paid_date: string | null; status: Status;
};

type Stored = Omit<Entry, "status">;

/** Dates on file joined to what paid them; a link to a row since removed or hidden reads as unpaid. */
function stored(db: DatabaseSync, userId: number, from: string, to: string, itemId: number | null = null) {
  return db.prepare(`
    SELECT o.item_id, o.due_date, o.expected_cents, o.state AS saved, t.id AS transaction_id, t.amount_cents AS paid_cents,
      COALESCE(t.user_date, t.date) AS paid_date
    FROM recurring_occurrences o
    JOIN recurring_items i ON i.id = o.item_id
    LEFT JOIN transactions t ON t.id = o.transaction_id AND t.removed_at IS NULL AND t.hidden = 0
      AND t.account_id IN (SELECT id FROM accounts WHERE user_id = i.user_id)
    WHERE i.user_id = ? AND o.due_date BETWEEN ? AND ? AND (? IS NULL OR i.id = ?)
    ORDER BY o.due_date, o.item_id
  `).all(userId, from, to, itemId, itemId).map(({ saved, ...row }) =>
    ({ ...row, state: saved === "paid" && row.transaction_id === null ? "expected" : saved })) as Stored[];
}

const withStatus = (item: Item, entry: Stored, today: string): Entry =>
  ({ ...entry, status: statusOf({ ...entry, varies: Boolean(item.amount_varies) }, today) });

/** A live item's dates in a range: what is on file, then what the schedule still promises. */
function datesFor(item: Item, saved: Stored[], from: string, to: string) {
  if (item.status !== "active") return saved.filter((entry) => entry.state === "paid");
  const promised = dueDates(item, from > item.start_date ? from : item.start_date, to)
    .filter((date) => !saved.some((entry) => Math.abs(daysApart(entry.due_date, date)) * 2 < cycleDays[item.cadence]))
    .map((due_date): Stored => ({ item_id: item.id, due_date, state: "expected", expected_cents: item.expected_cents,
      transaction_id: null, paid_cents: null, paid_date: null }));
  return [...saved, ...promised].sort((a, b) => a.due_date.localeCompare(b.due_date));
}

export type MonthEntry = Entry & { item: ItemView };

export function monthEntries(db: DatabaseSync, userId: number, month: string, today: string): MonthEntry[] {
  const { start, end } = monthRange(month);
  // Widened so that a date just across the boundary still stands for its cycle.
  const saved = stored(db, userId, addDays(start, -200), addDays(end, 200));
  return items(db, userId, "AND i.status IN ('active', 'ended')").flatMap((item) => {
    const mine = saved.filter((entry) => entry.item_id === item.id);
    return datesFor(item, mine, addDays(start, -200), addDays(end, 200))
      .filter((entry) => entry.due_date >= start && entry.due_date <= end)
      .map((entry) => ({ ...withStatus(item, entry, today), item }));
  }).sort((a, b) => a.due_date.localeCompare(b.due_date) || a.item.title.localeCompare(b.item.title));
}

/** Bills not already covered this month by an active item that pays the same account. */
export function otherBills<T extends { account_id: number }>(owed: T[], entries: MonthEntry[]) {
  const covered = new Set(entries.filter((entry) => entry.item.status === "active").map((entry) => entry.item.pays_account_id));
  return owed.filter((bill) => !covered.has(bill.account_id));
}

/** The accounts a payment can be said to pay. */
export const payableAccounts = (db: DatabaseSync, userId: number) =>
  db.prepare(`SELECT id, COALESCE(display_name, name) AS name FROM accounts
    WHERE user_id = ? AND kind IN ('credit_card', 'loan') AND closed_at IS NULL ORDER BY name, id`).all(userId)
    .map((row) => ({ id: Number(row.id), name: String(row.name) }));

export type Totals = { paid: number; left: number };

/** Paid and still to come, as sizes; skipped dates count for neither. */
export function totals(entries: { status: Status; expected_cents: number | null; paid_cents: number | null }[]): Totals {
  let paid = 0, left = 0;
  for (const entry of entries) {
    if (entry.status === "paid" || entry.status === "different") paid += Math.abs(entry.paid_cents ?? 0);
    else if (entry.status !== "skipped") left += Math.abs(entry.expected_cents ?? 0);
  }
  return { paid, left };
}

export type Summary = ItemView & { yearly_cents: number; last: Entry | null; next: string | null; change_cents: number | null };

export function summaries(db: DatabaseSync, userId: number, today: string, statuses: Item["status"][] = ["active", "ended"]): Summary[] {
  const saved = stored(db, userId, "0000-00-00", "9999-99-99");
  return items(db, userId, "AND i.status IN (SELECT value FROM json_each(?))", JSON.stringify(statuses)).map((item) => {
    const mine = saved.filter((entry) => entry.item_id === item.id);
    const paid = mine.filter((entry) => entry.state === "paid");
    const [before, last] = [paid.at(-2), paid.at(-1)];
    const open = item.status === "ended" || item.status === "dismissed" ? undefined
      : datesFor({ ...item, status: "active" }, mine, addDays(today, -matchWindow[item.cadence]), addDays(today, 800))
        .find((entry) => entry.state === "expected" && entry.due_date >= addDays(today, -matchWindow[item.cadence]));
    return {
      ...item, yearly_cents: item.expected_cents * perYear[item.cadence], last: last ? withStatus(item, last, today) : null,
      next: open?.due_date ?? null,
      change_cents: !item.amount_varies && last && before ? Math.abs(last.paid_cents!) - Math.abs(before.paid_cents!) : null,
    };
  });
}

export function itemDetail(db: DatabaseSync, userId: number, id: number, today: string) {
  const item = items(db, userId, "AND i.id = ?", id)[0];
  if (!item) return null;
  const from = addDays(today, -400), to = addDays(today, Math.max(45, cycleDays[item.cadence] + 10));
  const entries = datesFor(item.status === "suggested" ? { ...item, status: "active" } : item, stored(db, userId, from, to, id), from, to)
    .map((entry) => withStatus(item, entry, today)).reverse();
  return { item, entries, next: item.status === "active" || item.status === "suggested" ? nextDue(item, today) : null };
}

export const suggestions = (db: DatabaseSync, userId: number, today: string) => summaries(db, userId, today, ["suggested"]);

export const suggestionCount = (db: DatabaseSync, userId: number) =>
  Number(db.prepare("SELECT COUNT(*) AS n FROM recurring_items WHERE user_id = ? AND status = 'suggested'").get(userId)?.n);

/** The item a transaction, or the charge it was split from, belongs to. */
export function itemForTransaction(db: DatabaseSync, userId: number, transactionId: number) {
  const row = db.prepare(`
    SELECT i.id, COALESCE(i.name, m.name) AS title, i.status FROM transactions t
    JOIN accounts a ON a.id = t.account_id
    JOIN recurring_occurrences o ON o.transaction_id = COALESCE(t.split_parent_id, t.id)
    JOIN recurring_items i ON i.id = o.item_id AND i.user_id = a.user_id
    JOIN merchants m ON m.id = i.merchant_id AND m.user_id = a.user_id
    WHERE t.id = ? AND a.user_id = ? AND t.removed_at IS NULL AND i.status <> 'dismissed'
  `).get(transactionId, userId);
  return row ? { id: Number(row.id), title: String(row.title) } : null;
}

export function accept(db: DatabaseSync, userId: number, id: number, today: string) {
  writeTransaction(db, () => {
    owned(db, userId, id);
    db.prepare("UPDATE recurring_items SET status = 'active' WHERE id = ? AND user_id = ?").run(id, userId);
    settle(db, userId, today);
  });
}

/** Kept, so that detection does not offer it again. With `merchant`, nothing from that merchant is offered at all. */
export function dismiss(db: DatabaseSync, userId: number, id: number, { merchant = false } = {}) {
  writeTransaction(db, () => {
    const item = owned(db, userId, id);
    db.prepare("UPDATE recurring_items SET status = 'dismissed' WHERE id = ? AND user_id = ?").run(id, userId);
    if (!merchant) return;
    db.prepare("UPDATE merchants SET detect_recurring = 0 WHERE id = ? AND user_id = ?").run(item.merchant_id, userId);
    db.prepare("UPDATE recurring_items SET status = 'dismissed' WHERE merchant_id = ? AND user_id = ? AND status = 'suggested'").run(item.merchant_id, userId);
  });
}

export function end(db: DatabaseSync, userId: number, id: number) {
  writeTransaction(db, () => {
    owned(db, userId, id);
    db.prepare("UPDATE recurring_items SET status = 'ended' WHERE id = ? AND user_id = ?").run(id, userId);
    db.prepare("DELETE FROM recurring_occurrences WHERE item_id = ? AND state = 'expected'").run(id);
  });
}

/** Brings an ended or dismissed item back, without the dates that went by meanwhile. */
export function restore(db: DatabaseSync, userId: number, id: number, today: string) {
  writeTransaction(db, () => {
    const item = owned(db, userId, id);
    const from = addDays(today, -matchWindow[item.cadence]);
    db.prepare("DELETE FROM recurring_occurrences WHERE item_id = ? AND state <> 'paid'").run(id);
    db.prepare("UPDATE recurring_items SET status = 'active', start_date = ? WHERE id = ? AND user_id = ?")
      .run(nextDue(item, from) ?? from, id, userId);
    db.prepare("UPDATE merchants SET detect_recurring = 1 WHERE id = ? AND user_id = ?").run(item.merchant_id, userId);
    settle(db, userId, today);
  });
}

export type ItemInput = {
  merchant: string; name: string | null; accountId: number; paysId: number | null; categoryId: number | null; type: string; cadence: string;
  nextDate: string; secondDay: number | null; amountCents: number; varies: boolean;
};

const realDate = (date: string) => /^[12]\d{3}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date + "T00:00:00Z")) &&
  new Date(date + "T00:00:00Z").toISOString().slice(0, 10) === date;

/** Adds an item, or edits one; what the user saves here is theirs and detection leaves it alone. */
export function saveItem(db: DatabaseSync, userId: number, id: number | null, input: ItemInput, today: string) {
  return writeTransaction(db, () => {
    const existing = id === null ? null : owned(db, userId, id);
    const type = input.type as Item["type"], cadence = input.cadence as Cadence;
    if (!["income", "expense", "transfer"].includes(type)) throw new RecurringError("Choose a type.");
    if (!cadences.includes(cadence)) throw new RecurringError("Choose how often.");
    if (!realDate(input.nextDate)) throw new RecurringError("Enter the next date.");
    // Every date between here and today becomes a row, so a far-off year must not get in.
    if (input.nextDate < addDays(today, -400) || input.nextDate > addDays(today, 1100)) throw new RecurringError("Enter a next date within a year back or three years ahead.");
    if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) throw new RecurringError("Enter an amount above zero.");
    const name = input.name?.trim() || null;
    if (name && name.length > 80) throw new RecurringError("Enter a name of up to 80 characters.");
    const second = cadence === "semimonthly" ? input.secondDay : null;
    if (second !== null && !(Number.isInteger(second) && second >= 1 && second <= 31)) throw new RecurringError("Enter a second day from 1 to 31.");
    if (second !== null && dayOf(input.nextDate.slice(0, 7), second) === input.nextDate) throw new RecurringError("Choose two different days.");
    if (!db.prepare("SELECT 1 FROM accounts WHERE id = ? AND user_id = ?").get(input.accountId, userId)) {
      throw new RecurringError("That account is no longer available.");
    }
    if (input.paysId !== null && !payableAccounts(db, userId).some((account) => account.id === input.paysId)) {
      throw new RecurringError("That account is no longer available.");
    }
    if (input.paysId === input.accountId) throw new RecurringError("Choose a different account to pay.");
    checkCategory(db, userId, input.categoryId, existing?.category_id ?? null);
    const merchantId = existing && input.merchant.trim() === existing.merchant ? existing.merchant_id : namedMerchant(db, userId, input.merchant).id;
    const amount = type === "income" ? input.amountCents : -input.amountCents;
    const values = [merchantId, input.accountId, input.categoryId, type, cadence, amount, Number(input.varies), name] as const;
    if (!existing) {
      const made = db.prepare(`INSERT INTO recurring_items (pays_account_id, merchant_id, account_id, category_id, type, cadence, expected_cents, amount_varies, name,
        anchor_date, second_day, start_date, user_id, status, source, edited) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 'manual', 1) RETURNING id`)
        .get(input.paysId, ...values, input.nextDate, second, input.nextDate, userId);
      settle(db, userId, today);
      return Number(made?.id);
    }
    db.prepare(`UPDATE recurring_items SET merchant_id = ?, account_id = ?, category_id = ?, type = ?, cadence = ?, expected_cents = ?, amount_varies = ?,
      name = ?, pays_account_id = ?, edited = 1 WHERE id = ? AND user_id = ?`).run(...values, input.paysId, existing.id, userId);
    const current = nextDue(existing, today);
    const moved = cadence !== existing.cadence || input.nextDate !== current || second !== otherDay(existing, current);
    if (moved) {
      db.prepare("UPDATE recurring_items SET anchor_date = ?, second_day = ? WHERE id = ? AND user_id = ?").run(input.nextDate, second, existing.id, userId);
      db.prepare("DELETE FROM recurring_occurrences WHERE item_id = ? AND state = 'expected'").run(existing.id);
    }
    // Rows from another merchant or account no longer belong to it.
    if (merchantId !== existing.merchant_id || input.accountId !== existing.account_id) {
      db.prepare("DELETE FROM recurring_occurrences WHERE item_id = ?").run(existing.id);
    }
    settle(db, userId, today);
    return existing.id;
  });
}

/** The stored occurrence for a date of this item, made if the schedule promises it. */
function occurrence(db: DatabaseSync, userId: number, id: number, due: string) {
  const item = owned(db, userId, id);
  const find = () => db.prepare("SELECT id FROM recurring_occurrences WHERE item_id = ? AND due_date = ?").get(id, due);
  if (!find()) {
    if (!realDate(due) || due < item.start_date || !dueDates(item, due, due).length) throw new RecurringError("That date is no longer scheduled.");
    db.prepare("INSERT INTO recurring_occurrences (item_id, due_date, expected_cents) VALUES (?, ?, ?)").run(id, due, item.expected_cents);
  }
  return { item, id: Number(find()?.id) };
}

export function setSkipped(db: DatabaseSync, userId: number, id: number, due: string, skipped: boolean) {
  writeTransaction(db, () => {
    const entry = occurrence(db, userId, id, due);
    db.prepare("UPDATE recurring_occurrences SET state = ?, transaction_id = NULL, manual = ? WHERE id = ?")
      .run(skipped ? "skipped" : "expected", Number(skipped), entry.id);
  });
}

/** Rows that could have paid this date: same account and direction, within a cycle of it. */
export function linkChoices(db: DatabaseSync, userId: number, id: number, due: string, today: string) {
  const item = items(db, userId, "AND i.id = ?", id)[0];
  if (!item || !realDate(due)) return [];
  const reach = Math.max(14, Math.min(cycleDays[item.cadence], 45));
  return db.prepare(`
    SELECT t.id, t.date, t.merchant, t.amount_cents FROM ledger t
    WHERE t.user_id = ? AND t.account_id = ? AND (t.amount_cents > 0) = ? AND t.hidden = 0 AND t.split_parent_id IS NULL
      AND t.date BETWEEN ? AND ? AND t.date <= ?
      AND t.id NOT IN (SELECT transaction_id FROM recurring_occurrences WHERE transaction_id IS NOT NULL)
    ORDER BY t.merchant_id = ? DESC, abs(julianday(t.date) - julianday(?)), t.id LIMIT 30
  `).all(userId, item.account_id, Number(item.expected_cents > 0), addDays(due, -reach), addDays(due, reach), today, item.merchant_id, due)
    .map((row) => ({ ...row })) as { id: number; date: string; merchant: string; amount_cents: number }[];
}

export function link(db: DatabaseSync, userId: number, id: number, due: string, transactionId: number) {
  writeTransaction(db, () => {
    const entry = occurrence(db, userId, id, due);
    const row = db.prepare(`SELECT t.id FROM transactions t JOIN accounts a ON a.id = t.account_id
      WHERE t.id = ? AND a.user_id = ? AND t.account_id = ? AND t.removed_at IS NULL AND t.hidden = 0 AND t.split_parent_id IS NULL`)
      .get(transactionId, userId, entry.item.account_id);
    if (!row) throw new RecurringError("That transaction is no longer available.");
    db.prepare("UPDATE recurring_occurrences SET state = 'expected', transaction_id = NULL, manual = 1 WHERE transaction_id = ?").run(transactionId);
    db.prepare("UPDATE recurring_occurrences SET state = 'paid', transaction_id = ?, manual = 1 WHERE id = ?").run(transactionId, entry.id);
  });
}

export function unlink(db: DatabaseSync, userId: number, id: number, due: string) {
  writeTransaction(db, () => {
    const entry = occurrence(db, userId, id, due);
    db.prepare("UPDATE recurring_occurrences SET state = 'expected', transaction_id = NULL, manual = 1 WHERE id = ?").run(entry.id);
  });
}

