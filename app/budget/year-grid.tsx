import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { flatten, type BudgetNode, type MonthView } from "../../lib/budget";
import { monthLabel } from "../../lib/reporting";
import { FlexAmount } from "./flex-amount";
import { whole } from "./whole";
import { YearCell } from "./year-cell";

const short = (month: string) => new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" })
  .format(new Date(month + "-01T00:00:00Z"));

export function YearGrid({ views, selected, added }: { views: MonthView[]; selected: string; added: number }) {
  const column = (month: string) => `px-2 py-1 text-right whitespace-nowrap ${month === selected ? "bg-inset" : "compact:hidden"}`;
  const name = "sticky left-0 z-[1] min-w-[9rem] bg-surface px-3 py-1 text-left font-normal compact:min-w-0 compact:whitespace-normal";
  const year = selected.slice(0, 4);

  // The same category across the year, in the order of the first month that has it.
  const lines = (pick: (view: MonthView) => BudgetNode[]) => {
    const found = new Map<number, { node: BudgetNode; depth: number; active: boolean; months: Map<string, BudgetNode> }>();
    for (const view of views) {
      for (const { node, depth } of flatten(pick(view))) {
        const line = found.get(node.category.id) ?? { node, depth, active: false, months: new Map() };
        line.active ||= node.planned !== null || node.category.id === added;
        line.months.set(view.month, node);
        found.set(node.category.id, line);
      }
    }
    return [...found.values()];
  };

  const rows = (list: ReturnType<typeof lines>) => list.map(({ node, depth, months }) => {
    const planned = views.map((view) => months.get(view.month)?.planned ?? null);
    return <tr key={node.category.id} className="border-t border-line">
      <th scope="row" className={name} style={{ paddingInlineStart: 12 + depth * 14 }}>{node.category.name}</th>
      {views.map((view, index) => <td key={view.month} className={column(view.month)}>
        <YearCell category={node.category.id} month={view.month} limit={months.get(view.month)?.limit ?? null} planned={planned[index]}
          label={`${node.category.name} budget for ${monthLabel(view.month)}`} />
      </td>)}
      <td className="px-3 py-1 text-right font-medium compact:hidden">{whole(planned.reduce<number>((total, value) => total + (value ?? 0), 0))}</td>
    </tr>;
  });

  const totals = (label: string, value: (view: MonthView) => number, strong = false) => <tr className={`border-t border-line ${strong ? "font-semibold" : "text-muted"}`}>
    <th scope="row" className={`${name} ${strong ? "font-semibold!" : ""}`}>{label}</th>
    {views.map((view) => <td key={view.month} className={`${column(view.month)} ${value(view) < 0 ? "text-danger" : ""}`}>{whole(value(view))}</td>)}
    <td className="px-3 py-1 text-right compact:hidden">{whole(views.reduce((total, view) => total + value(view), 0))}</td>
  </tr>;

  const heading = (label: ReactNode) => <tr className="border-t border-line">
    <th scope="rowgroup" colSpan={14} className="px-3 pt-3 pb-1 text-left text-sm font-semibold">{label}</th>
  </tr>;

  const group = (pick: (view: MonthView) => BudgetNode[]) => {
    const all = lines(pick);
    return { shown: all.filter((line) => line.active), hidden: all.filter((line) => !line.active) };
  };
  const income = group((view) => view.income.roots);
  const flex = views[0].flex;
  const expenses = flex ? [
    { title: "Fixed", ...group((view) => view.flex!.fixed.roots) },
    { title: "Flexible", ...group((view) => view.flex!.flexible.roots) },
    { title: "Non-monthly", ...group((view) => view.flex!.nonMonthly.roots) },
  ] : [{ title: "Expenses", ...group((view) => view.expense.roots) }];
  const folded = income.hidden.length + expenses.reduce((total, part) => total + part.hidden.length, 0);

  return <div className="min-w-0">
    <div className="overflow-x-auto rounded-xl border border-line bg-surface">
      <table className="w-full border-collapse text-sm tabular-nums" aria-label={`${year} budget`}>
        <thead>
          <tr className="text-muted">
            <th scope="col" className={name}>Category</th>
            {views.map((view) => <th key={view.month} scope="col" className={column(view.month)}>
              <Link href={`/budget?month=${view.month}`} aria-label={monthLabel(view.month)}>{short(view.month)}</Link>
            </th>)}
            <th scope="col" className="px-3 py-1 text-right compact:hidden">Total</th>
          </tr>
        </thead>
        <tbody>
          {heading("Income")}
          {rows(income.shown)}
          {totals("Planned income", (view) => view.income.planned, true)}
          {expenses.map((part) => <Fragment key={part.title}>
            {heading(part.title)}
            {flex && part.title === "Flexible" && <tr className="border-t border-line">
              <th scope="row" className={name}>Flexible amount</th>
              {views.map((view) => <td key={view.month} className={column(view.month)}>
                <FlexAmount month={view.month} amount={view.flex!.flexible.amount} planned={view.flex!.flexible.planned} compact
                  label={`Flexible amount for ${monthLabel(view.month)}`} />
              </td>)}
              <td className="px-3 py-1 text-right font-medium compact:hidden">{whole(views.reduce((total, view) => total + view.flex!.flexible.planned, 0))}</td>
            </tr>}
            {rows(part.shown)}
          </Fragment>)}
          {totals("Planned expenses", (view) => view.expense.planned, true)}
          {totals("Actual expenses", (view) => view.expense.actual)}
          {totals("Left to budget", (view) => view.leftToBudget, true)}
        </tbody>
        {folded > 0 && <Folded count={folded}>{rows([...income.hidden, ...expenses.flatMap((part) => part.hidden)])}</Folded>}
      </table>
    </div>
  </div>;
}

// A table cannot hold a details element, so a checkbox shows and hides the folded body.
function Folded({ count, children }: { count: number; children: ReactNode }) {
  return <tbody className="[&:not(:has(input:checked))>tr:not(:first-child)]:hidden">
    <tr className="border-t border-line">
      <td colSpan={14} className="px-3 py-1">
        <label className="flex! w-fit cursor-pointer items-center gap-2 text-muted pointer-coarse:min-h-11">
          <input type="checkbox" className="size-4 p-0! accent-progress" />
          Show {count} unbudgeted
        </label>
      </td>
    </tr>
    {children}
  </tbody>;
}
