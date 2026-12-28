import { ArrowDown, ArrowUp } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AreaChart } from "../../../components/charts/area-chart";
import { Amount } from "../../../components/ui/amount";
import { Button, ButtonLink } from "../../../components/ui/button";
import { Field } from "../../../components/ui/field";
import { Panel } from "../../../components/ui/panel";
import { StatTile } from "../../../components/ui/stat-tile";
import { dateWords, today } from "../../../lib/dates";
import { money } from "../../../lib/finance";
import { readId } from "../../../lib/forms";
import { periodLabel } from "../../../lib/periods";
import { savingsTimeline } from "../../../lib/savings-goals";
import { database } from "../../../server/db/connection";
import { backingAccounts, editableAccounts, releasableFunds, savingsGoals } from "../../../server/goals/goals";
import { goalEntries } from "../../../server/goals/savings";
import { currentUser } from "../../../server/session";
import { changeSaved, manageGoal, updateGoalState } from "../actions";
import { accountLabel, CloseGoalDialog, EditGoalDialog, FundingNotice, GoalDialog, PaceLabel, ReleaseFundsDialog } from "../goal-funding";
import { paceOf } from "../../../server/goals/pace";

export const dynamic = "force-dynamic";

const entryNames = { automatic: "Added automatically", manual: "Added by hand", purchase: "Purchase", release: "Released", adjustment: "Opening balance" };
const quick = [2500, 10_000, 50_000];

export default async function GoalPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ edit?: string; notice?: string | string[] }>;
}) {
  const id = readId((await params).id);
  const { edit, notice: message } = await searchParams;
  const notice = typeof message === "string" ? message : undefined;
  const user = await currentUser();
  const db = database();
  const goal = savingsGoals(db, user.id).find((item) => item.id === id);
  if (!goal) notFound();
  const now = today();
  const home = `/goals/${id}`;
  const accounts = backingAccounts(db, user.id);
  const account = accounts.find((item) => item.id === goal.account_id);
  const entries = goalEntries(db, user.id, id);
  const pace = paceOf(db, user.id, goal, now);
  const { saved_cents: saved, target_cents: target } = goal;
  const open = goal.state !== "closed" && !goal.archived_at;
  const rate = goal.state === "funding" && open ? goal.monthly_cents ?? (goal.target_date ? pace.needed ?? 0 : 0) : 0;
  const timeline = savingsTimeline(entries, { today: now, rate, target, targetDate: goal.target_date });
  const room = Math.min(account?.available ?? 0, target === null ? Infinity : Math.max(0, target - saved));
  const amounts = edit === "contribute" ? quick.filter((cents) => cents < room).concat(room > 0 ? [room] : []) : [];
  const moving = edit === "contribute" || edit === "withdraw";
  let dialog = null;
  if (open && goal.funding === "manual" && moving) {
    const out = edit === "withdraw";
    dialog = <GoalDialog title={out ? "Withdraw" : "Contribute"} action={changeSaved} submit={out ? "Withdraw" : "Add"} notice={notice} home={home}>
      <input type="hidden" name="goal" value={id} />
      <input type="hidden" name="direction" value={out ? "withdraw" : "contribute"} />
      <p className="text-sm text-muted tabular-nums">
        {out ? `${money(saved)} saved` : account ? `${money(account.available ?? 0)} available in ${accountLabel(account)}` : "No linked account"}
      </p>
      <Field label="Amount"><input name="amount" inputMode="decimal" required /></Field>
      {amounts.length > 0 && <div className="flex flex-wrap gap-2">
        {amounts.map((cents) => <Button key={cents} type="submit" size="sm" name="quick" value={cents} formNoValidate>Add {money(cents)}</Button>)}
      </div>}
      <Field label="Date"><input name="date" type="date" min="1950-01-01" required max={now} defaultValue={now} /></Field>
    </GoalDialog>;
  } else if (open && edit === "settings") dialog = <EditGoalDialog goal={goal} accounts={editableAccounts(db, user.id)} notice={notice} home={home} />;
  else if (open && edit === "release") dialog = <ReleaseFundsDialog goal={goal} account={account} notice={notice} home={home} />;
  else if (open && edit === "close" && goal.state === "spending") dialog = <CloseGoalDialog goal={goal} notice={notice} home={home} />;

  const action = (intent: string, text: React.ReactNode, label?: string) => <form action={manageGoal}>
    <input type="hidden" name="goal" value={id} />
    <Button type="submit" size="sm" name="intent" value={intent} aria-label={label}>{text}</Button>
  </form>;

  return <>
    <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 items-baseline gap-2">
        <Link href="/goals" className="text-muted hover:underline">Goals</Link>
        <span aria-hidden="true" className="text-muted">/</span>
        <h1 className="min-w-0 wrap-anywhere">{goal.name}</h1>
      </div>
      <div className="flex flex-wrap gap-2">
        {open && goal.funding === "manual" && <>
          <ButtonLink href={`${home}?edit=contribute`} variant="primary" size="sm">Contribute</ButtonLink>
          <ButtonLink href={`${home}?edit=withdraw`} size="sm">Withdraw</ButtonLink>
        </>}
        {open && releasableFunds(goal, account) > 0 && <ButtonLink href={`${home}?edit=release`} size="sm">Release funds</ButtonLink>}
        {open && <ButtonLink href={`${home}?edit=settings`} size="sm">Edit goal</ButtonLink>}
        {open && goal.funding_mode === "one-time" && goal.state === "funding" && <form action={updateGoalState}>
          <input type="hidden" name="goal" value={id} /><input type="hidden" name="state" value="spending" /><input type="hidden" name="back" value={home} />
          <Button type="submit" size="sm">Start spending</Button>
        </form>}
        {open && goal.state === "spending" && <ButtonLink href={`${home}?edit=close`} size="sm">Close goal</ButtonLink>}
        {!goal.archived_at && action("up", <ArrowUp size={16} aria-hidden="true" />, "Move goal earlier")}
        {!goal.archived_at && action("down", <ArrowDown size={16} aria-hidden="true" />, "Move goal later")}
        {goal.archived_at ? <>{action("restore", "Restore")}{action("delete", "Delete for good")}</> : action("archive", "Archive")}
      </div>
    </header>
    {!dialog && <FundingNotice notice={notice} />}
    <div className="mb-4 grid grid-cols-4 gap-3 max-[900px]:grid-cols-2">
      <StatTile label="Saved" value={money(saved)} />
      <StatTile label="Spent" value={money(goal.spent_cents)} />
      <StatTile label="Left to save" value={target === null || goal.state !== "funding" ? "None" : money(Math.max(0, target - saved))} />
      <StatTile label="Target" value={target === null ? "No target" : money(target)} note={goal.target_date && `By ${dateWords(goal.target_date)}`} />
    </div>
    <div className="mb-3">
      {goal.archived_at ? <p className="text-muted">Archived</p> : goal.state === "closed" ? <p className="text-muted">Closed</p>
        : <PaceLabel {...pace} />}
    </div>
    <Panel heading="Timeline" className="mb-4">
      <AreaChart label={`${goal.name} over time`} zero
        labels={timeline.months.map((month) => periodLabel(month, "month", true))}
        series={target === null ? [{ name: "Saved", values: timeline.saved, estimatedFrom: timeline.estimatedFrom }]
          : [{ name: "Saved", values: timeline.saved, estimatedFrom: timeline.estimatedFrom }, { name: "Target", values: timeline.months.map(() => target) }]} />
    </Panel>
    <Panel heading="Contributions">
      {entries.length === 0 ? <p className="text-muted">Nothing saved yet</p> : <ul>
        {entries.map((entry) => <li key={entry.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 border-t border-line py-2 first:border-t-0">
          <span className="min-w-0 wrap-anywhere">
            {entry.merchant && entry.transaction_id
              ? <Link href={`/transactions?transaction=${entry.transaction_id}`} className="hover:underline">{entry.merchant}</Link>
              : entryNames[entry.source]}
            <span className="block text-sm text-muted">{dateWords(entry.date)}{entry.merchant && ` · ${entryNames[entry.source]}`}</span>
          </span>
          <Amount cents={entry.amount_cents} />
        </li>)}
      </ul>}
    </Panel>
    {dialog}
  </>;
}
