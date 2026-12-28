"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { readId } from "../../../lib/forms";
import { database } from "../../../server/db/connection";
import { editMerchant, mergeMerchants, MerchantError } from "../../../server/merchants/merchants";
import { currentUser } from "../../../server/session";

function back(message: string, query: Record<string, string> = {}): never {
  redirect("/settings/merchants?" + new URLSearchParams({ ...query, notice: message }).toString());
}

const search = (form: FormData): Record<string, string> => {
  const q = form.get("q");
  return typeof q === "string" && q ? { q: q.slice(0, 80) } : {};
};

export async function saveMerchant(form: FormData) {
  const user = await currentUser();
  const id = readId(form.get("merchant"));
  const name = form.get("name"), category = form.get("category");
  const categoryId = category === "none" || category === "" ? null : readId(category);
  if (typeof name !== "string" || categoryId === 0) back("Check the merchant details", { ...search(form), merchant: String(id) });
  try {
    editMerchant(database(), user.id, id, {
      name: name.trim().replace(/\s+/g, " "), categoryId, applyToExisting: form.get("apply") === "on",
    });
  } catch (error) {
    if (error instanceof MerchantError) back(error.message, { ...search(form), merchant: String(id) });
    throw error;
  }
  revalidatePath("/", "layout");
  back("Merchant saved", search(form));
}

export async function mergeMerchant(form: FormData) {
  const user = await currentUser();
  const id = readId(form.get("merchant"));
  try {
    mergeMerchants(database(), user.id, id, readId(form.get("into")));
  } catch (error) {
    if (error instanceof MerchantError) back(error.message, search(form));
    throw error;
  }
  revalidatePath("/", "layout");
  back("Merchants merged", search(form));
}
