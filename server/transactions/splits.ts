import type { DatabaseSync } from "node:sqlite";
import { maxParts, minParts } from "../../lib/splits.ts";
import { releasePurchase } from "../goals/spending.ts";
import { tracked } from "./changes.ts";
import { byHand, checkCategory, checkMemo, markByHand, ownedRow, partIds, TransactionError, writeTransaction } from "./store.ts";

export type SplitInput = { id?: number; amountCents: number; categoryId: number | null; memo: string | null };

/** Parts take their parent's date and state. A part keeps a merchant of its own. Call inside a transaction. */
export function followParent(db: DatabaseSync, parentId: number, previousMerchantId: number | null = null) {
  db.prepare(`
    UPDATE transactions SET date = p.date, user_date = p.user_date, pending = p.pending, kind = p.kind, account_id = p.account_id,
      merchant = CASE WHEN transactions.merchant_id IS $previous THEN p.merchant ELSE transactions.merchant END,
      merchant_id = CASE WHEN transactions.merchant_id IS $previous THEN p.merchant_id ELSE transactions.merchant_id END
    FROM (SELECT * FROM transactions WHERE id = $parent) AS p
    WHERE transactions.split_parent_id = $parent
  `).run({ parent: parentId, previous: previousMerchantId });
}

function removeParts(db: DatabaseSync, userId: number, ids: number[]) {
  const remove = db.prepare("DELETE FROM transactions WHERE id = ?");
  for (const id of ids) {
    releasePurchase(db, userId, id);
    remove.run(id);
  }
}

/** One new part carrying its parent's details and tags. Call inside a transaction. */
export function makePart(db: DatabaseSync, parentId: number, part: Omit<SplitInput, "id">,
  { source, reviewed }: { source: "user" | "rule"; reviewed: boolean }) {
  const made = Number(db.prepare(`
    INSERT INTO transactions (date, user_date, merchant, original_description, merchant_id, merchant_locked, account_id, amount_cents, kind,
      category_id, category_source, memo, pending, reviewed, hidden, split_parent_id, source, first_seen_sync_run_id)
    SELECT date, user_date, merchant, original_description, merchant_id, merchant_locked, account_id, $amount, kind,
      $category, CASE WHEN $category IS NULL THEN NULL ELSE $source END, $memo, pending, $reviewed, hidden, id, 'manual', first_seen_sync_run_id
    FROM transactions WHERE id = $parent RETURNING id
  `).get({ amount: part.amountCents, category: part.categoryId, source, memo: part.memo, reviewed: Number(reviewed), parent: parentId })?.id);
  db.prepare("INSERT INTO transaction_tags (transaction_id, tag_id) SELECT ?, tag_id FROM transaction_tags WHERE transaction_id = ?")
    .run(made, parentId);
  return made;
}

export function saveSplit(db: DatabaseSync, userId: number, parentId: number, parts: SplitInput[]) {
  writeTransaction(db, () => {
    const parent = ownedRow(db, userId, parentId);
    if (parent.split_parent_id !== null) throw new TransactionError("A part cannot be split again.");
    if (db.prepare("SELECT 1 FROM goal_purchases WHERE transaction_id = ?").get(parentId)) {
      throw new TransactionError("This transaction is covered by a goal, so it cannot be split.");
    }
    if (parts.length < minParts || parts.length > maxParts) throw new TransactionError(`Use ${minParts} to ${maxParts} parts.`);
    const sign = Math.sign(parent.amount_cents);
    if (!parts.every((part) => Number.isSafeInteger(part.amountCents) && sign !== 0 && Math.sign(part.amountCents) === sign)) {
      throw new TransactionError("Enter an amount for every part.");
    }
    if (parts.reduce((total, part) => total + part.amountCents, 0) !== parent.amount_cents) {
      throw new TransactionError("The parts must add up to the full amount.");
    }
    const existing = partIds(db, parentId);
    const kept = parts.flatMap((part) => part.id ? [part.id] : []);
    if (new Set(kept).size !== kept.length || !kept.every((id) => existing.includes(id))) throw new TransactionError("This split changed. Open it again.");

    removeParts(db, userId, existing.filter((id) => !kept.includes(id)));
    for (const part of parts) {
      const current = part.id ? ownedRow(db, userId, part.id) : undefined;
      checkCategory(db, userId, part.categoryId, current?.category_id ?? parent.category_id);
      checkMemo(part.memo);
      if (current) {
        if (db.prepare("SELECT 1 FROM goal_purchases WHERE transaction_id = ?").get(current.id) && current.amount_cents !== part.amountCents) {
          releasePurchase(db, userId, current.id);
        }
        tracked(db, userId, [current.id], "user", () => db.prepare(`UPDATE transactions SET amount_cents = $amount, memo = $memo,
          category_source = CASE WHEN category_id IS $category THEN category_source ELSE 'user' END, category_id = $category WHERE id = $id`)
          .run({ amount: part.amountCents, category: part.categoryId, memo: part.memo, id: current.id }));
      } else {
        makePart(db, parentId, part, { source: "user", reviewed: true });
      }
    }
    db.prepare("UPDATE transactions SET reviewed = 1 WHERE id = ?").run(parentId);
    markByHand(db, [parentId], byHand.split | byHand.reviewed);
  });
}

export function unsplit(db: DatabaseSync, userId: number, parentId: number) {
  writeTransaction(db, () => {
    ownedRow(db, userId, parentId);
    removeParts(db, userId, partIds(db, parentId));
    markByHand(db, [parentId], byHand.split);
  });
}

/**
 * Restores the sum after a parent's amount changed: the last part takes the difference and is flagged.
 * When that cannot keep every part on the parent's side of zero, the split is undone. Call inside a transaction.
 */
export function reconcileSplit(db: DatabaseSync, userId: number, parentId: number) {
  const parts = db.prepare("SELECT id, amount_cents FROM transactions WHERE split_parent_id = ? ORDER BY id")
    .all(parentId) as { id: number; amount_cents: number }[];
  const last = parts.at(-1);
  if (!last) return;
  const total = Number(db.prepare("SELECT amount_cents FROM transactions WHERE id = ?").get(parentId)?.amount_cents);
  const difference = total - parts.reduce((sum, part) => sum + part.amount_cents, 0);
  if (difference === 0) return;
  const amount = last.amount_cents + difference;
  const sign = Math.sign(total);
  if (sign !== 0 && Math.sign(amount) === sign && parts.slice(0, -1).every((part) => Math.sign(part.amount_cents) === sign)) {
    releasePurchase(db, userId, last.id);
    db.prepare("UPDATE transactions SET amount_cents = ?, reviewed = 0 WHERE id = ?").run(amount, last.id);
  } else {
    removeParts(db, userId, parts.map((part) => part.id));
    db.prepare("UPDATE transactions SET reviewed = 0 WHERE id = ?").run(parentId);
  }
}
