import Link from "next/link";
import { Panel } from "../../components/ui/panel";
import { Segmented } from "../../components/ui/segmented";
import { money, percentChange } from "../../lib/finance";
import { priceWords, quantityWords, securityTypes, type SecurityType } from "../../lib/investments";
import type { portfolio } from "../../server/investments/queries";

export const groupings = { type: "Type", account: "Account", none: "None" } as const;
export type Grouping = keyof typeof groupings;

type Portfolio = ReturnType<typeof portfolio>;
type Line = {
  key: string; title: string; detail: string; href: string; quantity?: string; price?: string; value: number; cost: number | null;
  type: SecurityType | "rest"; accountId: number;
};

const columns = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 xl:grid-cols-[minmax(0,1fr)_5.5rem_6.5rem_7.5rem_7rem_8rem]";
const figure = "hidden text-right tabular-nums xl:block";

const signed = (cents: number) => (cents > 0 ? "+" : cents < 0 ? "-" : "") + money(Math.abs(cents));

function Gain({ value, cost }: { value: number; cost: number | null }) {
  if (cost === null) return <span className="text-muted">Unknown</span>;
  const gain = value - cost, percent = percentChange(gain, cost);
  return <span className={gain > 0 ? "text-positive" : gain < 0 ? "text-danger" : ""}>
    {signed(gain)}{percent !== null && <span className="block text-sm">{percent > 0 ? "+" : ""}{percent}%</span>}
  </span>;
}

export function HoldingsPanel({ data, group, groupHref, holdingHref }: {
  data: Portfolio;
  group: Grouping;
  groupHref: (group: Grouping) => string;
  /** Where a manual holding is edited. */
  holdingHref: (accountId: number, securityId: number) => string;
}) {
  const lines: Line[] = data.holdings.map((row) => ({
    key: `${row.account_id}-${row.security_id}`, title: row.ticker ?? row.name,
    detail: [row.ticker ? row.name : null, group === "account" ? null : row.account_name].filter(Boolean).join(" · "),
    href: row.manual ? holdingHref(row.account_id, row.security_id) : `/accounts/${row.account_id}`,
    quantity: quantityWords(row.quantity), price: priceWords(row.price), value: row.value_cents,
    cost: row.cost_basis_cents, type: row.type, accountId: row.account_id,
  }));
  for (const { account, remainder } of data.accounts) {
    if (!remainder) continue;
    lines.push({
      key: `rest-${account.id}`, title: remainder > 0 ? "Cash and other" : "Unmatched", detail: group === "account" ? "" : account.name,
      href: `/accounts/${account.id}`, value: remainder, cost: null, type: "rest", accountId: account.id,
    });
  }

  const groups: { key: string; name: string; lines: Line[] }[] = group === "none" ? [{ key: "all", name: "", lines }]
    : group === "account" ? data.accounts.map(({ account }) => ({ key: String(account.id), name: account.name, lines: lines.filter((line) => line.accountId === account.id) }))
      : [...Object.entries(securityTypes), ["rest", "Not itemized"]].map(([key, name]) => ({ key, name, lines: lines.filter((line) => line.type === key) }));

  return <Panel heading="Holdings" headingAside={<Segmented label="Group holdings by"
    items={(Object.keys(groupings) as Grouping[]).map((key) => ({ href: groupHref(key), label: groupings[key], current: key === group }))} />}>
    <div aria-hidden="true" className={`${columns} border-b border-line pb-1.5 text-sm text-muted`}>
      <span>Holding</span>
      <span className={figure}>Quantity</span><span className={figure}>Price</span><span className="text-right">Value</span>
      <span className={figure}>Cost</span><span className={figure}>Gain</span>
    </div>
    {groups.filter((item) => item.lines.length).map((item) => <section key={item.key} aria-label={item.name || "All holdings"}>
      {item.name && <h3 className="flex justify-between gap-3 border-b border-line bg-inset px-1.5 py-1 text-sm">
        <span className="min-w-0 wrap-anywhere">{item.name}</span>
        <span className="tabular-nums">{money(item.lines.reduce((sum, line) => sum + line.value, 0))}</span>
      </h3>}
      <ul>
        {item.lines.map((line) => <li key={line.key} className="border-b border-line">
          <Link href={line.href} scroll={false} className={`${columns} rounded-md py-2 text-ink! hover:bg-accent pointer-coarse:min-h-11`}>
            <span className="min-w-0">
              <span className="block truncate font-medium">{line.title}</span>
              {line.detail && <span className="block truncate text-sm text-muted">{line.detail}</span>}
              {line.quantity && <span className="block text-sm text-muted tabular-nums xl:hidden">{line.quantity} at {line.price}</span>}
            </span>
            <span className={figure}><span className="sr-only">Quantity </span>{line.quantity}</span>
            <span className={figure}><span className="sr-only">Price </span>{line.price}</span>
            <span className="text-right tabular-nums">
              <span className="sr-only">Value </span>{money(line.value)}
              {line.cost !== null && <span className="block text-sm xl:hidden"><Gain value={line.value} cost={line.cost} /></span>}
            </span>
            <span className={figure}>{line.type !== "rest" && <><span className="sr-only">Cost </span>{line.cost === null ? <span className="text-muted">Unknown</span> : money(line.cost)}</>}</span>
            <span className={figure}>{line.type !== "rest" && <><span className="sr-only">Gain </span><Gain value={line.value} cost={line.cost} /></>}</span>
          </Link>
        </li>)}
      </ul>
    </section>)}
    <div className={`${columns} pt-2 font-semibold`}>
      <span>Total</span><span className={figure} /><span className={figure} />
      <span className="text-right tabular-nums">{money(data.total)}</span>
    </div>
  </Panel>;
}
