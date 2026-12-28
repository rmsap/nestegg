import {
  CalendarClock, Check, ChevronRight, Repeat, Tag, Target, Unplug, Wallet, ListChecks, type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { AreaChart } from "../../components/charts/area-chart";
import { Sparkline } from "../../components/charts/sparkline";
import { Amount } from "../../components/ui/amount";
import { ButtonLink } from "../../components/ui/button";
import { CategoryIcon } from "../../components/ui/category-icon";
import { Delta } from "../../components/ui/delta";
import { EmptyState } from "../../components/ui/empty-state";
import { Mark } from "../../components/ui/mark";
import { ProgressBar } from "../../components/ui/progress-bar";
import { Segmented } from "../../components/ui/segmented";
import type { BudgetSection } from "../../lib/budget";
import type { WidgetKey } from "../../lib/dashboard";
import { addMonths } from "../../lib/dates";
import { money, signedMoney } from "../../lib/finance";
import { periodLabel } from "../../lib/periods";
import { currentStatuses } from "../../lib/recurring-goals";
import { monthLabel } from "../../lib/reporting";
import { paceStates } from "../../lib/savings-goals";
import * as data from "../../server/dashboard/data";
import { rowLink, Widget } from "./frame";

export type Options = { compare: "last" | "average"; href: (extra: Record<string, string>) => string };

const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const shortDate = (date: string) => day.format(new Date(date + "T00:00:00Z"));
const signed = (cents: number) => cents > 0 ? signedMoney(cents) : cents < 0 ? "-" + money(-cents) : money(0);
const figure = "text-[1.4rem] leading-tight font-semibold tabular-nums wrap-anywhere";
const chevron = <ChevronRight size={15} className="shrink-0 text-muted" aria-hidden="true" />;

const lanes: Record<data.Lane["key"], LucideIcon> = {
  connections: Unplug, late: CalendarClock, over: Wallet, goals: Target, review: ListChecks, uncategorized: Tag, recurring: Repeat,
};

function attention(ctx: data.Context) {
  const all = data.attention(ctx);
  const waiting = all.filter((lane) => lane.count > 0), clear = all.filter((lane) => !lane.count);
  return <section aria-label="Needs attention" className="h-full rounded-xl border border-line bg-surface p-4">
    <h2 className="mb-2">Needs attention</h2>
    {waiting.length === 0
      ? <p className="flex items-center gap-2 py-2"><Check size={16} className="text-positive" aria-hidden="true" />Nothing needs you</p>
      : <ul className="grid gap-0.5">
        {waiting.map((lane) => {
          const Icon = lanes[lane.key];
          const tone = lane.tone === "critical" ? "text-danger" : lane.tone === "caution" ? "text-caution" : "text-muted";
          return <li key={lane.key}>
            <Link href={lane.href} className={`${rowLink} ${lane.tone === "critical" ? "bg-danger-soft hover:bg-danger-soft! hover:underline" : ""}`}>
              <Icon size={16} className={`shrink-0 ${tone}`} aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium tabular-nums">{lane.text}</span>
                {lane.detail && <span className="block truncate text-sm text-muted">{lane.detail}</span>}
              </span>
              {chevron}
            </Link>
          </li>;
        })}
      </ul>}
    {clear.length > 0 && <details className="mt-1 border-t border-line pt-1 text-sm text-muted">
      <summary className="w-fit cursor-pointer rounded-sm px-1.5 py-1 pointer-coarse:min-h-11">{clear.length} {clear.length === 1 ? "check" : "checks"} clear</summary>
      <ul className="grid gap-0.5 px-1.5 pt-1">
        {clear.map((lane) => <li key={lane.key} className="flex items-center gap-2"><Check size={13} aria-hidden="true" />{lane.clear}</li>)}
      </ul>
    </details>}
  </section>;
}

function spending(ctx: data.Context, { compare, href }: Options) {
  const found = data.spending(ctx, compare);
  const name = monthLabel(ctx.month);
  const other = compare === "average" ? found.months ? `${found.months}-month average` : "Average" : monthLabel(found.previous);
  return <Widget title="Spending" href={`/cash-flow?period=month&at=${ctx.month}`} link="Cash flow"
    aside={<Segmented label="Compare spending with" items={[
      { href: href({ compare: "" }), label: "Last month", current: compare === "last" },
      { href: href({ compare: "average" }), label: "6-month average", current: compare === "average" },
    ]} />}>
    {found.hasData
      ? <AreaChart zero
        label={`Spending by day, ${name} against ${compare === "average" ? "the " + other.toLowerCase() : other}`}
        labels={Array.from({ length: found.days }, (_, index) => `Day ${index + 1}`)}
        series={[{ name, values: found.current }, { name: other, values: found.other }]} />
      : <EmptyState title="No spending to compare yet" action={<ButtonLink href="/connections" size="sm">Go to Connections</ButtonLink>} />}
  </Widget>;
}

function budgetBar(label: string, section: BudgetSection, pace?: number, income?: boolean) {
  const left = section.remaining;
  return <div key={label}>
    <div className="flex items-baseline justify-between gap-2 text-sm">
      <span className="font-medium">{label}</span>
      <span className="text-muted tabular-nums">{money(section.actual)} of {money(section.planned + section.carry)}</span>
    </div>
    <ProgressBar label={`${label} budget`} value={section.actual} limit={section.planned + section.carry} pace={pace} overIsGood={income} />
    <p className={`text-right text-xs tabular-nums ${left < 0 ? income ? "text-positive" : "text-danger" : "text-muted"}`}>
      {left < 0 ? `${money(-left)} ${income ? "extra" : "over"}` : `${money(left)} ${income ? "to come" : "left"}`}
    </p>
  </div>;
}

function budget(ctx: data.Context) {
  const found = data.budget(ctx);
  const { view, pace } = found;
  return <Widget title="Budget" href={found.href} link="Open budget" aside={<span className="text-sm text-muted">{monthLabel(ctx.month)}</span>}>
    {!found.planned
      ? <EmptyState icon={Wallet} title="No budget for this month" action={<ButtonLink href={found.href} size="sm">Set up budget</ButtonLink>} />
      : <div className="grid gap-2">
        {view.income.planned > 0 && budgetBar("Income", view.income, pace, true)}
        {view.flex ? [budgetBar("Fixed", view.flex.fixed, pace), budgetBar("Flexible", view.flex.flexible, pace), budgetBar("Non-monthly", view.flex.nonMonthly, pace)]
          : budgetBar("Expenses", view.expense, pace)}
        {found.closest.length > 0 && <ul aria-label="Closest to the limit" className="border-t border-line pt-1">
          {found.closest.map((node) => <li key={node.category.id}>
            <Link href={found.href} className={rowLink}>
              <CategoryIcon icon={node.category.icon} color={node.category.color} size="sm" />
              <span className="min-w-0 flex-1 truncate text-sm">{node.category.name}</span>
              <span className={`text-sm tabular-nums ${node.remaining < 0 ? "font-medium text-danger" : "text-muted"}`}>
                {node.remaining < 0 ? `Over by ${money(-node.remaining)}` : `${money(node.remaining)} left`}
              </span>
            </Link>
          </li>)}
        </ul>}
      </div>}
  </Widget>;
}

function netWorth(ctx: data.Context) {
  const found = data.netWorth(ctx);
  const values = found.chart.values.filter((value) => value !== null);
  return <Widget title="Net worth" href="/accounts?range=1M" link="Accounts">
    {!found.known
      ? <EmptyState title="No balances yet" action={<ButtonLink href="/accounts?add=1" size="sm">Add an account</ButtonLink>} />
      : <>
        <p className={figure}>{money(found.value)}</p>
        {values.length > 1 && <>
          <Delta change={found.change} from={found.from} goodWhen="up" comparison="in 30 days" />
          <Sparkline label="Net worth over 30 days" values={values} color="var(--color-chart-1)" className="mt-2 block h-14 w-full" />
        </>}
        <ul className="mt-2 border-t border-line pt-1">
          {[["Assets", "assets", found.assets], ["Liabilities", "liabilities", found.liabilities]].map(([label, metric, cents]) => <li key={metric}>
            <Link href={`/accounts?metric=${metric}&range=1M`} className={rowLink}>
              <span className="flex-1">{label}</span><span className="tabular-nums">{money(Number(cents))}</span>{chevron}
            </Link>
          </li>)}
        </ul>
      </>}
  </Widget>;
}

function cashFlow(ctx: data.Context) {
  const found = data.cashFlow(ctx);
  const largest = Math.max(1, ...found.months.map((item) => Math.abs(item.net)));
  return <Widget title="Cash flow" href={`/cash-flow?period=month&at=${ctx.month}`} link="Details" aside={<span className="text-sm text-muted">Net by month</span>}>
    {!found.any
      ? <EmptyState title="No income or expenses yet" action={<ButtonLink href="/connections" size="sm">Add a connection</ButtonLink>} />
      : <ul aria-label="Net by month">
        {found.months.map((item) => <li key={item.month}>
          <Link href={`/cash-flow?period=month&at=${item.month}`} className={rowLink}
            aria-label={`${monthLabel(item.month)}: income ${money(item.income)}, expenses ${money(item.expense)}, net ${signed(item.net)}`}>
            <span className={`w-9 shrink-0 text-sm ${item.month === ctx.month ? "font-semibold" : "text-muted"}`}>{periodLabel(item.month, "month").slice(0, 3)}</span>
            <span aria-hidden="true" className="h-2 min-w-0 flex-1 rounded-full bg-inset">
              {item.net !== 0 && <span className={`block h-full min-w-1 rounded-full ${item.net > 0 ? "bg-positive-fill" : "bg-negative-fill"}`}
                style={{ width: `${Math.abs(item.net) / largest * 100}%` }} />}
            </span>
            <span className={`w-28 shrink-0 text-right text-sm tabular-nums ${item.net < 0 ? "text-danger" : ""}`}>{signed(item.net)}</span>
          </Link>
        </li>)}
      </ul>}
  </Widget>;
}

function transactions(ctx: data.Context) {
  const list = data.recent(ctx);
  return <Widget title="Recent transactions" href={`/transactions?month=${ctx.month}`} link="All transactions">
    {list.length === 0
      ? <EmptyState title="No transactions this month" action={<ButtonLink href="/transactions?add=1" size="sm">Add a transaction</ButtonLink>} />
      : <ul>
        {list.map((row) => <li key={row.id} className="border-t border-line first:border-t-0">
          <Link href={`/transactions?transaction=${row.id}`} className={rowLink}>
            <Mark name={row.merchant} />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{row.merchant}</span>
              <span className="block truncate text-sm text-muted">{shortDate(row.date)} · {row.category}{row.pending ? " · Pending" : ""}</span>
            </span>
            {!row.reviewed && <span className="size-2 shrink-0 rounded-full bg-caution-fill"><span className="sr-only">Needs review</span></span>}
            <Amount cents={row.amount_cents} className="font-medium" />
          </Link>
        </li>)}
      </ul>}
  </Widget>;
}

const more = (count: number, href: string) => count > 0 &&
  <Link href={href} className="block px-1.5 pt-1 text-sm hover:underline pointer-coarse:min-h-11">{count} more</Link>;

function bills(ctx: data.Context) {
  const { list, total } = data.upcoming(ctx);
  return <Widget title="Upcoming bills" href="/recurring" link="Recurring" aside={<span className="text-sm text-muted">Next 14 days</span>}>
    {list.length === 0
      ? <EmptyState icon={CalendarClock} title="Nothing due in the next 14 days" action={<ButtonLink href="/recurring?add=1" size="sm">Add a recurring item</ButtonLink>} />
      : <>
        <p className="mb-1"><span className={figure}>{money(total)}</span> <span className="text-sm text-muted">{list.length} {list.length === 1 ? "payment" : "payments"}</span></p>
        <ul>
          {list.slice(0, 6).map((item) => <li key={item.key} className="border-t border-line first:border-t-0">
            <Link href={item.href} className={rowLink}>
              <span className={`w-12 shrink-0 text-sm tabular-nums ${item.late ? "font-semibold text-danger" : "text-muted"}`}>{shortDate(item.date)}</span>
              <span className="min-w-0 flex-1 truncate">{item.title}</span>
              {item.late && <span className="text-sm font-medium text-danger">Late</span>}
              <span className="shrink-0 tabular-nums">{item.cents === null ? "Not known" : `${item.varies ? "About " : ""}${money(item.cents)}`}</span>
            </Link>
          </li>)}
        </ul>
        {more(list.length - 6, "/recurring")}
      </>}
  </Widget>;
}

function goalRow(key: string, href: string, name: string, detail: string, status: ReactNode, bar: ReactNode) {
  return <li key={key}>
    <Link href={href} className="block rounded-md px-1.5 py-1.5 text-ink! hover:bg-inset">
      <span className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate font-medium">{name}</span>{status}
      </span>
      {bar}
      <span className="block text-sm text-muted tabular-nums">{detail}</span>
    </Link>
  </li>;
}

const word = (text: string, behind: boolean, done: boolean) =>
  <span className={`shrink-0 text-sm ${behind ? "font-semibold text-warning-text" : done ? "text-positive" : "text-muted"}`}>{text}</span>;

function goals(ctx: data.Context) {
  const { saved, recurring } = data.goals(ctx);
  const heading = "px-1.5 pt-1 text-sm! font-medium! text-muted";
  return <Widget title="Goals" href="/goals" link="All goals">
    {!saved.length && !recurring.length
      ? <EmptyState icon={Target} title="No goals yet" action={<ButtonLink href="/goals?add=1" size="sm">Add a goal</ButtonLink>} />
      : <div className="grid gap-1">
        {saved.length > 0 && <section aria-label="Saving up">
          <h3 className={heading}>Saving up</h3>
          <ul>{saved.slice(0, 4).map(({ goal, pace }) => goalRow(`s${goal.id}`, `/goals/${goal.id}`, goal.name,
            goal.target_cents === null ? `${money(goal.saved_cents)} saved` : `${money(goal.saved_cents)} of ${money(goal.target_cents)}`,
            word(paceStates[pace.state], pace.state === "behind", pace.state === "complete"),
            goal.target_cents !== null && <ProgressBar label={goal.name} value={goal.saved_cents} limit={goal.target_cents} overIsGood />))}</ul>
          {more(saved.length - 4, "/goals")}
        </section>}
        {recurring.length > 0 && <section aria-label="Recurring goals">
          <h3 className={heading}>Recurring</h3>
          <ul>{recurring.slice(0, 4).map(({ goal, current, plan }) => goalRow(`r${goal.id}`, `/goals/recurring/${goal.id}`, goal.name,
            current ? `${money(current.counted)} of ${money(current.target)} · ${periodLabel(current.period, goal.schedule)}` : `Starts ${periodLabel(plan.start, goal.schedule)}`,
            current && word(currentStatuses[current.status], current.status === "behind", current.status === "done"),
            current && <ProgressBar label={goal.name} value={current.counted} limit={current.target} pace={current.status === "paused" ? undefined : current.pace} overIsGood />))}</ul>
          {more(recurring.length - 4, "/goals?tab=recurring")}
        </section>}
      </div>}
  </Widget>;
}

function investments(ctx: data.Context) {
  const found = data.investments(ctx);
  return <Widget title="Investments" href="/investments" link="Portfolio">
    {found.all.length === 0
      ? <EmptyState title="No investment accounts yet" action={<ButtonLink href="/accounts?add=investment" size="sm">Add an account</ButtonLink>} />
      : <>
        <p className={figure}>{money(found.total)}</p>
        {found.dates.length > 1 && <Delta change={found.change} from={found.from} goodWhen="up" comparison="in 3 months" />}
        <ul aria-label={found.movers.length ? "Top movers" : "Investment accounts"} className="mt-2 border-t border-line pt-1">
          {found.movers.length ? found.movers.slice(0, 4).map((mover) => <li key={mover.security_id}>
            <Link href="/investments" className={rowLink}>
              <span className="w-14 shrink-0 font-medium">{mover.ticker ?? ""}</span>
              <span className="min-w-0 flex-1 truncate text-sm text-muted">{mover.name}</span>
              <span className={`shrink-0 text-sm tabular-nums ${mover.percent > 0 ? "text-positive" : "text-danger"}`}>{mover.percent > 0 ? "+" : ""}{mover.percent}%</span>
            </Link>
          </li>) : found.accounts.slice(0, 5).map(({ account, balance }) => <li key={account.id}>
            <Link href={`/accounts/${account.id}`} className={rowLink}>
              <span className="min-w-0 flex-1 truncate">{account.name}</span><span className="tabular-nums">{money(balance)}</span>
            </Link>
          </li>)}
        </ul>
      </>}
  </Widget>;
}

function debt(ctx: data.Context) {
  const found = data.debt(ctx);
  return <Widget title="Debt" href="/goals?tab=paydown" link="Pay down">
    {found.list.length === 0
      ? <EmptyState title="Nothing owed" action={<ButtonLink href="/accounts?add=1" size="sm">Add a card or loan</ButtonLink>} />
      : <>
        <p className={figure}>{money(found.total)}</p>
        <p className="text-sm text-muted">
          {!found.projected ? "Add a rate and payment to see a payoff date" : found.months === null ? "Not paid off at these payments"
            : `Debt-free ${periodLabel(addMonths(ctx.today.slice(0, 7), found.months), "month")}${found.projected < found.list.length ? `, counting ${found.projected} of ${found.list.length}` : ""}`}
        </p>
        <ul className="mt-2 border-t border-line pt-1">
          {found.list.slice(0, 4).map((account) => <li key={account.id}>
            <Link href={`/accounts/${account.id}`} className={rowLink}>
              <span className="min-w-0 flex-1">
                <span className="block truncate">{account.name}</span>
                {account.payment !== null && <span className="block text-sm text-muted tabular-nums">{money(account.payment)} a month</span>}
              </span>
              <span className="tabular-nums">{money(account.balance_cents)}</span>
            </Link>
          </li>)}
        </ul>
        {more(found.list.length - 4, "/goals?tab=paydown")}
      </>}
  </Widget>;
}

/** Each reads its own figures and returns its box. */
export const render: Record<WidgetKey, (ctx: data.Context, options: Options) => ReactNode> = {
  attention, spending, netWorth, budget, cashFlow, transactions, bills, goals, investments, debt,
};
