import { ArrowDownRight, ArrowUpRight, TrendingUp } from "lucide-react";
import Link from "next/link";
import { AreaChart } from "../../components/charts/area-chart";
import { ShareBars } from "../../components/charts/share-bars";
import { PageHeading } from "../../components/page-heading";
import { ButtonLink } from "../../components/ui/button";
import { Delta } from "../../components/ui/delta";
import { EmptyState } from "../../components/ui/empty-state";
import { Panel } from "../../components/ui/panel";
import { Segmented } from "../../components/ui/segmented";
import { Tabs } from "../../components/ui/tabs";
import { chartData, parseRange, ranges, rangeStart, type Range } from "../../lib/accounts";
import { shares } from "../../lib/charts";
import { dateWords, today } from "../../lib/dates";
import { money, percentChange } from "../../lib/finance";
import { readId } from "../../lib/forms";
import { priceWords, securityTypes } from "../../lib/investments";
import { emptyFilter, transactionsHref } from "../../lib/transaction-filters";
import { connectionList } from "../../server/connections/queries";
import { database } from "../../server/db/connection";
import { portfolio } from "../../server/investments/queries";
import { currentUser } from "../../server/session";
import { HoldingDialog } from "./holding-dialog";
import { groupings, HoldingsPanel, type Grouping } from "./holdings-panel";

export const dynamic = "force-dynamic";

/** Amounts by name, largest first, as rows with their share of the positive total. */
function allocation(entries: { name: string; value: number; href?: string }[], limit: number) {
  const totals = new Map<string, { name: string; value: number; href?: string }>();
  for (const entry of entries) {
    if (entry.value <= 0) continue;
    const found = totals.get(entry.name);
    totals.set(entry.name, { ...entry, value: entry.value + (found?.value ?? 0) });
  }
  let rows = [...totals.values()].sort((a, b) => b.value - a.value);
  if (rows.length > limit) {
    rows = [...rows.slice(0, limit - 1), { name: "Everything else", value: rows.slice(limit - 1).reduce((sum, row) => sum + row.value, 0) }];
  }
  const parts = shares(rows.map((row) => row.value));
  return rows.map((row, index) => ({ ...row, key: row.name, percent: Math.round(parts[index] * 1000) / 10 }));
}

export default async function InvestmentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const one = (name: string) => typeof query[name] === "string" ? query[name] : "";
  const user = await currentUser();
  const db = database();
  const now = today();
  const range = parseRange(one("range"));
  const accountId = readId(one("account"));
  const group: Grouping = Object.hasOwn(groupings, one("group")) ? one("group") as Grouping : "type";
  const data = portfolio(db, user.id, { today: now, start: rangeStart(range, now), accountId });
  const chosen = data.all.find((account) => account.id === accountId);

  const href = (next: Record<string, string> = {}) => {
    const search = new URLSearchParams();
    const merged = { account: chosen ? String(chosen.id) : "", range: one("range"), group: one("group"), ...next };
    for (const [name, value] of Object.entries(merged)) if (value) search.set(name, value);
    return search.size ? `/investments?${search}` : "/investments";
  };

  const manual = data.all.filter((account) => account.connection_id === null);
  const editing = data.holdings.find((row) => row.manual && `${row.account_id}-${row.security_id}` === one("holding"));
  const adding = one("add") === "1" && manual.length > 0;
  const problems = connectionList(db, user.id).filter((connection) => connection.enabled && connection.notices.length &&
    data.all.some((account) => account.connection_id === connection.id));
  const ids = data.accounts.map((item) => item.account.id);
  const moneyInHref = transactionsHref({
    ...emptyFilter(), account: { ids, exclude: false }, from: rangeStart(range, now),
  });
  const chart = chartData(data.dates, data.series.values, data.series.estimatedUntil);
  const percent = percentChange(data.performance, data.from);
  const byType = allocation([
    ...data.holdings.map((row) => ({ name: securityTypes[row.type], value: row.value_cents })),
    ...data.accounts.map((item) => ({ name: item.remainder < 0 ? "Unmatched" : data.holdings.some((row) => row.account_id === item.account.id) ? securityTypes.cash : "Not itemized", value: item.remainder })),
  ], 9);
  const bySecurity = allocation(data.holdings.map((row) => ({ name: row.ticker ?? row.name, value: row.value_cents })), 8);
  const connected = data.accounts.some((item) => item.account.connection_id !== null);

  return <>
    <PageHeading title="Investments" action={manual.length > 0 && <ButtonLink href={href({ add: "1" })} variant="primary" scroll={false}>Add holding</ButtonLink>} />
    {one("notice") && <p className="mb-3 rounded-lg bg-accent px-2.5 py-1.5 text-sm" role="status">{one("notice")}</p>}
    {problems.map((connection) => <p key={connection.id} className="mb-3 rounded-lg bg-warning px-2.5 py-1.5 text-sm text-warning-text" role="status">
      Some details from {connection.label} are out of date. <Link href="/connections" className="underline">Manage connection</Link>
    </p>)}

    {data.all.length === 0 ? <Panel>
      <EmptyState icon={TrendingUp} title="No investment accounts yet" action={<span className="flex flex-wrap justify-center gap-2">
        <ButtonLink href="/connections?add=1" variant="primary" size="sm">Add connection</ButtonLink>
        <ButtonLink href="/accounts?add=investment" size="sm">Add a manual account</ButtonLink>
      </span>} />
    </Panel> : <>
      {data.all.length > 1 && <div className="mb-3">
        <Segmented label="Account" items={[
          { href: href({ account: "" }), label: "All accounts", current: !chosen },
          ...data.all.map((account) => ({ href: href({ account: String(account.id) }), label: account.name, current: chosen?.id === account.id })),
        ]} />
      </div>}

      <Panel className="mb-4" aria-label="Value">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div>
            <h2 className="text-sm! font-medium! text-muted">{chosen ? chosen.name : "Total value"}</h2>
            <p className="text-[1.75rem] leading-tight font-semibold tabular-nums">
              <Link href={chosen ? `/accounts/${chosen.id}` : "/accounts"} className="text-ink!">{money(data.total)}</Link>
            </p>
            {chart.values.length > 1 && <Delta change={data.change} from={data.from} goodWhen="up" comparison={ranges[range].toLowerCase()} />}
          </div>
          {chart.values.length > 1 && <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5 text-sm">
            <dt className="text-muted">Contributions</dt>
            <dd className="text-right tabular-nums"><Link href={moneyInHref}>{data.contributed < 0 ? "-" : ""}{money(Math.abs(data.contributed))}</Link></dd>
            <dt className="text-muted">Performance</dt>
            <dd className={`text-right font-medium tabular-nums ${data.performance > 0 ? "text-positive" : data.performance < 0 ? "text-danger" : ""}`}>
              {data.performance > 0 ? "+" : data.performance < 0 ? "-" : ""}{money(Math.abs(data.performance))}
              {percent !== null && ` (${percent > 0 ? "+" : ""}${percent}%)`}
            </dd>
            <dd className="col-span-2 text-right text-muted">Excludes contributions</dd>
          </dl>}
        </div>
        <Tabs label="Range" items={(Object.keys(ranges) as Range[]).map((key) => ({ href: href({ range: key }), label: key, current: key === range }))} />
        {chart.values.length > 1
          ? <AreaChart label={`Investment value over ${ranges[range].toLowerCase()}`} labels={chart.labels} series={[{ name: "Value", values: chart.values }]} />
          : <p className="py-6 text-center text-sm text-muted">The chart starts once there are two days of values</p>}
        {chart.values.length > 1 && data.series.added.length > 0 && <p className="mt-2 text-sm text-muted">
          {data.series.added.map((item) => `${item.name} counts from ${dateWords(item.date)}`).join(" · ")}
        </p>}
      </Panel>

      <div className="grid items-start gap-4 min-[1100px]:grid-cols-[minmax(0,2.4fr)_minmax(0,1fr)]">
        <div className="grid min-w-0 gap-4">
          <HoldingsPanel data={data} group={group} groupHref={(key) => href({ group: key })}
            holdingHref={(account, security) => href({ holding: `${account}-${security}` })} />
          {data.holdings.length === 0 && <Panel>
            <EmptyState title="No holdings yet" action={<span className="flex flex-wrap justify-center gap-2">
              {manual.length > 0 && <ButtonLink href={href({ add: "1" })} size="sm" scroll={false}>Add holding</ButtonLink>}
              {connected && <ButtonLink href="/connections" size="sm">Add details from your bank</ButtonLink>}
            </span>} />
          </Panel>}
        </div>
        <div className="grid min-w-0 gap-4">
          {data.movers.length > 0 && <Panel heading="Top movers">
            <ul aria-label="Top movers" className="grid">
              {data.movers.map((mover) => {
                const Icon = mover.percent > 0 ? ArrowUpRight : ArrowDownRight;
                return <li key={mover.security_id} className="flex items-center justify-between gap-3 border-b border-line py-1.5 last:border-b-0">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{mover.ticker ?? mover.name}</span>
                    <span className="block text-sm text-muted">Since {dateWords(mover.since)}</span>
                  </span>
                  <span className="shrink-0 text-right tabular-nums">
                    <span className="block">{priceWords(mover.price)}</span>
                    <span className={`flex items-center justify-end gap-0.5 text-sm ${mover.percent > 0 ? "text-positive" : "text-danger"}`}>
                      <Icon size={14} aria-hidden="true" /><span className="sr-only">{mover.percent > 0 ? "Up" : "Down"} </span>{Math.abs(mover.percent)}%
                    </span>
                  </span>
                </li>;
              })}
            </ul>
          </Panel>}
          {byType.length > 0 && <Panel heading="By type"><ShareBars label="Allocation by type" rows={byType} /></Panel>}
          {bySecurity.length > 0 && <Panel heading="By security"><ShareBars label="Allocation by security" rows={bySecurity} /></Panel>}
        </div>
      </div>
    </>}

    {(editing || adding) && <HoldingDialog holding={editing} accounts={manual.map((account) => ({ id: account.id, name: account.name }))}
      accountId={chosen?.id} closeHref={href()} />}
  </>;
}
