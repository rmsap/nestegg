"use client";

import { Ellipsis } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { Button } from "../../components/ui/button";
import { Field } from "../../components/ui/field";
import { InlineEdit } from "../../components/ui/inline-edit";
import { money } from "../../lib/finance";
import type { Category } from "../../server/budget/queries";
import { deleteCategory, saveCategory } from "./actions";

type Choice = { id: number; name: string };

export function CategoryRow({ category, month, depth, budget, parentChoices, replacements, hasChildren }: {
  category: Category;
  month: string;
  depth: number;
  budget: { limit: number | null; spent: number };
  parentChoices: Choice[];
  replacements: Choice[];
  hasChildren: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [saving, startTransition] = useTransition();
  const menu = useRef<HTMLDetailsElement>(null);
  const { limit, spent } = budget;
  const remaining = (limit ?? 0) - spent;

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
    form.set("category", String(category.id));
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

  return <div className="border-t border-line py-[11px]" style={{ marginInlineStart: depth * 16 }}>
    <div className="flex flex-wrap items-center gap-1.5">
      <label className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-md hover:bg-accent pointer-coarse:size-11">
        <input type="color" aria-label={`${category.name} color`} title={`${category.name} color`}
          className="size-3 cursor-pointer overflow-hidden rounded-full! p-0! [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-full [&::-webkit-color-swatch]:border-0 [&::-moz-color-swatch]:rounded-full [&::-moz-color-swatch]:border-0"
          key={category.color} defaultValue={category.color} disabled={saving}
          onBlur={(event) => {
            if (event.currentTarget.value !== category.color) saveControl("color", event.currentTarget.value);
          }} />
      </label>
      <h3 className="min-w-0 flex-1" aria-label={category.name}>
        <InlineEdit label={`${category.name} name`} value={category.name} maxLength={60} required
          className="min-w-0 max-w-full" onSave={(value) => save("name", value)}>
          {category.name}
        </InlineEdit>
      </h3>
      <div className="text-right tabular-nums">
        {money(spent)} / <InlineEdit label={`${category.name} monthly limit`}
          value={category.limit_cents === null ? "" : (category.limit_cents / 100).toFixed(2)}
          type="number" min="0" max="1000000" step="0.01" placeholder="Auto"
          className="text-right" inputClassName="min-w-[8ch]! [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          onSave={(value) => save("limit", value)}>
          {limit === null ? "No budget" : money(limit)}
        </InlineEdit>
      </div>
      <details ref={menu} className="relative" onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
      }} onKeyDown={(event) => {
        if (event.key === "Escape" && menu.current) {
          menu.current.open = false;
          menu.current.querySelector("summary")?.focus();
        }
      }}>
        <summary aria-label={`Options for ${category.name}`}
          className="grid size-8 cursor-pointer list-none place-items-center rounded-md hover:bg-accent pointer-coarse:size-11 [&::-webkit-details-marker]:hidden">
          <Ellipsis size={18} aria-hidden="true" />
        </summary>
        <div className="absolute end-0 z-10 grid w-[min(260px,calc(100vw-68px))] gap-3 rounded-lg border border-line bg-surface p-3.5 shadow-popover">
          <Field label="Parent category">
            <select key={category.parent_id ?? "root"} aria-label={`${category.name} parent category`}
              defaultValue={category.parent_id ?? ""} disabled={saving}
              onChange={(event) => saveControl("parent", event.currentTarget.value)}>
              <option value="">No parent</option>
              {parentChoices.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </Field>
          {category.system_key ? <Link href={`/settings/categories?edit=${category.id}`} className="text-sm">Manage in settings</Link> : <details>
            <summary className="cursor-pointer text-sm text-danger">Delete category</summary>
            <div className="mt-2 grid gap-2">
              <p className="text-sm">Delete {category.name} and its budgets for all months?</p>
              {hasChildren && <p className="text-sm text-muted">Its immediate children will become top-level categories.</p>}
              {category.activity > 0 && replacements.length === 0 ? <p className="text-sm">Add another category to receive its transactions.</p>
              : <form action={deleteCategory} className="grid gap-2">
                <input type="hidden" name="month" value={month} />
                <input type="hidden" name="category" value={category.id} />
                {category.activity > 0 && <Field label="Move transactions to">
                  <select name="replacement" defaultValue="" required>
                    <option value="" disabled>Choose a category</option>
                    {replacements.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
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
    {limit !== null && <>
      <div className="my-1.5 h-[7px] overflow-hidden rounded-lg bg-inset" aria-hidden="true">
        <div className={`h-full ${remaining < 0 ? "bg-over-budget" : "bg-progress"}`}
          style={{ width: `${Math.min(100, Math.max(0, spent / Math.max(1, limit) * 100))}%` }} />
      </div>
      <p className="text-sm text-muted">{money(Math.abs(remaining))} {remaining < 0 ? "over budget" : "remaining"}</p>
    </>}
    {category.limit_cents === null && limit !== null && <p className="mt-1 text-sm text-muted">Budget from children</p>}
  </div>;
}
