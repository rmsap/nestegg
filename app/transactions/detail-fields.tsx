"use client";

import { Check, Eye, EyeOff, RotateCcw, Trash2 } from "lucide-react";
import Link from "next/link";
import { useOptimistic, useState, useTransition, type ReactNode } from "react";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Field } from "../../components/ui/field";
import { dateWords } from "../../lib/dates";
import { money } from "../../lib/finance";
import type { AccountChoice, Named } from "../../server/transactions/choices";
import type { Detail } from "../../server/transactions/queries";
import { removeTransaction, saveTransactionField } from "./actions";
import { AlwaysDoThis } from "./always-do-this";

/** Saves one field and keeps its failure beside it. */
function useSave(id: number) {
  const [error, setError] = useState<string | null>(null);
  const [saving, startTransition] = useTransition();
  function save(field: string, values: string | string[], extra: Record<string, string> = {}, optimistic?: () => void, saved?: () => void) {
    const data = new FormData();
    data.set("transaction", String(id));
    data.set("field", field);
    for (const value of [values].flat()) data.append("value", value);
    for (const [name, value] of Object.entries(extra)) data.set(name, value);
    startTransition(async () => {
      setError(null);
      optimistic?.();
      try {
        const message = await saveTransactionField(data);
        setError(message);
        if (!message) saved?.();
      } catch {
        setError("Could not save. Try again.");
      }
    });
  }
  const status: ReactNode = <>
    {saving && <small className="block text-muted" role="status">Saving…</small>}
    {error && <small className="block text-danger" role="alert">{error}</small>}
  </>;
  return { save, saving, status };
}

const readOnly = (label: string, value: string) => <div className="grid gap-1">
  <span className="text-sm text-muted">{label}</span>
  <span className="wrap-anywhere">{value}</span>
</div>;

export function ReviewToggles({ id, reviewed, hidden }: { id: number; reviewed: boolean; hidden: boolean }) {
  const { save, saving, status } = useSave(id);
  return <div className="flex flex-wrap items-center justify-end gap-2">
    <Button size="sm" aria-pressed={reviewed} disabled={saving} onClick={() => save("reviewed", reviewed ? "0" : "1")}>
      <Check size={14} aria-hidden="true" />{reviewed ? "Reviewed" : "Mark reviewed"}
    </Button>
    <Button size="sm" aria-pressed={hidden} disabled={saving} onClick={() => save("hidden", hidden ? "0" : "1")}>
      {hidden ? <Eye size={14} aria-hidden="true" /> : <EyeOff size={14} aria-hidden="true" />}{hidden ? "Unhide" : "Hide"}
    </Button>
    {status}
  </div>;
}

export function MerchantField({ id, name }: { id: number; name: string }) {
  const [value, setValue] = useState(name);
  const { save, saving, status } = useSave(id);
  const [renamed, setRenamed] = useState<{ when: string; rename: string } | null>(null);
  const changed = value.trim() !== name && value.trim() !== "";
  const rename = (extra: Record<string, string> = {}) => {
    const next = value.trim(), when = name;
    setValue(next);
    save("merchant", next, extra, undefined, () => setRenamed({ when, rename: next }));
  };
  return <div>
    <Field label="Merchant"><input value={value} maxLength={80} onChange={(event) => setValue(event.currentTarget.value)} /></Field>
    {changed && <div className="mt-2 flex flex-wrap gap-2">
      <Button size="sm" disabled={saving} onClick={() => rename()}>Rename this one</Button>
      <Button size="sm" disabled={saving} onClick={() => rename({ everywhere: "1" })}>Rename everywhere</Button>
    </div>}
    {status}
    {renamed && !changed && <div className="mt-2"><AlwaysDoThis query={renamed} /></div>}
  </div>;
}

export function AmountDateFields({ detail, accounts }: { detail: Detail; accounts: AccountChoice[] }) {
  const manual = detail.source === "manual" && detail.split_parent_id === null;
  const part = detail.split_parent_id !== null;
  const date = useSave(detail.id), amount = useSave(detail.id), account = useSave(detail.id);
  const [value, setValue] = useState((Math.abs(detail.amount_cents) / 100).toFixed(2));
  const [direction, setDirection] = useState(detail.amount_cents > 0 ? "in" : "out");
  const commit = (nextDirection = direction) => {
    const unchanged = value === (Math.abs(detail.amount_cents) / 100).toFixed(2) && nextDirection === (detail.amount_cents > 0 ? "in" : "out");
    if (!unchanged) amount.save("amount", value, { direction: nextDirection });
  };
  return <>
    {part ? readOnly("Date", dateWords(detail.date)) : <div>
      <Field label="Date">
        <input key={detail.date} type="date" min="1950-01-01" defaultValue={detail.date} disabled={date.saving}
          onBlur={(event) => { if (event.currentTarget.value && event.currentTarget.value !== detail.date) date.save("date", event.currentTarget.value); }} />
      </Field>
      {!manual && detail.date !== detail.synced_date && <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
        Synced as {dateWords(detail.synced_date)}
        <Button size="sm" disabled={date.saving} onClick={() => date.save("date", "")}><RotateCcw size={13} aria-hidden="true" />Reset date</Button>
      </div>}
      {date.status}
    </div>}
    {manual ? <>
      <div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Amount"><input inputMode="decimal" value={value} onChange={(event) => setValue(event.currentTarget.value)} onBlur={() => commit()} /></Field>
          <Field label="Direction">
            <select value={direction} onChange={(event) => { setDirection(event.currentTarget.value); commit(event.currentTarget.value); }}>
              <option value="out">Money out</option><option value="in">Money in</option>
            </select>
          </Field>
        </div>
        {amount.status}
      </div>
      <div>
        <Field label="Account">
          <select key={detail.account_id} defaultValue={detail.account_id} disabled={account.saving}
            onChange={(event) => account.save("account", event.currentTarget.value)}>
            {accounts.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </Field>
        {account.status}
      </div>
    </> : <div className="grid grid-cols-2 gap-3">
      {readOnly("Amount", money(detail.amount_cents))}
      {readOnly("Account", detail.account)}
    </div>}
  </>;
}

export function MemoField({ id, memo }: { id: number; memo: string | null }) {
  const { save, status } = useSave(id);
  return <div>
    <Field label="Memo">
      <textarea key={memo ?? ""} defaultValue={memo ?? ""} rows={3} maxLength={500}
        onBlur={(event) => { if (event.currentTarget.value.trim() !== (memo ?? "")) save("memo", event.currentTarget.value); }} />
    </Field>
    {status}
  </div>;
}

export function TagField({ id, tags, chosen }: { id: number; tags: Named[]; chosen: number[] }) {
  const { save, saving, status } = useSave(id);
  const [shown, show] = useOptimistic(chosen);
  return <fieldset>
    <legend className="flex w-full items-center justify-between gap-2 text-sm">Tags <Link href="/settings/tags">Manage tags</Link></legend>
    <div className="flex flex-wrap gap-x-4">
      {tags.map((tag) => <Checkbox key={tag.id} label={tag.name} checked={shown.includes(tag.id)} disabled={saving}
        onChange={(event) => {
          const next = event.currentTarget.checked ? [...shown, tag.id] : shown.filter((other) => other !== tag.id);
          save("tags", next.map(String), {}, () => show(next));
        }} />)}
    </div>
    {status}
  </fieldset>;
}

export function DeleteButton({ id, view }: { id: number; view: string }) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, startTransition] = useTransition();
  return <div className="flex flex-wrap items-center gap-2">
    {!confirming && <Button size="sm" onClick={() => setConfirming(true)}><Trash2 size={14} aria-hidden="true" />Delete transaction</Button>}
    {confirming && <>
      <Button size="sm" variant="danger" disabled={saving} onClick={() => {
        const data = new FormData();
        data.set("transaction", String(id));
        data.set("view", view);
        startTransition(async () => setError(await removeTransaction(data) ?? null));
      }}>Delete for good</Button>
      <Button size="sm" onClick={() => setConfirming(false)}>Keep</Button>
    </>}
    {error && <small className="basis-full text-danger" role="alert">{error}</small>}
  </div>;
}
