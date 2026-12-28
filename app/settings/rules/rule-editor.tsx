"use client";

import { Plus, X } from "lucide-react";
import { useActionState, useEffect, useState, type ReactNode } from "react";
import { Button, ButtonLink } from "../../../components/ui/button";
import { Checkbox } from "../../../components/ui/checkbox";
import { Modal } from "../../../components/ui/modal";
import { Select } from "../../../components/ui/select";
import { Switch } from "../../../components/ui/switch";
import { fromDraft, type IdRow, type PartRow, type RuleDraft, type TextRow } from "../../../lib/rule-draft";
import { amountOps, directions, parseRule, reviewStates, setOps, splitModes, textOps } from "../../../lib/rules";
import type { Preview } from "../../../server/rules/apply";
import { previewRuleDraft, removeRule, saveRuleDraft } from "./actions";
import { RulePreview } from "./rule-preview";

type Option = { value: string; label: string };
export type EditorOptions = { categories: Option[]; accounts: Option[]; tags: { id: number; name: string }[] };

const options = (record: Record<string, string>) => Object.entries(record).map(([value, label]) => ({ value, label }));
const nextKey = (rows: { key: number }[]) => Math.max(0, ...rows.map((row) => row.key)) + 1;

/** A switch that shows its fields only while on. */
function Part({ label, on, onToggle, children }: { label: string; on: boolean; onToggle: (on: boolean) => void; children?: ReactNode }) {
  return <div className="grid gap-2 border-t border-line pt-2">
    <Switch label={label} checked={on} onChange={(event) => onToggle(event.currentTarget.checked)} />
    {on && children}
  </div>;
}

function RemoveButton({ label, disabled, onClick }: { label: string; disabled: boolean; onClick: () => void }) {
  return <button type="button" aria-label={label} disabled={disabled} onClick={onClick}
    className="grid size-9 cursor-pointer place-items-center rounded-md text-muted hover:bg-accent disabled:cursor-default disabled:opacity-30 pointer-coarse:size-11">
    <X size={14} aria-hidden="true" />
  </button>;
}

function AddButton({ children, onClick }: { children: string; onClick: () => void }) {
  return <div><Button type="button" size="sm" onClick={onClick}><Plus size={13} aria-hidden="true" />{children}</Button></div>;
}

function TextRows({ label, rows, onChange }: { label: string; rows: TextRow[]; onChange: (rows: TextRow[]) => void }) {
  const change = (key: number, next: Partial<TextRow>) => onChange(rows.map((row) => row.key === key ? { ...row, ...next } : row));
  return <>
    {rows.map((row, index) => <div key={row.key} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_auto] items-center gap-2">
      <Select name={`${label}-op`} aria-label={`${label} match ${index + 1}`} defaultValue={row.op} options={options(textOps)}
        onValueChange={(op) => change(row.key, { op: op as TextRow["op"] })} />
      <input aria-label={`${label} text ${index + 1}`} value={row.value} maxLength={200} onChange={(event) => change(row.key, { value: event.currentTarget.value })} />
      <RemoveButton label={`Remove ${label.toLowerCase()} ${index + 1}`} disabled={rows.length === 1} onClick={() => onChange(rows.filter((other) => other.key !== row.key))} />
    </div>)}
    <AddButton onClick={() => onChange([...rows, { key: nextKey(rows), op: rows.at(-1)!.op, value: "" }])}>Add value</AddButton>
  </>;
}

function IdRows({ label, value, choices, onChange }: {
  label: string;
  value: { op: string; rows: IdRow[] };
  choices: Option[];
  onChange: (value: { op: string; rows: IdRow[] }) => void;
}) {
  const { op, rows } = value;
  return <>
    <Select name={`${label}-op`} aria-label={`${label} match`} defaultValue={op} options={options(setOps)} onValueChange={(next) => onChange({ op: next, rows })} />
    {rows.map((row, index) => <div key={row.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
      <Select name={label} aria-label={`${label} ${index + 1}`} defaultValue={row.id} options={choices} placeholder={`Choose ${label.toLowerCase()}`}
        onValueChange={(id) => onChange({ op, rows: rows.map((other) => other.key === row.key ? { ...other, id } : other) })} />
      <RemoveButton label={`Remove ${label.toLowerCase()} ${index + 1}`} disabled={rows.length === 1}
        onClick={() => onChange({ op, rows: rows.filter((other) => other.key !== row.key) })} />
    </div>)}
    <AddButton onClick={() => onChange({ op, rows: [...rows, { key: nextKey(rows), id: "" }] })}>Add value</AddButton>
  </>;
}

/** The preview for the latest valid draft, asked for once typing pauses. */
function usePreview(id: number | null, rule: string, valid: boolean, overwrite: boolean) {
  const key = `${overwrite}:${rule}`;
  const [answer, setAnswer] = useState<{ key: string; result: Preview | { error: string } } | null>(null);
  useEffect(() => {
    if (!valid) return;
    let stale = false;
    const timer = setTimeout(async () => {
      const data = new FormData();
      data.set("id", String(id ?? ""));
      data.set("rule", rule);
      if (overwrite) data.set("overwrite", "1");
      let result: Preview | { error: string };
      try {
        result = await previewRuleDraft(data);
      } catch {
        result = { error: "Could not load the preview" };
      }
      if (!stale) setAnswer({ key, result });
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [id, rule, valid, overwrite, key]);
  return { result: valid ? answer?.result : undefined, loading: valid && answer?.key !== key };
}

export function RuleEditor({ id, initial, choices, closeHref }: {
  id: number | null;
  initial: RuleDraft;
  choices: EditorOptions;
  closeHref: string;
}) {
  const [draft, setDraft] = useState(initial);
  const [apply, setApply] = useState(false);
  const [overwrite, setOverwrite] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [refused, submit, saving] = useActionState(saveRuleDraft, null);
  const set = (next: Partial<RuleDraft>) => setDraft((current) => ({ ...current, ...next }));

  const built = fromDraft(draft);
  const rule = JSON.stringify(built);
  const problem = parseRule(built.conditions, built.actions).error;
  const { result, loading } = usePreview(id, rule, !problem, apply && overwrite);
  const preview = result && !("error" in result) ? result : null;
  const count = preview ? overwrite ? preview.changesEdited : preview.changes : null;
  const uncategorized = [{ value: "0", label: "Uncategorized" }, ...choices.categories];
  const firstText = (): TextRow[] => [{ key: 1, op: "contains", value: "" }];
  const parts = (next: PartRow[]) => set({ split: { ...draft.split!, parts: next } });

  return <Modal title={id === null ? "New rule" : "Edit rule"} closeHref={closeHref} wide>
    <div className="grid gap-4">
      <div className="grid grid-cols-2 items-start gap-4 compact:grid-cols-1">
        <fieldset className="grid min-w-0 gap-2">
          <legend className="mb-2 font-semibold">If</legend>
          <Part label="Merchant" on={draft.merchant !== null} onToggle={(on) => set({ merchant: on ? firstText() : null })}>
            {draft.merchant && <TextRows label="Merchant" rows={draft.merchant} onChange={(merchant) => set({ merchant })} />}
          </Part>
          <Part label="Original description" on={draft.description !== null} onToggle={(on) => set({ description: on ? firstText() : null })}>
            {draft.description && <TextRows label="Description" rows={draft.description} onChange={(description) => set({ description })} />}
          </Part>
          <Part label="Amount" on={draft.amount !== null} onToggle={(on) => set({ amount: on ? { direction: "out", op: "eq", value: "", max: "" } : null })}>
            {draft.amount && <div className="grid grid-cols-2 gap-2">
              <Select name="direction" aria-label="Amount direction" defaultValue={draft.amount.direction} options={options(directions)}
                onValueChange={(direction) => set({ amount: { ...draft.amount!, direction } })} />
              <Select name="amount-op" aria-label="Amount comparison" defaultValue={draft.amount.op} options={options(amountOps)}
                onValueChange={(op) => set({ amount: { ...draft.amount!, op } })} />
              <input inputMode="decimal" aria-label="Amount value" placeholder="0.00" value={draft.amount.value}
                onChange={(event) => set({ amount: { ...draft.amount!, value: event.currentTarget.value } })} />
              {draft.amount.op === "between" && <input inputMode="decimal" aria-label="Upper amount" placeholder="0.00" value={draft.amount.max}
                onChange={(event) => set({ amount: { ...draft.amount!, max: event.currentTarget.value } })} />}
            </div>}
          </Part>
          <Part label="Category" on={draft.category !== null} onToggle={(on) => set({ category: on ? { op: "is", rows: [{ key: 1, id: "" }] } : null })}>
            {draft.category && <IdRows label="Category" value={draft.category} choices={uncategorized} onChange={(category) => set({ category })} />}
          </Part>
          <Part label="Account" on={draft.account !== null} onToggle={(on) => set({ account: on ? { op: "is", rows: [{ key: 1, id: "" }] } : null })}>
            {draft.account && <IdRows label="Account" value={draft.account} choices={choices.accounts} onChange={(account) => set({ account })} />}
          </Part>
        </fieldset>

        <fieldset className="grid min-w-0 gap-2">
          <legend className="mb-2 font-semibold">Then</legend>
          <Part label="Rename merchant" on={draft.rename !== null} onToggle={(on) => set({ rename: on ? "" : null })}>
            <input aria-label="New merchant name" maxLength={80} value={draft.rename ?? ""} onChange={(event) => set({ rename: event.currentTarget.value })} />
          </Part>
          <Part label="Set category" on={draft.setCategory !== null} onToggle={(on) => set({ setCategory: on ? "" : null })}>
            <Select name="set-category" aria-label="New category" defaultValue={draft.setCategory ?? ""} options={choices.categories}
              placeholder="Choose a category" onValueChange={(setCategory) => set({ setCategory })} />
          </Part>
          <Part label="Add tags" on={draft.tags !== null} onToggle={(on) => set({ tags: on ? [] : null })}>
            <div className="flex flex-wrap gap-x-4">
              {choices.tags.map((tag) => <Checkbox key={tag.id} label={tag.name} checked={draft.tags?.includes(tag.id) ?? false}
                onChange={(event) => set({ tags: event.currentTarget.checked ? [...draft.tags!, tag.id] : draft.tags!.filter((other) => other !== tag.id) })} />)}
              {choices.tags.length === 0 && <ButtonLink href="/settings/tags?add=1" size="sm">Add a tag</ButtonLink>}
            </div>
          </Part>
          <Part label="Set memo" on={draft.memo !== null} onToggle={(on) => set({ memo: on ? "" : null })}>
            <input aria-label="New memo" maxLength={500} value={draft.memo ?? ""} onChange={(event) => set({ memo: event.currentTarget.value })} />
          </Part>
          <Part label="Hide" on={draft.hide} onToggle={(hide) => set({ hide })} />
          <Part label="Set review state" on={draft.review !== null} onToggle={(on) => set({ review: on ? "reviewed" : null })}>
            <Select name="review" aria-label="Review state" defaultValue={draft.review ?? "reviewed"} options={options(reviewStates)}
              onValueChange={(review) => set({ review })} />
          </Part>
          <Part label="Split" on={draft.split !== null}
            onToggle={(on) => set({ split: on ? { mode: "percent", parts: [{ key: 1, value: "50", category: "0" }, { key: 2, value: "50", category: "0" }] } : null })}>
            {draft.split && <>
              <Select name="split-mode" aria-label="Split by" defaultValue={draft.split.mode} options={options(splitModes)}
                onValueChange={(mode) => set({ split: { ...draft.split!, mode } })} />
              {draft.split.parts.map((part, index) => <div key={part.key} className="grid grid-cols-[5.5rem_minmax(0,1fr)_auto] items-center gap-2">
                <input inputMode="decimal" className="text-right tabular-nums" value={part.value}
                  aria-label={`Part ${index + 1} ${draft.split!.mode === "percent" ? "percentage" : "amount"}`}
                  onChange={(event) => parts(draft.split!.parts.map((other) => other.key === part.key ? { ...other, value: event.currentTarget.value } : other))} />
                <Select name="part-category" aria-label={`Part ${index + 1} category`} defaultValue={part.category} options={uncategorized}
                  onValueChange={(category) => parts(draft.split!.parts.map((other) => other.key === part.key ? { ...other, category } : other))} />
                <RemoveButton label={`Remove part ${index + 1}`} disabled={draft.split!.parts.length <= 2}
                  onClick={() => parts(draft.split!.parts.filter((other) => other.key !== part.key))} />
              </div>)}
              <AddButton onClick={() => parts([...draft.split!.parts, { key: nextKey(draft.split!.parts), value: "", category: "0" }])}>Add part</AddButton>
            </>}
          </Part>
        </fieldset>
      </div>

      <section aria-label="Matching transactions" aria-busy={loading} className="grid gap-1 rounded-lg border border-line p-3">
        <p className="text-sm font-medium" role="status">
          {problem ?? (result && "error" in result ? result.error
            : preview ? `${preview.matches.toLocaleString("en-US")} matching transaction${preview.matches === 1 ? "" : "s"}${preview.matches > preview.rows.length ? `, first ${preview.rows.length} shown` : ""}`
              : "Checking…")}
        </p>
        {preview && !problem && <RulePreview preview={preview} />}
      </section>

      <form action={submit} className="grid gap-2">
        <input type="hidden" name="id" value={id ?? ""} />
        <input type="hidden" name="rule" value={rule} />
        <Checkbox name="apply" checked={apply} onChange={(event) => setApply(event.currentTarget.checked)}
          label={count === null || loading ? "Apply to existing transactions" : `Apply to ${count.toLocaleString("en-US")} existing transaction${count === 1 ? "" : "s"}`} />
        {apply && <Checkbox name="overwrite" label="Also change ones I edited" checked={overwrite} onChange={(event) => setOverwrite(event.currentTarget.checked)} />}
        {refused && <p className="text-sm text-danger" role="alert">{refused}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" size="sm" disabled={saving || Boolean(problem)}>{saving ? "Saving…" : "Save rule"}</Button>
          <ButtonLink href={closeHref} size="sm">Cancel</ButtonLink>
        </div>
      </form>
      {id !== null && <form action={removeRule} className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3">
        <input type="hidden" name="id" value={id} />
        {confirming ? <>
          <Button type="submit" size="sm" variant="danger">Delete for good</Button>
          <Button type="button" size="sm" onClick={() => setConfirming(false)}>Keep</Button>
        </> : <Button type="button" size="sm" onClick={() => setConfirming(true)}>Delete rule</Button>}
      </form>}
    </div>
  </Modal>;
}
