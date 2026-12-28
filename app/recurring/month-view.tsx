import Link from "next/link";
import { Mark } from "../../components/ui/mark";
import { Panel } from "../../components/ui/panel";
import { ProgressBar } from "../../components/ui/progress-bar";
import { money } from "../../lib/finance";
import { cadenceLabels, type Status } from "../../lib/recurring";
import type { Bill } from "../../server/recurring/bills";
import { totals, type MonthEntry } from "../../server/recurring/items";
import { Figure, StatusText } from "./parts";

export type Line = {
  key: string; title: string; detail: string; href: string; due: string; status: Status; cents: number | null; varies: boolean; paidHref: string | null;
  income: boolean;
  /** Keep the whole detail line readable. */
  wrap?: boolean;
};

/** What an item pays, with whatever that account says is owed. */
const paysWords = ({ item }: MonthEntry) => item.pays ? [
  `pays ${item.pays}`,
  item.pays_statement_cents !== null && `statement ${money(item.pays_statement_cents)}`,
  item.pays_minimum_cents !== null && `minimum ${money(item.pays_minimum_cents)}`,
  item.pays_due_day !== null && `due day ${item.pays_due_day}`,
].filter(Boolean).join(" · ") : "";

export const itemLine = (entry: MonthEntry, href: (extra: Record<string, string>) => string): Line => {
  const paid = entry.status === "paid" || entry.status === "different";
  return {
    key: `${entry.item_id}-${entry.due_date}`, title: entry.item.title, detail: [cadenceLabels[entry.item.cadence], entry.item.account, paysWords(entry)].filter(Boolean).join(" · "), wrap: Boolean(entry.item.pays),
    href: href({ item: String(entry.item_id) }), due: paid ? entry.paid_date! : entry.due_date, status: entry.status,
    cents: paid ? entry.paid_cents : entry.expected_cents, varies: !paid && Boolean(entry.item.amount_varies),
    paidHref: paid ? `/transactions?transaction=${entry.transaction_id}` : null, income: entry.item.type === "income",
  };
};

export const billLine = (bill: Bill): Line => ({
  key: `bill-${bill.account_id}`, title: `${bill.name} payment`, detail: bill.kind === "loan" ? "Loan" : "Credit card", href: `/accounts/${bill.account_id}`,
  due: bill.due_date, status: bill.status, cents: bill.status === "paid" ? -bill.paid_cents : bill.amount_cents, varies: false, paidHref: null, income: false,
});

function Row({ line }: { line: Line }) {
  return <li className="grid grid-cols-[auto_minmax(0,1fr)_13rem_8rem] items-center gap-x-3 border-t border-line py-2 compact:grid-cols-[auto_minmax(0,1fr)_auto]">
    <Mark name={line.title} />
    <div className="min-w-0">
      <Link href={line.href} scroll={false} className="block truncate font-medium text-ink! hover:underline pointer-coarse:min-h-11 pointer-coarse:content-center">{line.title}</Link>
      <span className={`block text-sm text-muted ${line.wrap ? "wrap-anywhere" : "truncate"}`}>{line.detail}</span>
    </div>
    <div className="compact:col-start-2 compact:row-start-2"><StatusText status={line.status} income={line.income} date={line.due} /></div>
    <div className="text-right font-medium compact:col-start-3 compact:row-start-1">
      {line.paidHref
        ? <Link href={line.paidHref} aria-label={`View transaction for ${line.title}`} className="text-ink! hover:underline pointer-coarse:inline-block pointer-coarse:min-h-11 pointer-coarse:content-center"><Figure cents={line.cents} /></Link>
        : <Figure cents={line.cents} approximate={line.varies} />}
    </div>
  </li>;
}

export function MonthView({ sections }: { sections: { id: string; title: string; income: boolean; lines: Line[] }[] }) {
  const shown = sections.filter((section) => section.lines.length);
  const sums = shown.map((section) => ({
    ...section,
    ...totals(section.lines.map((line) => ({
      status: line.status, expected_cents: line.cents, paid_cents: line.status === "paid" || line.status === "different" ? line.cents : null,
    }))),
  }));
  return <div className="grid grid-cols-[minmax(0,1fr)_280px] items-start gap-4 max-[1020px]:grid-cols-1">
    <div className="grid gap-4 max-[1020px]:order-2">
      {shown.map((section) => <Panel key={section.id} id={section.id} aria-label={section.title} heading={section.title} className="pb-2!">
        <ul>{section.lines.map((line) => <Row key={line.key} line={line} />)}</ul>
      </Panel>)}
    </div>
    <Panel aria-label="Month totals" className="max-[1020px]:order-1">
      <dl className="grid gap-4">
        {sums.map((section) => <div key={section.id}>
          <dt className="flex justify-between gap-3 text-sm">
            <a href={`#${section.id}`} className="font-medium text-ink!">{section.title}</a>
            <span className="text-muted tabular-nums">{money(section.paid + section.left)}</span>
          </dt>
          <dd>
            <ProgressBar label={section.title} value={section.paid} limit={section.paid + section.left} overIsGood />
            <div className="flex justify-between gap-3 text-sm tabular-nums">
              <span>{money(section.paid)} {section.income ? "received" : "paid"}</span>
              <span className="text-muted">{money(section.left)} left</span>
            </div>
          </dd>
        </div>)}
      </dl>
    </Panel>
  </div>;
}
