import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { Mark } from "../../components/ui/mark";
import { Panel } from "../../components/ui/panel";
import { money } from "../../lib/finance";
import { cadenceLabels } from "../../lib/recurring";
import type { Summary } from "../../server/recurring/items";
import { restoreItem } from "./actions";
import { Figure, PostButton, shortDate, StatusText } from "./parts";

const columns = "grid grid-cols-[minmax(0,1.6fr)_repeat(5,minmax(0,1fr))] items-center gap-x-3 compact:grid-cols-[minmax(0,1fr)_auto]";

/** A change in the size of the charge between the last two payments. */
function PriceChange({ cents, income }: { cents: number; income: boolean }) {
  const Icon = cents > 0 ? ArrowUpRight : ArrowDownRight;
  return <span className={`inline-flex items-center gap-1 text-sm tabular-nums ${(cents > 0) === income ? "text-positive" : "text-danger"}`}>
    <Icon size={14} aria-hidden="true" /><span className="sr-only">{cents > 0 ? "Up" : "Down"} </span>{money(Math.abs(cents))}
  </span>;
}

const sections = [["income", "Income"], ["expense", "Expenses"], ["transfer", "Transfers"]] as const;

export function AllView({ items, dismissed, back, href }: {
  items: Summary[];
  dismissed: Summary[];
  back: string;
  href: (extra: Record<string, string>) => string;
}) {
  const name = (item: Summary) => <div className="flex min-w-0 items-center gap-3">
    <Mark name={item.title} />
    <div className="min-w-0">
      <Link href={href({ item: String(item.id) })} scroll={false} className="block truncate font-medium text-ink! hover:underline pointer-coarse:min-h-11 pointer-coarse:content-center">{item.title}</Link>
      <span className="block truncate text-sm text-muted">{cadenceLabels[item.cadence]} · {item.account}</span>
    </div>
  </div>;
  const ended = items.filter((item) => item.status === "ended");
  const put = (title: string, list: Summary[]) => list.length > 0 && <Panel>
    <details>
      <summary className="cursor-pointer font-medium pointer-coarse:min-h-11 pointer-coarse:content-center">{title} ({list.length})</summary>
      <ul className="mt-2">{list.map((item) => <li key={item.id} className="flex items-center justify-between gap-3 border-t border-line py-2">
        {name(item)}
        <PostButton action={restoreItem} fields={{ item: item.id, back }} label={`Restore ${item.title}`}>Restore</PostButton>
      </li>)}</ul>
    </details>
  </Panel>;

  return <div className="grid gap-4">
    {sections.map(([type, title]) => {
      const list = items.filter((item) => item.type === type && item.status === "active");
      const yearly = list.reduce((sum, item) => sum + Math.abs(item.yearly_cents), 0);
      return list.length > 0 && <Panel key={type} aria-label={title} heading={title}
        headingAside={<span className="text-sm text-muted tabular-nums">{money(yearly)} a year</span>} className="pb-2!">
        <div aria-hidden="true" className={`${columns} pb-1 text-sm text-muted compact:hidden`}>
          <span>Name</span><span>Last</span><span>Next</span><span className="text-right">Price change</span>
          <span className="text-right">Amount</span><span className="text-right">A year</span>
        </div>
        <ul>{list.map((item) => <li key={item.id} className={`${columns} border-t border-line py-2`}>
          {name(item)}
          <div className="compact:col-start-1 compact:ps-11">
            <span className="sr-only">Last: </span>
            {item.last ? <StatusText status={item.last.status} income={type === "income"} date={item.last.paid_date!} /> : <span className="text-sm text-muted">None yet</span>}
          </div>
          <div className="text-sm compact:col-start-1 compact:ps-11">
            <span className="sr-only compact:not-sr-only compact:text-muted">Next </span>{item.next ? shortDate(item.next) : "None"}
          </div>
          <div className="text-right compact:col-start-2 compact:row-start-3">
            {item.change_cents ? <PriceChange cents={item.change_cents} income={type === "income"} /> : null}
          </div>
          <div className="text-right font-medium compact:col-start-2 compact:row-start-1">
            <Figure cents={item.expected_cents} approximate={Boolean(item.amount_varies)} />
          </div>
          <div className="text-right text-sm text-muted tabular-nums compact:col-start-2 compact:row-start-2">
            {money(Math.abs(item.yearly_cents))}<span className="hidden compact:inline"> a year</span>
          </div>
        </li>)}</ul>
      </Panel>;
    })}
    {put("Ended", ended)}
    {put("Not recurring", dismissed)}
  </div>;
}
