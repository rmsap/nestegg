"use client";

import { Keyboard } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useState, useTransition } from "react";
import { Amount } from "../../components/ui/amount";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import type { CategoryChoice } from "../../lib/category-choices";
import type { GoalChoice } from "../../server/goals/goals";
import type { Named } from "../../server/transactions/choices";
import type { Transaction } from "../../server/transactions/queries";
import { saveTransactionReview } from "./actions";
import { BulkDialog } from "./bulk-dialog";
import { TransactionRow } from "./transaction-row";

export type Day = { date: string; net: number; rows: Transaction[] };

const dayFormat = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const typing = "input, textarea, select, [contenteditable], [role=dialog], [role=listbox], [data-picker], [data-row-panel]";

export function LedgerList({ days, viewHref, view, total, selecting, review, choices, goals, tags }: {
  days: Day[];
  /** The current list, for links that add to it. */
  viewHref: string;
  /** The filter as a query string, for changes to every match. */
  view: string;
  total: number;
  selecting: boolean;
  /** Turns on the keyboard shortcuts of the review queue. */
  review: boolean;
  choices: CategoryChoice[];
  goals: GoalChoice[];
  tags: Named[];
}) {
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [everything, setEverything] = useState(false);
  const [dialog, setDialog] = useState<"edit" | "delete" | null>(null);
  const [cursor, setCursor] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const router = useRouter();
  const rows = days.flatMap((day) => day.rows);
  const ids = rows.filter((row) => picked.has(row.id)).map((row) => row.id);
  const count = everything ? total : ids.length;
  const active = review && !selecting ? rows[Math.min(cursor, rows.length - 1)] : undefined;
  const href = (id: number) => `${viewHref}${viewHref.includes("?") ? "&" : "?"}transaction=${id}`;

  const shortcut = useEffectEvent((event: KeyboardEvent) => {
    if (!active || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (document.querySelector("[role=dialog]") || (event.target instanceof Element && event.target.closest(typing))) return;
    const move = (step: number) => {
      const next = Math.max(0, Math.min(rows.indexOf(active) + step, rows.length - 1));
      setCursor(next);
      document.querySelector(`[data-row="${rows[next].id}"]`)?.scrollIntoView({ block: "nearest" });
    };
    if (event.key === "j") move(1);
    else if (event.key === "k") move(-1);
    else if (event.key === "c") document.querySelector<HTMLButtonElement>(`[data-row="${active.id}"] [data-picker]`)?.click();
    else if (event.key === "e") router.push(href(active.id), { scroll: false });
    else if (event.key === "r" && !event.repeat) {
      const data = new FormData();
      data.set("transaction", String(active.id));
      startTransition(async () => {
        setError(null);
        try {
          setError(await saveTransactionReview(data));
        } catch {
          setError("Could not save. Try again.");
        }
      });
    } else return;
    event.preventDefault();
  });

  useEffect(() => {
    if (!review) return;
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, [review]);

  function pick(id: number, checked: boolean) {
    const next = new Set(everything ? rows.map((row) => row.id) : picked);
    if (checked) next.add(id);
    else next.delete(id);
    setEverything(false);
    setPicked(next);
  }

  function clear() {
    setPicked(new Set());
    setEverything(false);
  }

  return <>
    {selecting && <div className="sticky top-0 z-20 flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-surface py-2" role="group" aria-label="Selection">
      <Checkbox label="Select page" checked={rows.length > 0 && (everything || ids.length === rows.length)}
        onChange={(event) => { setEverything(false); setPicked(new Set(event.currentTarget.checked ? rows.map((row) => row.id) : [])); }} />
      {total > rows.length && !everything && <Button size="sm" onClick={() => setEverything(true)}>Select all {total} matching</Button>}
      <span className="text-sm font-medium tabular-nums" role="status">{count} selected</span>
      <div className="ms-auto flex gap-2">
        {count > 0 && <Button size="sm" onClick={clear}>Clear</Button>}
        <Button size="sm" variant="primary" disabled={!count} onClick={() => setDialog("edit")}>Edit</Button>
        <Button size="sm" disabled={!count} onClick={() => setDialog("delete")}>Delete</Button>
      </div>
    </div>}
    {review && !selecting && <details className="py-2 text-sm">
      <summary className="flex w-fit cursor-pointer items-center gap-2 text-muted pointer-coarse:min-h-11"><Keyboard size={15} aria-hidden="true" />Shortcuts</summary>
      <dl className="mt-2 grid w-fit grid-cols-[auto_auto] gap-x-4 gap-y-1 rounded-lg border border-line bg-inset p-3">
        {[["j", "Next"], ["k", "Previous"], ["r", "Mark reviewed"], ["c", "Change category"], ["e", "Open"]].map(([key, label]) =>
          <div key={key} className="contents"><dt><kbd className="rounded border border-control px-1.5">{key}</kbd></dt><dd>{label}</dd></div>)}
      </dl>
    </details>}
    {error && <p className="py-1 text-sm text-danger" role="alert">{error}</p>}
    {days.map((day) => <section key={day.date} aria-label={dayFormat.format(new Date(day.date))}>
      <header className="flex items-center justify-between gap-3 border-t border-line bg-inset px-2 py-1 text-sm text-muted">
        <h2 className="text-sm! font-medium!">{dayFormat.format(new Date(day.date))}</h2>
        {day.net !== 0 && <Amount cents={day.net} className="pe-9 text-muted!" />}
      </header>
      {day.rows.map((row) => {
        const canSpend = row.kind === "expense" && !row.pending && row.amount_cents < 0;
        return <TransactionRow key={row.id} transaction={row} href={href(row.id)} categoryChoices={choices} active={row.id === active?.id}
          goalChoices={goals.filter(({ accountId }) => canSpend && (row.account_kind === "credit_card" || accountId === row.account_id))}
          selection={selecting ? { checked: everything || picked.has(row.id), onChange: (checked) => pick(row.id, checked) } : undefined} />;
      })}
    </section>)}
    {dialog && <BulkDialog mode={dialog} count={count} ids={ids} everything={everything} view={view} choices={choices} tags={tags}
      onClose={() => setDialog(null)} onDone={() => { setDialog(null); clear(); }} />}
  </>;
}
