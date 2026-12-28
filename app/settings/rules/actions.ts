"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { readId } from "../../../lib/forms";
import { database } from "../../../server/db/connection";
import { previewRule, saveRule, type Preview } from "../../../server/rules/apply";
import { deleteRule, orderRules, RuleError, setRuleEnabled } from "../../../server/rules/rules";
import { currentUser } from "../../../server/session";

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
};

function json(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

/** The posted rule: its parts, and the id of the one being edited. */
function posted(form: FormData) {
  const input = json(text(form, "rule")) as { conditions?: unknown; actions?: unknown } | null;
  return { id: readId(form.get("id")) || null, conditions: input?.conditions, actions: input?.actions };
}

function refusal(error: unknown) {
  // Merchant names are checked where they are made.
  if (error instanceof RuleError || (error instanceof Error && error.name === "TransactionError")) return error.message;
  throw error;
}

const done = (notice: string): never => redirect("/settings/rules?" + new URLSearchParams({ notice }).toString());

export async function previewRuleDraft(form: FormData): Promise<Preview | { error: string }> {
  const user = await currentUser();
  const { id, conditions, actions } = posted(form);
  try {
    return previewRule(database(), user.id, id, conditions, actions, { overwrite: form.get("overwrite") !== null });
  } catch (error) {
    return { error: refusal(error) };
  }
}

export async function saveRuleDraft(_previous: string | null, form: FormData) {
  const user = await currentUser();
  const { id, conditions, actions } = posted(form);
  const apply = form.get("apply") !== null;
  let changed: number;
  try {
    ({ changed } = saveRule(database(), user.id, id, conditions, actions, { apply, overwrite: form.get("overwrite") !== null }));
  } catch (error) {
    return refusal(error);
  }
  revalidatePath("/", "layout");
  return done(apply ? `Rule saved and applied to ${changed} transaction${changed === 1 ? "" : "s"}` : "Rule saved");
}

async function attempt(work: (userId: number) => void) {
  const user = await currentUser();
  try {
    work(user.id);
  } catch (error) {
    return refusal(error);
  }
  revalidatePath("/settings/rules");
  return null;
}

export async function toggleRule(id: number, enabled: boolean) {
  return attempt((userId) => setRuleEnabled(database(), userId, Number(id), enabled === true));
}

export async function reorderRules(ids: number[]) {
  return attempt((userId) => orderRules(database(), userId, Array.isArray(ids) ? ids.map(Number) : []));
}

export async function removeRule(form: FormData) {
  const error = await attempt((userId) => deleteRule(database(), userId, readId(form.get("id"))));
  done(error ?? "Rule deleted");
}
