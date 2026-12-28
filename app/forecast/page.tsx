import { Pencil, Plus } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { StackedArea } from "../../components/charts/stacked-area";
import { PageHeading } from "../../components/page-heading";
import { ButtonLink } from "../../components/ui/button";
import { Field } from "../../components/ui/field";
import { Panel } from "../../components/ui/panel";
import { Segmented } from "../../components/ui/segmented";
import { StatTile } from "../../components/ui/stat-tile";
import { today } from "../../lib/dates";
import { money } from "../../lib/finance";
import { forecast, type ForecastEvent } from "../../lib/forecast";
import { assumptions, emptyScenario, percentText, type Overrides } from "../../lib/forecast-scenario";
import { readId } from "../../lib/forms";
import { monthLabel } from "../../lib/reporting";
import { emptyFilter, transactionsHref } from "../../lib/transaction-filters";
import { database } from "../../server/db/connection";
import { forecastData, forecastInput } from "../../server/forecast/data";
import { scenarios } from "../../server/forecast/scenarios";
import { currentUser } from "../../server/session";
import { ActionForm } from "../accounts/action-form";
import { whole } from "../budget/whole";
import { saveAssumptions } from "./actions";
import { EventDialog, eventTypes, ScenarioDialog } from "./dialogs";
import { YearTable } from "./year-table";

export const dynamic = "force-dynamic";

function eventWords(event: ForecastEvent) {
  if (event.type === "retirement") {
    return { name: "Retirement", detail: `${event.year}${event.pensionCents ? ` · ${money(event.pensionCents)} pension a month` : ""}` };
  }
  if (event.type === "home") {
    return { name: event.name, detail: `${event.year} · ${money(event.valueCents)} home, ${money(event.downCents)} down, ${percentText(event.aprBps)}% over ${event.termYears} years` };
  }
  const every = event.repeat === "once" ? "" : event.repeat === "month" ? " a month" : " a year";
  const years = event.repeat === "once" ? String(event.from) : event.to === null ? `from ${event.from}` : `${event.from} to ${event.to}`;
  return { name: event.name, detail: `${years} · ${event.type === "income" ? "+" : ""}${money(event.cents)}${every}` };
}

export default async function ForecastPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const one = (name: string) => typeof query[name] === "string" ? query[name] : "";
  const user = await currentUser();
  const db = database();
  const now = today();
  const list = scenarios(db, user.id);
  const chosen = list.find((item) => item.id === readId(one("scenario"))) ?? list[0];
  const other = list.find((item) => item.id === readId(one("compare")) && item.id !== chosen?.id);
  const future = one("money") === "future";
  const shown = future ? "nominal" : "real";

  const data = forecastData(db, user.id, now);
  const scenario = chosen?.scenario ?? emptyScenario();
  const input = forecastInput(data, scenario, now);
  const result = forecast(input);
  // The other plan is drawn over the same years.
  const against = other && forecast({ ...forecastInput(data, other.scenario, now), years: input.years });

  const href = (next: Record<string, string> = {}) => {
    const search = new URLSearchParams();
    const merged = { scenario: chosen ? String(chosen.id) : "", compare: other ? String(other.id) : "", money: future ? "future" : "", ...next };
    for (const [name, value] of Object.entries(merged)) if (value) search.set(name, value);
    return search.size ? `/forecast?${search}` : "/forecast";
  };
  const view = href().split("?")[1] ?? "";

  const end = result.years[result.years.length - 1];
  const { milestones } = result;
  const retirement = scenario.events.find((event) => event.type === "retirement");
  const atRetirement = retirement && result.years.find((row) => row.year === retirement.year - 1);
  const millionMonth = milestones.million[shown];
  const points = [result.start, ...result.years.map((row) => row[shown])];
  const labels = ["Today", ...result.years.map((row) => String(row.year))];
  const bands = [
    { name: "Cash", values: points.map((point) => point.cash), color: "var(--color-chart-1)" },
    { name: "Investments", values: points.map((point) => point.investments), color: "var(--color-chart-3)" },
    { name: "Property", values: points.map((point) => point.property), color: "var(--color-chart-7)" },
    { name: "Vehicles", values: points.map((point) => point.vehicles), color: "var(--color-chart-4)" },
    { name: "Other", values: points.map((point) => point.other), color: "var(--color-chart-2)" },
    { name: "Debts", values: points.map((point) => 0 - point.debt), color: "var(--color-chart-8)" },
    { name: "Unfunded", values: points.map((point) => 0 - point.unfunded), color: "var(--color-chart-5)" },
  ];

  const values: Required<Overrides> = {
    years: input.years, income: input.incomeCents, spending: input.spendingCents, investShare: input.investShareBps, ...input.rates,
  };
  const field = (name: keyof Overrides, suffix = "") => {
    const rule = assumptions[name];
    const value = rule.kind === "money" ? (values[name] / 100).toFixed(2) : rule.kind === "rate" ? percentText(values[name]) : String(values[name]);
    return <Field label={rule.label + suffix} key={name}>
      <input name={name} inputMode={name === "years" ? "numeric" : "decimal"} defaultValue={value} autoComplete="off"
        className="text-right tabular-nums" />
    </Field>;
  };

  const history = (type: "income" | "expense") => transactionsHref({ ...emptyFilter(), from: data.from, to: data.to, type });
  const span = data.months === 1 ? "last month" : `last ${data.months} months`;
  const unknownRate = data.debts.filter((debt) => !debt.rateKnown && debt.paymentCents !== null);
  const unpaid = data.debts.filter((debt) => debt.paymentCents === null);
  const notes: ReactNode[] = [
    data.months === 0 ? "There is no complete month of history yet, so enter income and spending"
      : <>Income of {money(data.incomeCents)} and spending of {money(data.grossSpendingCents)} a month are averages of the {span}:{" "}
        <Link href={history("income")}>income</Link>, <Link href={history("expense")}>spending</Link></>,
    data.loanInSpendingCents > 0 && `${money(data.loanInSpendingCents)} a month of loan payments is left out of spending and paid from the loans instead, until each is cleared`,
    data.goalsInSpendingCents > 0 && `${money(data.goalsInSpendingCents)} a month of goal contributions is left out of spending`,
    data.goals.length > 0 && <>Recurring goals move cash to investments while there is cash for them: {data.goals.map((goal, index) =>
      <span key={goal.id}>{index > 0 && ", "}<Link href={`/goals/recurring/${goal.id}`}>{goal.name}</Link></span>)}</>,
    data.debts.length > 0 && <>Loan balances, rates and payments come from your <Link href="/goals?tab=paydown">debts</Link></>,
    data.payNowCents > 0 && `${money(data.payNowCents)} owed on cards is paid in full next month`,
    unknownRate.length > 0 && `No rate is set for ${unknownRate.map((debt) => debt.name).join(", ")}, so no interest is added`,
    unpaid.length > 0 && `No payment is set for ${unpaid.map((debt) => debt.name).join(", ")}, so the balance stays the same`,
    "What is left each month is split between cash and investments. A gap draws cash, then investments",
    milestones.shortfall && "Money that is short is carried as unfunded and lowers net worth. Homes and vehicles are not sold",
    "Income and spending rise once a year, in January. Goal amounts stay as set",
    "Taxes on gains, selling costs and market swings are not included",
  ].filter(Boolean);

  const editing = /^\d{1,2}$/.test(one("event")) ? Number(one("event")) : undefined;
  const event = editing === undefined ? undefined : scenario.events[editing];
  const type = event?.type ?? (Object.hasOwn(eventTypes, one("type")) ? one("type") as ForecastEvent["type"] : "expense");
  const dialog = one("dialog");

  return <>
    <PageHeading title="Forecast" action={<ButtonLink href={href({ event: "new" })} variant="primary" scroll={false}>
      <Plus size={16} aria-hidden="true" />Add event
    </ButtonLink>} />
    {one("notice") && <p className="mb-3 rounded-lg bg-accent px-2.5 py-1.5 text-sm" role="status">{one("notice")}</p>}

    <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
      {list.length > 0 && <Segmented label="Scenario" items={list.map((item) => ({
        href: href({ scenario: String(item.id), compare: other && other.id !== item.id ? String(other.id) : "" }), label: item.name, current: item.id === chosen?.id,
      }))} />}
      <span className="flex gap-2">
        {chosen && <ButtonLink href={href({ dialog: "edit" })} size="sm" scroll={false}><Pencil size={14} aria-hidden="true" />Edit scenario</ButtonLink>}
        {list.length < 5 && <ButtonLink href={href({ dialog: "new" })} size="sm" scroll={false}>New scenario</ButtonLink>}
      </span>
    </div>

    <div className="mb-4 grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-3 compact:grid-cols-2">
      <StatTile label="Net worth today" value={whole(result.start.net)} href="/accounts" />
      <StatTile label={`Net worth in ${end.year}`} value={whole(end[shown].net)}
        note={<>
          <span className="block">{against ? `${whole(against.years[against.years.length - 1][shown].net)} with ${other!.name}` : future ? "Future money" : "Today's money"}</span>
          {end[shown].unfunded > 0 && <span className="block">After {whole(end[shown].unfunded)} unfunded</span>}
        </>} />
      {atRetirement && <StatTile label="At retirement" value={whole(atRetirement[shown].net)} note={`Start of ${retirement!.year}`} />}
      {milestones.debtFree && <StatTile label="Debt free" value={monthLabel(milestones.debtFree)} />}
      {millionMonth && <StatTile label="Reaches $1,000,000" value={monthLabel(millionMonth)} />}
      {milestones.shortfall && <StatTile label="Money runs short" value={monthLabel(milestones.shortfall)} tone="negative"
        note={`Up to ${whole(milestones.peak[shown])} unfunded`} />}
    </div>

    <div className="grid items-start gap-4 min-[1100px]:grid-cols-[280px_minmax(0,1fr)]">
      <div className="grid min-w-0 gap-4 min-[1100px]:col-start-2 min-[1100px]:row-start-1">
        <Panel aria-label="Net worth forecast" heading="Net worth" headingAside={<span className="flex flex-wrap items-center gap-2">
          <span className="rounded-full border border-line px-2 text-sm text-muted">Estimate</span>
          <Segmented label="Money" items={[
            { href: href({ money: "" }), label: "Today's money", current: !future },
            { href: href({ money: "future" }), label: "Future money", current: future },
          ]} />
        </span>}>
          {list.length > 1 && <div className="mb-2 flex min-w-0 items-center justify-end gap-2 text-sm">
            <span className="text-muted">Compare</span>
            <Segmented label="Compare with" items={[
              { href: href({ compare: "" }), label: "None", current: !other },
              ...list.filter((item) => item.id !== chosen?.id).map((item) => ({ href: href({ compare: String(item.id) }), label: item.name, current: item.id === other?.id })),
            ]} />
          </div>}
          <StackedArea label={`Estimated net worth to ${end.year}`} labels={labels} bands={bands}
            total={{ name: "Net worth", values: points.map((point) => point.net) }}
            compare={against && { name: other!.name, dashed: true, values: [against.start, ...against.years.map((row) => row[shown])].map((point) => point.net) }} />
        </Panel>

        <Panel heading="Events">
          {scenario.events.length === 0 ? <p className="text-sm text-muted">No events yet. Add retirement, a home, or a one-time cost</p>
            : <ul aria-label="Events" className="grid">
              {scenario.events.map((item, index) => {
                const { name, detail } = eventWords(item);
                return <li key={index} className="border-b border-line last:border-b-0">
                  <Link href={href({ event: String(index) })} scroll={false}
                    className="flex flex-wrap items-baseline justify-between gap-x-3 py-2 text-ink hover:underline pointer-coarse:min-h-11">
                    <span className="font-medium wrap-anywhere">{name}</span>
                    <span className="text-sm text-muted tabular-nums">{detail}</span>
                  </Link>
                </li>;
              })}
            </ul>}
        </Panel>

        <Panel heading="This estimate assumes">
          <ul aria-label="Assumptions used" className="grid list-disc gap-1.5 ps-4 text-sm text-muted">
            {notes.map((note, index) => <li key={index}>{note}</li>)}
          </ul>
        </Panel>
      </div>

      <Panel heading="Year by year" className="min-[1100px]:col-span-2 min-[1100px]:row-start-2">
        <YearTable years={result.years} money={shown} />
        <p className="mt-2 text-sm text-muted">Balances at the end of each year, in {future ? "future" : "today's"} money</p>
      </Panel>

      <div className="grid min-w-0 gap-4 min-[1100px]:col-start-1 min-[1100px]:row-start-1">
        <Panel heading="Assumptions">
          <ActionForm key={`${chosen?.id ?? 0} ${JSON.stringify(values)}`} action={saveAssumptions} submit="Save assumptions" variant="default">
            <input type="hidden" name="id" value={chosen?.id ?? 0} />
            <input type="hidden" name="view" value={view} />
            <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-3">
              {field("years")}
              {field("income")}
              {field("spending")}
              {field("investShare", ", percent")}
              {field("investments", ", percent")}
              {field("cash", ", percent")}
              {field("property", ", percent")}
              {field("vehicles", ", percent")}
              {field("inflation", ", percent")}
              {field("incomeGrowth", ", percent")}
            </div>
          </ActionForm>
          <p className="mt-2 text-sm text-muted">Rates are a year. Clear a box to follow your data again</p>
        </Panel>
      </div>
    </div>

    {(one("event") === "new" || event) && <EventDialog id={chosen?.id ?? 0} index={event ? editing : undefined} event={event} type={type} view={view}
      year={Number(now.slice(0, 4)) + 1} closeHref={href()} typeHref={(key) => href({ event: "new", type: key })} />}
    {(dialog === "new" || (dialog === "edit" && chosen)) && <ScenarioDialog scenario={chosen} rename={dialog === "edit"} view={view} closeHref={href()} />}
  </>;
}
