"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { today } from "../../lib/dates";
import { parseAmount } from "../../lib/finance";
import { readId } from "../../lib/forms";
import { parseFilter, transactionsHref } from "../../lib/transaction-filters";
import { database } from "../../server/db/connection";
import { GoalFundingError } from "../../server/goals/goals";
import { spendFromGoal } from "../../server/goals/spending";
import { editMerchant, findMerchant, MerchantError } from "../../server/merchants/merchants";
import { refreshRecurring } from "../../server/recurring/run";
import { currentUser } from "../../server/session";
import {
  addTransaction, bulkEdit, deleteTransactions, saveReview, updateTransaction, type BulkPatch, type Patch,
} from "../../server/transactions/mutations";
import { matchingIds, transactionDetail } from "../../server/transactions/queries";
import { saveSplit, unsplit, type SplitInput } from "../../server/transactions/splits";
import { TransactionError } from "../../server/transactions/store";

const unavailable = "This transaction or category is no longer available.";

function refresh() {
  for (const path of ["/transactions", "/budget", "/", "/goals", "/accounts", "/settings/merchants", "/settings/tags", "/settings/rules"]) revalidatePath(path);
}

/** Runs a change and returns its message when it is refused. */
function attempt(work: () => void) {
  try {
    work();
  } catch (error) {
    if (error instanceof TransactionError || error instanceof MerchantError || error instanceof GoalFundingError) return error.message;
    throw error;
  }
  refresh();
  return null;
}

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
};

// An empty choice clears the category; anything else must be an id.
const category = (value: unknown) => value === "" || value === null ? null : readId(String(value)) || -1;
const tagIds = (values: unknown[]) => values.map((value) => readId(String(value)));

export async function saveTransactionReview(form: FormData) {
  const user = await currentUser();
  const transactionId = readId(form.get("transaction"));
  const selection = form.get("category");
  const categoryId = selection === null ? undefined : selection === "" ? null : readId(selection);
  const memo = form.get("memo");
  if (memo !== null && (typeof memo !== "string" || memo.length > 500)) {
    return "Enter a memo of up to 500 characters.";
  }
  const note = memo === null ? undefined : memo.trim() || null;
  if (!transactionId || categoryId === 0 || !saveReview(database(), user.id, transactionId, { memo: note, categoryId })) {
    return unavailable;
  }
  refresh();
  return null;
}

export async function saveGoalSpending(form: FormData) {
  const user = await currentUser();
  const transactionId = readId(form.get("transaction"));
  const goalId = readId(form.get("goal"));
  if (!goalId || !transactionId) return "Choose a goal.";
  return attempt(() => spendFromGoal(database(), user.id, goalId, transactionId));
}

/** One field of one transaction. */
export async function saveTransactionField(form: FormData) {
  const user = await currentUser();
  const db = database();
  const id = readId(form.get("transaction"));
  const field = text(form, "field"), value = text(form, "value");
  return attempt(() => {
    const patch: Patch = {};
    if (field === "memo") patch.memo = value.trim() || null;
    else if (field === "date") patch.date = value || null;
    else if (field === "reviewed") patch.reviewed = value === "1";
    else if (field === "hidden") patch.hidden = value === "1";
    else if (field === "tags") patch.tagIds = tagIds(form.getAll("value"));
    else if (field === "account") patch.accountId = readId(value);
    else if (field === "amount") {
      const cents = parseAmount(value);
      if (!cents) throw new TransactionError("Enter an amount greater than zero.");
      patch.amountCents = text(form, "direction") === "in" ? cents : -cents;
    } else if (field === "merchant") {
      if (text(form, "everywhere") === "1") {
        const current = transactionDetail(db, user.id, id);
        const merchant = current?.merchant_id ? findMerchant(db, user.id, current.merchant_id) : undefined;
        if (!merchant) throw new TransactionError("This merchant is no longer available.");
        editMerchant(db, user.id, merchant.id, { name: value.trim(), categoryId: merchant.default_category_id, applyToExisting: false });
        return;
      }
      patch.merchant = { name: value, everywhere: false };
    } else throw new TransactionError("That field cannot be changed.");
    updateTransaction(db, user.id, id, patch, today());
  });
}

export async function addManualTransaction(_previous: string | null, form: FormData) {
  const user = await currentUser();
  const cents = parseAmount(text(form, "amount"));
  const error = attempt(() => {
    if (!cents) throw new TransactionError("Enter an amount greater than zero.");
    addTransaction(database(), user.id, {
      accountId: readId(form.get("account")), date: text(form, "date"), merchant: text(form, "merchant"),
      amountCents: text(form, "direction") === "in" ? cents : -cents,
      categoryId: category(text(form, "category")), memo: text(form, "memo").trim() || null,
      tagIds: tagIds(form.getAll("tag")), adjust: form.get("adjust") !== null,
    }, today());
  });
  if (error) return error;
  // A payment entered by hand can settle a bill, with no sync to notice it.
  refreshRecurring(database(), user.id, today());
  redirect(transactionsHref(parseFilter(text(form, "view")), { notice: "Transaction added" }));
}

export async function removeTransaction(form: FormData) {
  const user = await currentUser();
  const error = attempt(() => deleteTransactions(database(), user.id, [readId(form.get("transaction"))], today()));
  if (error) return error;
  redirect(transactionsHref(parseFilter(text(form, "view")), { notice: "Transaction deleted" }));
}

function json(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

const record = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

export async function saveTransactionSplit(form: FormData) {
  const user = await currentUser();
  const parent = readId(form.get("transaction"));
  if (form.get("unsplit") !== null) return attempt(() => unsplit(database(), user.id, parent));
  const input = json(text(form, "parts"));
  return attempt(() => {
    if (!Array.isArray(input) || input.length > 20) throw new TransactionError("Use 2 to 20 parts.");
    const sign = text(form, "direction") === "in" ? 1 : -1;
    const parts: SplitInput[] = input.map((item) => {
      const part = record(item);
      return {
        id: readId(String(part.id ?? "")) || undefined,
        amountCents: sign * (parseAmount(part.amount) ?? 0),
        categoryId: category(part.category ?? ""),
        memo: typeof part.memo === "string" && part.memo.trim() ? part.memo.trim() : null,
      };
    });
    saveSplit(database(), user.id, parent, parts);
  });
}

function bulkPatch(input: Record<string, unknown>): BulkPatch {
  const patch: BulkPatch = {};
  if (typeof input.category === "string") patch.categoryId = category(input.category);
  if (typeof input.merchant === "string") patch.merchant = input.merchant;
  if (typeof input.memo === "string") patch.memo = input.memo.trim() || null;
  if (typeof input.reviewed === "boolean") patch.reviewed = input.reviewed;
  if (typeof input.hidden === "boolean") patch.hidden = input.hidden;
  if (Array.isArray(input.addTags)) patch.addTagIds = tagIds(input.addTags);
  if (Array.isArray(input.removeTags)) patch.removeTagIds = tagIds(input.removeTags);
  return patch;
}

/** Edits or deletes the ticked rows, or every match of the filter, resolved here. */
export async function saveBulkChange(form: FormData) {
  const user = await currentUser();
  const db = database();
  const given = json(text(form, "ids"));
  return attempt(() => {
    const ids = form.get("all") !== null
      ? matchingIds(db, user.id, parseFilter(text(form, "view")), today())
      : Array.isArray(given) ? tagIds(given) : [];
    if (ids.length !== readId(form.get("count"))) throw new TransactionError("The list changed. Check the selection and try again.");
    if (form.get("delete") !== null) deleteTransactions(db, user.id, ids, today());
    else bulkEdit(db, user.id, ids, bulkPatch(record(json(text(form, "patch")))));
  });
}
