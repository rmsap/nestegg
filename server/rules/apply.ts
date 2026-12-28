import type { DatabaseSync } from "node:sqlite";
import { dateWords } from "../../lib/dates.ts";
import { money } from "../../lib/finance.ts";
import { matcher, ruleName, splitAmounts, type Actions, type Facts, type Rule, type Split } from "../../lib/rules.ts";
import { classifyTransaction } from "../classification/classify.ts";
import { tracked, type RuleNames } from "../transactions/changes.ts";
import { followParent, makePart } from "../transactions/splits.ts";
import { byHand, namedMerchant, partIds } from "../transactions/store.ts";
import { checkRule, ruleContext, ruleList, writeRule, type RuleContext } from "./rules.ts";

type Compiled = { id: number | null; name: string; matches: (facts: Facts) => boolean; actions: Actions };

const compile = (context: RuleContext, id: number | null, rule: Rule): Compiled =>
  ({ id, name: ruleName(rule, context.names), matches: matcher(rule.conditions, context.under), actions: rule.actions });

/** The rules that run for this user, in order. Disabled and broken ones are left out. */
export function activeRules(db: DatabaseSync, userId: number) {
  const context = ruleContext(db, userId);
  return ruleList(db, userId, context).flatMap((stored) => stored.enabled && stored.problem === null ? [compile(context, stored.id, stored.rule!)] : []);
}

type Won<T> = { value: T; rule: string };
type Outcome = {
  merchant?: Won<string>; category?: Won<number>; memo?: Won<string>; hide?: Won<true>; review?: Won<boolean>; split?: Won<Split>;
  tags: Map<number, string>;
};

/** What the matching rules want, a later rule winning each field. Null when none match. */
function evaluate(rules: Compiled[], facts: Facts): Outcome | null {
  let outcome: Outcome | null = null;
  for (const { name, matches, actions } of rules) {
    if (!matches(facts)) continue;
    outcome ??= { tags: new Map() };
    const won = <T>(value: T) => ({ value, rule: name });
    if (actions.merchant !== undefined) outcome.merchant = won(actions.merchant);
    if (actions.category !== undefined) outcome.category = won(actions.category);
    if (actions.memo !== undefined) outcome.memo = won(actions.memo);
    if (actions.hide) outcome.hide = won(actions.hide);
    if (actions.review) outcome.review = won(actions.review === "reviewed");
    if (actions.split) outcome.split = won(actions.split);
    for (const tag of actions.tags ?? []) outcome.tags.set(tag, name);
  }
  return outcome;
}

type Row = Facts & {
  id: number; date: string; merchantId: number | null; categorySource: string | null; memo: string | null;
  hidden: number; reviewed: number; merchantLocked: number; userFields: number; tags: string | null; parts: number; covered: number;
};

/** Every row a rule may look at, newest first: parts of a split are left to their parent. */
function ruleRows(db: DatabaseSync, userId: number, id?: number) {
  return db.prepare(`
    SELECT t.id, COALESCE(t.user_date, t.date) AS date, t.amount_cents AS amountCents, t.account_id AS accountId,
      t.merchant_id AS merchantId, COALESCE(m.name, t.merchant) AS merchant, COALESCE(t.original_description, t.merchant) AS description,
      t.category_id AS categoryId, t.category_source AS categorySource, t.memo, t.hidden, t.reviewed,
      t.merchant_locked AS merchantLocked, t.user_fields AS userFields,
      (SELECT group_concat(tag_id) FROM transaction_tags WHERE transaction_id = t.id) AS tags,
      EXISTS (SELECT 1 FROM transactions p WHERE p.split_parent_id = t.id) AS parts,
      EXISTS (SELECT 1 FROM goal_purchases g WHERE g.transaction_id = t.id) AS covered
    FROM transactions t JOIN accounts a ON a.id = t.account_id
    LEFT JOIN merchants m ON m.id = t.merchant_id AND m.user_id = a.user_id
    WHERE a.user_id = $user AND t.removed_at IS NULL AND t.split_parent_id IS NULL ${id === undefined ? "" : "AND t.id = $id"}
    ORDER BY COALESCE(t.user_date, t.date) DESC, t.id DESC
  `).all(id === undefined ? { user: userId } : { user: userId, id }) as Row[];
}

type Plan = {
  merchant?: Won<string>; category?: Won<number>; memo?: Won<string>; hide?: Won<true>; review?: Won<boolean>;
  split?: Won<number[]> & { parts: Split["parts"] };
  tags: Map<number, string>;
};

/** What would actually change on a row: nothing the user set by hand, unless `overwrite`. */
function planRow(row: Row, outcome: Outcome, overwrite: boolean): Plan {
  const free = (bit: number) => overwrite || !(row.userFields & bit);
  const plan: Plan = { tags: new Map() };
  const { merchant, category, memo, hide, review, split } = outcome;
  if (merchant && merchant.value.toLowerCase() !== row.merchant.toLowerCase() && (overwrite || !row.merchantLocked)) plan.merchant = merchant;
  // A split row is shown as its parts, so only its merchant, which they follow, means anything.
  if (row.parts) return plan;
  if (category && category.value !== row.categoryId && (overwrite || row.categorySource !== "user")) plan.category = category;
  if (memo && memo.value !== row.memo && free(byHand.memo)) plan.memo = memo;
  if (hide && !row.hidden && free(byHand.hidden)) plan.hide = hide;
  if (review && Number(review.value) !== row.reviewed && free(byHand.reviewed)) plan.review = review;
  if (free(byHand.tags)) {
    const has = new Set(row.tags?.split(",").map(Number));
    for (const [tag, rule] of outcome.tags) if (!has.has(tag)) plan.tags.set(tag, rule);
  }
  if (split && !row.covered && free(byHand.split)) {
    const amounts = splitAmounts(row.amountCents, split.value);
    if (amounts) plan.split = { value: amounts, rule: split.rule, parts: split.value.parts };
  }
  return plan;
}

const changes = (plan: Plan) =>
  Boolean(plan.merchant || plan.category || plan.memo || plan.hide || plan.review || plan.split || plan.tags.size);

type Options = { overwrite?: boolean; names: RuleNames; now?: Date };

/** Writes an outcome to one row and returns its split, to be made once the row is settled. Call inside a transaction. */
function write(db: DatabaseSync, userId: number, row: Row, outcome: Outcome, { overwrite = false, names, now = new Date() }: Options) {
  const plan = planRow(row, outcome, overwrite);
  const { id } = row;
  const credit = (field: string, rule: string, rowId = id) => names.set(`${rowId}:${field}`, rule);
  // A field a rule has written over is no longer the user's.
  const set = (assignment: string, value: string | number, bit: number) =>
    db.prepare(`UPDATE transactions SET ${assignment}, user_fields = user_fields & ~? WHERE id = ?`).run(value, bit, id);

  if (plan.merchant) {
    const merchant = namedMerchant(db, userId, plan.merchant.value);
    db.prepare("UPDATE transactions SET merchant_id = ?, merchant = ?, merchant_locked = 0 WHERE id = ?").run(merchant.id, merchant.name, id);
    followParent(db, id, row.merchantId);
    for (const rowId of [id, ...partIds(db, id)]) credit("Merchant", plan.merchant.rule, rowId);
  }
  // A rule that agrees with the provider still takes the category over, so a later sync keeps it.
  const category = row.parts ? undefined : outcome.category;
  if (category || plan.merchant) {
    classifyTransaction(db, userId, id, { rule: category?.value, overwrite: Boolean(plan.category) && overwrite });
    const rule = plan.category?.rule ?? plan.merchant?.rule;
    if (rule) credit("Category", rule);
  }
  if (plan.memo) {
    set("memo = ?", plan.memo.value, byHand.memo);
    credit("Memo", plan.memo.rule);
  }
  if (plan.hide) {
    set("hidden = ?", 1, byHand.hidden);
    credit("Hidden", plan.hide.rule);
  }
  if (plan.review) {
    set("reviewed = ?", Number(plan.review.value), byHand.reviewed);
    credit("Reviewed", plan.review.rule);
  }
  for (const [tag, rule] of plan.tags) {
    db.prepare("INSERT INTO transaction_tags (transaction_id, tag_id) VALUES (?, ?) ON CONFLICT DO NOTHING").run(id, tag);
    credit("Tags", rule);
  }

  const { split } = plan;
  const make = split && (() => {
    const parent = db.prepare("SELECT category_id, reviewed FROM transactions WHERE id = ?").get(id);
    split.value.forEach((amountCents, index) => makePart(db, id,
      { amountCents, categoryId: split.parts[index].category, memo: null }, { source: "rule", reviewed: Boolean(parent?.reviewed) }));
    // Marked, so the split is never made a second time.
    db.prepare("UPDATE transactions SET user_fields = user_fields | ? WHERE id = ?").run(byHand.split, id);
    db.prepare(`INSERT INTO transaction_changes (user_id, transaction_id, field, old_value, new_value, actor, at, rule_name)
      VALUES (?, ?, 'Split', 'None', ?, 'rule', ?, ?)`).run(userId, id, `${split.value.length} parts`, now.toISOString(), split.rule);
  });
  // Whether the rules have decided the review state, changed or not.
  const reviewSet = Boolean(outcome.review) && !row.parts && (overwrite || !(row.userFields & byHand.reviewed));
  return { reviewSet, split: make ?? null };
}

/** Runs the rules on one row. Null when nothing matches. Call inside a transaction. */
export function applyRules(db: DatabaseSync, userId: number, rules: Compiled[], id: number, options: Options) {
  if (!rules.length) return null;
  const row = ruleRows(db, userId, id)[0];
  const outcome = row && evaluate(rules, row);
  return outcome ? write(db, userId, row, outcome, options) : null;
}

/** For a row the user added or changed: applies the rules and records it. Call inside a transaction. */
export function runRules(db: DatabaseSync, userId: number, id: number) {
  const rules = activeRules(db, userId);
  if (!rules.length) return;
  const names: RuleNames = new Map();
  tracked(db, userId, [id], "rule", () => applyRules(db, userId, rules, id, { names })?.split?.(), new Date(), names);
}

const fieldNames = ["merchant", "category", "memo", "hide", "review", "split"] as const;

/** Keeps only the fields one rule sets, so applying it leaves everything else alone. */
function limited(outcome: Outcome, actions: Actions): Outcome {
  const kept: Outcome = { tags: new Map(actions.tags ? outcome.tags : []) };
  for (const field of fieldNames) if (actions[field] !== undefined) Object.assign(kept, { [field]: outcome[field] });
  return kept;
}

/** The rows one rule matches, each with what all the rules in order would give the fields it sets. */
function matching(db: DatabaseSync, userId: number, rules: Compiled[], target: Compiled) {
  return ruleRows(db, userId).flatMap((row) =>
    target.matches(row) ? [{ row, outcome: limited(evaluate(rules, row)!, target.actions) }] : []);
}

export type SaveOptions = { apply: boolean; overwrite: boolean };

/** Stores a rule and, when asked, applies it to what is already there, all or nothing. */
export function saveRule(db: DatabaseSync, userId: number, id: number | null, conditions: unknown, actions: unknown,
  { apply, overwrite }: SaveOptions, now = new Date()) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const context = ruleContext(db, userId);
    const rule = checkRule(db, userId, conditions, actions, context);
    const saved = writeRule(db, userId, id, rule);
    let changed = 0;
    if (apply) {
      const rules = ruleList(db, userId, context).flatMap((stored) =>
        (stored.enabled || stored.id === saved) && stored.problem === null ? [compile(context, stored.id, stored.rule!)] : []);
      const found = matching(db, userId, rules, rules.find((item) => item.id === saved)!);
      const ids = found.flatMap(({ row }) => row.parts ? [row.id, ...partIds(db, row.id)] : [row.id]);
      const names: RuleNames = new Map();
      tracked(db, userId, ids, "rule", () => {
        for (const { row, outcome } of found) {
          if (changes(planRow(row, outcome, overwrite))) changed++;
          write(db, userId, row, outcome, { overwrite, names, now }).split?.();
        }
      }, now, names);
    }
    db.exec("COMMIT");
    return { id: saved, changed };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export type PreviewState = { merchant: string; category: string; tags: string; memo: string; hidden: boolean; reviewed: boolean; split: string };
export type PreviewRow = { id: number; date: string; amount: string; before: PreviewState; after: PreviewState };
export type Preview = { matches: number; changes: number; changesEdited: number; rows: PreviewRow[] };

export const previewSize = 20;

/** What saving this rule would match, and change if applied. Writes nothing. */
export function previewRule(db: DatabaseSync, userId: number, id: number | null, conditions: unknown, actions: unknown,
  { overwrite = false } = {}): Preview {
  const context = ruleContext(db, userId);
  const draft = compile(context, id, checkRule(db, userId, conditions, actions, context));
  let placed = false;
  const rules = ruleList(db, userId, context).flatMap((stored) => {
    if (stored.id === id) {
      placed = true;
      return [draft];
    }
    return stored.enabled && stored.problem === null ? [compile(context, stored.id, stored.rule!)] : [];
  });
  if (!placed) rules.push(draft);
  const found = matching(db, userId, rules, draft);
  let kept = 0, edited = 0;
  for (const { row, outcome } of found) {
    if (changes(planRow(row, outcome, false))) kept++;
    if (changes(planRow(row, outcome, true))) edited++;
  }
  const category = (categoryId: number | null) => context.names.category.get(categoryId ?? 0) ?? "Uncategorized";
  const tags = (ids: number[]) => ids.map((tag) => context.names.tag.get(tag)).sort().join(", ");
  const rows = found.slice(0, previewSize).map(({ row, outcome }) => {
    const plan = planRow(row, outcome, overwrite);
    const has = row.tags?.split(",").map(Number) ?? [];
    const before: PreviewState = {
      merchant: row.merchant, category: row.parts ? "Split" : category(row.categoryId), tags: tags(has), memo: row.memo ?? "",
      hidden: Boolean(row.hidden), reviewed: Boolean(row.reviewed), split: "",
    };
    const after: PreviewState = {
      merchant: plan.merchant?.value ?? before.merchant,
      category: plan.category ? category(plan.category.value) : before.category,
      tags: tags([...has, ...plan.tags.keys()]),
      memo: plan.memo?.value ?? before.memo,
      hidden: plan.hide ? true : before.hidden,
      reviewed: plan.review?.value ?? before.reviewed,
      split: plan.split?.value.map((cents, index) => `${money(Math.abs(cents))} ${category(plan.split!.parts[index].category)}`).join(", ") ?? "",
    };
    return { id: row.id, date: dateWords(row.date), amount: money(row.amountCents), before, after };
  });
  return { matches: found.length, changes: kept, changesEdited: edited, rows };
}
