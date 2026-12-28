import { Landmark, Plus, RefreshCw } from "lucide-react";
import { PageHeading } from "../../components/page-heading";
import { Button, ButtonLink } from "../../components/ui/button";
import { Delta } from "../../components/ui/delta";
import { EmptyState } from "../../components/ui/empty-state";
import { Panel } from "../../components/ui/panel";
import { accountKinds, chartData, isAccountKind, kinds, parseRange, rangeStart, sampleIndexes, securable } from "../../lib/accounts";
import { chartColor } from "../../lib/charts";
import { dateWords, today } from "../../lib/dates";
import { money } from "../../lib/finance";
import { history, netWorthSign, total } from "../../server/accounts/history";
import { inNetWorth, knownNetWorth, type Account } from "../../server/accounts/queries";
import { connectionList } from "../../server/connections/queries";
import { database } from "../../server/db/connection";
import { currentUser } from "../../server/session";
import { AccountRow } from "./account-row";
import { syncAll } from "./actions";
import { AddDialog } from "./add-dialog";
import { BalancePanel } from "./balance-panel";
import { MetricSelect } from "./metric-select";
import { SummaryRail, type Share } from "./summary-rail";

export const dynamic = "force-dynamic";

export default async function AccountsPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const one = (name: string) => typeof params[name] === "string" ? params[name] : "";
  const user = await currentUser();
  const db = database();
  const now = today();
  const range = parseRange(one("range"));
  const data = history(db, user.id, { today: now, start: rangeStart(range, now) });
  const list = data.accounts.map((item) => item.account);
  const shown = list.filter((account) => !account.hidden && !account.closed_at);
  const present = accountKinds.filter((kind) => list.some((account) => account.kind === kind && inNetWorth(account)));
  const reorder = one("reorder") === "1";
  const percent = one("summary") === "percent";

  const metrics = ["net", "assets", "liabilities", ...present];
  const metric = metrics.includes(one("metric")) ? one("metric") : "net";
  const metricName = (key: string) => isAccountKind(key) ? kinds[key].group
    : key === "assets" ? "Assets" : key === "liabilities" ? "Liabilities" : "Net worth";
  // Liabilities and their groups read as amounts owed.
  const signFor = (key: string) => (account: Account) => {
    const sign = netWorthSign(account);
    if (key === "net") return sign;
    if (key === "assets") return sign > 0 ? 1 : 0;
    if (key === "liabilities") return sign < 0 ? 1 : 0;
    return account.kind === key ? Math.abs(sign) : 0;
  };
  const figure = total(data, signFor(metric));
  const owed = metric === "liabilities" || metric === "loan" || metric === "credit_card";
  const current = list.filter(inNetWorth);
  const value = metric === "net" ? knownNetWorth(current)
    : current.reduce((sum, account) => sum + signFor(metric)(account) * (account.balance_cents ?? 0), 0);

  const href = (next: Record<string, string>) => {
    const query = new URLSearchParams();
    const merged = { range: one("range"), metric: one("metric"), summary: one("summary"), reorder: one("reorder"), ...next };
    for (const [name, item] of Object.entries(merged)) if (item) query.set(name, item);
    return query.size ? `/accounts?${query}` : "/accounts";
  };

  const trends = new Map(data.accounts.map(({ account, values }) => {
    const known = values.filter((item) => item !== null);
    return [account.id, sampleIndexes(known.length, 24).map((index) => known[index])];
  }));
  const groups = accountKinds.flatMap((kind) => {
    const members = list.filter((account) => account.kind === kind && !account.closed_at);
    if (!members.length) return [];
    const counted = members.filter(inNetWorth);
    return [{
      kind,
      rows: members.filter((account) => !account.hidden),
      hidden: counted.filter((account) => account.hidden).length,
      total: counted.reduce((sum, account) => sum + (account.balance_cents ?? 0), 0),
      figure: total(data, signFor(kind)),
    }];
  });
  const shares = (side: "asset" | "liability") => groups.flatMap((group): Share[] => {
    const sum = current.filter((account) => account.kind === group.kind && account.class === side)
      .reduce((all, account) => all + (account.balance_cents ?? 0), 0);
    return current.some((account) => account.kind === group.kind && account.class === side)
      ? [{ name: kinds[group.kind].group, value: sum, color: chartColor(accountKinds.indexOf(group.kind)) }] : [];
  });
  const addKind = one("add");
  const changes = [
    ...figure.added.map((item) => `${item.name} added ${dateWords(item.date)}`),
    ...figure.closed.map((item) => `${item.name} closed ${dateWords(item.date)}`),
  ];
  const aside = [
    { title: "Hidden", rows: list.filter((account) => account.hidden && !account.closed_at) },
    { title: "Closed", rows: list.filter((account) => account.closed_at) },
  ];

  return <>
    <PageHeading title="Accounts" action={<div className="flex flex-wrap gap-2">
      {connectionList(db, user.id).some((connection) => connection.enabled) && <form action={syncAll}>
        <Button type="submit" size="sm"><RefreshCw size={14} aria-hidden="true" />Sync all</Button>
      </form>}
      {shown.length > 1 && <ButtonLink size="sm" scroll={false} href={href({ reorder: reorder ? "" : "1" })}>{reorder ? "Done" : "Reorder"}</ButtonLink>}
      <ButtonLink size="sm" variant="primary" scroll={false} href={href({ add: "1" })}><Plus size={14} aria-hidden="true" />Add account</ButtonLink>
    </div>} />

    {one("notice") && <p className="mb-3 rounded-lg bg-accent px-2.5 py-1.5 text-sm" role="status">{one("notice")}</p>}

    {list.length === 0 ? <Panel>
      <EmptyState title="No accounts yet" icon={Landmark} action={<ButtonLink href="/accounts?add=1" size="sm">Add an account</ButtonLink>} />
    </Panel> : <>
      <BalancePanel label={metricName(metric)} value={value} change={figure.change} from={figure.from} goodWhen={owed ? "down" : "up"}
        range={range} hrefFor={(key) => href({ range: key })} chart={chartData(data.dates, figure.values, figure.estimatedUntil)}
        select={<MetricSelect value={metric} options={metrics.map((key) => ({ value: key, label: metricName(key), href: href({ metric: key }) }))} />}>
        {changes.length > 0 && <details className="mt-2 text-sm text-muted">
          <summary className="w-fit cursor-pointer pointer-coarse:min-h-11">Change leaves out accounts added or closed in this period</summary>
          <ul>{changes.map((line) => <li key={line}>{line}</li>)}</ul>
        </details>}
      </BalancePanel>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="grid min-w-0 gap-4">
          {groups.map((group) => <Panel key={group.kind} aria-label={kinds[group.kind].group}>
            <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
              <h2>{kinds[group.kind].group}</h2>
              {group.figure.values.length > 1 && <span className="compact:order-last compact:w-full"><Delta change={group.figure.change}
                from={group.figure.from} goodWhen={group.kind === "loan" || group.kind === "credit_card" ? "down" : "up"} comparison="" /></span>}
              <strong className="ms-auto tabular-nums">{money(group.total)}</strong>
            </div>
            <ul>
              {group.rows.map((account, index) => <AccountRow key={account.id} account={account} trend={trends.get(account.id) ?? []}
                reorder={reorder ? { first: index === 0, last: index === group.rows.length - 1 } : undefined} />)}
            </ul>
            {group.hidden > 0 && <p className="border-t border-line pt-2 text-sm text-muted">Total includes {group.hidden} hidden</p>}
          </Panel>)}
          {aside.map(({ title, rows }) => rows.length > 0 && <Panel key={title}>
            <details>
              <summary className="cursor-pointer font-semibold pointer-coarse:min-h-11">{title} ({rows.length})</summary>
              <ul className="mt-2">{rows.map((account) => <AccountRow key={account.id} account={account} trend={[]} />)}</ul>
            </details>
          </Panel>)}
        </div>
        <SummaryRail assets={shares("asset")} liabilities={shares("liability")} percent={percent}
          hrefs={{ totals: href({ summary: "" }), percent: href({ summary: "percent" }) }} />
      </div>
    </>}

    {addKind && <AddDialog kind={isAccountKind(addKind) ? addKind : null} today={now}
      assets={list.filter((account) => securable(account.kind) && !account.closed_at).map(({ id, name }) => ({ id, name }))} />}
  </>;
}
