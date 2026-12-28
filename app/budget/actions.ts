"use server";

import { redirect } from "next/navigation";
import { readId } from "../../lib/forms";
import { buckets, budgetModes, type Bucket, type BudgetMode } from "../../lib/budget";
import { income, parseAmount, parseLimit, transfer, uncategorized } from "../../lib/finance";
import { today } from "../../lib/dates";
import { parseMonth } from "../../lib/reporting";
import { parsePrimaryColor } from "../../lib/theme";
import { CategoryHierarchyError, insertCategory, removeCategory, updateCategory, type CategoryChange } from "../../server/budget/mutations";
import {
  applyForward, BudgetError, clearMonth, moveMoney, saveCategorySettings, setFlex, setMode, setRollover, startChoices, startMonth, type Start,
} from "../../server/budget/plan";
import { database } from "../../server/db/connection";
import { currentUser } from "../../server/session";
import { revalidatePath } from "next/cache";

function budget(message: string, month: string | null, extra: Record<string, string> = {}): never {
  const params = new URLSearchParams({ notice: message, ...extra });
  if (month) params.set("month", month);
  redirect("/budget?" + params.toString());
}

export async function addCategory(form: FormData) {
  const user = await currentUser();
  const month = parseMonth(form.get("month"));
  if (!month) budget("Choose a valid reporting month.", null, { add: "1" });
  function invalid(message: string): never {
    budget(message, month, { add: "1" });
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
  const id = database().prepare("SELECT id FROM categories WHERE user_id = ? AND name = ?").get(user.id, name)?.id;
  budget("Category added.", month, { added: String(id) });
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

function changed() {
  for (const path of ["/budget", "/"]) revalidatePath(path);
}

/** Runs a budget change and returns its message, or null when it worked. */
function attempt(work: () => void) {
  try {
    work();
  } catch (error) {
    if (error instanceof BudgetError) return error.message;
    throw error;
  }
  changed();
  return null;
}

const amountOrNull = (value: FormDataEntryValue | null) => value === "" || value === null ? null : parseLimit(value);
const invalidAmount = "Enter a valid budget or leave it blank.";

export async function saveFlex(form: FormData) {
  const user = await currentUser();
  const month = parseMonth(form.get("month"));
  const value = form.get("value");
  const cents = amountOrNull(value);
  if (!month || (value !== "" && cents === null)) return invalidAmount;
  return attempt(() => setFlex(database(), user.id, month, cents));
}

function formMonth(form: FormData) {
  const month = parseMonth(form.get("month"));
  if (!month) budget("Choose a valid reporting month.", null);
  return month;
}

export async function startPlan(form: FormData) {
  const user = await currentUser();
  const month = formMonth(form);
  const start = form.get("start") as Start;
  if (!startChoices.includes(start)) budget("Choose how to start this month.", month);
  const error = attempt(() => startMonth(database(), user.id, month, start, today()));
  budget(error ?? "Budget added.", month);
}

export async function clearPlan(form: FormData) {
  const user = await currentUser();
  const month = formMonth(form);
  clearMonth(database(), user.id, month);
  changed();
  budget("Month cleared.", month);
}

export async function changeMode(form: FormData) {
  const user = await currentUser();
  const month = formMonth(form);
  const mode = String(form.get("mode"));
  if (!Object.hasOwn(budgetModes, mode)) budget("Choose a budget mode.", month, { settings: "1" });
  setMode(database(), user.id, mode as BudgetMode);
  changed();
  budget("Mode saved.", month);
}

export async function changeRollover(form: FormData) {
  const user = await currentUser();
  const month = formMonth(form);
  const on = form.get("on") === "1";
  const error = attempt(() => setRollover(database(), user.id, readId(form.get("category")), on, month));
  budget(error ?? (on ? "Rollover turned on." : "Rollover turned off."), month, { settings: "1" });
}

export async function saveOptions(form: FormData) {
  const user = await currentUser();
  const month = formMonth(form);
  const id = readId(form.get("category"));
  const fail = (message: string) => budget(message, month, { options: String(id) });
  const bucket = String(form.get("bucket"));
  if (!Object.hasOwn(buckets, bucket)) fail("Choose a bucket.");
  const start = parseMonth(form.get("start")) ?? month;
  const openingText = String(form.get("opening") ?? "").trim();
  const opening = openingText === "" ? 0 : parseAmount(openingText.replace(/^-/, ""));
  if (opening === null) fail("Enter a valid starting balance.");
  const targetText = String(form.get("target") ?? "").trim();
  const target = targetText === "" ? null : parseAmount(targetText);
  const monthsText = String(form.get("targetMonths") ?? "").trim();
  if ((targetText !== "" && target === null) || (monthsText !== "" && !readId(monthsText))) fail("Enter a valid target.");
  const error = attempt(() => saveCategorySettings(database(), user.id, id, {
    bucket: bucket as Bucket, rollover: form.get("rollover") === "on", start,
    opening: openingText.startsWith("-") ? 0 - opening! : opening!,
    target, targetMonths: monthsText === "" ? null : readId(monthsText),
  }));
  if (error) fail(error);
  budget("Budget options saved.", month);
}

export async function applyAmount(form: FormData) {
  const user = await currentUser();
  const month = formMonth(form);
  const id = readId(form.get("category"));
  const value = form.get("amount");
  const cents = amountOrNull(value);
  const error = value !== "" && cents === null ? invalidAmount
    : attempt(() => applyForward(database(), user.id, id, month, cents));
  budget(error ?? "Applied to this and future months.", month, error ? { options: String(id) } : {});
}

export async function move(form: FormData) {
  const user = await currentUser();
  const month = formMonth(form);
  const from = readId(form.get("category"));
  const cents = parseAmount(form.get("amount"));
  const error = cents === null ? "Enter an amount above zero."
    : attempt(() => moveMoney(database(), user.id, month, from, readId(form.get("to")), cents));
  budget(error ?? "Money moved.", month, error ? { options: String(from) } : {});
}
