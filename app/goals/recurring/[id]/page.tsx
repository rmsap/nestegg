import Link from "next/link";
import { notFound } from "next/navigation";
import { Amount } from "../../../../components/ui/amount";
import { Button, ButtonLink } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { Modal } from "../../../../components/ui/modal";
import { Panel } from "../../../../components/ui/panel";
import { Select } from "../../../../components/ui/select";
import { StatTile } from "../../../../components/ui/stat-tile";
import { Switch } from "../../../../components/ui/switch";
import { dateWords, today } from "../../../../lib/dates";
import { money } from "../../../../lib/finance";
import { readId } from "../../../../lib/forms";
import { periodLabel, periodOf, shiftPeriod } from "../../../../lib/periods";
import { amountFor, schedules } from "../../../../lib/recurring-goals";
import { database } from "../../../../server/db/connection";
import { candidates, recurringProgress, type Contribution } from "../../../../server/goals/recurring";
import { currentUser } from "../../../../server/session";
import { manageRecurring } from "../../actions";
import { FundingNotice } from "../../goal-funding";
import { HistoryStrip, periodStates } from "../../history-strip";
import { iconOptions } from "../../options";
import { CurrentPeriod } from "../../recurring-card";

export const dynamic = "force-dynamic";

const shown = 12;

function Hidden({ values }: { values: Record<string, string | number | null | undefined> }) {
  return Object.entries(values).map(([name, value]) => value != null && <input key={name} type="hidden" name={name} value={value} />);
}

export default async function RecurringGoalPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ edit?: string; q?: string | string[]; notice?: string | string[] }>;
}) {
  const id = readId((await params).id);
  const query = await searchParams;
  const notice = typeof query.notice === "string" ? query.notice : undefined;
  const search = typeof query.q === "string" ? query.q : "";
  const user = await currentUser();
  const db = database();
  const now = today();
  const item = recurringProgress(db, user.id, now).find((entry) => entry.goal.id === id);
  if (!item) notFound();
  const { goal, plan } = item;
  const home = `/goals/recurring/${id}`;
  const unit = goal.schedule;
  const label = (period: string) => periodLabel(period, unit);
  const paused = plan.pauses.some((pause) => pause.until === null);
  const present = periodOf(now, unit);
  const nextAmount = present < goal.start_period ? goal.start_period : present;

  function row(entry: Contribution) {
    const own = periodOf(entry.date, unit);
    const previous = shiftPeriod(own, unit, -1);
    // A yearly contribution made early in a year is often meant for the one before.
    const shift = unit !== "year" || previous < goal.start_period || Number(entry.date.slice(5, 7)) > 4 ? null : entry.period === own ? previous : own;
    const ids = { goal: id, transaction: entry.transactionId, entry: entry.transactionId ? null : entry.id };
    const name = `${entry.label} on ${dateWords(entry.date)}`;
    return <li key={entry.transactionId ?? `entry-${entry.id}`} aria-label={name}
      className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line py-2 first:border-t-0">
      <span className="min-w-0 flex-1 basis-48 wrap-anywhere">
        {entry.transactionId
          ? <Link href={`/transactions?transaction=${entry.transactionId}`} className="hover:underline">{entry.label}</Link>
          : entry.label}
        <span className="block text-sm text-muted">
          {[dateWords(entry.date), entry.account, `Counts toward ${label(entry.period)}`, entry.cents < 0 && (goal.source === "merchant" || goal.source === "category" ? "Refund" : "Withdrawal"), entry.pending && "Pending"].filter(Boolean).join(" · ")}
        </span>
      </span>
      <Amount cents={entry.cents} />
      <span className="flex flex-wrap gap-2">
        {shift && <form action={manageRecurring}>
          <Hidden values={{ ...ids, intent: "assign", period: shift }} />
          <Button type="submit" size="sm">Count toward {label(shift)}</Button>
        </form>}
        <form action={manageRecurring}>
          <Hidden values={{ ...ids, intent: entry.transactionId ? "exclude" : "remove" }} />
          <Button type="submit" size="sm" aria-label={`${entry.transactionId ? "Exclude" : "Remove"} ${name}`}>{entry.transactionId ? "Exclude" : "Remove"}</Button>
        </form>
      </span>
    </li>;
  }

  const action = (intent: string, text: string) => <form action={manageRecurring}>
    <Hidden values={{ goal: id, intent }} />
    <Button type="submit" size="sm">{text}</Button>
  </form>;

  const dialog = (title: string, intent: string, submit: string, children: React.ReactNode) => <Modal title={title} closeHref={home}>
    <form action={manageRecurring} className="grid gap-3">
      <FundingNotice notice={notice} />
      <Hidden values={{ goal: id, intent }} />
      {children}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary">{submit}</Button>
        <ButtonLink href={home}>Cancel</ButtonLink>
      </div>
    </form>
  </Modal>;

  let open = null;
  if (query.edit === "entry") {
    open = dialog("Add entry", "entry", "Add entry", <>
      <Field label="Amount"><input name="amount" inputMode="decimal" required /></Field>
      <Field label="Date"><input name="date" type="date" min="1950-01-01" required max={now} defaultValue={now} /></Field>
      <Switch name="withdrawal" label="Withdrawal" />
    </>);
  } else if (query.edit === "amount") {
    open = dialog("Change amount", "amount", "Save amount", <>
      <Field label="New amount"><input name="amount" inputMode="decimal" required defaultValue={(amountFor(plan.amounts, nextAmount) / 100).toFixed(2)} /></Field>
      <Field label="From">
        <Select name="from" defaultValue={nextAmount} options={[0, 1, 2].map((offset) => {
          const value = shiftPeriod(nextAmount, unit, offset);
          return { value, label: label(value) };
        })} />
      </Field>
    </>);
  } else if (query.edit === "settings") {
    const ends = Array.from({ length: 24 }, (_, index) => shiftPeriod(nextAmount, unit, index));
    if (goal.end_period && !ends.includes(goal.end_period)) ends.unshift(goal.end_period);
    open = dialog("Edit goal", "settings", "Save goal", <>
      <Field label="Goal name"><input name="name" maxLength={60} required defaultValue={goal.name} /></Field>
      <Field label="Icon"><Select name="icon" defaultValue={goal.icon} options={iconOptions} /></Field>
      <Field label="Ends">
        <Select name="end" placeholder="No end" defaultValue={goal.end_period ?? ""} options={[{ value: "", label: "No end" }, ...ends.map((value) => ({ value, label: label(value) }))]} />
      </Field>
    </>);
  } else if (query.edit === "delete") {
    open = dialog("Delete goal", "delete", "Delete goal", <p>Delete {goal.name} and its history? Transactions stay as they are.</p>);
  } else if (query.edit === "include") {
    const found = candidates(db, user.id, now, search);
    open = <Modal title="Add a transaction" closeHref={home} wide>
      <div className="grid gap-3">
        <FundingNotice notice={notice} />
        <form method="get" className="flex items-end gap-2">
          <input type="hidden" name="edit" value="include" />
          <Field label="Merchant or account" className="min-w-0 flex-1"><input name="q" defaultValue={search} maxLength={80} /></Field>
          <Button type="submit">Search</Button>
        </form>
        {found.length === 0 ? <p className="text-muted">No transactions match</p> : <ul>
          {found.map((row) => <li key={row.id} className="flex items-center gap-3 border-t border-line py-2 first:border-t-0">
            <span className="min-w-0 flex-1 wrap-anywhere">{row.merchant}<span className="block text-sm text-muted">{dateWords(row.date)} · {row.account}</span></span>
            <Amount cents={row.amount_cents} />
            <form action={manageRecurring}>
              <Hidden values={{ goal: id, intent: "include", transaction: row.id }} />
              <Button type="submit" size="sm" aria-label={`Count ${row.merchant} on ${dateWords(row.date)}`}>Count</Button>
            </form>
          </li>)}
        </ul>}
      </div>
    </Modal>;
  }

  return <>
    <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <div className="flex min-w-0 items-baseline gap-2">
          <Link href="/goals?tab=recurring" className="text-muted hover:underline">Goals</Link>
          <span aria-hidden="true" className="text-muted">/</span>
          <h1 className="min-w-0 wrap-anywhere">{goal.name}</h1>
        </div>
        <p className="text-sm text-muted">
          {schedules[unit]} · {item.sourceGone ? item.from : goal.account_id
            ? <Link href={`/accounts/${goal.account_id}`} className="hover:underline">{item.from}</Link> : item.from}
          {goal.archived_at && " · Archived"}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <ButtonLink href={`${home}?edit=entry`} variant="primary" size="sm">Add entry</ButtonLink>
        <ButtonLink href={`${home}?edit=include`} size="sm">Add a transaction</ButtonLink>
        <ButtonLink href={`${home}?edit=amount`} size="sm">Change amount</ButtonLink>
        <ButtonLink href={`${home}?edit=settings`} size="sm">Edit goal</ButtonLink>
        {paused ? action("resume", "Resume") : action("pause", "Pause")}
        {goal.archived_at ? action("restore", "Restore") : action("archive", "Archive")}
        <ButtonLink href={`${home}?edit=delete`} size="sm">Delete</ButtonLink>
      </div>
    </header>
    {!open && <FundingNotice notice={notice} />}
    <Panel aria-label="This period" className="mb-4"><CurrentPeriod item={item} /></Panel>
    <div className="mb-4 grid grid-cols-3 gap-3 compact:grid-cols-2">
      <StatTile label="Streak" value={String(item.streak)} />
      <StatTile label="Periods met" value={`${item.periods.filter((period) => period.state === "met").length} of ${item.periods.filter((period) => period.state !== "open" && period.state !== "paused").length}`} />
      <StatTile label="Total contributed" value={money(item.total)} />
    </div>
    {item.periods.length > 0 && <Panel heading="History" className="mb-4">
      <HistoryStrip periods={item.periods} schedule={unit} />
      <table className="mt-3 w-full text-sm tabular-nums">
        <thead className="text-muted"><tr>
          <th scope="col" className="text-left font-normal">Period</th><th scope="col" className="text-left font-normal">Result</th>
          <th scope="col" className="text-right font-normal">Contributed</th><th scope="col" className="text-right font-normal">Target</th>
        </tr></thead>
        <tbody>
          {[...item.periods].reverse().map((period) => <tr key={period.period} className="border-t border-line">
            <th scope="row" className="py-1 text-left font-normal">{label(period.period)}</th>
            <td>{periodStates[period.state]}</td>
            <td className="text-right">{money(period.counted)}</td>
            <td className="text-right text-muted">{money(period.target)}</td>
          </tr>)}
        </tbody>
      </table>
    </Panel>}
    <Panel heading="Contributions">
      {item.contributions.length === 0 ? <p className="text-muted">Nothing counted yet</p> : <ul>{item.contributions.slice(0, shown).map(row)}</ul>}
      {item.contributions.length > shown && <details className="border-t border-line pt-2">
        <summary className="cursor-pointer text-sm text-muted">Older ({item.contributions.length - shown})</summary>
        <ul className="mt-2">{item.contributions.slice(shown).map(row)}</ul>
      </details>}
    </Panel>
    {item.excluded.length > 0 && <details className="mt-4">
      <summary className="cursor-pointer text-sm text-muted">Excluded ({item.excluded.length})</summary>
      <ul className="mt-2">
        {item.excluded.map((entry) => <li key={entry.transactionId} className="flex items-center gap-3 border-t border-line py-2 first:border-t-0">
          <span className="min-w-0 flex-1 wrap-anywhere">{entry.label}<span className="block text-sm text-muted">{dateWords(entry.date)}</span></span>
          <Amount cents={entry.cents} />
          <form action={manageRecurring}>
            <Hidden values={{ goal: id, intent: "count-again", transaction: entry.transactionId }} />
            <Button type="submit" size="sm" aria-label={`Count ${entry.label} on ${dateWords(entry.date)} again`}>Count again</Button>
          </form>
        </li>)}
      </ul>
    </details>}
    {open}
  </>;
}
