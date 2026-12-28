"use client";

import { useState, useTransition } from "react";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Field } from "../../components/ui/field";
import { Modal } from "../../components/ui/modal";
import { Select } from "../../components/ui/select";
import type { CategoryChoice } from "../../lib/category-choices";
import { uncategorized } from "../../lib/finance";
import type { Named } from "../../server/transactions/choices";
import { saveBulkChange } from "./actions";
import { categorySelectOptions } from "./category-options";

type Draft = { category: string; merchant: string; setMemo: boolean; memo: string; reviewed: string; hidden: string; addTags: number[]; removeTags: number[] };

const blank: Draft = { category: "keep", merchant: "", setMemo: false, memo: "", reviewed: "", hidden: "", addTags: [], removeTags: [] };

export function BulkDialog({ mode, count, ids, everything, view, choices, tags, onClose, onDone }: {
  mode: "edit" | "delete";
  count: number;
  ids: number[];
  everything: boolean;
  view: string;
  choices: CategoryChoice[];
  tags: Named[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [draft, setDraft] = useState(blank);
  const [confirming, setConfirming] = useState(mode === "delete");
  const [error, setError] = useState<string | null>(null);
  const [saving, startTransition] = useTransition();
  const set = (change: Partial<Draft>) => { setError(null); setDraft({ ...draft, ...change }); };
  const noun = `${count} transaction${count === 1 ? "" : "s"}`;
  const names = (list: number[]) => tags.filter((tag) => list.includes(tag.id)).map((tag) => tag.name).join(", ");
  const patch: Record<string, unknown> = {};
  const summary: string[] = [];
  if (draft.category !== "keep") {
    patch.category = draft.category;
    summary.push(`Category: ${choices.find((choice) => String(choice.id) === draft.category)?.label ?? uncategorized}`);
  }
  if (draft.merchant.trim()) { patch.merchant = draft.merchant; summary.push(`Merchant: ${draft.merchant.trim()}`); }
  if (draft.setMemo) { patch.memo = draft.memo; summary.push(draft.memo.trim() ? `Memo: ${draft.memo.trim()}` : "Memo cleared"); }
  if (draft.addTags.length) { patch.addTags = draft.addTags; summary.push(`Add tags: ${names(draft.addTags)}`); }
  if (draft.removeTags.length) { patch.removeTags = draft.removeTags; summary.push(`Remove tags: ${names(draft.removeTags)}`); }
  if (draft.reviewed) { patch.reviewed = draft.reviewed === "yes"; summary.push(draft.reviewed === "yes" ? "Mark reviewed" : "Mark as needing review"); }
  if (draft.hidden) { patch.hidden = draft.hidden === "yes"; summary.push(draft.hidden === "yes" ? "Hide" : "Show"); }

  function apply() {
    const data = new FormData();
    data.set("count", String(count));
    if (everything) data.set("all", "1");
    else data.set("ids", JSON.stringify(ids));
    data.set("view", view);
    if (mode === "delete") data.set("delete", "1");
    else data.set("patch", JSON.stringify(patch));
    startTransition(async () => {
      try {
        const message = await saveBulkChange(data);
        if (message) setError(message);
        else onDone();
      } catch {
        setError("Could not save. Try again.");
      }
    });
  }

  const toggles = (label: string, key: "addTags" | "removeTags") => <fieldset>
    <legend className="text-sm">{label}</legend>
    <div className="flex flex-wrap gap-x-4">
      {tags.map((tag) => <Checkbox key={tag.id} label={tag.name} checked={draft[key].includes(tag.id)}
        onChange={(event) => set({ [key]: event.currentTarget.checked ? [...draft[key], tag.id] : draft[key].filter((id) => id !== tag.id) })} />)}
    </div>
  </fieldset>;
  const choice = (label: string, key: "reviewed" | "hidden") => <Field label={label}>
    <Select name={key} defaultValue={draft[key]} placeholder="No change" onValueChange={(value) => set({ [key]: value })}
      options={[{ value: "", label: "No change" }, { value: "yes", label: "Yes" }, { value: "no", label: "No" }]} />
  </Field>;

  return <Modal title={mode === "delete" ? `Delete ${noun}?` : confirming ? `Change ${noun}?` : `Edit ${noun}`} closeHref={onClose}>
    <div className="grid gap-3">
      {!confirming && <>
        <Field label="Category">
          <Select name="category" defaultValue={draft.category} onValueChange={(category) => set({ category })}
            options={[{ value: "keep", label: "No change" }, { value: "", label: uncategorized },
              ...categorySelectOptions(choices.filter((item) => !item.disabled))]} />
        </Field>
        <Field label="Merchant"><input value={draft.merchant} maxLength={80} placeholder="No change" onChange={(event) => set({ merchant: event.currentTarget.value })} /></Field>
        <Checkbox label="Set memo" checked={draft.setMemo} onChange={(event) => set({ setMemo: event.currentTarget.checked })} />
        {draft.setMemo && <Field label="Memo"><input value={draft.memo} maxLength={500} onChange={(event) => set({ memo: event.currentTarget.value })} /></Field>}
        {tags.length > 0 && <>{toggles("Add tags", "addTags")}{toggles("Remove tags", "removeTags")}</>}
        <div className="grid grid-cols-2 gap-3">{choice("Reviewed", "reviewed")}{choice("Hidden", "hidden")}</div>
      </>}
      {confirming && mode === "edit" && <ul className="list-disc ps-5 text-sm">{summary.map((line) => <li key={line}>{line}</li>)}</ul>}
      {mode === "delete" && <p className="text-sm">Balances they moved are put back. This cannot be undone</p>}
      {error && <p className="text-sm text-danger" role="alert">{error}</p>}
      <div className="flex gap-2">
        {!confirming && <Button size="sm" variant="primary" disabled={!summary.length} onClick={() => setConfirming(true)}>Review changes</Button>}
        {confirming && <Button size="sm" variant={mode === "delete" ? "danger" : "primary"} disabled={saving} onClick={apply}>
          {saving ? "Saving…" : mode === "delete" ? `Delete ${noun}` : `Change ${noun}`}
        </Button>}
        {confirming && mode === "edit" ? <Button size="sm" onClick={() => setConfirming(false)}>Back</Button> : <Button size="sm" onClick={onClose}>Cancel</Button>}
      </div>
    </div>
  </Modal>;
}
