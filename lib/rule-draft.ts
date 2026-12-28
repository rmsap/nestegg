import { parseAmount } from "./finance.ts";
import type { Rule, TextMatch } from "./rules.ts";

export type TextRow = { key: number; op: TextMatch["op"]; value: string };
export type IdRow = { key: number; id: string };
export type PartRow = { key: number; value: string; category: string };

/** A rule as the editor holds it: typed text, and null for whatever is switched off. */
export type RuleDraft = {
  merchant: TextRow[] | null;
  description: TextRow[] | null;
  amount: { direction: string; op: string; value: string; max: string } | null;
  category: { op: string; rows: IdRow[] } | null;
  account: { op: string; rows: IdRow[] } | null;
  rename: string | null;
  setCategory: string | null;
  tags: number[] | null;
  memo: string | null;
  hide: boolean;
  review: string | null;
  split: { mode: string; parts: PartRow[] } | null;
};

export function emptyDraft(): RuleDraft {
  return {
    merchant: null, description: null, amount: null, category: null, account: null,
    rename: null, setCategory: null, tags: null, memo: null, hide: false, review: null, split: null,
  };
}

/** What "Always do this" opens with: rows from this merchant get the change just made. */
export function prefilledDraft({ when, category, rename }: { when?: string; category?: string; rename?: string }): RuleDraft {
  return {
    ...emptyDraft(),
    merchant: when ? [{ key: 1, op: "is", value: when.slice(0, 200) }] : null,
    setCategory: category ?? null,
    rename: rename?.slice(0, 80) ?? null,
  };
}

const decimal = (value: number) => (value / 100).toFixed(2);

export function toDraft({ conditions, actions }: Rule): RuleDraft {
  const texts = (matches?: TextMatch[]) => matches?.map((match, key) => ({ key, ...match })) ?? null;
  const ids = (match?: { op: string; ids: number[] }) => match ? { op: match.op, rows: match.ids.map((id, key) => ({ key, id: String(id) })) } : null;
  const { amount } = conditions, { split } = actions;
  return {
    merchant: texts(conditions.merchant),
    description: texts(conditions.description),
    amount: amount ? { direction: amount.direction, op: amount.op, value: decimal(amount.cents), max: amount.max === undefined ? "" : decimal(amount.max) } : null,
    category: ids(conditions.category),
    account: ids(conditions.account),
    rename: actions.merchant ?? null,
    setCategory: actions.category === undefined ? null : String(actions.category),
    tags: actions.tags ?? null,
    memo: actions.memo ?? null,
    hide: Boolean(actions.hide),
    review: actions.review ?? null,
    split: split ? {
      mode: split.mode,
      parts: split.parts.map((part, key) => ({
        key, category: String(part.category ?? 0), value: split.mode === "percent" ? String(part.value / 100) : decimal(part.value),
      })),
    } : null,
  };
}

/** The stored shape, unchecked: `parseRule` says what is wrong with it. */
export function fromDraft(draft: RuleDraft) {
  const texts = (rows: TextRow[]) => rows.map(({ op, value }) => ({ op, value }));
  const ids = ({ op, rows }: { op: string; rows: IdRow[] }) => ({ op, ids: rows.map((row) => row.id === "" ? null : Number(row.id)) });
  const cents = (value: string) => parseAmount(value) ?? -1;
  const conditions: Record<string, unknown> = {}, actions: Record<string, unknown> = {};
  if (draft.merchant) conditions.merchant = texts(draft.merchant);
  if (draft.description) conditions.description = texts(draft.description);
  if (draft.amount) {
    const { direction, op, value, max } = draft.amount;
    conditions.amount = { direction, op, cents: cents(value), ...(op === "between" ? { max: cents(max) } : {}) };
  }
  if (draft.category) conditions.category = ids(draft.category);
  if (draft.account) conditions.account = ids(draft.account);
  if (draft.rename !== null) actions.merchant = draft.rename;
  if (draft.setCategory !== null) actions.category = Number(draft.setCategory);
  if (draft.tags) actions.tags = draft.tags;
  if (draft.memo !== null) actions.memo = draft.memo;
  if (draft.hide) actions.hide = true;
  if (draft.review !== null) actions.review = draft.review;
  if (draft.split) {
    actions.split = {
      mode: draft.split.mode,
      // A percentage typed with two decimals is already hundredths, as cents are.
      parts: draft.split.parts.map((part) => ({ value: cents(part.value), category: Number(part.category) || null })),
    };
  }
  return { conditions, actions };
}
