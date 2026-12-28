"use client";

import { Ellipsis } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { Button } from "../../components/ui/button";
import { Field } from "../../components/ui/field";
import { InlineEdit } from "../../components/ui/inline-edit";
import { ProgressBar } from "../../components/ui/progress-bar";
import { money } from "../../lib/finance";
import { deleteCategory, saveCategory } from "./actions";
import { columns, Figure, Remaining } from "./figures";

type Choice = { id: number; name: string };

export type RowData = {
  id: number; name: string; color: string; parentId: number | null; system: boolean; activity: number;
  limit: number | null; planned: number | null; fromChildren: boolean; setAside: number | null; unallocated: number | null;
  actual: number; carry: number; rolls: boolean; remaining: number; income: boolean; href: string;
  parentChoices: Choice[]; replacements: Choice[]; hasChildren: boolean;
};

export function CategoryRow({ row, month, depth, pace, group }: {
  row: RowData;
  month: string;
  depth: number;
  /** How far through the month it is, in the current month only. */
  pace?: number;
  /** A group's own row, which carries its subtotals. */
  group?: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [saving, startTransition] = useTransition();
  const menu = useRef<HTMLDetailsElement>(null);
  const { id, name, planned, actual, carry, income } = row;

  useEffect(() => {
    function dismiss(event: PointerEvent) {
      if (menu.current?.open && event.target instanceof Node && !menu.current.contains(event.target)) {
        menu.current.open = false;
      }
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, []);

  async function save(field: string, value: string) {
    const form = new FormData();
    form.set("month", month);
    form.set("category", String(id));
    form.set("field", field);
    form.set("value", value);
    return saveCategory(form);
  }

  function saveControl(field: string, value: string) {
    startTransition(async () => {
      setError(null);
      try {
        setError(await save(field, value));
      } catch {
        setError("Could not save. Try again.");
      }
    });
  }

  const budgeted = planned !== null || row.rolls || carry !== 0;

  return <div className="border-t border-line px-3 py-1.5">
    <div className={columns}>
      <div className="flex min-w-0 items-center gap-1 compact:col-span-3" style={{ paddingInlineStart: depth * 16 }}>
        <label className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-md hover:bg-accent pointer-coarse:size-11">
          <input type="color" aria-label={`${name} color`} title={`${name} color`}
            className="size-3 cursor-pointer overflow-hidden rounded-full! p-0! [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-full [&::-webkit-color-swatch]:border-0 [&::-moz-color-swatch]:rounded-full [&::-moz-color-swatch]:border-0"
            key={row.color} defaultValue={row.color} disabled={saving}
            onBlur={(event) => {
              if (event.currentTarget.value !== row.color) saveControl("color", event.currentTarget.value);
            }} />
        </label>
        <h3 className={`min-w-0 text-[.9375rem] ${group ? "font-semibold" : "font-normal"}`} aria-label={name}>
          <InlineEdit label={`${name} name`} value={name} maxLength={60} required
            className="min-w-0 max-w-full" onSave={(value) => save("name", value)}>
            {name}
          </InlineEdit>
        </h3>
      </div>
      <Figure label="Budget" className="compact:row-start-2">
        <InlineEdit label={`${name} monthly limit`}
          value={row.limit === null ? "" : (row.limit / 100).toFixed(2)}
          type="number" min="0" max="1000000" step="0.01" placeholder="Auto"
          className={`text-right compact:text-left pointer-coarse:min-h-11 ${planned === null ? "text-muted" : ""}`}
          inputClassName="min-w-[8ch]! [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          onSave={(value) => save("limit", value)}>
          {planned === null ? "No budget" : money(planned)}
        </InlineEdit>
      </Figure>
      <Figure label="Actual" className="compact:row-start-2">
        <Link href={row.href} aria-label={`${name} transactions, ${money(actual)}`} className="rounded-sm text-ink hover:underline">{money(actual)}</Link>
      </Figure>
      <Figure label="Remaining" className="compact:col-span-2 compact:row-start-2">
        {budgeted ? <Remaining cents={row.remaining} income={income} /> : <span className="text-muted">—</span>}
      </Figure>
      <details ref={menu} className="relative justify-self-end compact:col-start-4 compact:row-start-1" onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
      }} onKeyDown={(event) => {
        if (event.key === "Escape" && menu.current) {
          menu.current.open = false;
          menu.current.querySelector("summary")?.focus();
        }
      }}>
        <summary aria-label={`Options for ${name}`}
          className="grid size-7 cursor-pointer list-none place-items-center rounded-md text-muted hover:bg-accent pointer-coarse:size-11 [&::-webkit-details-marker]:hidden">
          <Ellipsis size={16} aria-hidden="true" />
        </summary>
        <div className="absolute end-0 z-10 grid w-[min(260px,calc(100vw-68px))] gap-3 rounded-lg border border-line bg-surface p-3.5 text-left shadow-popover">
          <Link href={`/budget?month=${month}&options=${id}`} scroll={false} className="text-sm">Budget options</Link>
          <Field label="Parent category">
            <select key={row.parentId ?? "root"} aria-label={`${name} parent category`}
              defaultValue={row.parentId ?? ""} disabled={saving}
              onChange={(event) => saveControl("parent", event.currentTarget.value)}>
              <option value="">No parent</option>
              {row.parentChoices.map((choice) => <option key={choice.id} value={choice.id}>{choice.name}</option>)}
            </select>
          </Field>
          {row.system ? <Link href={`/settings/categories?edit=${id}`} className="text-sm">Manage in settings</Link> : <details>
            <summary className="cursor-pointer text-sm text-danger">Delete category</summary>
            <div className="mt-2 grid gap-2">
              <p className="text-sm">Delete {name} and its budgets for all months?</p>
              {row.hasChildren && <p className="text-sm text-muted">Its immediate children will become top-level categories.</p>}
              {row.activity > 0 && row.replacements.length === 0 ? <p className="text-sm">Add another category to receive its transactions.</p>
              : <form action={deleteCategory} className="grid gap-2">
                <input type="hidden" name="month" value={month} />
                <input type="hidden" name="category" value={id} />
                {row.activity > 0 && <Field label="Move transactions to">
                  <select name="replacement" defaultValue="" required>
                    <option value="" disabled>Choose a category</option>
                    {row.replacements.map((choice) => <option key={choice.id} value={choice.id}>{choice.name}</option>)}
                  </select>
                </Field>}
                <Button type="submit" variant="danger">Delete category</Button>
              </form>}
            </div>
          </details>}
        </div>
      </details>
    </div>
    {saving && <small role="status" className="text-muted">Saving…</small>}
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    <div className="ps-7" style={{ marginInlineStart: depth * 16 }}>
      {planned !== null && <ProgressBar label={`${name} progress`} value={actual} limit={planned + carry} pace={pace} overIsGood={income} />}
      {(row.fromChildren || row.setAside !== null || carry !== 0 || Boolean(row.unallocated)) && <p className="flex flex-wrap gap-x-3 text-xs text-muted">
        {row.fromChildren && <span>Budget from children</span>}
        {row.setAside !== null && row.limit === null && <span>Set aside from target</span>}
        {carry !== 0 && <span>{money(carry)} rolled over</span>}
        {row.unallocated !== null && row.unallocated !== 0 && <span>{row.unallocated > 0
          ? `${money(row.unallocated)} unallocated` : `Children exceed this by ${money(-row.unallocated)}`}</span>}
      </p>}
    </div>
  </div>;
}
