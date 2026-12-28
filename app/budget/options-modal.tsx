import { Button } from "../../components/ui/button";
import { Field } from "../../components/ui/field";
import { Modal } from "../../components/ui/modal";
import { Select } from "../../components/ui/select";
import { Switch } from "../../components/ui/switch";
import { bucketOf, buckets, flatten, type MonthView, type BudgetData } from "../../lib/budget";
import { categoryHierarchy } from "../../lib/categories";
import { money } from "../../lib/finance";
import { monthLabel } from "../../lib/reporting";
import { applyAmount, move, saveOptions } from "./actions";

const decimal = (cents: number | null) => cents === null ? "" : (cents / 100).toFixed(2);

export function CategoryOptions({ data, view, id, notice }: { data: BudgetData; view: MonthView; id: number; notice?: string }) {
  const category = data.categories.find((item) => item.id === id);
  if (!category) return null;
  const { month } = view;
  const byId = new Map(data.categories.map((item) => [item.id, item]));
  const expense = category.type === "expense";
  const node = flatten([...view.income.roots, ...view.expense.roots]).find((item) => item.node.category.id === id)?.node;
  const planned = node?.planned ?? null;
  const hierarchy = categoryHierarchy(data.categories.filter((item) => item.type === "expense"));
  const family = new Set([id, ...hierarchy.find((item) => item.category.id === id)?.ancestors ?? [],
    ...hierarchy.filter((item) => item.ancestors.includes(id)).map((item) => item.category.id)]);
  const targets = hierarchy.filter((item) => !family.has(item.category.id) && !item.category.disabled && !item.category.exclude_from_budget);
  const hidden = <>
    <input type="hidden" name="month" value={month} />
    <input type="hidden" name="category" value={id} />
  </>;

  return <Modal title={category.name} closeHref={`/budget?month=${month}`}>
    <div className="grid gap-4">
      {notice && <p className="text-sm text-danger" role="status">{notice}</p>}
      {expense && <form action={saveOptions} className="grid gap-3">
        {hidden}
        <Field label="Flex group">
          <Select name="bucket" defaultValue={bucketOf(category, byId)}
            options={Object.entries(buckets).map(([value, label]) => ({ value, label }))} />
        </Field>
        <Switch name="rollover" label="Roll over what is left" defaultChecked={category.rollover === 1} />
        <div className="grid grid-cols-2 gap-2">
          <Field label="Rollover starts"><input type="month" name="start" defaultValue={category.rollover_start ?? month} /></Field>
          <Field label="Starting balance"><input name="opening" inputMode="decimal" defaultValue={decimal(category.rollover_opening_cents)} /></Field>
          <Field label="Non-monthly target"><input name="target" inputMode="decimal" defaultValue={decimal(category.target_cents)} /></Field>
          <Field label="Months to reach it"><input name="targetMonths" inputMode="numeric" defaultValue={category.target_months ?? ""} /></Field>
        </div>
        <Button type="submit" variant="primary" className="justify-self-start">Save options</Button>
      </form>}
      <form action={applyAmount} className={`flex items-end gap-2 ${expense ? "border-t border-line pt-3" : ""}`}>
        {hidden}
        <Field label={`Amount from ${monthLabel(month)}`} className="min-w-0 flex-1">
          <input name="amount" inputMode="decimal" defaultValue={decimal(planned)} />
        </Field>
        <Button type="submit">Apply to future months</Button>
      </form>
      {expense && targets.length > 0 && (planned ?? 0) > 0 && <form action={move} className="grid gap-2 border-t border-line pt-3">
        {hidden}
        <h3 className="text-sm">Move money</h3>
        <p className="text-sm text-muted">{money(planned!)} budgeted in {monthLabel(month)}</p>
        <Field label="Move to">
          <Select name="to" required placeholder="Choose a category"
            options={targets.map((item) => ({ value: String(item.category.id), label: item.label }))} />
        </Field>
        <Field label="Amount to move"><input name="amount" inputMode="decimal" required /></Field>
        <Button type="submit" className="justify-self-start">Move money</Button>
      </form>}
    </div>
  </Modal>;
}
