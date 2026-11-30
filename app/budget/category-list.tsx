import { Button, ButtonLink } from "../../components/ui/button";
import { Field } from "../../components/ui/field";
import { Panel } from "../../components/ui/panel";
import { addCategory, deleteCategory, saveCategories } from "./actions";
import type { Category } from "../../server/budget/queries";
import { money } from "../../lib/finance";
import { defaultPrimaryColor } from "../../lib/theme";
import { categoryBudgets, categoryHierarchy } from "../../lib/categories";

export function CategoryList({ list, editing, month }: { list: Category[]; editing: boolean; month: string }) {
  const url = "/budget?month=" + month;
  const hierarchy = categoryHierarchy(list);
  const budgets = categoryBudgets(list);
  return <>
    <Panel heading="Your categories" headingAside={editing ? <div className="flex flex-wrap items-end gap-2.5">
      <ButtonLink href={url}>Cancel</ButtonLink>
      <Button type="submit" variant="primary" form="limits">Save changes</Button>
    </div> : <ButtonLink href={url + "&edit=1"}>Edit categories</ButtonLink>}>
      {editing && <form id="limits" action={saveCategories}><input type="hidden" name="month" value={month} /></form>}
      {editing && <p className="mb-3 text-sm text-muted">Leave a budget blank to use the total of its children’s budgets. A parent’s manual budget covers the whole group.</p>}
      {list.length === 0 && <p className="text-sm text-muted">Add a category to start your budget.</p>}
      {hierarchy.map(({ category, depth }) => {
        const alternatives = list.filter((item) => item.id !== category.id);
        const descendants = hierarchy.filter((item) => item.ancestors.includes(category.id));
        const { limit, spent } = budgets.get(category.id)!;
        const remaining = (limit ?? 0) - spent;
        return <div className="border-t border-line py-[11px]" key={category.id} style={{ marginInlineStart: depth * 16 }}>
          <div className="flex flex-wrap items-center gap-1.5">
            {editing && <details className="relative">
              <summary className="w-5 cursor-pointer list-none text-[1.35rem]/7 text-danger [&::-webkit-details-marker]:hidden" aria-label={`Delete ${category.name} category`}>×</summary>
              <div className="absolute z-1 w-[min(260px,calc(100vw-68px))] rounded-lg border border-line bg-surface p-3.5 wrap-anywhere shadow-popover">
                <strong>Delete {category.name}?</strong>
                <p className="text-sm text-muted">This removes the category and its limits for all months.</p>
                {descendants.length > 0 && <p className="text-sm text-muted">Its immediate children will become top-level categories.</p>}
                {category.activity > 0 && alternatives.length === 0
                  ? <p>Add another category so these transactions have somewhere to go.</p>
                  : <form className="mt-2 grid justify-items-start gap-2 [&>label]:w-full" action={deleteCategory}>
                    <input type="hidden" name="month" value={month} />
                    <input type="hidden" name="category" value={category.id} />
                    {category.activity > 0 && <Field label="Move transactions to">
                      <select name="replacement" required defaultValue="">
                        <option value="" disabled>Choose a category</option>
                        {alternatives.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
                      </select>
                    </Field>}
                    <Button type="submit" variant="danger">Delete category</Button>
                  </form>}
              </div>
            </details>}
            {editing
              ? <input type="color" form="limits" name={`color-${category.id}`}
                  aria-label={`${category.name} color`} title={`${category.name} color`}
                  className="size-8 shrink-0 cursor-pointer p-1" defaultValue={category.color} />
              : <span aria-hidden="true" className="size-3 shrink-0 rounded-full border border-control"
                  style={{ backgroundColor: category.color }} />}
            <h3 className="min-w-0 flex-1">{category.name}</h3>
            {editing && <select form="limits" name={`parent-${category.id}`} aria-label={`${category.name} parent category`}
              className="max-w-[180px] text-sm" defaultValue={category.parent_id ?? ""}>
              <option value="">No parent</option>
              {hierarchy.filter((item) => item.category.id !== category.id && !item.ancestors.includes(category.id))
                .map((item) => <option key={item.category.id} value={item.category.id}>{item.label}</option>)}
            </select>}
            <div className="text-right whitespace-nowrap tabular-nums">{money(spent)} / {editing
              ? <input className="w-[90px]" form="limits" name={`limit-${category.id}`} aria-label={`${category.name} monthly limit`}
                  type="number" min="0" max="1000000" step="0.01" placeholder={limit === null ? "Optional" : (limit / 100).toFixed(2)}
                  defaultValue={category.limit_cents === null ? "" : (category.limit_cents / 100).toFixed(2)} />
              : limit === null ? "No budget" : money(limit)}</div>
          </div>
          {limit !== null && <>
            <div className="my-1.5 h-[7px] overflow-hidden rounded-lg bg-inset" aria-hidden="true"><div className={`h-full ${remaining < 0 ? "bg-over-budget" : "bg-progress"}`} style={{
              width: `${Math.min(100, Math.max(0, spent / Math.max(1, limit) * 100))}%`,
            }} /></div>
            <p className="text-sm text-muted">{money(Math.abs(remaining))} {remaining < 0 ? "over budget" : "remaining"}</p>
          </>}
          {category.limit_cents === null && limit !== null && <p className="mt-1 text-sm text-muted">Budget from children</p>}
        </div>;
      })}
    </Panel>
    <Panel heading="Add a category" className="mt-4">
      <form className="mt-3 flex flex-wrap items-end gap-2.5 [&>label]:min-w-0 [&>label]:flex-[1_1_140px]" action={addCategory}>
        <input type="hidden" name="month" value={month} />
        <Field label="Category name"><input name="name" maxLength={60} required /></Field>
        <Field label="Parent category (optional)">
          <select name="parent" defaultValue="">
            <option value="">No parent</option>
            {hierarchy.map(({ category, label }) => <option key={category.id} value={category.id}>{label}</option>)}
          </select>
        </Field>
        <Field label="Monthly limit (optional)">
          <input name="limit" type="number" min="0" max="1000000" step="0.01" placeholder="From children" />
        </Field>
        <Field label="Color">
          <input type="color" name="color" className="h-10 w-16 cursor-pointer" defaultValue={defaultPrimaryColor} />
        </Field>
        <Button type="submit" variant="primary">Add category</Button>
      </form>
    </Panel>
  </>;
}
