"use client";

import { Split, X } from "lucide-react";
import { useState, useTransition } from "react";
import { Button } from "../../components/ui/button";
import { Select } from "../../components/ui/select";
import type { CategoryChoice } from "../../lib/category-choices";
import { money, parseAmount, uncategorized } from "../../lib/finance";
import { evenParts, maxParts, minParts } from "../../lib/splits";
import type { Part } from "../../server/transactions/queries";
import { saveTransactionSplit } from "./actions";
import { categorySelectOptions } from "./category-options";

type Draft = { key: number; id?: number; amount: string; category: string; memo: string };

const decimal = (cents: number) => (Math.abs(cents) / 100).toFixed(2);

export function SplitEditor({ parentId, total, category, parts, choices }: {
  parentId: number;
  total: number;
  /** What a new part starts with. */
  category: number | null;
  parts: Part[];
  choices: CategoryChoice[];
}) {
  const saved = (): Draft[] => parts.map((part) => ({
    key: part.id, id: part.id, amount: decimal(part.amount_cents), category: String(part.category_id ?? ""), memo: part.memo ?? "",
  }));
  const fresh = (key: number, cents: number): Draft => ({ key, amount: decimal(cents), category: String(category ?? ""), memo: "" });
  const [draft, setDraft] = useState<Draft[] | null>(() => parts.length ? saved() : null);
  const [error, setError] = useState<string | null>(null);
  const [saving, startTransition] = useTransition();
  const used = (draft ?? []).reduce((sum, part) => sum + (parseAmount(part.amount) ?? 0), 0);
  const left = Math.abs(total) - used;
  const change = (key: number, next: Partial<Draft>) => {
    setError(null);
    setDraft((current) => current && current.map((part) => part.key === key ? { ...part, ...next } : part));
  };
  const nextKey = () => Math.max(0, ...(draft ?? []).map((part) => part.key)) + 1;

  function send(extra: Record<string, string>, done: () => void) {
    const data = new FormData();
    data.set("transaction", String(parentId));
    data.set("direction", total > 0 ? "in" : "out");
    for (const [name, value] of Object.entries(extra)) data.set(name, value);
    startTransition(async () => {
      setError(null);
      try {
        const message = await saveTransactionSplit(data);
        if (message) setError(message);
        else done();
      } catch {
        setError("Could not save the split. Try again.");
      }
    });
  }

  if (!draft) return <div>
    <Button size="sm" onClick={() => setDraft(evenParts(Math.abs(total), 2).map((cents, index) => fresh(index + 1, cents)))}>
      <Split size={14} aria-hidden="true" />Split
    </Button>
  </div>;

  return <fieldset className="grid gap-2 rounded-lg border border-line p-3">
    <legend className="px-1 text-sm font-medium">Split of {money(total)}</legend>
    {draft.map((part, index) => <div key={part.key} className="grid grid-cols-[7rem_minmax(0,1fr)_auto] gap-2">
      <input inputMode="decimal" aria-label={`Part ${index + 1} amount`} value={part.amount} className="text-right tabular-nums"
        onChange={(event) => change(part.key, { amount: event.currentTarget.value })} />
      <Select name={`part-${part.key}`} aria-label={`Part ${index + 1} category`} defaultValue={part.category} placeholder={uncategorized}
        options={[{ value: "", label: uncategorized },
          ...categorySelectOptions(choices.filter((choice) => !choice.disabled || String(choice.id) === part.category))]}
        onValueChange={(value) => change(part.key, { category: value })} />
      <button type="button" aria-label={`Remove part ${index + 1}`} disabled={draft.length <= minParts}
        className="grid size-9 cursor-pointer place-items-center rounded-md text-muted hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40 pointer-coarse:size-11"
        onClick={() => setDraft(draft.filter((other) => other.key !== part.key))}>
        <X size={14} aria-hidden="true" />
      </button>
      <input aria-label={`Part ${index + 1} memo`} placeholder="Memo (optional)" maxLength={500} value={part.memo} className="col-span-full"
        onChange={(event) => change(part.key, { memo: event.currentTarget.value })} />
    </div>)}
    <p className={`text-sm tabular-nums ${left ? "text-danger" : "text-muted"}`} role="status">
      {left === 0 ? "Adds up" : left > 0 ? `${money(left)} left to assign` : `${money(-left)} too much`}
    </p>
    <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={draft.length >= maxParts} onClick={() => setDraft([...draft, fresh(nextKey(), Math.max(left, 0))])}>Add part</Button>
      <Button size="sm" onClick={() => setDraft(evenParts(Math.abs(total), draft.length).map((cents, index) => ({ ...draft[index], amount: decimal(cents) })))}>
        Split evenly
      </Button>
    </div>
    {error && <p className="text-sm text-danger" role="alert">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="primary" disabled={saving || left !== 0}
        onClick={() => send({ parts: JSON.stringify(draft) }, () => {})}>{saving ? "Saving…" : "Save split"}</Button>
      {parts.length > 0
        ? <Button size="sm" disabled={saving} onClick={() => send({ unsplit: "1" }, () => setDraft(null))}>Unsplit</Button>
        : <Button size="sm" onClick={() => { setDraft(null); setError(null); }}>Cancel</Button>}
    </div>
  </fieldset>;
}
