import type { DatabaseSync } from "node:sqlite";
import { isDate } from "../../lib/transaction-filters.ts";
import { allocateGoalFunds } from "../goals/goals.ts";
import { releasePurchase } from "../goals/spending.ts";
import { runRules } from "../rules/apply.ts";
import { tracked } from "./changes.ts";
import { followParent, reconcileSplit } from "./splits.ts";
import {
  byHand, checkCategory, checkMemo, checkTags, markByHand, namedMerchant, ownedRow, partIds, TransactionError, writeTransaction, type Row,
} from "./store.ts";

export function saveReview(db: DatabaseSync, userId: number, transactionId: number, { categoryId, memo }: {
  categoryId?: number | null;
  memo?: string | null;
}) {
  // Omitted fields keep their current value. Explicit null clears the field.
  // Choosing or clearing a category makes it the user's, which sync never changes.
  return writeTransaction(db, () => tracked(db, userId, [transactionId], "user", () => db.prepare(`
    UPDATE transactions
    SET reviewed = 1,
        category_source = CASE WHEN $setCategory AND ($category IS NOT NULL OR category_id IS NOT NULL) THEN 'user' ELSE category_source END,
        category_id = CASE WHEN $setCategory THEN $category ELSE category_id END,
        memo = CASE WHEN $setMemo THEN $memo ELSE memo END,
        user_fields = user_fields | $reviewedBit | CASE WHEN $setMemo THEN $memoBit ELSE 0 END
    WHERE id = $id
      AND account_id IN (SELECT id FROM accounts WHERE user_id = $user)
      AND (NOT $setCategory OR $category IS NULL OR EXISTS (
        SELECT 1 FROM categories WHERE id = $category AND user_id = $user AND (disabled = 0 OR id IS transactions.category_id)
      ))
  `).run({
    $id: transactionId,
    $user: userId,
    $setCategory: Number(categoryId !== undefined),
    $category: categoryId ?? null,
    $setMemo: Number(memo !== undefined),
    $memo: memo ?? null,
    $reviewedBit: byHand.reviewed,
    $memoBit: byHand.memo,
  }).changes > 0));
}

/** Moves a manual account's balance by a signed amount and returns what was added to it, or null if it was left alone. */
function adjustBalance(db: DatabaseSync, userId: number, accountId: number, amountCents: number, today: string) {
  const account = db.prepare("SELECT class, kind, balance_cents, connection_id FROM accounts WHERE id = ? AND user_id = ?").get(accountId, userId);
  if (!account || account.connection_id !== null || account.balance_cents === null) return null;
  // A liability's balance is what is owed, so money in lowers it.
  const delta = account.class === "liability" ? -amountCents : amountCents;
  applyDelta(db, userId, accountId, delta, today);
  return delta;
}

function applyDelta(db: DatabaseSync, userId: number, accountId: number, delta: number, today: string) {
  const account = db.prepare("UPDATE accounts SET balance_cents = balance_cents + ? WHERE id = ? AND user_id = ? RETURNING kind, balance_cents")
    .get(delta, accountId, userId);
  if (!account || account.balance_cents === null) return;
  db.prepare(`INSERT INTO balance_snapshots (account_id, date, balance_cents, source) VALUES (?, ?, ?, 'manual')
    ON CONFLICT(account_id, date) DO UPDATE SET balance_cents = excluded.balance_cents, source = 'manual', import_id = NULL`).run(accountId, today, account.balance_cents);
  if (account.kind === "bank") allocateGoalFunds(db, userId, accountId);
}

const ownedAccount = (db: DatabaseSync, userId: number, id: number) =>
  Boolean(db.prepare("SELECT 1 FROM accounts WHERE id = ? AND user_id = ?").get(id, userId));

function setTags(db: DatabaseSync, id: number, tagIds: number[]) {
  db.prepare("DELETE FROM transaction_tags WHERE transaction_id = ?").run(id);
  const add = db.prepare("INSERT INTO transaction_tags (transaction_id, tag_id) VALUES (?, ?) ON CONFLICT DO NOTHING");
  for (const tag of tagIds) add.run(id, tag);
}

export type NewTransaction = {
  accountId: number; date: string; merchant: string; amountCents: number;
  categoryId: number | null; memo: string | null; tagIds: number[]; adjust: boolean;
};

function checkAmount(amountCents: number) {
  if (!Number.isSafeInteger(amountCents) || amountCents === 0) throw new TransactionError("Enter an amount greater than zero.");
}

export function addTransaction(db: DatabaseSync, userId: number, input: NewTransaction, today: string) {
  return writeTransaction(db, () => {
    if (!ownedAccount(db, userId, input.accountId)) throw new TransactionError("Choose one of your accounts.");
    if (!isDate(input.date)) throw new TransactionError("Enter a date.");
    checkAmount(input.amountCents);
    checkCategory(db, userId, input.categoryId);
    checkMemo(input.memo);
    checkTags(db, userId, input.tagIds);
    const merchant = namedMerchant(db, userId, input.merchant);
    const delta = input.adjust ? adjustBalance(db, userId, input.accountId, input.amountCents, today) : null;
    const id = Number(db.prepare(`
      INSERT INTO transactions (date, merchant, original_description, merchant_id, merchant_locked, account_id, amount_cents, kind,
        category_id, category_source, memo, reviewed, source, balance_delta_cents)
      VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, 1, 'manual', ?) RETURNING id
    `).get(input.date, merchant.name, merchant.name, merchant.id, input.accountId, input.amountCents,
      input.amountCents > 0 ? "income" : "expense", input.categoryId, input.categoryId === null ? null : "user", input.memo, delta)?.id);
    setTags(db, id, input.tagIds);
    markByHand(db, [id], (input.memo ? byHand.memo : 0) | (input.tagIds.length ? byHand.tags : 0));
    runRules(db, userId, id);
    return id;
  });
}

export type Patch = {
  categoryId?: number | null;
  memo?: string | null;
  /** Renames this row's merchant, or with `everywhere` the merchant itself. */
  merchant?: { name: string; everywhere: boolean };
  /** A date of the user's own; null returns to the synced one. */
  date?: string | null;
  reviewed?: boolean;
  hidden?: boolean;
  tagIds?: number[];
  /** Only for rows the user added. */
  amountCents?: number;
  accountId?: number;
};

const addedByHand = (row: Row) => row.source === "manual" && row.split_parent_id === null;

function changeAmount(db: DatabaseSync, userId: number, row: Row, patch: Patch, today: string) {
  if (!addedByHand(row)) throw new TransactionError("Synced amounts and accounts cannot be changed.");
  const amount = patch.amountCents ?? row.amount_cents, accountId = patch.accountId ?? row.account_id;
  checkAmount(amount);
  if (!ownedAccount(db, userId, accountId)) throw new TransactionError("Choose one of your accounts.");
  if (amount === row.amount_cents && accountId === row.account_id) return;
  if (db.prepare("SELECT 1 FROM goal_purchases WHERE transaction_id = ?").get(row.id)) {
    throw new TransactionError("This transaction is covered by a goal, so its amount and account cannot change.");
  }
  let delta = row.balance_delta_cents;
  if (delta !== null) {
    applyDelta(db, userId, row.account_id, -delta, today);
    delta = adjustBalance(db, userId, accountId, amount, today);
  }
  const kind = Math.sign(amount) === Math.sign(row.amount_cents) ? row.kind : amount > 0 ? "income" : "expense";
  db.prepare("UPDATE transactions SET amount_cents = ?, account_id = ?, kind = ?, balance_delta_cents = ? WHERE id = ?")
    .run(amount, accountId, kind, delta, row.id);
  followParent(db, row.id, row.merchant_id);
  reconcileSplit(db, userId, row.id);
}

export function updateTransaction(db: DatabaseSync, userId: number, id: number, patch: Patch, today: string) {
  // Renaming a merchant everywhere has its own transaction, so it cannot run inside this one.
  if (patch.merchant?.everywhere) throw new TransactionError("Rename the merchant on its own.");
  writeTransaction(db, () => {
    const row = ownedRow(db, userId, id);
    tracked(db, userId, [id, ...partIds(db, id)], "user", () => {
      if (patch.amountCents !== undefined || patch.accountId !== undefined) changeAmount(db, userId, row, patch, today);
      if (patch.categoryId !== undefined) {
        checkCategory(db, userId, patch.categoryId, row.category_id);
        db.prepare("UPDATE transactions SET category_id = ?, category_source = 'user', reviewed = 1 WHERE id = ?").run(patch.categoryId, id);
        markByHand(db, [id], byHand.reviewed);
      }
      if (patch.memo !== undefined) {
        checkMemo(patch.memo);
        db.prepare("UPDATE transactions SET memo = ? WHERE id = ?").run(patch.memo, id);
        markByHand(db, [id], byHand.memo);
      }
      if (patch.merchant) {
        const merchant = namedMerchant(db, userId, patch.merchant.name);
        db.prepare("UPDATE transactions SET merchant_id = ?, merchant = ?, merchant_locked = 1 WHERE id = ?").run(merchant.id, merchant.name, id);
        followParent(db, id, row.merchant_id);
      }
      if (patch.date !== undefined) {
        if (row.split_parent_id !== null) throw new TransactionError("A part has the date of the transaction it came from.");
        if (patch.date !== null && !isDate(patch.date)) throw new TransactionError("Enter a date.");
        if (addedByHand(row)) {
          if (patch.date === null) throw new TransactionError("Enter a date.");
          db.prepare("UPDATE transactions SET date = ?, user_date = NULL WHERE id = ?").run(patch.date, id);
        } else {
          db.prepare("UPDATE transactions SET user_date = NULLIF($date, date) WHERE id = $id").run({ date: patch.date, id });
        }
        followParent(db, id, row.merchant_id);
      }
      if (patch.reviewed !== undefined) {
        db.prepare("UPDATE transactions SET reviewed = ? WHERE id = ?").run(Number(patch.reviewed), id);
        markByHand(db, [id], byHand.reviewed);
      }
      if (patch.hidden !== undefined) {
        db.prepare("UPDATE transactions SET hidden = ? WHERE id = ?").run(Number(patch.hidden), id);
        markByHand(db, [id], byHand.hidden);
      }
      if (patch.tagIds) {
        checkTags(db, userId, patch.tagIds);
        setTags(db, id, patch.tagIds);
        markByHand(db, [id], byHand.tags);
      }
    });
    // A new amount or account is a new thing for the rules to look at.
    if (patch.amountCents !== undefined || patch.accountId !== undefined) runRules(db, userId, id);
  });
}

/** Every id must be a row in the user's ledger, or nothing happens. */
function selected(db: DatabaseSync, userId: number, ids: number[]) {
  const unique = [...new Set(ids)];
  if (!unique.length) throw new TransactionError("Select at least one transaction.");
  const found = db.prepare("SELECT COUNT(*) AS n FROM ledger WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))")
    .get(userId, JSON.stringify(unique));
  if (Number(found?.n) !== unique.length) throw new TransactionError("The selection changed. Select the transactions again.");
  return unique;
}

export type BulkPatch = {
  categoryId?: number | null; merchant?: string; memo?: string | null; reviewed?: boolean; hidden?: boolean;
  addTagIds?: number[]; removeTagIds?: number[];
};

export function bulkEdit(db: DatabaseSync, userId: number, ids: number[], patch: BulkPatch) {
  return writeTransaction(db, () => {
    const rows = selected(db, userId, ids);
    const list = JSON.stringify(rows);
    const set = (assignments: string, ...values: (string | number | null)[]) =>
      db.prepare(`UPDATE transactions SET ${assignments} WHERE id IN (SELECT value FROM json_each(?))`).run(...values, list);
    tracked(db, userId, rows, "user", () => {
      if (patch.categoryId !== undefined) {
        checkCategory(db, userId, patch.categoryId);
        set("category_id = ?, category_source = 'user', reviewed = 1", patch.categoryId);
        markByHand(db, rows, byHand.reviewed);
      }
      if (patch.merchant !== undefined) {
        const merchant = namedMerchant(db, userId, patch.merchant);
        set("merchant_id = ?, merchant = ?, merchant_locked = 1", merchant.id, merchant.name);
      }
      if (patch.memo !== undefined) {
        checkMemo(patch.memo);
        set("memo = ?", patch.memo);
        markByHand(db, rows, byHand.memo);
      }
      if (patch.reviewed !== undefined) {
        set("reviewed = ?", Number(patch.reviewed));
        markByHand(db, rows, byHand.reviewed);
      }
      if (patch.hidden !== undefined) {
        set("hidden = ?", Number(patch.hidden));
        markByHand(db, rows, byHand.hidden);
      }
      if (patch.addTagIds?.length || patch.removeTagIds?.length) markByHand(db, rows, byHand.tags);
      if (patch.addTagIds?.length) {
        checkTags(db, userId, patch.addTagIds);
        db.prepare(`INSERT INTO transaction_tags (transaction_id, tag_id)
          SELECT r.value, t.value FROM json_each(?) r, json_each(?) t WHERE true ON CONFLICT DO NOTHING`).run(list, JSON.stringify(patch.addTagIds));
      }
      if (patch.removeTagIds?.length) {
        checkTags(db, userId, patch.removeTagIds);
        db.prepare("DELETE FROM transaction_tags WHERE transaction_id IN (SELECT value FROM json_each(?)) AND tag_id IN (SELECT value FROM json_each(?))")
          .run(list, JSON.stringify(patch.removeTagIds));
      }
    });
    return rows.length;
  });
}

/** Deletes rows the user added, undoing any balance they moved and any goal money they used. */
export function deleteTransactions(db: DatabaseSync, userId: number, ids: number[], today: string) {
  return writeTransaction(db, () => {
    // A split parent is not in the ledger but can be deleted from its own panel.
    const unique = [...new Set(ids)];
    const rows = unique.map((id) => ownedRow(db, userId, id));
    if (!rows.length) throw new TransactionError("Select at least one transaction.");
    const synced = rows.filter((row) => !addedByHand(row)).length;
    if (synced) {
      throw new TransactionError(rows.length === 1 ? "Only transactions you added can be deleted."
        : `Only transactions you added can be deleted. ${synced} of these ${synced === 1 ? "was" : "were"} not.`);
    }
    for (const row of rows) {
      for (const id of [row.id, ...partIds(db, row.id)]) releasePurchase(db, userId, id);
      if (row.balance_delta_cents !== null) applyDelta(db, userId, row.account_id, -row.balance_delta_cents, today);
      db.prepare("DELETE FROM transactions WHERE id = ?").run(row.id);
    }
    return rows.length;
  });
}
