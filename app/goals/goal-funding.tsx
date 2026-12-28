import Link from "next/link";
import type { ReactNode } from "react";
import { Button, ButtonLink } from "../../components/ui/button";
import { CategoryIcon } from "../../components/ui/category-icon";
import { Field } from "../../components/ui/field";
import { Modal } from "../../components/ui/modal";
import { Panel } from "../../components/ui/panel";
import { dateWords } from "../../lib/dates";
import { money } from "../../lib/finance";
import { paceStates, type PaceState, type savingsPace } from "../../lib/savings-goals";
import { releasableFunds, type FundingAccount, type Goal, type SavingsGoal } from "../../server/goals/goals";
import { releaseFunds, saveCashBuffer, saveGoalSettings, updateGoalState } from "./actions";
import { GoalFields, type AccountOption } from "./goal-fields";

export function accountLabel(account: FundingAccount) {
  return account.last_four ? `${account.name} •••• ${account.last_four}` : account.name;
}

export function accountOptions(accounts: FundingAccount[]): AccountOption[] {
  return accounts.map((account) => ({
    id: account.id, bank: Boolean(account.eligible), selectable: Boolean(account.asset),
    label: `${accountLabel(account)} · ${account.available === null ? "Balance unavailable" : `${money(account.available)} available`}`,
  }));
}

export function AccountReservations({ account }: { account: FundingAccount }) {
  return <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 border-t border-line py-2">
    <strong>{accountLabel(account)}</strong>
    <span>{money(account.reserved)} reserved</span>
    {account.goal_buffer_cents > 0 && <span>{money(account.goal_buffer_cents)} cash buffer</span>}
    <span>{account.available === null ? "Balance unavailable" : `${money(account.available)} available to assign`}</span>
    {Boolean(account.shortfall) && <span className="text-danger">{money(account.shortfall ?? 0)} shortfall</span>}
    {Boolean(account.eligible) && <ButtonLink href={`/goals?buffer=${account.id}`} size="sm"
      aria-label={`Cash buffer for ${accountLabel(account)}`}>Cash buffer</ButtonLink>}
  </div>;
}

const chips: Record<PaceState, string> = {
  complete: "text-positive", ahead: "text-positive", "on-track": "text-ink", behind: "text-warning-text", "no-date": "text-muted",
};

export function PaceLabel({ state, needed }: { state: PaceState; needed: number | null }) {
  return <p className="text-sm">
    <span className={`font-semibold ${chips[state]}`}>{paceStates[state]}</span>
    {state !== "complete" && needed !== null && <span className="text-muted tabular-nums"> · {money(needed)} a month needed</span>}
  </p>;
}

export type Pace = ReturnType<typeof savingsPace>;

export function GoalCard({ goal, account, pace }: { goal: SavingsGoal; account?: FundingAccount; pace: Pace }) {
  const { id, name, saved_cents: saved, target_cents: target, funding_mode: mode, state } = goal;
  const url = `/goals?goal=${id}&edit=`;
  return <Panel aria-label={name}>
    <div className="mb-3 flex items-center gap-2">
      <CategoryIcon icon={goal.icon} />
      <h2 className="min-w-0 wrap-anywhere"><Link href={`/goals/${id}`} className="hover:underline">{name}</Link></h2>
    </div>
    <div className="tabular-nums">
      {state === "funding" ? target === null ? <p>{money(saved)} saved</p> : <>
        <p>{money(saved)} of {money(target)}</p>
        <progress className="block h-1.5 w-full appearance-none overflow-hidden rounded-full border-0 bg-inset accent-progress [&::-moz-progress-bar]:bg-positive-fill [&::-webkit-progress-bar]:bg-inset [&::-webkit-progress-value]:bg-positive-fill" aria-label={name} max={target} value={Math.min(saved, target)} />
        <p className="text-sm text-muted">{saved >= target ? "Goal reached" : `${money(target - saved)} to go`}</p>
      </> : <p>{state === "spending" ? `${money(saved)} left to spend` : "Closed"}</p>}
      {goal.spent_cents > 0 && <p className="text-sm">{money(goal.spent_cents)} spent</p>}
    </div>
    {state === "funding" && <div className="mt-2">
      <PaceLabel {...pace} />
      {goal.target_date && <p className="text-sm text-muted">By {dateWords(goal.target_date)}</p>}
    </div>}
    <p className="mt-2 text-sm text-muted">
      {mode === "one-time" ? "One-time" : "Refillable"} · {account ? accountLabel(account) : "No linked account"}{goal.funding === "manual" && " · Manual"}
    </p>
    {state !== "closed" && <div className="mt-3 flex flex-wrap gap-2">
      {goal.funding === "manual" && <ButtonLink href={`/goals/${id}?edit=contribute`} size="sm">Contribute</ButtonLink>}
      {releasableFunds(goal, account) > 0 && <ButtonLink href={url + "release"} size="sm">Release funds</ButtonLink>}
      <ButtonLink href={url + "settings"} size="sm">Edit goal</ButtonLink>
      {mode === "one-time" && state === "funding" && <form action={updateGoalState}>
        <input type="hidden" name="goal" value={id} />
        <input type="hidden" name="state" value="spending" />
        <Button type="submit" size="sm">Start spending</Button>
      </form>}
      {state === "spending" && <ButtonLink href={url + "close"} size="sm">Close goal</ButtonLink>}
    </div>}
  </Panel>;
}

export function CloseGoalDialog({ goal, notice, home }: { goal: Goal; notice?: string; home?: string }) {
  return <GoalDialog title="Close goal" action={updateGoalState} submit="Close goal" notice={notice} home={home}>
    <input type="hidden" name="goal" value={goal.id} />
    <input type="hidden" name="state" value="closed" />
    <p>Close {goal.name} and release {money(goal.saved_cents)} in unused funds?</p>
  </GoalDialog>;
}

export function FundingNotice({ notice }: { notice?: string }) {
  return notice && <p role="alert" className="text-sm text-danger">{notice}</p>;
}

export function GoalDialog({ title, action, submit, notice, home = "/goals", children }: {
  title: string;
  action: (form: FormData) => Promise<void>;
  submit?: string;
  notice?: string;
  /** The page the dialog closes to. */
  home?: string;
  children: ReactNode;
}) {
  return <Modal title={title} closeHref={home}>
    <form action={action} className="grid gap-3">
      <FundingNotice notice={notice} />
      <input type="hidden" name="back" value={home} />
      {children}
      <div className="flex flex-wrap gap-2">
        {submit && <Button type="submit" variant="primary">{submit}</Button>}
        <ButtonLink href={home}>Cancel</ButtonLink>
      </div>
    </form>
  </Modal>;
}

const decimal = (cents: number | null) => cents === null ? "" : (cents / 100).toFixed(2);

export function EditGoalDialog({ goal, accounts, notice, home }: {
  goal: SavingsGoal;
  accounts: FundingAccount[];
  notice?: string;
  home?: string;
}) {
  return <GoalDialog title="Edit goal" action={saveGoalSettings} submit="Save goal" notice={notice} home={home}>
    <input type="hidden" name="goal" value={goal.id} />
    <p className="text-sm text-muted">{goal.name} · {money(goal.saved_cents)} saved</p>
    <GoalFields accounts={accountOptions(accounts)} goal={{
      name: goal.name, target: decimal(goal.target_cents), targetDate: goal.target_date ?? "", monthly: decimal(goal.monthly_cents),
      icon: goal.icon, accountId: goal.account_id, funding: goal.funding, mode: goal.funding_mode,
    }} />
    <p className="text-sm text-muted">One-time goals pause when you start spending. Refillable goals build back up as funds become available.</p>
  </GoalDialog>;
}

export function ReleaseFundsDialog({ goal, account, notice, home }: { goal: Goal; account?: FundingAccount; notice?: string; home?: string }) {
  const maximum = releasableFunds(goal, account);

  return <GoalDialog title="Release funds" action={releaseFunds} submit={maximum > 0 ? "Release funds" : undefined} notice={notice} home={home}>
    <input type="hidden" name="goal" value={goal.id} />
    <p className="text-sm text-muted">{goal.name} · {money(goal.saved_cents)} saved</p>
    <p className="text-sm text-muted">{maximum > 0 ? `You can release up to ${money(maximum)}.` : "There are no funds to release."}</p>
    {maximum > 0 && <Field label="Amount">
      <input name="amount" type="number" min="0.01" max={Math.min(maximum, 100_000_000) / 100} step="0.01" required />
    </Field>}
  </GoalDialog>;
}

export function CashBufferDialog({ account, notice }: { account: FundingAccount; notice?: string }) {
  return <GoalDialog title="Cash buffer" action={saveCashBuffer} submit="Save buffer" notice={notice}>
    <input type="hidden" name="account" value={account.id} />
    <p className="text-sm text-muted">Keep this amount available in {accountLabel(account)} before funding goals.</p>
    <Field label="Cash buffer amount">
      <input name="amount" type="number" min="0" max="1000000" step="0.01" required
        defaultValue={(account.goal_buffer_cents / 100).toFixed(2)} />
    </Field>
  </GoalDialog>;
}
