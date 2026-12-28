import { ChevronLeft, ChevronRight, Waves } from "lucide-react";
import { ShareBars } from "../../components/charts/share-bars";
import { TrendBars } from "../../components/charts/trend-bars";
import { PageHeading } from "../../components/page-heading";
import { ButtonLink } from "../../components/ui/button";
import { CategoryIcon } from "../../components/ui/category-icon";
import { Delta } from "../../components/ui/delta";
import { EmptyState } from "../../components/ui/empty-state";
import { Mark } from "../../components/ui/mark";
import { Panel } from "../../components/ui/panel";
import { Segmented } from "../../components/ui/segmented";
import { StatTile } from "../../components/ui/stat-tile";
import { today } from "../../lib/dates";
import { money, signedMoney } from "../../lib/finance";
import { parsePeriod, periodLabel, periodOf, periodRange, shiftPeriod } from "../../lib/periods";
import {
  breakdown, dated, dimensions, itemHref, percentages, rateText, reportHref, savingsRate, totals, trend, type Side,
} from "../../lib/reports";
import { emptyFilter, transactionsHref } from "../../lib/transaction-filters";
import { categoryList } from "../../server/categories/categories";
import { database } from "../../server/db/connection";
import { reportRows } from "../../server/reports/reports";
import { currentUser } from "../../server/session";

export const dynamic = "force-dynamic";

const periods = { month: { label: "Month", bars: 12 }, quarter: { label: "Quarter", bars: 8 }, year: { label: "Year", bars: 5 } };
const groupings = ["category", "group", "merchant"] as const;

export default async function CashFlowPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const unit = (["month", "quarter", "year"] as const).find((item) => item === params.period) ?? "month";
  const by = groupings.find((item) => item === params.by) ?? "category";
  const now = today();
  const present = periodOf(now, unit);
  const at = parsePeriod(params.at, unit) ?? present;
  const href = (next: { unit?: string; at?: string; by?: string }) => {
    const search = new URLSearchParams({ period: next.unit ?? unit, by: next.by ?? by });
    const key = next.at ?? at;
    if (!next.unit && key !== present) search.set("at", key);
    return `/cash-flow?${search}`;
  };

  const user = await currentUser();
  const db = database();
  const over = (key: string) => {
    const { start, end } = periodRange(key, unit);
    return dated(emptyFilter(), start, end);
  };
  const filter = unit === "month" ? { ...emptyFilter(), month: at } : over(at);
  const rows = reportRows(db, user.id, filter, now);
  const sum = totals(rows);
  const previous = shiftPeriod(at, unit, -1);
  const before = totals(reportRows(db, user.id, over(previous), now));
  const comparison = `vs ${periodLabel(previous, unit)}`;

  // The window ends today unless the chosen period would fall off its start.
  const count = periods[unit].bars;
  const last = at > present || at <= shiftPeriod(present, unit, -count) ? at : present;
  const window = dated(emptyFilter(), periodRange(shiftPeriod(last, unit, 1 - count), unit).start, periodRange(last, unit).end);
  const buckets = trend(reportRows(db, user.id, window, now), window, now, unit);
  const categories = categoryList(db, user.id);
  const label = periodLabel(at, unit);

  const side = (of: Side, title: string) => {
    const items = breakdown(rows, of, by, categories);
    const shares = percentages(items.map((item) => item.value));
    return <Panel heading={title} headingAside={<a className="font-semibold tabular-nums text-ink!" href={transactionsHref({ ...filter, type: of })}>{money(sum[of])}</a>}>
      {items.length === 0
        ? <p className="py-4 text-center text-sm text-muted">No {title.toLowerCase()} in {label}</p>
        : <ShareBars label={`${title} by ${dimensions[by].toLowerCase()}`} rows={items.map((item, index) => ({
          key: item.key, name: item.name, value: item.value, percent: shares[index], href: itemHref(filter, of, by, item),
          leading: by === "merchant" ? <Mark name={item.name} size="sm" /> : <CategoryIcon icon={item.icon ?? "tag"} color={item.color} size="sm" />,
        }))} />}
    </Panel>;
  };

  const step = "justify-center pointer-coarse:min-w-11";
  const rate = savingsRate(sum), rateBefore = savingsRate(before);

  return <>
    <PageHeading title="Cash flow"
      tabs={(Object.keys(periods) as (keyof typeof periods)[]).map((key) => ({ href: href({ unit: key }), label: periods[key].label, current: key === unit }))}
      action={<nav aria-label="Period" className="flex flex-wrap items-center gap-2">
        <ButtonLink size="sm" className={step} href={href({ at: shiftPeriod(at, unit, -1) })} aria-label={`Previous ${unit}`}><ChevronLeft size={16} aria-hidden="true" /></ButtonLink>
        <span className="min-w-[9.5em] text-center text-sm font-medium tabular-nums">{label}</span>
        <ButtonLink size="sm" className={step} href={href({ at: shiftPeriod(at, unit, 1) })} aria-label={`Next ${unit}`}><ChevronRight size={16} aria-hidden="true" /></ButtonLink>
        {at !== present && <ButtonLink size="sm" href={href({ at: present })}>Today</ButtonLink>}
      </nav>} />

    <Panel className="mb-3">
      {buckets.some((bucket) => bucket.rows)
        ? <TrendBars label={`Income and expenses by ${unit}`} showNet names={{ positive: "Income", negative: "Expenses" }}
          bars={buckets.map((bucket) => ({ label: periodLabel(bucket.key, unit, true), positive: bucket.income, negative: -bucket.expense }))}
          links={buckets.map((bucket) => ({ href: href({ at: bucket.key }), label: `Show ${periodLabel(bucket.key, unit)}`, current: bucket.key === at }))} />
        : <EmptyState icon={Waves} title="No income or expenses in these periods" action={<ButtonLink size="sm" href="/connections">Go to Connections</ButtonLink>} />}
    </Panel>

    <div className="mb-3 grid grid-cols-4 gap-3 compact:grid-cols-2">
      <StatTile label="Income" value={money(sum.income)} href={transactionsHref({ ...filter, type: "income" })}
        note={<Delta change={sum.income - before.income} from={before.income} comparison={comparison} goodWhen="up" />} />
      <StatTile label="Expenses" value={money(sum.expense)} href={transactionsHref({ ...filter, type: "expense" })}
        note={<Delta change={sum.expense - before.expense} from={before.expense} comparison={comparison} goodWhen="down" />} />
      <StatTile label="Net" value={sum.net > 0 ? signedMoney(sum.net) : money(sum.net)} href={rows.length ? transactionsHref(filter) : undefined}
        tone={sum.net > 0 ? "positive" : sum.net < 0 ? "negative" : "default"}
        note={<Delta change={sum.net - before.net} from={before.net} comparison={comparison} goodWhen="up" />} />
      <StatTile label="Savings rate" value={rateText(rate)} note={`${rateText(rateBefore)} ${comparison.replace("vs", "in")}`} />
    </div>

    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <Segmented label="Group by" items={groupings.map((key) => ({ href: href({ by: key }), label: dimensions[key], current: key === by }))} />
      <ButtonLink size="sm" href={reportHref({ tab: "cashflow", chart: "sankey", by: by === "group" ? "group" : "category", unit: null, filter })}>Open in reports</ButtonLink>
    </div>
    <div className="grid grid-cols-2 items-start gap-3 max-[980px]:grid-cols-1">
      {side("income", "Income")}
      {side("expense", "Expenses")}
    </div>
  </>;
}
