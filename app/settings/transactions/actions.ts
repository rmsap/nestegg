"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { database } from "../../../server/db/connection";
import { currentUser } from "../../../server/session";
import { reviewModes, setPreferences } from "../../../server/users/preferences";

export async function saveTransactionPreferences(form: FormData) {
  const user = await currentUser();
  const reviewMode = reviewModes.find((mode) => mode === form.get("review"));
  if (!reviewMode) redirect("/settings/transactions?notice=" + encodeURIComponent("Choose what to review"));
  setPreferences(database(), user.id, { reviewMode, countPending: form.get("pending") !== null });
  revalidatePath("/", "layout");
  redirect("/settings/transactions?notice=Settings+saved");
}
