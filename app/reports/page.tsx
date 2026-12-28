import { ChartPie, Download, ListFilter, Save, X } from "lucide-react";
import Link from "next/link";
import { Donut } from "../../components/charts/donut";
import { Sankey } from "../../components/charts/sankey";
import { ShareBars } from "../../components/charts/share-bars";
import { TrendBars } from "../../components/charts/trend-bars";
import { PageHeading } from "../../components/page-heading";
import { ButtonLink, buttonClass } from "../../components/ui/button";
import { CategoryIcon } from "../../components/ui/category-icon";
import { EmptyState } from "../../components/ui/empty-state";
import { Mark } from "../../components/ui/mark";
import { Panel } from "../../components/ui/panel";
import { Segmented } from "../../components/ui/segmented";
import { categoryChoices } from "../../lib/category-choices";
import { chartColor } from "../../lib/charts";
import { today } from "../../lib/dates";
import { money, signedMoney } from "../../lib/finance";
import { units } from "../../lib/periods";
import {
  chartDimensions, charts, dimensions, itemHref, parseReport, rateText, reportHref, savingsRate, serializeReport, tabCharts, tabs, type Tab,
} from "../../lib/reports";
import { describeFilter, emptyFilter, serializeFilter, transactionsHref } from "../../lib/transaction-filters";
import { database } from "../../server/db/connection";
import { buildReport } from "../../server/reports/build";
import { savedReports } from "../../server/reports/saved";
import { currentUser } from "../../server/session";
import { tagList } from "../../server/tags/tags";
import { accountChoices, merchantChoices } from "../../server/transactions/choices";
import { FilterPanel } from "../transactions/filter-panel";
import { ReportTable } from "./report-table";
import { SaveDialog } from "./save-dialog";

export const dynamic = "force-dynamic";

const unitWords = { week: "Week", month: "Month", quarter: "Quarter", year: "Year" };
const SLICES = 8;

export default async function ReportsPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const one = (name: string) => typeof params[name] === "string" ? params[name] : "";
  const state = parseReport(params);
  const { tab, chart, by, filter } = state;
  const user = await currentUser();
  const db = database();
  const now = today();
  const report = buildReport(db, user.id, state, now);
  const { totals, side, table } = report;
  const saved = savedReports(db, user.id);
  const current = saved.find((item) => String(item.id) === one("saved")) ?? null;
  const keep = { saved: current ? String(current.id) : "" };
  const view = serializeReport(state).toString();
  const here = reportHref(state, {}, keep);

  const choices = categoryChoices(report.categories);
  const accounts = accountChoices(db, user.id);
  const merchants = merchantChoices(db, user.id);
  const tags = tagList(db, user.id).map(({ id, name }) => ({ id, name }));
  const chips = describeFilter(filter, {
    category: new Map(choices.map((item) => [item.id, item.name])),
    merchant: new Map(merchants.map((item) => [item.id, item.name])),
    account: new Map(accounts.map((item) => [item.id, item.name])),
    tag: new Map(tags.map((item) => [item.id, item.name])),
  });
  const panelKeep = new URLSearchParams([...serializeReport({ ...state, filter: emptyFilter() })]);
  if (current) panelKeep.set("saved", String(current.id));

  const figures = [
    { label: "Income", value: money(totals.income), href: transactionsHref({ ...filter, type: "income" }) },
    { label: "Expenses", value: money(totals.expense), href: transactionsHref({ ...filter, type: "expense" }) },
    { label: "Net", value: totals.net > 0 ? signedMoney(totals.net) : money(totals.net), href: report.netHref, tone: totals.net > 0 ? "text-positive" : totals.net < 0 ? "text-danger" : "" },
    { label: "Savings rate", value: rateText(savingsRate(totals)) },
  ];
  const sideName = side === "income" ? "Income" : "Spending";
  const title = chart === "sankey" ? "Cash flow"
    : chart === "trend" ? `${tab === "cashflow" ? "Cash flow" : sideName} by ${report.unit}`
      : `${sideName} by ${dimensions[by].toLowerCase()}`;
  const empty = tab === "cashflow" ? report.rows.length === 0 : !report.rows.some((row) => row.type === side);

  const drawn = () => {
    if (empty) {
      // With no records at all, the filters are not what is in the way.
      const filtering = chips.length > 0 && Boolean(db.prepare("SELECT 1 FROM ledger WHERE user_id = ? LIMIT 1").get(user.id));
      return <EmptyState icon={ChartPie} title={filtering ? "Nothing matches these filters" : "Nothing to report yet"}
        action={filtering
          ? <ButtonLink size="sm" href={reportHref(state, { filter: emptyFilter() })}>Clear filters</ButtonLink>
          : <ButtonLink size="sm" href="/connections">Go to Connections</ButtonLink>} />;
    }
    if (chart === "sankey") {
      return report.flow!.nodes.length
        ? <Sankey label="Where the money came from and went" flow={report.flow!} />
        : <p className="py-6 text-center text-sm text-muted">These amounts cancel out, so there is no flow to draw</p>;
    }
    if (chart === "trend") {
      const flowing = tab === "cashflow";
      return <TrendBars label={title} showNet={flowing}
        names={flowing ? { positive: "Income", negative: "Expenses" } : { positive: sideName }}
        color={side === "expense" && !flowing ? "var(--color-negative-fill)" : undefined}
        bars={report.buckets.map((bucket) => ({ label: bucket.label, positive: flowing ? bucket.income : bucket[side], negative: flowing ? -bucket.expense : 0 }))}
        links={report.buckets.map((bucket) => bucket.href ? { href: bucket.href, label: `Transactions for ${bucket.label}` } : null)} />;
    }
    if (chart === "donut") {
      const positive = report.items.filter((item) => item.value > 0);
      const top = positive.length > SLICES ? positive.slice(0, SLICES - 1) : positive;
      const rest = positive.slice(top.length);
      const segments = top.map((item, index) => ({ name: item.name, value: item.value, href: item.href, color: chartColor(index) }));
      if (rest.length) {
        segments.push({
          name: "Other", value: rest.reduce((sum, item) => sum + item.value, 0), color: "var(--color-chart-axis)",
          href: itemHref(filter, side, by, { ids: rest.flatMap((item) => item.ids), none: rest.some((item) => item.none) }),
        });
      }
      return <div className="mx-auto max-w-[640px] py-2">
        <Donut label={title} segments={segments}
          center={{ value: money(segments.reduce((sum, item) => sum + item.value, 0)), label: report.items.some((item) => item.value < 0) ? "Before credits" : "Total" }} />
      </div>;
    }
    return <ShareBars label={title} rows={report.items.map((item) => ({
      key: item.key, name: item.name, value: item.value, percent: item.percent, href: item.href,
      leading: by === "merchant" || by === "account" ? <Mark name={item.name} size="sm" />
        : by === "tag" ? undefined : <CategoryIcon icon={item.icon ?? "tag"} color={item.color} size="sm" />,
    }))} />;
  };

  // On a phone these join the toolbar, so the controls take two rows.
  const actions = <>
    <ButtonLink size="sm" scroll={false} href={reportHref(state, {}, { ...keep, save: "1" })} className="shrink-0 pointer-coarse:min-w-11">
      <Save size={14} aria-hidden="true" /><span className="compact:sr-only">{current ? "Edit saved" : "Save"}</span>
    </ButtonLink>
    <a className={buttonClass({ size: "sm", className: "shrink-0 text-ink! pointer-coarse:min-w-11" })} href={`/reports/export?${view}`} download>
      <Download size={14} aria-hidden="true" /><span className="compact:sr-only">CSV</span>
    </a>
  </>;

  return <>
    <PageHeading title="Reports"
      tabs={(Object.keys(tabs) as Tab[]).map((key) => ({ href: reportHref(state, { tab: key, chart: tabCharts[key][0] }), label: tabs[key], current: key === tab }))}
      action={<div className="flex flex-wrap gap-2 compact:hidden">{actions}</div>} />

    {one("notice") && <p className="mb-3 rounded-lg bg-accent px-2.5 py-1.5 text-sm" role="status">{one("notice")}</p>}

    {saved.length > 0 && <nav aria-label="Saved reports" className="mb-3 flex items-center gap-2 overflow-x-auto p-1">
      <span className="text-sm text-muted">Saved</span>
      {saved.map((item) => <Link key={item.id} href={`/reports?${item.params}&saved=${item.id}`} aria-current={item.id === current?.id ? "true" : undefined}
        className="flex shrink-0 items-center rounded-full border border-line bg-surface px-2.5 py-0.5 text-sm text-ink! hover:bg-accent aria-[current=true]:border-primary-border aria-[current=true]:font-semibold pointer-coarse:min-h-11">
        {item.name}
      </Link>)}
    </nav>}

    <div className="mb-3 flex flex-wrap items-center gap-2">
      <ButtonLink size="sm" scroll={false} href={reportHref(state, {}, { ...keep, filters: "date" })}>Date</ButtonLink>
      <ButtonLink size="sm" scroll={false} href={reportHref(state, {}, { ...keep, filters: "1" })}><ListFilter size={14} aria-hidden="true" /><span className="compact:sr-only">Filters</span></ButtonLink>
      <Segmented label="Chart" items={tabCharts[tab].map((key) => ({ href: reportHref(state, { chart: key }, keep), label: charts[key], current: key === chart }))} />
      <div className="hidden gap-2 compact:ms-auto compact:flex">{actions}</div>
      {chart === "trend"
        ? <Segmented label="Interval" items={units.map((unit) => ({ href: reportHref(state, { unit }, keep), label: unitWords[unit], current: unit === report.unit }))} />
        : <Segmented label="Group by" items={chartDimensions(chart).map((key) => ({ href: reportHref(state, { by: key }, keep), label: dimensions[key], current: key === by }))} />}
    </div>

    {chips.length > 0 && <ul className="mb-3 flex flex-wrap items-center gap-2" aria-label="Active filters">
      {chips.map((chip) => <li key={chip.key}>
        <Link href={reportHref(state, { filter: chip.without }, keep)} scroll={false} aria-label={`Remove filter ${chip.label}`}
          className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-0.5 text-sm text-ink! hover:bg-accent pointer-coarse:min-h-11">
          {chip.label}<X size={13} aria-hidden="true" />
        </Link>
      </li>)}
      <li><Link className="text-sm" href={reportHref(state, { filter: emptyFilter() }, keep)}>Clear all</Link></li>
    </ul>}

    <dl className="mb-3 grid grid-cols-4 divide-x divide-line rounded-xl border border-line bg-surface compact:grid-cols-2 compact:divide-x-0" aria-label="Totals">
      {figures.map(({ label, value, href, tone }) => <div key={label} className="px-4 py-2">
        <dt className="text-sm text-muted">{label}</dt>
        <dd className={`text-lg font-semibold tabular-nums wrap-anywhere ${tone ?? ""}`}>
          {href ? <Link href={href} className={`${tone || "text-ink!"} underline-offset-4 hover:underline`}>{value}</Link> : value}
        </dd>
      </div>)}
    </dl>

    <Panel heading={title} className="mb-3">{drawn()}</Panel>
    {!empty && <Panel aria-label="Table"><ReportTable caption={title} table={table} /></Panel>}

    {one("filters") && <FilterPanel view={serializeFilter(filter).toString()} start={one("filters") === "date" ? "date" : "all"}
      closeHref={here} base="/reports" keep={panelKeep.toString()} options={{
        category: choices.map((choice) => ({ id: choice.id, name: choice.name, group: choice.group, child: choice.name !== choice.group })),
        merchant: merchants, account: accounts.map(({ id, name }) => ({ id, name })), tag: tags,
      }} />}
    {one("save") === "1" && <SaveDialog view={view} closeHref={here} saved={current} relative={filter.preset !== null} error={one("error")} />}
  </>;
}
