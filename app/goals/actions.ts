"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { today } from "../../lib/dates";
import { parseAmount, parseLimit } from "../../lib/finance";
import { readId } from "../../lib/forms";
import { database } from "../../server/db/connection";
import { changeGoalState, editGoal, GoalFundingError, insertGoal, releaseGoalFunds, setGoalCashBuffer, type Funding } from "../../server/goals/goals";
import { saveDebtTerms, setDebtExtra } from "../../server/goals/paydown";
import {
  addEntry, archiveRecurring, assignPeriod, createRecurring, deleteRecurring, excludeTransaction, includeTransaction, removeEntry,
  renameRecurring, restoreTransaction, setAmount, setPaused,
} from "../../server/goals/recurring";
import { archiveGoal, contribute, deleteGoal, moveGoal, withdraw } from "../../server/goals/savings";
import { currentUser } from "../../server/session";

type Work = (db: ReturnType<typeof database>, userId: number) => void;

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};

/** Where a form returns to. Only pages of this section. */
function homeOf(form: FormData) {
  const back = text(form, "back");
  return /^\/goals(\/(recurring\/)?\d+|\?tab=(recurring|paydown)[a-z0-9&=]*)?$/.test(back) ? back : "/goals";
}

const withNotice = (path: string, message: string) => `${path}${path.includes("?") ? "&" : "?"}notice=${encodeURIComponent(message)}`;

async function save(failed: string, work: Work, done: string) {
  const user = await currentUser();
  try {
    work(database(), user.id);
  } catch (error) {
    if (!(error instanceof GoalFundingError)) throw error;
    redirect(withNotice(failed, error.message));
  }
  revalidatePath("/goals", "layout");
  for (const path of ["/transactions", "/budget", "/accounts"]) revalidatePath(path);
  redirect(done);
}

/** An optional amount: blank is none, anything unreadable is refused. */
function optional(form: FormData, name: string) {
  if (!text(form, name)) return null;
  return parseLimit(text(form, name)) || Number.NaN;
}

const funding = (form: FormData) => (text(form, "funding") || undefined) as Funding | undefined;

export async function createGoal(form: FormData) {
  const name = text(form, "name");
  const target = optional(form, "target");
  const accountId = readId(form.get("account"));
  const mode = form.get("mode");
  const kind = funding(form) ?? "automatic";

  await save("/goals?add=1", (db, userId) => {
    if (!name || name.length > 60 || (target === null && kind === "automatic") || Number.isNaN(target)) {
      throw new GoalFundingError("Enter a goal name and a target greater than zero.");
    }
    if (mode !== "one-time" && mode !== "refillable") throw new GoalFundingError("Choose a goal type.");
    insertGoal(db, userId, {
      name, target_cents: target, account_id: accountId, funding_mode: mode, funding: kind,
      target_date: text(form, "targetDate") || null, monthly_cents: optional(form, "monthly"), icon: text(form, "icon") || undefined,
    });
  }, "/goals");
}

export async function saveGoalSettings(form: FormData) {
  const id = readId(form.get("goal"));
  const account = form.get("account");
  const accountId = readId(account);
  const mode = form.get("mode");
  const home = homeOf(form);
  await save(home === "/goals" ? `/goals?goal=${id}&edit=settings` : `${home}?edit=settings`, (db, userId) => {
    if (mode !== "one-time" && mode !== "refillable") throw new GoalFundingError("Choose a goal type.");
    if (account && !accountId) throw new GoalFundingError("Choose an open bank account.");
    editGoal(db, userId, id, mode, accountId || undefined, {
      ...(form.has("name") && { name: text(form, "name") }),
      ...(form.has("target") && { target_cents: optional(form, "target") }),
      ...(form.has("targetDate") && { target_date: text(form, "targetDate") || null }),
      ...(form.has("monthly") && { monthly_cents: optional(form, "monthly") }),
      funding: funding(form),
      icon: text(form, "icon") || undefined,
    });
  }, home);
}

export async function releaseFunds(form: FormData) {
  const id = readId(form.get("goal"));
  const amount = parseLimit(form.get("amount"));
  const home = homeOf(form);
  await save(home === "/goals" ? `/goals?goal=${id}&edit=release` : `${home}?edit=release`, (db, userId) => {
    if (!amount) throw new GoalFundingError("Enter an amount greater than zero.");
    releaseGoalFunds(db, userId, id, amount);
  }, home);
}

export async function saveCashBuffer(form: FormData) {
  const id = readId(form.get("account"));
  const amount = parseLimit(form.get("amount"));
  await save(`/goals?buffer=${id}`, (db, userId) => {
    if (amount === null) throw new GoalFundingError("Enter a valid cash buffer.");
    setGoalCashBuffer(db, userId, id, amount);
  }, "/goals");
}

export async function updateGoalState(form: FormData) {
  const id = readId(form.get("goal"));
  const state = form.get("state");
  const home = homeOf(form);
  await save(home, (db, userId) => {
    if (state !== "spending" && state !== "closed") throw new GoalFundingError("Choose a valid goal status.");
    changeGoalState(db, userId, id, state);
  }, home);
}

export async function changeSaved(form: FormData) {
  const id = readId(form.get("goal"));
  const out = form.get("direction") === "withdraw";
  const cents = readId(form.get("quick")) || parseAmount(form.get("amount"));
  await save(`/goals/${id}?edit=${out ? "withdraw" : "contribute"}`, (db, userId) => {
    (out ? withdraw : contribute)(db, userId, id, cents ?? 0, text(form, "date"), today());
  }, `/goals/${id}`);
}

export async function manageGoal(form: FormData) {
  const id = readId(form.get("goal"));
  const intent = form.get("intent");
  await save(`/goals/${id}`, (db, userId) => {
    if (intent === "up" || intent === "down") moveGoal(db, userId, id, intent);
    else if (intent === "archive" || intent === "restore") archiveGoal(db, userId, id, intent === "archive", today());
    else if (intent === "delete") deleteGoal(db, userId, id);
  }, intent === "delete" ? "/goals" : `/goals/${id}`);
}

export async function createRecurringGoal(form: FormData) {
  const source = text(form, "source");
  let id = 0;
  const user = await currentUser();
  try {
    id = createRecurring(database(), user.id, {
      name: text(form, "name"), icon: text(form, "icon") || undefined, schedule: text(form, "schedule"), amountCents: parseAmount(form.get("amount")),
      start: text(form, "start"), end: text(form, "end") || null, source, sourceId: readId(form.get(source)),
    });
  } catch (error) {
    if (!(error instanceof GoalFundingError)) throw error;
    redirect(withNotice("/goals?tab=recurring&add=1", error.message));
  }
  revalidatePath("/goals", "layout");
  revalidatePath("/budget");
  redirect(`/goals/recurring/${id}`);
}

export async function manageRecurring(form: FormData) {
  const id = readId(form.get("goal"));
  const intent = text(form, "intent");
  const page = `/goals/recurring/${id}`;
  const edit = { settings: "settings", amount: "amount", entry: "entry", delete: "delete" }[intent];
  await save(edit ? `${page}?edit=${edit}` : page, (db, userId) => {
    const transaction = readId(form.get("transaction"));
    const entry = readId(form.get("entry"));
    const now = today();
    if (intent === "settings") renameRecurring(db, userId, id, { name: text(form, "name"), icon: text(form, "icon"), end: text(form, "end") || null });
    else if (intent === "amount") setAmount(db, userId, id, parseAmount(form.get("amount")), text(form, "from"), now);
    else if (intent === "pause" || intent === "resume") setPaused(db, userId, id, intent === "pause", now);
    else if (intent === "archive" || intent === "restore") archiveRecurring(db, userId, id, intent === "archive", now);
    else if (intent === "delete") deleteRecurring(db, userId, id);
    else if (intent === "entry") addEntry(db, userId, id, { date: text(form, "date"), cents: parseAmount(form.get("amount")), withdrawal: form.get("withdrawal") === "on" }, now);
    else if (intent === "remove") removeEntry(db, userId, id, entry);
    else if (intent === "include") includeTransaction(db, userId, id, transaction, now);
    else if (intent === "exclude") excludeTransaction(db, userId, id, transaction);
    else if (intent === "count-again") restoreTransaction(db, userId, id, transaction);
    else if (intent === "assign") assignPeriod(db, userId, id, { transactionId: transaction || undefined, entryId: entry || undefined }, text(form, "period"));
  }, intent === "delete" ? "/goals?tab=recurring" : page);
}

function rate(value: string) {
  const match = /^(\d{1,4})(?:\.(\d{0,2}))?$/.exec(value);
  return match ? Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0")) : Number.NaN;
}

export async function saveTerms(form: FormData) {
  const id = readId(form.get("account"));
  const home = homeOf(form);
  await save(home, (db, userId) => saveDebtTerms(db, userId, id, rate(text(form, "rate")), parseAmount(form.get("payment")) ?? 0), home);
}

export async function saveExtra(form: FormData) {
  const home = homeOf(form);
  await save(home, (db, userId) => setDebtExtra(db, userId, parseAmount(form.get("extra") || "0") ?? -1),
    withNotice(home, "Saved to the budget"));
}
