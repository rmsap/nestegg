import type { DatabaseSync } from "node:sqlite";
import { today } from "../../lib/dates.ts";

export type EntrySource = "automatic" | "manual" | "purchase" | "release" | "adjustment";

/**
 * The only way saved_cents changes, so that it always equals the sum of the goal's entries.
 * Automatic funding adds up to one entry a day. Call inside a transaction.
 */
export function moveSaved(db: DatabaseSync, goalId: number, cents: number, source: EntrySource,
  { date = today(), transactionId = null }: { date?: string; transactionId?: number | null } = {}) {
  if (!cents) return;
  db.prepare("UPDATE goals SET saved_cents = saved_cents + ? WHERE id = ?").run(cents, goalId);
  if (source === "automatic") {
    const same = db.prepare("SELECT id, amount_cents FROM goal_entries WHERE goal_id = ? AND date = ? AND source = 'automatic'").get(goalId, date);
    if (same) {
      const total = Number(same.amount_cents) + cents;
      if (total) db.prepare("UPDATE goal_entries SET amount_cents = ? WHERE id = ?").run(total, same.id);
      else db.prepare("DELETE FROM goal_entries WHERE id = ?").run(same.id);
      return;
    }
  }
  db.prepare("INSERT INTO goal_entries (goal_id, date, amount_cents, source, transaction_id) VALUES (?, ?, ?, ?, ?)")
    .run(goalId, date, cents, source, transactionId);
}
