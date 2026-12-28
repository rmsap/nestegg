import { Eye } from "lucide-react";
import type { ReactNode } from "react";
import { flatten, type BudgetNode, type BudgetSection, type MonthView } from "../../lib/budget";
import { money } from "../../lib/finance";
import { CategoryRow, type RowData } from "./category-row";
import { columns, Figure, Remaining } from "./figures";
import { FlexAmount } from "./flex-amount";
import { uncategorizedHref } from "./rows";
import Link from "next/link";

type Context = { month: string; pace?: number; added: number; row: (node: BudgetNode) => RowData };

const card = "rounded-xl border border-line bg-surface [&>*:first-child]:border-t-0";

const shown = (node: BudgetNode, added: number): boolean =>
  node.active || node.category.id === added || node.children.some((child) => shown(child, added));

function rows(context: Context, list: { node: BudgetNode; depth: number }[]) {
  return list.map(({ node, depth }) => <CategoryRow key={node.category.id} row={context.row(node)} month={context.month}
    depth={depth} pace={context.pace} group={node.children.length > 0} />);
}

function Fold({ count, noun = "unbudgeted", children }: { count: number; noun?: string; children: ReactNode }) {
  if (!count) return null;
  return <details className="group border-t border-line">
    <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-1.5 text-sm text-muted hover:text-ink pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
      <Eye size={14} aria-hidden="true" />
      <span className="group-open:hidden">Show {count} {noun}</span>
      <span className="hidden group-open:inline">Hide {count} {noun}</span>
    </summary>
    {children}
  </details>;
}

/** A tree's rows, with the ones that have nothing folded away. */
function Tree({ context, nodes, depth = 0 }: { context: Context; nodes: BudgetNode[]; depth?: number }) {
  const list = flatten(nodes, depth);
  const hidden = list.filter(({ node }) => !shown(node, context.added));
  return <>
    {rows(context, list.filter(({ node }) => shown(node, context.added)))}
    <Fold count={hidden.length}>{rows(context, hidden)}</Fold>
  </>;
}

function Heading({ title }: { title: string }) {
  return <div className={`${columns} mt-2 px-3 text-xs text-muted compact:block`}>
    <h2 className="text-sm text-ink">{title}</h2>
    <span className="text-right compact:hidden">Budget</span>
    <span className="text-right compact:hidden">Actual</span>
    <span className="text-right compact:hidden">Remaining</span>
  </div>;
}

function Line({ name, planned, actual, remaining, income, strong }: {
  name: ReactNode;
  planned: ReactNode;
  actual: ReactNode;
  remaining: number | null;
  income?: boolean;
  strong?: boolean;
}) {
  return <div className={`${columns} border-t border-line px-3 py-1.5 ${strong ? "font-semibold" : ""}`}>
    <div className="min-w-0 ps-7 text-[.9375rem] wrap-anywhere compact:col-span-4 compact:ps-0">{name}</div>
    <Figure label="Budget">{planned}</Figure>
    <Figure label="Actual">{actual}</Figure>
    <Figure label="Remaining" className="compact:col-span-2">{remaining === null ? <span className="text-muted">—</span> : <Remaining cents={remaining} income={income} />}</Figure>
  </div>;
}

function Uncategorized({ month, cents, type }: { month: string; cents: number; type: "income" | "expense" }) {
  if (!cents) return null;
  return <Line name="Uncategorized" planned={<span className="text-muted">—</span>} remaining={null}
    actual={<Link href={uncategorizedHref(month, type)} aria-label={`Uncategorized ${type} transactions, ${money(cents)}`}
      className="rounded-sm text-ink hover:underline">{money(cents)}</Link>} />;
}

/** One card for each group, one for categories on their own, and a fold for groups with nothing in them. */
function Groups({ context, roots, loose }: { context: Context; roots: BudgetNode[]; loose?: ReactNode }) {
  const groups = roots.filter((node) => node.children.length && shown(node, context.added));
  const empty = roots.filter((node) => node.children.length && !shown(node, context.added));
  const singles = roots.filter((node) => !node.children.length);
  return <>
    {groups.map((node) => <div key={node.category.id} className={card}>
      <CategoryRow row={context.row(node)} month={context.month} depth={0} pace={context.pace} group />
      <Tree context={context} nodes={node.children} depth={1} />
    </div>)}
    {(singles.length > 0 || loose) && <div className={card}>
      <Tree context={context} nodes={singles} />
      {loose}
    </div>}
    {empty.length > 0 && <div className={card}>
      <Fold count={empty.length} noun={empty.length === 1 ? "unbudgeted group" : "unbudgeted groups"}>
        {rows(context, flatten(empty))}
      </Fold>
    </div>}
  </>;
}

function Total({ name, section, income }: { name: string; section: BudgetSection; income?: boolean }) {
  return <div className={card}>
    <Line name={name} strong income={income} planned={money(section.planned)} actual={money(section.actual)} remaining={section.remaining} />
  </div>;
}

function Bucket({ context, title, section, children, budget, empty }: {
  context: Context;
  title: string;
  section: BudgetSection;
  budget?: ReactNode;
  children?: ReactNode;
  empty?: string;
}) {
  return <div className={card}>
    <Line name={<h3>{title}</h3>} strong planned={budget ?? money(section.planned)} actual={money(section.actual)} remaining={section.remaining} />
    {!section.roots.length && empty && <p className="border-t border-line px-3 py-2 text-sm text-muted">{empty}</p>}
    <Tree context={context} nodes={section.roots} />
    {children}
  </div>;
}

export function CategoryList({ view, ...context }: Context & { view: MonthView }) {
  const { income, expense, flex, month } = view;
  return <div className="grid min-w-0 gap-3">
    <Heading title="Income" />
    {income.expected && income.planned > 0 && <div className={card}>
      <Line name="Expected income" planned={money(income.planned)} actual={<span className="text-muted">—</span>} remaining={null} />
    </div>}
    <Groups context={{ ...context, month }} roots={income.roots}
      loose={income.uncategorized ? <Uncategorized month={month} cents={income.uncategorized} type="income" /> : null} />
    <Total name="Total income" section={income} income />
    <Heading title="Expenses" />
    {flex ? <>
      <Bucket context={{ ...context, month }} title="Fixed" section={flex.fixed} empty="No fixed categories" />
      <Bucket context={{ ...context, month }} title="Flexible" section={flex.flexible}
        budget={<FlexAmount key={month} month={month} amount={flex.flexible.amount} planned={flex.flexible.planned} />}>
        {flex.flexible.unallocated !== null && flex.flexible.unallocated !== 0 && <p className="border-t border-line px-3 py-1.5 text-sm text-muted">
          {flex.flexible.unallocated > 0 ? `${money(flex.flexible.unallocated)} unallocated`
            : `Categories exceed this by ${money(-flex.flexible.unallocated)}`}
        </p>}
        <Uncategorized month={month} cents={expense.uncategorized} type="expense" />
      </Bucket>
      <Bucket context={{ ...context, month }} title="Non-monthly" section={flex.nonMonthly} empty="Move a category here from its budget options" />
    </> : <Groups context={{ ...context, month }} roots={expense.roots}
      loose={expense.uncategorized ? <Uncategorized month={month} cents={expense.uncategorized} type="expense" /> : null} />}
    <Total name="Total expenses" section={expense} />
  </div>;
}
