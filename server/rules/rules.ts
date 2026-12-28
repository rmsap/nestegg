import type { DatabaseSync } from "node:sqlite";
import { parseRule, type Names, type Rule } from "../../lib/rules.ts";

export class RuleError extends Error {}

export const gone = () => new RuleError("This rule is no longer available.");

export type StoredRule = { id: number; position: number; enabled: number } & (
  | { rule: Rule; problem: null }
  /** Skipped until it is edited. `rule` is missing when its stored text cannot be read. */
  | { rule: Rule | null; problem: string });

type Category = { id: number; name: string; parent_id: number | null; disabled: number };

export function ruleContext(db: DatabaseSync, userId: number) {
  const categories = db.prepare("SELECT id, name, parent_id, disabled FROM categories WHERE user_id = ?").all(userId) as Category[];
  const named = (table: "accounts" | "tags") => new Map(db.prepare(`SELECT id, name FROM ${table} WHERE user_id = ?`).all(userId)
    .map((row) => [Number(row.id), String(row.name)]));
  const names: Names = { category: new Map(categories.map((row) => [row.id, row.name])), account: named("accounts"), tag: named("tags") };
  const disabled = new Set(categories.filter((row) => row.disabled).map((row) => row.id));
  /** A category and everything beneath it. */
  const under = (id: number) => {
    const found = new Set([id]);
    for (const parent of found) for (const row of categories) if (row.parent_id === parent) found.add(row.id);
    return [...found];
  };
  return { names, disabled, under };
}

export type RuleContext = ReturnType<typeof ruleContext>;

/** Why this rule cannot run for this user, or null. Another user's id reads as deleted. */
export function problemWith({ conditions, actions }: Rule, { names, disabled }: RuleContext) {
  const categories = [actions.category, ...actions.split?.parts.map((part) => part.category) ?? []].filter((id): id is number => id != null);
  if (categories.some((id) => !names.category.has(id)) || conditions.category?.ids.some((id) => id && !names.category.has(id))) {
    return "A category this rule uses was deleted";
  }
  if (categories.some((id) => disabled.has(id))) return "A category this rule sets is turned off";
  if (conditions.account?.ids.some((id) => !names.account.has(id))) return "An account this rule uses was deleted";
  if (actions.tags?.some((id) => !names.tag.has(id))) return "A tag this rule adds was deleted";
  return null;
}

function json(text: unknown): unknown {
  try {
    return JSON.parse(String(text));
  } catch {
    return null;
  }
}

/** In the order they apply. */
export function ruleList(db: DatabaseSync, userId: number, context = ruleContext(db, userId)): StoredRule[] {
  return db.prepare("SELECT id, position, enabled, conditions, actions FROM rules WHERE user_id = ? ORDER BY position, id").all(userId).map((row) => {
    const base = { id: Number(row.id), position: Number(row.position), enabled: Number(row.enabled) };
    const { rule, error } = parseRule(json(row.conditions), json(row.actions));
    if (!rule) return { ...base, rule: null, problem: error };
    return { ...base, rule, problem: problemWith(rule, context) };
  });
}

/** The rule as it would be stored, or the reason it cannot be. */
export function checkRule(db: DatabaseSync, userId: number, conditions: unknown, actions: unknown, context = ruleContext(db, userId)) {
  const { rule, error } = parseRule(conditions, actions);
  if (!rule) throw new RuleError(error);
  const problem = problemWith(rule, context);
  if (problem) throw new RuleError(problem);
  return rule;
}

/** Adds a rule at the end, or rewrites one. Safe inside a caller's transaction. */
export function writeRule(db: DatabaseSync, userId: number, id: number | null, rule: Rule) {
  const conditions = JSON.stringify(rule.conditions), actions = JSON.stringify(rule.actions);
  if (id === null) {
    return Number(db.prepare(`INSERT INTO rules (user_id, position, conditions, actions)
      VALUES (?, (SELECT COALESCE(MAX(position), 0) + 1 FROM rules WHERE user_id = ?), ?, ?) RETURNING id`).get(userId, userId, conditions, actions)?.id);
  }
  if (!db.prepare("UPDATE rules SET conditions = ?, actions = ? WHERE id = ? AND user_id = ?").run(conditions, actions, id, userId).changes) throw gone();
  return id;
}

export function setRuleEnabled(db: DatabaseSync, userId: number, id: number, enabled: boolean) {
  if (!db.prepare("UPDATE rules SET enabled = ? WHERE id = ? AND user_id = ?").run(Number(enabled), id, userId).changes) throw gone();
}

export function deleteRule(db: DatabaseSync, userId: number, id: number) {
  if (!db.prepare("DELETE FROM rules WHERE id = ? AND user_id = ?").run(id, userId).changes) throw gone();
}

/** `ids` is every one of the user's rules in its new order. */
export function orderRules(db: DatabaseSync, userId: number, ids: number[]) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const owned = new Set(db.prepare("SELECT id FROM rules WHERE user_id = ?").all(userId).map((row) => Number(row.id)));
    if (ids.length !== owned.size || new Set(ids).size !== ids.length || !ids.every((id) => owned.has(id))) {
      throw new RuleError("The rules changed. Try again.");
    }
    const place = db.prepare("UPDATE rules SET position = ? WHERE id = ? AND user_id = ?");
    ids.forEach((id, index) => place.run(index + 1, id, userId));
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
