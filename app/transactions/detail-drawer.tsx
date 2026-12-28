import Link from "next/link";
import { Drawer } from "../../components/ui/drawer";
import { ButtonLink } from "../../components/ui/button";
import type { CategoryChoice } from "../../lib/category-choices";
import { dateTime } from "../../lib/dates";
import type { GoalChoice } from "../../server/goals/goals";
import type { Change } from "../../server/transactions/changes";
import type { AccountChoice, Named } from "../../server/transactions/choices";
import type { Detail } from "../../server/transactions/queries";
import { AmountDateFields, DeleteButton, MemoField, MerchantField, ReviewToggles, TagField } from "./detail-fields";
import { DrawerCategory } from "./drawer-category";
import { GoalSpendPicker } from "./goal-spend-picker";
import { SplitEditor } from "./split-editor";

const actors = { user: "You", sync: "Sync", rule: "Rule", import: "Import" };

export function DetailDrawer({ detail, history, choices, accounts, tags, goals, view, closeHref, partHref, recurring }: {
  detail: Detail;
  history: Change[];
  choices: CategoryChoice[];
  accounts: AccountChoice[];
  tags: Named[];
  goals: GoalChoice[];
  view: string;
  closeHref: string;
  partHref: (id: number) => string;
  recurring: { id: number; title: string } | null;
}) {
  const isParent = detail.split !== null && detail.split_parent_id === null;
  const spendable = !detail.pending && !isParent && detail.kind === "expense" && detail.amount_cents < 0;
  const funds = spendable ? goals : [];
  return <Drawer title={detail.merchant} closeHref={closeHref}>
    <div key={detail.id} className="grid gap-4">
      <ReviewToggles id={detail.id} reviewed={Boolean(detail.reviewed)} hidden={Boolean(detail.hidden)} />
      <MerchantField id={detail.id} name={detail.merchant} />
      <div className="grid gap-1">
        <span className="text-sm text-muted">Original description</span>
        <span className="wrap-anywhere">{detail.original_description}</span>
      </div>
      {recurring && <div className="grid gap-1">
        <span className="text-sm text-muted">Recurring</span>
        <Link href={`/recurring?item=${recurring.id}`} className="w-fit wrap-anywhere pointer-coarse:min-h-11 pointer-coarse:content-center">{recurring.title}</Link>
      </div>}
      <AmountDateFields key={`${detail.amount_cents}/${detail.date}`} detail={detail} accounts={accounts} />
      {!isParent && <DrawerCategory transactionId={detail.id} merchant={detail.merchant} categoryId={detail.category_id} choices={choices} />}
      <TagField id={detail.id} tags={tags} chosen={detail.tagIds} />
      <MemoField id={detail.id} memo={detail.memo} />
      {detail.pending ? <p className="text-sm text-muted">Pending</p> : null}
      {(detail.goal_name || funds.length > 0) &&
        <GoalSpendPicker transaction={{ id: detail.id, amount_cents: detail.amount_cents, goal_name: detail.goal_name }} choices={funds} />}
      {detail.split_parent_id !== null && detail.split
        ? <div className="flex flex-wrap items-center gap-2 text-sm">Part of a split<ButtonLink href={partHref(detail.split.parentId)} size="sm" scroll={false}>Edit split</ButtonLink></div>
        : <SplitEditor key={detail.split?.parts.map((part) => `${part.id}:${part.amount_cents}:${part.category_id}`).join()} parentId={detail.id}
          total={detail.amount_cents} category={detail.category_id} parts={detail.split?.parts ?? []} choices={choices} />}
      {detail.source === "manual" && detail.split_parent_id === null && <DeleteButton id={detail.id} view={view} />}
      <section aria-label="History" className="border-t border-line pt-3">
        <h3 className="text-sm!">History</h3>
        {history.length === 0 && <p className="text-sm text-muted">No changes yet</p>}
        <ul className="mt-1 grid gap-2">
          {history.map((change) => <li key={change.id} className="text-sm">
            <span className="wrap-anywhere">{change.field}: {change.old_value || "None"} to {change.new_value || "None"}</span>
            <span className="block text-muted wrap-anywhere">{actors[change.actor]}{change.rule_name ? `: ${change.rule_name}` : ""} · {dateTime(change.at)}</span>
          </li>)}
        </ul>
      </section>
    </div>
  </Drawer>;
}
