import { Button } from "../../components/ui/button";
import { Field } from "../../components/ui/field";
import { Modal } from "../../components/ui/modal";
import { Select } from "../../components/ui/select";
import { budgetModes, type BudgetData } from "../../lib/budget";
import { categoryHierarchy } from "../../lib/categories";
import { monthLabel } from "../../lib/reporting";
import { changeMode, changeRollover, clearPlan } from "./actions";

export function BudgetSettings({ data, month, notice }: { data: BudgetData; month: string; notice?: string }) {
  const expenses = categoryHierarchy(data.categories.filter((category) => category.type === "expense"));
  const rolling = expenses.filter(({ category }) => category.rollover);
  const others = expenses.filter(({ category }) => !category.rollover && !category.disabled && !category.exclude_from_budget);
  const hidden = <input type="hidden" name="month" value={month} />;
  return <Modal title="Budget settings" closeHref={`/budget?month=${month}`}>
    <div className="grid gap-4">
      {notice && <p className="text-sm" role="status">{notice}</p>}
      <form action={changeMode} className="flex items-end gap-2">
        {hidden}
        <Field label="Mode" className="min-w-0 flex-1">
          <Select name="mode" defaultValue={data.mode} options={Object.entries(budgetModes).map(([value, label]) => ({ value, label }))} />
        </Field>
        <Button type="submit" variant="primary">Save mode</Button>
      </form>
      <section className="grid gap-2 border-t border-line pt-3">
        <h3 className="text-sm">Rollovers</h3>
        {!rolling.length && <p className="text-sm text-muted">No category rolls over yet</p>}
        {rolling.map(({ category, label }) => <form key={category.id} action={changeRollover} className="flex items-center justify-between gap-2">
          {hidden}
          <input type="hidden" name="category" value={category.id} />
          <input type="hidden" name="on" value="0" />
          <span className="min-w-0 text-sm wrap-anywhere">{label}<span className="block text-muted">From {monthLabel(category.rollover_start!)}</span></span>
          <Button type="submit" size="sm" aria-label={`Turn off rollover for ${category.name}`}>Turn off</Button>
        </form>)}
        {others.length > 0 && <form action={changeRollover} className="flex items-end gap-2">
          {hidden}
          <input type="hidden" name="on" value="1" />
          <Field label="Add rollover" className="min-w-0 flex-1">
            <Select name="category" required placeholder="Choose a category"
              options={others.map(({ category, label }) => ({ value: String(category.id), label }))} />
          </Field>
          <Button type="submit">Turn on</Button>
        </form>}
      </section>
      <details className="border-t border-line pt-3">
        <summary className="cursor-pointer text-sm text-danger pointer-coarse:min-h-11">Clear month</summary>
        <form action={clearPlan} className="mt-2 grid justify-items-start gap-2">
          {hidden}
          <p className="text-sm">Remove every budget amount for {monthLabel(month)}?</p>
          <Button type="submit" variant="danger">Clear {monthLabel(month)}</Button>
        </form>
      </details>
    </div>
  </Modal>;
}
