"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { today } from "../../../lib/dates";
import { readId } from "../../../lib/forms";
import { maxImportBytes, readOptions } from "../../../lib/import";
import { checkErase } from "../../../server/auth/sign-in";
import { disconnectAndDelete } from "../../../server/connections/mutations";
import { connectionList } from "../../../server/connections/queries";
import { commit, ImportError, preview, undoImport, type Preview } from "../../../server/data/import";
import { database } from "../../../server/db/connection";
import { adapters } from "../../../server/imports/providers";
import { secretKey } from "../../../server/secret-key";
import { currentUser } from "../../../server/session";
import { AccountError, eraseData } from "../../../server/users/users";

function data(message: string): never {
  redirect("/settings/data?" + new URLSearchParams({ notice: message }).toString());
}

const count = (number: number, noun: string) => `${number.toLocaleString("en-US")} ${noun}${number === 1 ? "" : "s"}`;

async function upload(form: FormData) {
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) throw new ImportError("Choose a file");
  if (file.size > maxImportBytes) throw new ImportError("The file is larger than 10 MB");
  return { text: await file.text(), name: file.name, options: readOptions(form.get("options")) };
}

function reason(error: unknown) {
  if (error instanceof ImportError) return error.message;
  console.error("Import failed:", error instanceof Error ? error.message : error);
  return "The file could not be imported";
}

export async function previewImport(form: FormData): Promise<{ preview: Preview } | { error: string }> {
  const user = await currentUser();
  try {
    const { text, options } = await upload(form);
    return { preview: preview(database(), user.id, text, options, today()) };
  } catch (error) {
    return { error: reason(error) };
  }
}

export async function runImport(form: FormData): Promise<{ error: string }> {
  const user = await currentUser();
  let notice: string;
  try {
    const { text, name, options } = await upload(form);
    const result = commit(database(), user.id, text, name, options, today());
    const noun = options.kind === "balances" ? "balance" : "transaction";
    notice = [`Imported ${count(result.rows, noun)}`,
      result.duplicates ? `skipped ${count(result.duplicates, options.kind === "balances" ? "date already recorded" : "likely duplicate")}` : "",
      result.errors ? `left out ${count(result.errors, "row")} with errors` : ""].filter(Boolean).join(", ");
  } catch (error) {
    return { error: reason(error) };
  }
  revalidatePath("/", "layout");
  data(notice);
}

export async function undo(form: FormData) {
  const user = await currentUser();
  try {
    undoImport(database(), user.id, readId(form.get("import")), today());
  } catch (error) {
    if (!(error instanceof ImportError)) throw error;
    data(error.message);
  }
  revalidatePath("/", "layout");
  data("Import undone");
}

export async function deleteEverything(form: FormData) {
  const user = await currentUser();
  const db = database();
  const text = (name: string) => typeof form.get(name) === "string" ? String(form.get(name)) : "";
  try {
    checkErase(db, user.id, { confirm: text("confirm"), password: text("password") });
  } catch (error) {
    if (!(error instanceof AccountError)) throw error;
    redirect("/settings/data?" + new URLSearchParams({ erase: "1", notice: error.message }).toString());
  }
  // Each provider is told first; one that cannot be reached does not stop the deletion.
  for (const connection of connectionList(db, user.id)) {
    const adapter = adapters.get(connection.provider);
    if (!adapter) continue;
    try {
      await disconnectAndDelete(db, user.id, secretKey(), adapter, connection.id);
    } catch {}
  }
  eraseData(db, user.id);
  revalidatePath("/", "layout");
  data("All data deleted");
}
