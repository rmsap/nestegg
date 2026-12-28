import Link from "next/link";
import { redirect } from "next/navigation";
import { Activity } from "../components/activity";
import { Metric, MetricGrid } from "../components/metric";
import { AreaChart } from "../components/charts/area-chart";
import { PageHeading } from "../components/page-heading";
import { ButtonLink } from "../components/ui/button";
import { EmptyState } from "../components/ui/empty-state";
import { Panel } from "../components/ui/panel";
import { budgetTotals, categories, monthSpending, uncategorizedSpending } from "../server/budget/queries";
import { addMonths, daysInMonth, today } from "../lib/dates";
import { currentMonth, monthLabel, reportingMonth } from "../lib/reporting";
import { cumulativeSpending } from "../lib/spending";
import { accounts, inNetWorth, knownNetWorth } from "../server/accounts/queries";
import { transactions } from "../server/transactions/queries";
import { preferences } from "../server/users/preferences";
import { database } from "../server/db/connection";
import { currentUser } from "../server/session";

export const dynamic = "force-dynamic";

const legacyRoutes = new Map([
  ["budget", "/budget"],
  ["transactions", "/transactions"],
  ["accounts", "/accounts"],
  ["goals", "/goals"],
]);

export default async function OverviewPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { view, ...filters } = await searchParams;
  const route = typeof view === "string" ? legacyRoutes.get(view) : undefined;
  if (route) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) {
      if (typeof value === "string") query.set(key, value);
    }
    redirect(query.size ? route + "?" + query.toString() : route);
  }

  const month = reportingMonth(filters.month);
  const user = await currentUser();
  const db = database();
  const { countPending } = preferences(db, user.id);
  const { planned, spent } = budgetTotals(categories(db, user.id, month), uncategorizedSpending(db, user.id, month));
  const activity = transactions(db, user.id, month);
  const recent = activity.slice(0, 5);
  const previous = addMonths(month, -1);
  const before = transactions(db, user.id, previous);
  // The month in progress stops at today; a month still ahead has no days yet.
  const elapsed = month < currentMonth() ? daysInMonth(month) : month === currentMonth() ? Number(today().slice(8)) : 0;
  const current = cumulativeSpending(activity, elapsed);
  const last = cumulativeSpending(before, daysInMonth(previous));
  const days = Math.max(daysInMonth(month), daysInMonth(previous));
  const dayValues = (values: number[]) => Array.from({ length: days }, (_, index) => values[index] ?? null);
  const hasSpending = [...current, ...last].some((value) => value !== 0);
  const accountList = accounts(db, user.id).filter(inNetWorth);
  const hasBalances = accountList.some((account) => account.balance_cents !== null);
  const allBalances = accountList.every((account) => account.balance_cents !== null);

  return <>
    <PageHeading title="Overview" period={{ month, path: "/" }} />
    {user.sessionId === null && <p className="mb-4 text-sm text-muted">Sign-in is off. <Link href="/settings/sign-in">Set a password</Link></p>}
    <MetricGrid>
      <Metric label="Left to spend" value={planned - spent} href={"/budget?month=" + month} />
      <Metric label={countPending ? "Total spending" : "Posted spending"} value={monthSpending(db, user.id, month)} href={"/transactions?month=" + month} />
      {hasBalances && <Metric label={allBalances ? "Net worth" : "Net worth from known balances"}
        value={knownNetWorth(accountList)} href="/accounts" />}
    </MetricGrid>
    <Panel className="mb-4" heading="Spending" headingAside={<span className="text-sm text-muted">{countPending ? "Running total" : "Posted, running total"}</span>}>
      {hasSpending
        ? <AreaChart label={`Spending by day, ${monthLabel(month)} against ${monthLabel(previous)}`} zero
          labels={Array.from({ length: days }, (_, index) => `Day ${index + 1}`)}
          series={[{ name: monthLabel(month), values: dayValues(current) }, { name: monthLabel(previous), values: dayValues(last) }]} />
        : <EmptyState title="No spending to compare yet" action={<ButtonLink href="/connections" size="sm">Go to Connections</ButtonLink>} />}
    </Panel>
    <Panel heading="Recent activity"
      headingAside={<Link href={"/transactions?month=" + month}>All transactions</Link>}>
      <Activity list={recent} />
    </Panel>
  </>;
}
