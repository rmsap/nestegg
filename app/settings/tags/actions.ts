"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { readId } from "../../../lib/forms";
import { database } from "../../../server/db/connection";
import { currentUser } from "../../../server/session";
import { createTag, deleteTag, editTag, TagError } from "../../../server/tags/tags";

async function change(back: Record<string, string>, done: string, work: (db: ReturnType<typeof database>, userId: number) => void) {
  const user = await currentUser();
  try {
    work(database(), user.id);
  } catch (error) {
    if (!(error instanceof TagError)) throw error;
    redirect("/settings/tags?" + new URLSearchParams({ ...back, notice: error.message }).toString());
  }
  revalidatePath("/settings/tags");
  revalidatePath("/transactions");
  redirect("/settings/tags?" + new URLSearchParams({ notice: done }).toString());
}

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};

export async function saveTag(form: FormData) {
  const id = readId(form.get("tag"));
  await change(id ? { tag: String(id) } : { add: "1" }, id ? "Tag saved" : "Tag added", (db, userId) => {
    if (form.has("tag")) editTag(db, userId, id, text(form, "name"), text(form, "color"));
    else createTag(db, userId, text(form, "name"), text(form, "color"));
  });
}

export async function removeTag(form: FormData) {
  await change({}, "Tag deleted", (db, userId) => deleteTag(db, userId, readId(form.get("tag"))));
}
