"use server";

import { redirect } from "next/navigation";
import { readId } from "../../lib/forms";
import { income, parseLimit, transfer, uncategorized } from "../../lib/finance";
import { parseMonth } from "../../lib/reporting";
import { parsePrimaryColor } from "../../lib/theme";
import { CategoryHierarchyError, insertCategory, removeCategory, updateCategory, type CategoryChange } from "../../server/budget/mutations";
import { database } from "../../server/db/connection";
import { currentUser } from "../../server/session";
import { revalidatePath } from "next/cache";

function budget(message: string, month: string | null, adding = false): never {
  const params = new URLSearchParams({ notice: message });
  if (month) params.set("month", month);
  if (adding) params.set("add", "1");
  redirect("/budget?" + params.toString());
}

export async function addCategory(form: FormData) {
  const user = await currentUser();
  const month = parseMonth(form.get("month"));
  if (!month) budget("Choose a valid reporting month.", null, true);
  function invalid(message: string): never {
    budget(message, month, true);
  }
  const input = form.get("name");
  const name = typeof input === "string" ? input.trim().replace(/\s+/g, " ") : "";
  const limitInput = form.get("limit");
  const limit = limitInput === "" || limitInput === null ? null : parseLimit(limitInput);
  const color = parsePrimaryColor(form.get("color"));
  if (!name || name.length > 60 || (limitInput !== "" && limitInput !== null && limit === null)) {
    invalid("Enter a name of up to 60 characters and a valid monthly limit.");
  }
  if (!color) invalid("Choose a valid category color.");
  if ([income, transfer, uncategorized].some((value) => value.toLowerCase() === name.toLowerCase())) {
    invalid("That category name is reserved.");
  }
  const parent = form.get("parent");
  const parentId = parent === null || parent === "" ? null : readId(parent);
  if (parentId === 0) invalid("Choose a valid parent category.");
  let added;
  try {
    added = insertCategory(database(), user.id, name, month, limit, color, parentId);
  } catch (error) {
    if (error instanceof CategoryHierarchyError) invalid(error.message);
    throw error;
  }
  if (added) revalidatePath("/transactions");
  if (!added) invalid("A category with that name already exists.");
  budget("Category added.", month);
}

export async function saveCategory(form: FormData) {
  const user = await currentUser();
  const month = parseMonth(form.get("month"));
  const id = readId(form.get("category"));
  const field = form.get("field");
  const value = form.get("value");
  if (!month || !id || typeof value !== "string") return "This category or reporting month is no longer available.";
  let change: CategoryChange;
  switch (field) {
    case "name": {
      const name = value.trim().replace(/\s+/g, " ");
      if (!name || name.length > 60) return "Enter a name of up to 60 characters.";
      if ([income, transfer, uncategorized].some((reserved) => reserved.toLowerCase() === name.toLowerCase())) {
        return "That category name is reserved.";
      }
      change = { field, value: name };
      break;
    }
    case "limit": {
      const amount = value === "" ? null : parseLimit(value);
      if (value !== "" && amount === null) return "Enter a valid budget or leave it blank.";
      change = { field, value: amount };
      break;
    }
    case "color": {
      const color = parsePrimaryColor(value);
      if (!color) return "Choose a valid category color.";
      change = { field, value: color };
      break;
    }
    case "parent": {
      const parent = value === "" ? null : readId(value);
      if (parent === 0) return "Choose a valid parent category.";
      change = { field, value: parent };
      break;
    }
    default:
      return "Choose a category field to edit.";
  }
  try {
    updateCategory(database(), user.id, id, month, change);
  } catch (error) {
    if (error instanceof CategoryHierarchyError) return error.message;
    throw error;
  }
  for (const path of ["/budget", "/transactions", "/"]) revalidatePath(path);
  return null;
}

export async function deleteCategory(form: FormData) {
  const user = await currentUser();
  const month = parseMonth(form.get("month"));
  if (!month) budget("Choose a valid reporting month.", null);
  const result = removeCategory(database(), user.id, readId(form.get("category")), readId(form.get("replacement")));
  const messages = {
    deleted: "Category deleted.",
    missing: "That category no longer exists.",
    protected: "Default categories can be disabled, not deleted.",
    "replacement-required": "Choose another category for the existing transactions.",
  };
  revalidatePath("/transactions");
  revalidatePath("/");
  budget(messages[result], month);
}
