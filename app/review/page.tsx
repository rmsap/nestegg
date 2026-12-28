import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { PageHeading } from "../../components/page-heading";
import { Button, ButtonLink } from "../../components/ui/button";
import { CategoryIcon } from "../../components/ui/category-icon";
import { Delta } from "../../components/ui/delta";
import { Mark } from "../../components/ui/mark";
import { Panel } from "../../components/ui/panel";
import { Segmented } from "../../components/ui/segmented";
import { addMonths, today } from "../../lib/dates";
import { money, signedMoney } from "../../lib/finance";
import { cadenceLabels } from "../../lib/recurring";
import { monthLabel } from "../../lib/reporting";
import { database } from "../../server/db/connection";
import { review, reviewMonth } from "../../server/review/review";
import { currentUser } from "../../server/session";
import { completeReview } from "./actions";

export const dynamic = "force-dynamic";

const steps = ["In and out", "Budget", "Categories", "New", "Net worth", "To review"];
const row = "flex items-center gap-3 rounded-md px-1.5 py-1.5 text-ink! pointer-coarse:min-h-11";
const signed = (cents: number) => cents > 0 ? signedMoney(cents) : cents < 0 ? "-" + money(-cents) : money(0);
const none = (text: string) => <p className="py-4 text-muted">{text}</p>;

export default async function ReviewPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const user = await currentUser();
  const db = database();
  const now = today();
  const { month, oldest, last } = reviewMonth(db, user.id, params.month, now);
  const wanted = Number(params.step);
  const step = Number.isInteger(wanted) && wanted >= 1 && wanted <= steps.length ? wanted : 1;
  const data = review(db, user.id, month, now);
  const href = (next: number, at = month) => `/review?month=${at}&step=${next}`;
  const name = monthLabel(month), before = monthLabel(data.previous);

  const figures = () => <dl className="grid grid-cols-3 gap-4 compact:grid-cols-1">
    {([["Income", "income", "up"], ["Spending", "expense", "down"], ["Net", "net", "up"]] as const).map(([label, key, goodWhen]) => <div key={key}>
      <dt className="text-sm text-muted">{label}</dt>
      <dd>
        <Link href={data.hrefs[key]} className="text-[1.6rem] font-semibold tabular-nums text-ink! hover:underline">{key === "net" ? signed(data.totals.net) : money(data.totals[key])}</Link>
        {data.before && <div><Delta change={data.totals[key] - data.before[key]} from={data.before[key]} goodWhen={goodWhen} comparison={`vs ${before}`} /></div>}
        {data.mean && <div><Delta change={data.totals[key] - data.mean[key]} from={data.mean[key]} goodWhen={goodWhen} comparison={`vs ${data.meanMonths}-month average`} /></div>}
      </dd>
    </div>)}
  </dl>;

  const body: (() => ReactNode)[] = [
    () => data.rows ? figures() : none(`Nothing was recorded in ${name}`),
    () => !data.budget ? <>{none(`${name} had no budget`)}<ButtonLink size="sm" href={`/budget?month=${month}`}>Open budget</ButtonLink></> : <>
      <p className={`text-[1.6rem] font-semibold tabular-nums ${data.budget.remaining < 0 ? "text-danger" : "text-positive"}`}>
        {money(Math.abs(data.budget.remaining))} {data.budget.remaining < 0 ? "over" : "under"}
      </p>
      <p className="text-muted tabular-nums">{money(data.budget.actual)} spent of {money(data.budget.planned)} budgeted</p>
      <p className="mt-3 mb-1 font-medium">{data.budget.over.length ? `${data.budget.over.length} of ${data.budget.lines} lines went over` : "Every line stayed within its amount"}</p>
      <ul>{data.budget.over.map((line) => <li key={line.name}>
        <Link href={`/budget?month=${month}`} className={`${row} hover:bg-inset`}>
          <CategoryIcon icon={line.icon} color={line.color} size="sm" /><span className="min-w-0 flex-1 truncate">{line.name}</span>
          <span className="text-danger tabular-nums">Over by {money(line.over)}</span>
        </Link>
      </li>)}</ul>
    </>,
    () => !data.changes.length ? none(`Spending by category matched ${before}`) : <>
      <p className="mb-1 text-muted">Largest changes from {before}</p>
      <ul>{data.changes.map((item) => {
        const content = <>
          <CategoryIcon icon={item.icon ?? "tag"} color={item.color} size="sm" />
          <span className="min-w-0 flex-1">
            <span className="block truncate">{item.name}</span>
            <span className="block text-sm text-muted tabular-nums">{money(item.before)} to {money(item.value)}</span>
          </span>
          <span className={`font-medium tabular-nums ${item.change > 0 ? "text-danger" : "text-positive"}`}>{money(Math.abs(item.change))} {item.change > 0 ? "more" : "less"}</span>
        </>;
        return <li key={item.key} className="border-t border-line first:border-t-0">
          {item.href ? <Link href={item.href} className={`${row} hover:bg-inset`}>{content}</Link> : <div className={row}>{content}</div>}
        </li>;
      })}</ul>
    </>,
    () => <div className="grid gap-5 min-[681px]:grid-cols-2">
      <section aria-label="New merchants">
        <h2 className="mb-1">New merchants</h2>
        {!data.merchants.length ? none("No first-time merchants") : <ul>{data.merchants.map((item) => <li key={item.name}>
          <Link href={item.href} className={`${row} hover:bg-inset`}>
            <Mark name={item.name} size="sm" /><span className="min-w-0 flex-1 truncate">{item.name}</span><span className="tabular-nums">{money(item.cents)}</span>
          </Link>
        </li>)}</ul>}
      </section>
      <section aria-label="New subscriptions">
        <h2 className="mb-1">New subscriptions</h2>
        {!data.subscriptions.length ? none("None started recently") : <ul>{data.subscriptions.map((item) => <li key={item.href}>
          <Link href={item.href} className={`${row} hover:bg-inset`}>
            <Mark name={item.name} size="sm" />
            <span className="min-w-0 flex-1 truncate">{item.name}<span className="block text-sm text-muted">{cadenceLabels[item.cadence]}</span></span>
            <span className="tabular-nums">{money(item.cents)}</span>
          </Link>
        </li>)}</ul>}
      </section>
    </div>,
    () => !data.worth ? none("No balances were recorded at both ends of the month") : <>
      <p className="text-[1.6rem] font-semibold tabular-nums">{money(data.worth.after)}</p>
      <Delta change={data.worth.after - data.worth.before} from={data.worth.before} goodWhen="up" comparison={`during ${name}`} />
      <ul className="mt-3">{data.worth.movers.map((item) => <li key={item.href} className="border-t border-line first:border-t-0">
        <Link href={item.href} className={`${row} hover:bg-inset`}>
          <span className="min-w-0 flex-1 truncate">{item.name}</span>
          <span className={`tabular-nums ${item.change > 0 ? "text-positive" : "text-danger"}`}>{signed(item.change)}</span>
        </Link>
      </li>)}</ul>
    </>,
    () => <ul>
      {[
        { count: data.toReview, text: "to review", href: `/transactions?month=${month}&review=needs`, clear: "Everything is reviewed" },
        { count: data.uncategorized, text: "without a category", href: `/transactions?month=${month}&type=expense&uncategorized=1`, clear: "Every expense has a category" },
      ].map((item) => <li key={item.text} className="border-t border-line first:border-t-0">
        {item.count ? <Link href={item.href} className={`${row} hover:bg-inset`}>
          <span className="flex-1 font-medium tabular-nums">{item.count} {item.count === 1 ? "transaction" : "transactions"} {item.text}</span>
          <ChevronRight size={16} className="text-muted" aria-hidden="true" />
        </Link> : <p className={row}>{item.clear}</p>}
      </li>)}
    </ul>,
  ];

  const stepper = "justify-center pointer-coarse:min-w-11";
  return <>
    <PageHeading title="Monthly review" action={<nav aria-label="Review month" className="flex items-center gap-2">
      {month > oldest && <ButtonLink size="sm" className={stepper} href={href(1, addMonths(month, -1))} aria-label="Earlier month"><ChevronLeft size={16} aria-hidden="true" /></ButtonLink>}
      <span className="min-w-[9.5em] text-center text-sm font-medium">{name}</span>
      {month < last && <ButtonLink size="sm" className={stepper} href={href(1, addMonths(month, 1))} aria-label="Later month"><ChevronRight size={16} aria-hidden="true" /></ButtonLink>}
    </nav>} />

    <div className="mx-auto max-w-[760px]">
      <div className="mb-3 compact:hidden"><Segmented label="Review steps" items={steps.map((label, index) => ({ href: href(index + 1), label, current: index + 1 === step }))} /></div>
      <Panel aria-label={steps[step - 1]} className="min-h-72 p-5! compact:p-4!">
        <p className="mb-3 text-sm text-muted">{step} of {steps.length} · {steps[step - 1]}</p>
        {body[step - 1]()}
      </Panel>
      <div className="mt-3 flex items-center justify-between gap-3">
        {step > 1 ? <ButtonLink href={href(step - 1)}>Back</ButtonLink> : <span />}
        {step < steps.length ? <ButtonLink variant="primary" href={href(step + 1)}>Next</ButtonLink>
          : <form action={completeReview}>
            <input type="hidden" name="month" value={month} />
            <Button type="submit" variant="primary">Finish review</Button>
          </form>}
      </div>
    </div>
  </>;
}
