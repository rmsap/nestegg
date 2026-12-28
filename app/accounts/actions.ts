"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { today } from "../../lib/dates";
import { parseAmount } from "../../lib/finance";
import { readId } from "../../lib/forms";
import {
  AccountError, createAccount, deleteAccount, deleteValue, moveAccount, secureLoan, setClosed, setValue, updateAccount,
} from "../../server/accounts/mutations";
import { connectionList } from "../../server/connections/queries";
import { database } from "../../server/db/connection";
import { adapters } from "../../server/imports/providers";
import { syncConnection } from "../../server/imports/sync";
import { secretKey } from "../../server/secret-key";
import { currentUser } from "../../server/session";

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};

/** A balance may be below zero. Anything unreadable is null. */
function amount(value: string) {
  const negative = value.startsWith("-");
  const cents = parseAmount(negative ? value.slice(1) : value);
  return cents === null ? null : negative ? -cents || 0 : cents;
}

/** Blank is no value; anything else that cannot be read is refused. */
function optional(form: FormData, name: string, what: string, read: (value: string) => number | null = amount) {
  const value = text(form, name);
  if (!value) return null;
  const result = read(value);
  if (result === null) throw new AccountError(`Enter a valid ${what}.`);
  return result;
}

function refresh() {
  for (const path of ["/accounts", "/", "/transactions", "/budget", "/goals", "/connections"]) revalidatePath(path);
  revalidatePath("/accounts/[id]", "page");
}

/** Runs a change, then either returns why it was refused or goes to `next`. */
function attempt(work: () => string): string {
  let next: string;
  try {
    next = work();
  } catch (error) {
    if (error instanceof AccountError) return error.message;
    throw error;
  }
  refresh();
  redirect(next);
}

const page = (id: number, notice: string) => `/accounts/${id}?${new URLSearchParams({ notice })}`;
const list = (notice: string) => "/accounts?" + new URLSearchParams({ notice });

export async function addAccount(form: FormData) {
  const user = await currentUser();
  return attempt(() => {
    const date = text(form, "earlierDate"), value = text(form, "earlierValue");
    if (Boolean(date) !== Boolean(value)) throw new AccountError("Enter both the earlier date and its value.");
    const id = createAccount(database(), user.id, {
      name: text(form, "name"), kind: text(form, "kind"), subtype: text(form, "subtype"), valueCents: amount(text(form, "value")),
      earlier: date ? { date, valueCents: amount(value) } : null, securedById: readId(form.get("securedBy")) || null,
    }, today());
    return page(id, "Account added");
  });
}

export async function saveAccount(form: FormData) {
  const user = await currentUser();
  const id = readId(form.get("account"));
  return attempt(() => {
    updateAccount(database(), user.id, id, {
      name: text(form, "name"),
      subtype: text(form, "subtype") || null,
      institution: text(form, "institution"),
      notes: text(form, "notes"),
      hidden: form.get("hidden") !== null,
      excludeFromNetWorth: form.get("excludeFromNetWorth") !== null,
      excludeTransactions: form.get("excludeTransactions") !== null,
      creditLimitCents: optional(form, "creditLimit", "credit limit"),
      // A percentage with two decimals reads the same way an amount does.
      aprBps: optional(form, "apr", "rate", parseAmount),
      minimumPaymentCents: optional(form, "minimumPayment", "minimum payment"),
      plannedPaymentCents: optional(form, "plannedPayment", "planned payment"),
      dueDay: optional(form, "dueDay", "due day", (value) => readId(value) || null),
      statementBalanceCents: optional(form, "statementBalance", "statement balance"),
      statementDate: text(form, "statementDate") || null,
      securedById: readId(form.get("securedBy")) || null,
    });
    return page(id, "Account saved");
  });
}

export async function saveValue(form: FormData) {
  const user = await currentUser();
  const id = readId(form.get("account"));
  return attempt(() => {
    setValue(database(), user.id, id, {
      date: text(form, "date"), valueCents: amount(text(form, "value")), replaces: text(form, "replaces") || null,
    }, today());
    return page(id, "Value saved");
  });
}

export async function removeValue(form: FormData) {
  const user = await currentUser();
  const id = readId(form.get("account"));
  return attempt(() => {
    deleteValue(database(), user.id, id, text(form, "date"));
    return page(id, "Value deleted");
  });
}

export async function linkLoan(form: FormData) {
  const user = await currentUser();
  const asset = readId(form.get("account"));
  return attempt(() => {
    const unlink = form.get("unlink") !== null;
    secureLoan(database(), user.id, readId(form.get("loan")), unlink ? null : asset);
    return page(asset, unlink ? "Loan unlinked" : "Loan linked");
  });
}

export async function closeAccount(form: FormData) {
  const user = await currentUser();
  const id = readId(form.get("account"));
  const closed = form.get("closed") === "1";
  return attempt(() => {
    setClosed(database(), user.id, id, closed, today());
    return page(id, closed ? "Account closed" : "Account reopened");
  });
}

export async function removeAccount(form: FormData) {
  const user = await currentUser();
  return attempt(() => {
    const typed = text(form, "confirm");
    deleteAccount(database(), user.id, readId(form.get("account")), /^\d+$/.test(typed) ? Number(typed) : null);
    return list("Account deleted");
  });
}

export async function reorderAccount(form: FormData) {
  const user = await currentUser();
  moveAccount(database(), user.id, readId(form.get("account")), form.get("direction") === "up" ? "up" : "down");
  refresh();
}

/** Syncs every connection that is on, as Sync now does for one. Those waiting for a new sign-in are left out. */
export async function syncAll() {
  const user = await currentUser();
  const db = database();
  const enabled = connectionList(db, user.id).filter((connection) => connection.enabled);
  const waiting = enabled.filter((connection) => connection.status === "needs_reauth").length;
  let synced = 0, failed = 0;
  for (const connection of enabled) {
    if (connection.status === "needs_reauth") continue;
    const adapter = adapters.get(connection.provider);
    try {
      if (!adapter) throw new Error("Unknown provider");
      await syncConnection(db, secretKey(), connection.id, adapter, { trigger: "manual" });
      synced++;
    } catch {
      // The connection keeps the reason, which the Connections page shows.
      failed++;
    }
  }
  refresh();
  redirect(list([
    `Synced ${synced} ${synced === 1 ? "connection" : "connections"}`,
    failed && `${failed} failed`,
    waiting && `${waiting} need a new sign-in`,
  ].filter(Boolean).join(", ")));
}
