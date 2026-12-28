"use client";

import { ChevronRight, EyeOff, Split, StickyNote, Target } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, useTransition } from "react";
import { Amount } from "../../components/ui/amount";
import { Button } from "../../components/ui/button";
import { CategoryIcon } from "../../components/ui/category-icon";
import { Checkbox } from "../../components/ui/checkbox";
import { Mark } from "../../components/ui/mark";
import type { CategoryChoice } from "../../lib/category-choices";
import { uncategorized } from "../../lib/finance";
import type { GoalChoice } from "../../server/goals/goals";
import type { Transaction } from "../../server/transactions/queries";
import { saveTransactionReview } from "./actions";
import { CategoryChip } from "./category-chip";
import { CategoryOptions } from "./category-options";
import { GoalSpendPicker } from "./goal-spend-picker";

const dateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const expansionCard = "col-span-full mt-1 rounded-lg border border-line bg-inset p-2.5 ms-16 compact:ms-0 compact:row-start-3";
const iconButton = "grid size-7 cursor-pointer place-items-center rounded-md text-muted hover:bg-accent hover:text-ink pointer-coarse:size-11";

export function TransactionRow({ transaction, href, categoryChoices, goalChoices, showDate, selection, active }: {
  transaction: Transaction;
  /** Opens the transaction's panel. */
  href: string;
  categoryChoices?: CategoryChoice[];
  goalChoices?: GoalChoice[];
  showDate?: boolean;
  selection?: { checked: boolean; onChange: (checked: boolean) => void };
  /** The row the keyboard is on. */
  active?: boolean;
}) {
  const [expansion, setExpansion] = useState<"memo" | "review" | "goal" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, startTransition] = useTransition();
  const router = useRouter();
  const reviewTrigger = useRef<HTMLButtonElement>(null);
  const memoTrigger = useRef<HTMLButtonElement>(null);
  const goalTrigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const { id, merchant, account, date, category, category_id, category_icon, pending, reviewed, memo, tags } = transaction;
  const needsReview = Boolean(categoryChoices) && !reviewed;
  // A panel whose reason has gone, such as a review that is done, closes with it.
  const open = expansion === "review" && !needsReview ? null : expansion === "memo" && !memo ? null : expansion;
  const showGoal = goalChoices && (transaction.goal_name || goalChoices.length > 0);
  const toggle = (next: "memo" | "review" | "goal") => {
    if (saving) return;
    setError(null);
    setExpansion(open === next ? null : next);
  };

  function save(data: FormData) {
    if (saving) return;
    startTransition(async () => {
      setError(null);
      try {
        const message = await saveTransactionReview(data);
        if (message) setError(message);
        else setExpansion(null);
      } catch {
        setError("Could not save the transaction changes. Try again.");
      }
    });
  }

  return <div data-row={id} aria-current={active ? "true" : undefined}
    className="grid cursor-pointer grid-cols-[1.5rem_2rem_minmax(0,1.4fr)_minmax(0,1.2fr)_minmax(0,1fr)_7rem_7.5rem_1.75rem] items-center gap-x-2.5 gap-y-1 border-t border-line px-1 py-1.5 wrap-anywhere hover:bg-inset aria-[current=true]:bg-accent max-lg:grid-cols-[1.5rem_2rem_minmax(0,1.2fr)_minmax(9rem,1.2fr)_3rem_7rem_1.75rem] pointer-coarse:max-lg:grid-cols-[1.5rem_2rem_minmax(0,1.2fr)_minmax(0,1.2fr)_auto_7rem_2.75rem] compact:grid-cols-[1.5rem_minmax(0,1fr)_auto_1.75rem]"
    onClick={(event) => {
      if (event.target instanceof Element && !event.target.closest("button, a, input, select, label, [data-row-panel], [data-popover]") &&
        !window.getSelection()?.toString()) router.push(href, { scroll: false });
    }}
    onKeyDown={(event) => {
      if (event.defaultPrevented || event.key !== "Escape" || saving || !open) return;
      event.preventDefault();
      setExpansion(null);
      ({ memo: memoTrigger, review: reviewTrigger, goal: goalTrigger })[open].current?.focus();
    }}>
    <div className="grid place-items-center compact:col-start-1 compact:row-start-1">
      {selection ? <Checkbox label={`Select ${merchant}`} labelHidden checked={selection.checked}
        onChange={(event) => selection.onChange(event.currentTarget.checked)} />
        : needsReview && <button type="button" ref={reviewTrigger} className="grid size-6 cursor-pointer place-items-center rounded-full hover:bg-accent pointer-coarse:size-11"
          aria-label={`Review ${merchant}`} title="Needs review" aria-expanded={open === "review"}
          aria-controls={open === "review" ? panelId : undefined} onClick={() => toggle("review")}>
          <span aria-hidden="true" className="size-2 rounded-full bg-caution-fill" />
        </button>}
    </div>
    <span className="compact:hidden"><Mark name={merchant} /></span>
    <div className="min-w-0 compact:col-start-2 compact:row-start-1">
      <Link href={href} scroll={false} className="font-medium text-ink! hover:underline">{merchant}</Link>
      {showDate && <span className="block text-sm text-muted">{dateFormat.format(new Date(date))}</span>}
    </div>
    <div className="flex min-w-0 items-center compact:col-start-2 compact:row-start-2">
      {categoryChoices
        ? <CategoryChip transactionId={id} merchant={merchant} categoryId={category_id} emptyLabel={category} emptyIcon={category_icon}
          choices={categoryChoices} />
        : <span className="flex items-center gap-2 text-sm">
          <CategoryIcon icon={category_icon} color={transaction.category_color ?? undefined} size="sm" />{category}
        </span>}
    </div>
    <span className="min-w-0 text-sm text-muted max-lg:hidden compact:col-start-2 compact:row-start-3 compact:block">
      {account}{pending ? " · Pending" : ""}
    </span>
    <div className="flex items-center justify-end gap-0.5 compact:col-start-3 compact:row-start-2">
      {tags.map((tag) => <span key={tag.id} title={tag.name} className="size-2.5 rounded-full" style={{ background: tag.color }}>
        <span className="sr-only">Tagged {tag.name}</span>
      </span>)}
      {transaction.split_parent_id !== null && <span title="Split" className="grid size-7 place-items-center text-muted">
        <Split size={15} aria-hidden="true" /><span className="sr-only">Split</span>
      </span>}
      {Boolean(transaction.hidden) && <span title="Hidden" className="grid size-7 place-items-center text-muted">
        <EyeOff size={15} aria-hidden="true" /><span className="sr-only">Hidden</span>
      </span>}
      {memo && <button type="button" ref={memoTrigger} className={iconButton} aria-label={`${open === "memo" ? "Hide" : "Show"} memo for ${merchant}`}
        aria-expanded={open === "memo"} aria-controls={open === "memo" ? panelId : undefined} onClick={() => toggle("memo")}>
        <StickyNote size={15} aria-hidden="true" />
      </button>}
      {showGoal && <button type="button" ref={goalTrigger} aria-expanded={open === "goal"} aria-controls={open === "goal" ? panelId : undefined}
        aria-label={transaction.goal_name ? `Goal funds for ${merchant}` : `Use goal funds for ${merchant}`}
        title={transaction.goal_name ?? "Use goal funds"} disabled={saving}
        className={`${iconButton} ${transaction.goal_name ? "bg-accent text-primary-text!" : ""}`} onClick={() => toggle("goal")}>
        <Target size={15} aria-hidden="true" />
      </button>}
    </div>
    <strong className="text-right font-medium compact:col-start-3 compact:row-start-1"><Amount cents={transaction.amount_cents} /></strong>
    <Link href={href} scroll={false} aria-label={`Open ${merchant}`}
      className="grid size-7 place-items-center rounded-md text-muted! hover:bg-accent compact:col-start-4 compact:row-start-1 pointer-coarse:size-11">
      <ChevronRight size={16} aria-hidden="true" />
    </Link>
    {open === "memo" && <div id={panelId} data-row-panel className={`${expansionCard} cursor-text`}>
      <strong>Memo</strong>
      <p className="mt-1 whitespace-pre-wrap">{memo}</p>
    </div>}
    {open === "review" && <form id={panelId} data-row-panel className={`${expansionCard} flex min-w-0 cursor-auto flex-wrap items-center gap-2`}
      onSubmit={(event) => {
        event.preventDefault();
        save(new FormData(event.currentTarget));
      }}>
      <input type="hidden" name="transaction" value={id} />
      {categoryChoices && <select name="category" aria-label="Category" className="max-w-[min(220px,100%)] flex-[1_1_140px]"
        defaultValue={String(category_id ?? "")} disabled={saving}>
        <option value="">{uncategorized}</option>
        <CategoryOptions choices={categoryChoices.filter((choice) => !choice.disabled || choice.id === category_id)} value={(choice) => choice.id} />
      </select>}
      <input type="text" name="memo" className="flex-[3_1_160px]" aria-label="Memo (optional)" placeholder="Memo (optional)"
        defaultValue={memo ?? ""} maxLength={500} disabled={saving} />
      <Button type="submit" variant="primary" className="ms-auto" disabled={saving}>{saving ? "Saving…" : "Categorize"}</Button>
      {error && <small className="basis-full text-danger" role="alert">{error}</small>}
    </form>}
    {goalChoices && showGoal && open === "goal" && <div id={panelId} data-row-panel className={`${expansionCard} cursor-auto`}>
      <GoalSpendPicker transaction={transaction} choices={goalChoices} onSaved={() => setExpansion((current) => current === "goal" ? null : current)} />
    </div>}
  </div>;
}
