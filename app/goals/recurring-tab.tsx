import { Repeat } from "lucide-react";
import Link from "next/link";
import { ButtonLink } from "../../components/ui/button";
import { EmptyState } from "../../components/ui/empty-state";
import { Modal } from "../../components/ui/modal";
import { Panel } from "../../components/ui/panel";
import { money } from "../../lib/finance";
import type { database } from "../../server/db/connection";
import { recurringProgress } from "../../server/goals/recurring";
import { accountChoices, merchantChoices } from "../../server/transactions/choices";
import { FundingNotice } from "./goal-funding";
import { RecurringCard } from "./recurring-card";
import { RecurringForm } from "./recurring-form";

export function RecurringTab({ db, userId, today, add, notice }: {
  db: ReturnType<typeof database>; userId: number; today: string; add?: string; notice?: string;
}) {
  const all = recurringProgress(db, userId, today);
  const goals = all.filter((item) => !item.goal.archived_at);
  const archived = all.filter((item) => item.goal.archived_at);
  const choice = ({ id, name }: { id: number; name: string }) => ({ value: String(id), label: name });
  const categories = add === "1" ? db.prepare(`SELECT id, name FROM categories
    WHERE user_id = ? AND disabled = 0 AND type <> 'income' ORDER BY position, id`).all(userId) as { id: number; name: string }[] : [];

  return <>
    {add !== "1" && <FundingNotice notice={notice} />}
    {goals.length === 0
      ? <Panel className="mb-4"><EmptyState title="No recurring goals yet" icon={Repeat}
        action={<ButtonLink href="/goals?tab=recurring&add=1" variant="primary" size="sm">Add a recurring goal</ButtonLink>} /></Panel>
      : <div className="mb-4 grid grid-cols-[repeat(auto-fill,minmax(min(100%,420px),1fr))] gap-3.5">
        {goals.map((item) => <RecurringCard key={item.goal.id} item={item} />)}
      </div>}
    {archived.length > 0 && <details>
      <summary className="cursor-pointer text-sm text-muted">Archived ({archived.length})</summary>
      <ul className="mt-2 grid gap-1">
        {archived.map((item) => <li key={item.goal.id} className="flex justify-between gap-3">
          <Link href={`/goals/recurring/${item.goal.id}`} className="hover:underline">{item.goal.name}</Link>
          <span className="text-sm text-muted tabular-nums">{money(item.total)} contributed</span>
        </li>)}
      </ul>
    </details>}
    {add === "1" && <Modal title="New recurring goal" closeHref="/goals?tab=recurring">
      <div className="grid gap-3">
        <FundingNotice notice={notice} />
        <RecurringForm today={today} choices={{
          account: accountChoices(db, userId).map(choice), merchant: merchantChoices(db, userId).map(choice), category: categories.map(choice),
        }} />
      </div>
    </Modal>}
  </>;
}
