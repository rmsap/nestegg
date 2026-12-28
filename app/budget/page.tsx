import { ChevronLeft, ChevronRight, Plus, Settings2 } from "lucide-react";
import { PageHeading } from "../../components/page-heading";
import { MonthNav } from "../../components/month-nav";
import { ButtonLink } from "../../components/ui/button";
import { hasPlan, historyMonths, monthPace, monthView } from "../../lib/budget";
import { addMonths, today } from "../../lib/dates";
import { readId } from "../../lib/forms";
import { reportingMonth } from "../../lib/reporting";
import { repeating } from "../../server/budget/plan";
import { categories, loadBudget } from "../../server/budget/queries";
import { database } from "../../server/db/connection";
import { plannedContributions } from "../../server/goals/planned";
import { recurringProgress } from "../../server/goals/recurring";
import { currentUser } from "../../server/session";
import { AddCategory } from "./add-category";
import { CategoryList } from "./category-list";
import { CategoryOptions } from "./options-modal";
import { rowMaker } from "./rows";
import { BudgetSettings } from "./settings-modal";
import { StartOffer } from "./start-offer";
import { Summary } from "./summary";
import { YearGrid } from "./year-grid";

export const dynamic = "force-dynamic";

type Value = string | string[] | undefined;

export default async function BudgetPage({ searchParams }: {
  searchParams: Promise<{ add?: Value; added?: Value; blank?: Value; month?: Value; notice?: Value; options?: Value; settings?: Value; view?: Value }>;
}) {
  const params = await searchParams;
  const month = reportingMonth(params.month);
  const year = params.view === "year";
  const user = await currentUser();
  const db = database();
  const data = loadBudget(db, user.id);
  const now = today();
  const progress = recurringProgress(db, user.id, now);
  const contributionsFor = (at: string) => plannedContributions(db, user.id, at, now, progress);
  const sum = (items: { cents: number }[]) => items.reduce((total, item) => total + item.cents, 0);
  const contributions = contributionsFor(month);
  const view = monthView(data, month, sum(contributions));
  const pace = monthPace(month, now);
  const id = (value: Value) => typeof value === "string" ? readId(value) : 0;
  const added = id(params.added);
  const options = id(params.options);
  const notice = typeof params.notice === "string" ? params.notice : undefined;
  const modal = params.add === "1" || params.settings === "1" || options > 0;
  const previous = addMonths(month, -1);
  const offer = !year && !view.hasPlan && params.blank !== "1";
  const extra: Record<string, string> = year ? { view: "year" } : {};
  const yearLink = (offset: number) => `/budget?view=year&month=${addMonths(month, offset)}`;

  return <>
    <PageHeading title="Budget" tabs={[
      { href: `/budget?month=${month}`, label: "Month", current: !year },
      { href: `/budget?view=year&month=${month}`, label: "Year", current: year },
    ]} action={<div className="flex flex-wrap items-center gap-2">
      {year ? <>
        <div className="hidden items-center gap-2 min-[681px]:flex">
          <ButtonLink href={yearLink(-12)} size="sm" aria-label="Previous year"><ChevronLeft size={16} aria-hidden="true" /></ButtonLink>
          <span className="text-sm font-medium tabular-nums">{month.slice(0, 4)}</span>
          <ButtonLink href={yearLink(12)} size="sm" aria-label="Next year"><ChevronRight size={16} aria-hidden="true" /></ButtonLink>
        </div>
        <div className="min-[681px]:hidden"><MonthNav month={month} path="/budget" filters={extra} /></div>
      </> : <MonthNav month={month} path="/budget" />}
      <ButtonLink href={`/budget?month=${month}&settings=1`} size="sm" scroll={false}>
        <Settings2 size={16} aria-hidden="true" /><span className="compact:sr-only">Settings</span>
      </ButtonLink>
      <ButtonLink href={`/budget?month=${month}&add=1`} size="sm" scroll={false} aria-label="Add category" title="Add category" className="justify-center pointer-coarse:min-w-11">
        <Plus size={16} aria-hidden="true" /><span className="compact:hidden">Add category</span>
      </ButtonLink>
    </div>} />
    {!modal && notice && <p className="mb-4 rounded-lg bg-accent px-2.5 py-1.5 text-sm" role="status">{notice}</p>}
    {offer && <StartOffer month={month} copy={hasPlan(data, previous)} average={historyMonths(data, month, now).length > 0}
      repeating={[...repeating(db, user.id, month).values()].some((value) => value !== null)} />}
    {year
      ? <YearGrid selected={month} added={added}
          views={Array.from({ length: 12 }, (_, index) => {
            const at = `${month.slice(0, 4)}-${String(index + 1).padStart(2, "0")}`;
            return monthView(data, at, sum(contributionsFor(at)));
          })} />
      : <div className="grid grid-cols-[minmax(0,1fr)_19rem] items-start gap-4 max-[1020px]:grid-cols-[minmax(0,1fr)]">
        <CategoryList key={month} view={view} month={month} pace={pace} added={added} row={rowMaker(data.categories, month)} />
        <div className="sticky top-4 max-[1020px]:static max-[1020px]:-order-1"><Summary view={view} pace={pace} contributions={contributions} /></div>
      </div>}
    {params.add === "1" && <AddCategory list={categories(db, user.id, month)} month={month} notice={notice} />}
    {params.settings === "1" && <BudgetSettings data={data} month={month} notice={notice} />}
    {options > 0 && <CategoryOptions data={data} view={view} id={options} notice={notice} />}
  </>;
}
