import { Metric, MetricGrid } from "../../components/metric";
import { PageHeading } from "../../components/page-heading";
import { Panel } from "../../components/ui/panel";
import { reportingMonth } from "../../lib/reporting";
import Link from "next/link";
import { money } from "../../lib/finance";
import { budgetIncome, budgetTotals, categories, uncategorizedSpending } from "../../server/budget/queries";
import { database } from "../../server/db/connection";
import { currentUser } from "../../server/session";
import { CategoryList } from "./category-list";
import { AddCategory } from "./add-category";

export const dynamic = "force-dynamic";

export default async function BudgetPage({ searchParams }: {
  searchParams: Promise<{ add?: string | string[]; notice?: string | string[]; month?: string | string[] }>;
}) {
  const { add, notice, month: selectedMonth } = await searchParams;
  const month = reportingMonth(selectedMonth);
  const user = await currentUser();
  const db = database();
  const list = categories(db, user.id, month);
  const expectedIncome = budgetIncome(db, user.id, month);
  const uncategorized = uncategorizedSpending(db, user.id, month);
  const { planned, spent } = budgetTotals(list, uncategorized);

  return <>
    <PageHeading title="Budget" period={{ month, path: "/budget" }} />
    {add !== "1" && typeof notice === "string" && <p className="mb-4 rounded-lg bg-accent px-2.5 py-1.5 text-sm" role="status">{notice}</p>}
    <MetricGrid>
      <Metric label="Remaining" value={planned - spent} />
      <Metric label="Expected income" value={expectedIncome} href={`/transactions?month=${month}&category=Income`} />
      <Metric label="Planned savings" value={expectedIncome - planned} />
    </MetricGrid>
    {uncategorized !== 0 && <Panel className="mb-4" heading="Uncategorized" headingAside={<strong>{money(uncategorized)}</strong>}>
      <Link href={`/transactions?month=${month}&category=Uncategorized`}>Review transactions</Link>
    </Panel>}
    <CategoryList key={month} list={list} month={month} />
    {add === "1" && <AddCategory list={list} month={month} notice={typeof notice === "string" ? notice : undefined} />}
  </>;
}
