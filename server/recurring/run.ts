import type { DatabaseSync } from "node:sqlite";
import { addDays } from "../../lib/dates.ts";
import { cycleDays, daysApart, dueDates, graceDays, matchWindow, type Cadence } from "../../lib/recurring.ts";
import { recordEvent } from "../events.ts";
import { writeTransaction } from "../transactions/store.ts";
import { detect, lookbackDays, near, paymentCategories, type Candidate, type DetectRow } from "./detect.ts";

export type Item = {
  id: number; user_id: number; merchant_id: number; account_id: number; category_id: number | null; pays_account_id: number | null; type: "income" | "expense" | "transfer";
  cadence: Cadence; anchor_date: string; second_day: number | null; start_date: string; expected_cents: number; amount_varies: number;
  status: "suggested" | "active" | "dismissed" | "ended"; name: string | null; source: "detected" | "manual"; edited: number;
};

type Row = DetectRow & { detect: number };

/** Bank rows that count and can be seen; a split stays the one charge the bank saw. */
export function countableRows(db: DatabaseSync, userId: number, today: string) {
  return db.prepare(`
    SELECT t.id, t.merchant_id, t.account_id, a.class AS account_class, COALESCE(t.user_date, t.date) AS date, t.amount_cents,
      c.id AS category_id, c.system_key AS category_key, COALESCE(c.type, t.kind) AS type, m.detect_recurring AS detect
    FROM transactions t
    JOIN accounts a ON a.id = t.account_id
    JOIN users u ON u.id = a.user_id
    JOIN merchants m ON m.id = t.merchant_id AND m.user_id = a.user_id
    LEFT JOIN categories c ON c.id = t.category_id AND c.user_id = a.user_id
    WHERE a.user_id = ? AND t.removed_at IS NULL AND t.split_parent_id IS NULL AND t.hidden = 0 AND a.exclude_transactions = 0
      AND COALESCE(t.activity, 'contribution') IN ('contribution', 'withdrawal')
      AND (t.pending = 0 OR u.count_pending = 1) AND COALESCE(t.user_date, t.date) BETWEEN ? AND ?
    ORDER BY date, t.id
  `).all(userId, addDays(today, -lookbackDays), today) as Row[];
}

export const userItems = (db: DatabaseSync, userId: number) =>
  db.prepare("SELECT * FROM recurring_items WHERE user_id = ? ORDER BY id").all(userId).map((row) => ({ ...row })) as Item[];

const sameSide = (item: Item, row: { merchant_id: number; account_id: number; amount_cents: number }) =>
  row.merchant_id === item.merchant_id && row.account_id === item.account_id && (row.amount_cents > 0) === (item.expected_cents > 0);

/** The stored item a candidate is another sighting of. */
function itemFor(candidate: Candidate, items: Item[], linked: Map<number, number>, claimed: Set<number>) {
  const open = items.filter((item) => !claimed.has(item.id) && sameSide(item, candidate.rows[0]));
  const byLink = open.find((item) => candidate.rows.some((row) => linked.get(row.id) === item.id));
  if (byLink) return byLink;
  const close = open.filter((item) => candidate.rows.some((row) => near(row.amount_cents, item.expected_cents)));
  return close.find((item) => item.cadence === candidate.cadence) ?? close[0]
    ?? open.find((item) => item.cadence === candidate.cadence && (item.amount_varies || candidate.amount_varies));
}

function remember(db: DatabaseSync, userId: number, candidates: Candidate[]) {
  const items = userItems(db, userId);
  const linked = new Map(db.prepare(`SELECT o.transaction_id, o.item_id FROM recurring_occurrences o JOIN recurring_items i ON i.id = o.item_id
    WHERE i.user_id = ? AND o.transaction_id IS NOT NULL`).all(userId).map((row) => [Number(row.transaction_id), Number(row.item_id)]));
  const claimed = new Set<number>(), added: number[] = [];
  for (const found of candidates) {
    const item = itemFor(found, items, linked, claimed);
    if (!item) {
      added.push(Number(db.prepare(`INSERT INTO recurring_items (user_id, merchant_id, account_id, category_id, type, cadence, anchor_date, second_day, start_date,
        expected_cents, amount_varies, status, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'suggested', 'detected') RETURNING id`)
        .get(userId, found.merchant_id, found.account_id, found.category_id, found.type, found.cadence, found.anchor_date, found.second_day,
          found.start_date, found.expected_cents, Number(found.amount_varies))?.id));
      continue;
    }
    claimed.add(item.id);
    if (item.status === "suggested" && !item.edited) {
      db.prepare(`UPDATE recurring_items SET category_id = ?, type = ?, cadence = ?, anchor_date = ?, second_day = ?, start_date = ?, expected_cents = ?,
        amount_varies = ? WHERE id = ? AND user_id = ?`).run(found.category_id, found.type, found.cadence, found.anchor_date, found.second_day,
        found.start_date, found.expected_cents, Number(found.amount_varies), item.id, userId);
    } else if (item.status === "active" && !item.edited) {
      // The dates stay as accepted; only the price and category follow.
      db.prepare("UPDATE recurring_items SET category_id = ?, expected_cents = ?, amount_varies = ? WHERE id = ? AND user_id = ?")
        .run(found.category_id, found.expected_cents, Number(found.amount_varies), item.id, userId);
    }
  }
  return added;
}

/** Frees links whose row has since gone, been hidden or stopped counting. */
function release(db: DatabaseSync, userId: number) {
  db.prepare(`UPDATE recurring_occurrences SET state = 'expected', transaction_id = NULL, manual = 0
    WHERE item_id IN (SELECT id FROM recurring_items WHERE user_id = $user) AND state = 'paid' AND (transaction_id IS NULL OR transaction_id NOT IN (
      SELECT t.id FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE a.user_id = $user AND t.removed_at IS NULL AND t.hidden = 0
    ))`).run({ $user: userId });
}

/** One row for each date the item has had, up to a little ahead. */
function schedule(db: DatabaseSync, item: Item, today: string) {
  const start = item.source === "manual" ? item.start_date : addDays(item.start_date, -matchWindow[item.cadence]);
  const earliest = addDays(today, -lookbackDays), from = start > earliest ? start : earliest;
  const dates = dueDates(item, from, addDays(today, 45));
  db.prepare(`DELETE FROM recurring_occurrences WHERE item_id = ? AND state = 'expected' AND manual = 0
    AND (due_date >= ? OR due_date < ?) AND due_date NOT IN (SELECT value FROM json_each(?))`).run(item.id, from, start, JSON.stringify(dates));
  const taken = db.prepare("SELECT due_date FROM recurring_occurrences WHERE item_id = ?").all(item.id).map((row) => String(row.due_date));
  const add = db.prepare("INSERT INTO recurring_occurrences (item_id, due_date, expected_cents) VALUES (?, ?, ?)");
  for (const date of dates) {
    if (!taken.some((other) => Math.abs(daysApart(other, date)) * 2 < cycleDays[item.cadence])) add.run(item.id, date, item.expected_cents);
  }
  // A date already past keeps the price it was expected at.
  db.prepare("UPDATE recurring_occurrences SET expected_cents = ? WHERE item_id = ? AND state <> 'paid' AND due_date > ?")
    .run(item.expected_cents, item.id, today);
}

type Open = { id: number; item_id: number; due_date: string };

/** Fills unpaid dates with rows, one row to one date: the same price first, then a changed price with no rival. */
function match(db: DatabaseSync, userId: number, items: Item[], rows: Row[]) {
  const used = new Set(db.prepare(`SELECT o.transaction_id FROM recurring_occurrences o JOIN recurring_items i ON i.id = o.item_id
    WHERE i.user_id = ? AND o.transaction_id IS NOT NULL`).all(userId).map((row) => Number(row.transaction_id)));
  const byId = new Map(items.map((item) => [item.id, item]));
  const open = (db.prepare(`SELECT o.id, o.item_id, o.due_date FROM recurring_occurrences o JOIN recurring_items i ON i.id = o.item_id
    WHERE i.user_id = ? AND i.status IN ('suggested', 'active') AND o.state = 'expected' AND o.manual = 0`).all(userId) as Open[])
    .filter((entry) => byId.has(entry.item_id));
  const filled = new Set<number>();
  const link = db.prepare("UPDATE recurring_occurrences SET state = 'paid', transaction_id = ? WHERE id = ?");
  const around = (entry: Open) => {
    const item = byId.get(entry.item_id)!;
    return rows.filter((row) => !used.has(row.id) && sameSide(item, row) && Math.abs(daysApart(entry.due_date, row.date)) <= matchWindow[item.cadence]);
  };
  const take = (entry: Open, row: Row) => {
    link.run(row.id, entry.id);
    used.add(row.id);
    filled.add(entry.id);
  };
  const pairs = open.flatMap((entry) => {
    const item = byId.get(entry.item_id)!;
    return around(entry).filter((row) => item.amount_varies || near(row.amount_cents, item.expected_cents)).map((row) => ({
      entry, row, varies: item.amount_varies, days: Math.abs(daysApart(entry.due_date, row.date)), off: Math.abs(row.amount_cents - item.expected_cents),
    }));
  }).sort((a, b) => a.varies - b.varies || a.days - b.days || a.off - b.off || a.entry.id - b.entry.id);
  for (const { entry, row } of pairs) if (!filled.has(entry.id) && !used.has(row.id)) take(entry, row);
  for (const entry of open) {
    if (filled.has(entry.id)) continue;
    const item = byId.get(entry.item_id)!, found = around(entry);
    if (found.length === 1 && Math.abs(found[0].amount_cents - item.expected_cents) * 100 <= Math.abs(item.expected_cents) * 35) take(entry, found[0]);
  }
}

/** Three dates in a row with nothing against them. A connected account is only judged as far as it has been heard from. */
function expire(db: DatabaseSync, userId: number, today: string) {
  for (const item of userItems(db, userId)) {
    if (item.status !== "active" && item.status !== "suggested") continue;
    const heard = db.prepare(`SELECT a.connection_id, (SELECT MAX(COALESCE(t.user_date, t.date)) FROM transactions t WHERE t.account_id = a.id
      AND t.removed_at IS NULL) AS latest FROM accounts a WHERE a.id = ? AND a.user_id = ?`).get(item.account_id, userId);
    const asOf = heard?.connection_id !== null && heard?.latest && String(heard.latest) < today ? String(heard.latest) : today;
    const last = db.prepare("SELECT state FROM recurring_occurrences WHERE item_id = ? AND due_date < ? ORDER BY due_date DESC LIMIT 3")
      .all(item.id, addDays(asOf, -Math.max(graceDays, matchWindow[item.cadence])));
    if (last.length < 3 || !last.every((row) => row.state === "expected")) continue;
    if (item.status === "suggested") db.prepare("DELETE FROM recurring_items WHERE id = ? AND user_id = ?").run(item.id, userId);
    else db.prepare("UPDATE recurring_items SET status = 'ended' WHERE id = ? AND user_id = ?").run(item.id, userId);
  }
}

/** Names the card or loan a payment goes to, when the money can only have gone to one. */
function findPayees(db: DatabaseSync, userId: number) {
  const unnamed = db.prepare(`SELECT i.id, i.account_id FROM recurring_items i JOIN categories c ON c.id = i.category_id AND c.user_id = i.user_id
    WHERE i.user_id = ? AND i.pays_account_id IS NULL AND i.edited = 0 AND i.source = 'detected' AND i.status IN ('suggested', 'active')
      AND i.type IN ('expense', 'transfer') AND c.system_key IN (SELECT value FROM json_each(?))`).all(userId, JSON.stringify([...paymentCategories]));
  const lastPaid = db.prepare(`SELECT t.amount_cents, COALESCE(t.user_date, t.date) AS date FROM recurring_occurrences o
    JOIN transactions t ON t.id = o.transaction_id WHERE o.item_id = ? AND o.state = 'paid' ORDER BY o.due_date DESC LIMIT 3`);
  const arrived = db.prepare(`SELECT a.id FROM accounts a JOIN transactions t ON t.account_id = a.id
    WHERE a.user_id = ? AND a.kind IN ('credit_card', 'loan') AND a.closed_at IS NULL AND a.id <> ?
      AND t.removed_at IS NULL AND t.split_parent_id IS NULL AND t.amount_cents = ? AND COALESCE(t.user_date, t.date) BETWEEN ? AND ?
    GROUP BY a.id`);
  const name = db.prepare("UPDATE recurring_items SET pays_account_id = ? WHERE id = ? AND user_id = ?");
  for (const item of unnamed) {
    const seen = new Map<number, number>();
    for (const paid of lastPaid.all(item.id)) {
      const date = String(paid.date);
      for (const row of arrived.all(userId, item.account_id, -Number(paid.amount_cents), addDays(date, -4), addDays(date, 4))) {
        seen.set(Number(row.id), (seen.get(Number(row.id)) ?? 0) + 1);
      }
    }
    const only = [...seen].filter(([, times]) => times >= 2);
    if (only.length === 1) name.run(only[0][0], item.id, userId);
  }
}

/** Schedules and matches what is already known. Call inside a write transaction. */
export function settle(db: DatabaseSync, userId: number, today: string, rows = countableRows(db, userId, today)) {
  release(db, userId);
  const live = userItems(db, userId).filter((item) => item.status === "suggested" || item.status === "active");
  for (const item of live) schedule(db, item, today);
  match(db, userId, live, rows);
}

/** Looks for new series, then brings every known one up to date. Opens its own transaction. */
export function runRecurring(db: DatabaseSync, userId: number, today: string) {
  writeTransaction(db, () => {
    const rows = countableRows(db, userId, today);
    const added = remember(db, userId, detect(rows.filter((row) => row.detect), today));
    settle(db, userId, today, rows);
    // What a newly found series charged in the past was the price then, not a surprise.
    db.prepare(`UPDATE recurring_occurrences SET expected_cents = (SELECT amount_cents FROM transactions WHERE id = transaction_id)
      WHERE state = 'paid' AND item_id IN (SELECT value FROM json_each(?))`).run(JSON.stringify(added));
    findPayees(db, userId);
    expire(db, userId, today);
  });
}

/** For sync and other writes that must succeed whatever happens here. */
export function refreshRecurring(db: DatabaseSync, userId: number, today: string) {
  try {
    runRecurring(db, userId, today);
  } catch {
    try {
      recordEvent(db, { severity: "warning", type: "recurring.failed", actor: "system", userId, message: "Recurring bills could not be updated" });
    } catch {}
  }
}
