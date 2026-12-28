"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { today } from "../../lib/dates";
import { parseAmount } from "../../lib/finance";
import { readId } from "../../lib/forms";
import { database } from "../../server/db/connection";
import {
  accept, dismiss, end, link, RecurringError, restore, saveItem, setSkipped, suggestionCount, unlink,
} from "../../server/recurring/items";
import { runRecurring } from "../../server/recurring/run";
import { currentUser } from "../../server/session";
import { TransactionError } from "../../server/transactions/store";

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};

/** The view to return to, kept inside this page. */
function back(form: FormData, extra: Record<string, string> = {}) {
  const query = new URLSearchParams(text(form, "back"));
  for (const [name, value] of Object.entries(extra)) {
    if (value) query.set(name, value);
    else query.delete(name);
  }
  return query.size ? `/recurring?${query}` : "/recurring";
}

/** Runs a change, then either returns why it was refused or goes to the next view. */
async function attempt(work: (userId: number) => string): Promise<string> {
  const user = await currentUser();
  let next: string;
  try {
    next = work(user.id);
  } catch (error) {
    if (error instanceof RecurringError || error instanceof TransactionError) return error.message;
    throw error;
  }
  revalidatePath("/", "layout");
  redirect(next);
}

const reviewed = (form: FormData, userId: number, notice: string) =>
  back(form, { notice, item: "", review: suggestionCount(database(), userId) ? "1" : "" });

export async function acceptSuggestion(form: FormData) {
  await attempt((userId) => {
    accept(database(), userId, readId(form.get("item")), today());
    return reviewed(form, userId, "Added to recurring");
  });
}

export async function dismissItem(form: FormData) {
  await attempt((userId) => {
    dismiss(database(), userId, readId(form.get("item")), { merchant: text(form, "scope") === "merchant" });
    return reviewed(form, userId, "Marked as not recurring");
  });
}

export async function endItem(form: FormData) {
  await attempt((userId) => {
    end(database(), userId, readId(form.get("item")));
    return back(form, { notice: "Ended" });
  });
}

export async function restoreItem(form: FormData) {
  await attempt((userId) => {
    restore(database(), userId, readId(form.get("item")), today());
    return back(form, { notice: "Restored" });
  });
}

export async function saveRecurring(form: FormData) {
  return attempt((userId) => {
    const cents = parseAmount(text(form, "amount"));
    const second = text(form, "secondDay");
    const id = saveItem(database(), userId, text(form, "item") ? readId(form.get("item")) || -1 : null, {
      merchant: text(form, "merchant"), name: text(form, "name") || null, accountId: readId(form.get("account")),
      paysId: text(form, "pays") ? readId(form.get("pays")) || -1 : null,
      categoryId: text(form, "category") ? readId(form.get("category")) || -1 : null, type: text(form, "type"), cadence: text(form, "cadence"),
      nextDate: text(form, "next"), secondDay: second ? Number(second) : null, amountCents: cents ?? 0, varies: form.get("varies") !== null,
    }, today());
    return back(form, { notice: "Saved", item: String(id), add: "", edit: "" });
  });
}

export async function skipDate(form: FormData) {
  await attempt((userId) => {
    const skipped = text(form, "skipped") === "1";
    setSkipped(database(), userId, readId(form.get("item")), text(form, "due"), skipped);
    return back(form, { notice: skipped ? "Date skipped" : "Date restored" });
  });
}

export async function linkPayment(form: FormData) {
  return attempt((userId) => {
    link(database(), userId, readId(form.get("item")), text(form, "due"), readId(form.get("transaction")));
    return back(form, { notice: "Transaction linked", link: "" });
  });
}

export async function unlinkPayment(form: FormData) {
  await attempt((userId) => {
    unlink(database(), userId, readId(form.get("item")), text(form, "due"));
    return back(form, { notice: "Transaction unlinked" });
  });
}

export async function lookAgain(form: FormData) {
  await attempt((userId) => {
    runRecurring(database(), userId, today());
    const count = suggestionCount(database(), userId);
    return back(form, { notice: count ? `${count} to review` : "Nothing new found" });
  });
}
