"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { readId } from "../../../lib/forms";
import { parsePrimaryColor } from "../../../lib/theme";
import { CategoryHierarchyError, removeCategory } from "../../../server/budget/mutations";
import { createCategory, editCategory, moveCategory, type CategoryInput } from "../../../server/categories/categories";
import { addDefaultCategories } from "../../../server/categories/defaults";
import { backfillClassification } from "../../../server/classification/backfill";
import { database } from "../../../server/db/connection";
import { currentUser } from "../../../server/session";

function back(message: string, query: Record<string, string> = {}): never {
  redirect("/settings/categories?" + new URLSearchParams({ ...query, notice: message }).toString());
}

function changed() {
  revalidatePath("/", "layout");
}

function input(form: FormData): CategoryInput | null {
  const name = form.get("name"), icon = form.get("icon"), color = parsePrimaryColor(form.get("color"));
  const parent = form.get("parent");
  const parentId = parent === null || parent === "" || parent === "none" ? null : readId(parent);
  if (typeof name !== "string" || typeof icon !== "string" || !color || parentId === 0) return null;
  return { name: name.trim().replace(/\s+/g, " "), icon, color, parentId };
}

export async function addDefaults() {
  const user = await currentUser();
  const db = database();
  const added = addDefaultCategories(db, user.id);
  // Rows waiting on a category that did not exist yet can take it now.
  backfillClassification(db, user.id);
  changed();
  back(added === 1 ? "Added 1 category" : `Added ${added} categories`);
}

export async function newCategory(form: FormData) {
  const user = await currentUser();
  const type = form.get("type");
  if (type !== "income" && type !== "expense" && type !== "transfer") back("Choose a category type");
  const values = input(form);
  if (!values) back("Check the category details", { add: type });
  try {
    createCategory(database(), user.id, type, values);
  } catch (error) {
    if (error instanceof CategoryHierarchyError) back(error.message, { add: type });
    throw error;
  }
  changed();
  back("Category added");
}

export async function saveCategorySettings(form: FormData) {
  const user = await currentUser();
  const id = readId(form.get("category"));
  const values = input(form);
  if (!values) back("Check the category details", { edit: String(id) });
  try {
    editCategory(database(), user.id, id, {
      ...values, disabled: form.get("disabled") === "on", excludeFromBudget: form.get("exclude") === "on",
    });
  } catch (error) {
    if (error instanceof CategoryHierarchyError) back(error.message, { edit: String(id) });
    throw error;
  }
  changed();
  back("Category saved");
}

export async function reorderCategory(form: FormData) {
  const user = await currentUser();
  const direction = form.get("direction") === "up" ? "up" : "down";
  moveCategory(database(), user.id, readId(form.get("category")), direction);
  changed();
}

export async function deleteCategorySettings(form: FormData) {
  const user = await currentUser();
  const id = readId(form.get("category"));
  const result = removeCategory(database(), user.id, id, readId(form.get("replacement")));
  if (result === "replacement-required") back("Choose another category to receive its transactions", { delete: String(id) });
  changed();
  back(result === "deleted" ? "Category deleted" : result === "protected" ? "Default categories can be disabled, not deleted" : "That category no longer exists");
}
