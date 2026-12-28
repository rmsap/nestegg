import { Target } from "lucide-react";
import Link from "next/link";
import { ButtonLink } from "../../components/ui/button";
import { EmptyState } from "../../components/ui/empty-state";
import { Modal } from "../../components/ui/modal";
import { Panel } from "../../components/ui/panel";
import { money } from "../../lib/finance";
import { readId } from "../../lib/forms";
import { savingsPace } from "../../lib/savings-goals";
import type { database } from "../../server/db/connection";
import { backingAccounts, editableAccounts, fundingAccounts, savingsGoals, type SavingsGoal } from "../../server/goals/goals";
import { goalEntries } from "../../server/goals/savings";
import { createGoal } from "./actions";
import { GoalFields } from "./goal-fields";
import { accountOptions, AccountReservations, CashBufferDialog, CloseGoalDialog, EditGoalDialog, FundingNotice, GoalCard, GoalDialog, ReleaseFundsDialog } from "./goal-funding";

export function paceOf(db: ReturnType<typeof database>, userId: number, goal: SavingsGoal, today: string) {
  const first = goalEntries(db, userId, goal.id).at(-1);
  return savingsPace({
    target: goal.target_cents, saved: goal.saved_cents, targetDate: goal.target_date, monthly: goal.monthly_cents,
    first: first ? { date: first.date, cents: first.amount_cents } : null,
  }, today);
}

export function SaveUp({ db, userId, today, add, edit, goal, buffer, notice }: {
  db: ReturnType<typeof database>; userId: number; today: string;
  add?: string; edit?: string; goal?: string; buffer?: string; notice?: string;
}) {
  const all = savingsGoals(db, userId);
  const goals = all.filter((item) => !item.archived_at);
  const archived = all.filter((item) => item.archived_at);
  const accounts = fundingAccounts(db, userId);
  const backing = backingAccounts(db, userId);
  const selected = goals.find(({ id }) => id === readId(goal ?? null));
  const bufferAccount = accounts.find(({ id, eligible }) => eligible && id === readId(buffer ?? null));
  let dialog = null;
  if (add === "1") {
    dialog = backing.length
      ? <GoalDialog title="New savings goal" action={createGoal} submit="Create goal" notice={notice}>
        <GoalFields accounts={accountOptions(backing)} />
      </GoalDialog>
      : <Modal title="New savings goal" closeHref="/goals">
        <div className="grid justify-items-start gap-3">
          <p>Connect a bank account to fund your goal.</p>
          <ButtonLink href="/connections" variant="primary">Go to Connections</ButtonLink>
        </div>
      </Modal>;
  } else if (selected && edit === "settings") {
    dialog = <EditGoalDialog goal={selected} accounts={editableAccounts(db, userId)} notice={notice} />;
  } else if (selected && edit === "release") {
    dialog = <ReleaseFundsDialog goal={selected} account={accounts.find(({ id }) => id === selected.account_id)} notice={notice} />;
  } else if (selected && edit === "close") {
    dialog = <CloseGoalDialog goal={selected} notice={notice} />;
  } else if (bufferAccount) {
    dialog = <CashBufferDialog account={bufferAccount} notice={notice} />;
  }

  return <>
    {!dialog && <FundingNotice notice={notice} />}
    {goals.length === 0 ? <Panel className="mb-4"><EmptyState title="No savings goals yet." icon={Target} /></Panel>
    : <div className="mb-4 grid grid-cols-[repeat(auto-fill,minmax(min(100%,270px),1fr))] gap-3.5">
      {goals.map((item) => <GoalCard key={item.id} goal={item} pace={paceOf(db, userId, item, today)}
        account={accounts.find(({ id }) => id === item.account_id)} />)}
    </div>}
    {accounts.length > 0 && <Panel heading="Bank account funding" className="mb-4">
      <p className="mb-2 text-sm text-muted">Available funds are split evenly among the unfinished goals on each account.</p>
      {accounts.map((account) => <AccountReservations key={account.id} account={account} />)}
    </Panel>}
    {archived.length > 0 && <details>
      <summary className="cursor-pointer text-sm text-muted">Archived ({archived.length})</summary>
      <ul className="mt-2 grid gap-1">
        {archived.map((item) => <li key={item.id} className="flex justify-between gap-3">
          <Link href={`/goals/${item.id}`} className="hover:underline">{item.name}</Link>
          {item.spent_cents > 0 && <span className="text-sm text-muted tabular-nums">{money(item.spent_cents)} spent</span>}
        </li>)}
      </ul>
    </details>}
    {dialog}
  </>;
}
