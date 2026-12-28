"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { today } from "../../lib/dates";
import { parseAmount } from "../../lib/finance";
import { readId } from "../../lib/forms";
import { AccountError } from "../../server/accounts/mutations";
import { database } from "../../server/db/connection";
import { removeManualHolding, saveManualHolding } from "../../server/investments/manual";
import { currentUser } from "../../server/session";

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};

/** Goes back to the account the page was filtered to. */
function attempt(view: number, work: () => string): string {
  let notice: string;
  try {
    notice = work();
  } catch (error) {
    if (error instanceof AccountError) return error.message;
    throw error;
  }
  for (const path of ["/investments", "/accounts", "/", "/goals"]) revalidatePath(path);
  revalidatePath("/accounts/[id]", "page");
  redirect("/investments?" + new URLSearchParams({ ...(view ? { account: String(view) } : {}), notice }));
}

export async function saveHolding(form: FormData) {
  const user = await currentUser();
  return attempt(readId(form.get("view")), () => {
    const cost = text(form, "cost");
    const costCents = cost ? parseAmount(cost) : null;
    if (cost && costCents === null) throw new AccountError("Enter a valid cost.");
    saveManualHolding(database(), user.id, {
      accountId: readId(form.get("account")), securityId: readId(form.get("security")) || undefined,
      ticker: text(form, "ticker"), name: text(form, "name"), type: text(form, "type"),
      quantity: text(form, "quantity"), price: text(form, "price"), costCents,
    }, today());
    return "Holding saved";
  });
}

export async function removeHolding(form: FormData) {
  const user = await currentUser();
  return attempt(readId(form.get("view")), () => {
    removeManualHolding(database(), user.id, readId(form.get("account")), readId(form.get("security")), today());
    return "Holding removed";
  });
}
