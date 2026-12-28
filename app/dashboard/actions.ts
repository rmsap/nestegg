"use server";

import { redirect } from "next/navigation";
import { database } from "../../server/db/connection";
import { resetLayout, saveLayout } from "../../server/dashboard/layout";
import { currentUser } from "../../server/session";

export async function saveWidgets(form: FormData) {
  const user = await currentUser();
  const value = form.get("layout");
  let list: unknown = null;
  try {
    if (typeof value === "string" && value.length <= 4000) list = JSON.parse(value);
  } catch {
    // An unreadable form changes nothing.
  }
  if (Array.isArray(list)) saveLayout(database(), user.id, list);
  redirect("/");
}

export async function resetWidgets() {
  const user = await currentUser();
  resetLayout(database(), user.id);
  redirect("/");
}
