import { ButtonLink } from "../../components/ui/button";
import { EmptyState } from "../../components/ui/empty-state";
import { Field } from "../../components/ui/field";
import { Mark } from "../../components/ui/mark";
import { Modal } from "../../components/ui/modal";
import { Select } from "../../components/ui/select";
import { Switch } from "../../components/ui/switch";
import type { CategoryChoice } from "../../lib/category-choices";
import { dateWords } from "../../lib/dates";
import { money } from "../../lib/finance";
import { cadenceLabels, cadences, otherDay } from "../../lib/recurring";
import type { ItemView, Summary } from "../../server/recurring/items";
import type { AccountChoice, Named } from "../../server/transactions/choices";
import { ActionForm } from "../accounts/action-form";
import { acceptSuggestion, dismissItem, linkPayment, saveRecurring } from "./actions";
import { Figure, PostButton, shortDate } from "./parts";

export function ReviewDialog({ suggestions, back, closeHref }: { suggestions: Summary[]; back: string; closeHref: string }) {
  return <Modal title="Review suggestions" closeHref={closeHref}>
    {suggestions.length === 0 && <EmptyState title="Nothing to review" />}
    <ul>{suggestions.map((item) => <li key={item.id} aria-label={item.title} className="grid gap-2 border-t border-line py-3 first:border-t-0 first:pt-0">
      <div className="flex items-center gap-3">
        <Mark name={item.title} />
        <div className="min-w-0 flex-1">
          <span className="block truncate font-medium">{item.title}</span>
          <span className="block text-sm text-muted">{cadenceLabels[item.cadence]} · {item.account}</span>
          {item.last && <a className="block text-sm pointer-coarse:min-h-11 pointer-coarse:content-center" href={`/transactions?merchant=${item.merchant_id}`}>Last {shortDate(item.last.paid_date!)}</a>}
        </div>
        <Figure cents={item.expected_cents} approximate={Boolean(item.amount_varies)} />
      </div>
      <div className="flex flex-wrap gap-2">
        <PostButton action={acceptSuggestion} fields={{ item: item.id, back }} label={`Accept ${item.title}`}>Accept</PostButton>
        <PostButton action={dismissItem} fields={{ item: item.id, back }} label={`${item.title} is not recurring`}>Not recurring</PostButton>
        <PostButton action={dismissItem} fields={{ item: item.id, back, scope: "merchant" }} label={`Never suggest ${item.merchant}`}>Never for this merchant</PostButton>
      </div>
    </li>)}</ul>
  </Modal>;
}

export function ItemForm({ item, next, date, accounts, payable, choices, merchants, back, closeHref }: {
  item: ItemView | null;
  next: string | null;
  date: string;
  accounts: AccountChoice[];
  payable: Named[];
  choices: CategoryChoice[];
  merchants: Named[];
  back: string;
  closeHref: string;
}) {
  return <Modal title={item ? "Edit recurring" : "Add recurring"} closeHref={closeHref}>
    <ActionForm action={saveRecurring} submit="Save" cancelHref={closeHref}>
      <input type="hidden" name="back" value={back} />
      <input type="hidden" name="item" value={item?.id ?? ""} />
      <Field label="Merchant">
        <input name="merchant" required maxLength={80} list="recurring-merchants" autoComplete="off" defaultValue={item?.merchant ?? ""} />
      </Field>
      <datalist id="recurring-merchants">{merchants.map((merchant) => <option key={merchant.id} value={merchant.name} />)}</datalist>
      <Field label="Name, if different"><input name="name" maxLength={80} defaultValue={item?.name ?? ""} /></Field>
      <div className="grid grid-cols-2 gap-3 compact:grid-cols-1">
        <Field label="Type">
          <Select name="type" aria-label="Type" defaultValue={item?.type ?? "expense"}
            options={[{ value: "expense", label: "Expense" }, { value: "income", label: "Income" }, { value: "transfer", label: "Transfer" }]} />
        </Field>
        <Field label="Amount">
          <input name="amount" required inputMode="decimal" placeholder="0.00" defaultValue={item ? money(Math.abs(item.expected_cents)).replace("$", "") : ""} />
        </Field>
        <Field label="How often">
          <Select name="cadence" aria-label="How often" defaultValue={item?.cadence ?? "monthly"}
            options={cadences.map((value) => ({ value, label: cadenceLabels[value] }))} />
        </Field>
        <Field label="Next date"><input type="date" min="1950-01-01" name="next" required defaultValue={next ?? date} /></Field>
      </div>
      <Field label="Second day of the month, for twice a month">
        <input name="secondDay" type="number" min={1} max={31} defaultValue={item ? otherDay(item, next) ?? "" : ""} />
      </Field>
      <Switch name="varies" label="Amount varies" defaultChecked={Boolean(item?.amount_varies)} />
      <Field label="Account">
        <Select name="account" aria-label="Account" required placeholder="Choose an account" defaultValue={item ? String(item.account_id) : ""}
          options={accounts.map((account) => ({ value: String(account.id), label: account.name }))} />
      </Field>
      <Field label="Pays">
        <Select name="pays" aria-label="Pays" placeholder="None" defaultValue={item?.pays_account_id ? String(item.pays_account_id) : ""}
          options={[{ value: "", label: "None" }, ...payable.map((account) => ({ value: String(account.id), label: account.name }))]} />
      </Field>
      <Field label="Category">
        <Select name="category" aria-label="Category" placeholder="Uncategorized" defaultValue={item?.category_id ? String(item.category_id) : ""}
          options={[{ value: "", label: "Uncategorized" },
            ...choices.filter((choice) => !choice.disabled || choice.id === item?.category_id).map((choice) => ({ value: String(choice.id), label: choice.label }))]} />
      </Field>
    </ActionForm>
  </Modal>;
}

export function LinkDialog({ item, due, choices, back, closeHref }: {
  item: ItemView;
  due: string;
  choices: { id: number; date: string; merchant: string; amount_cents: number }[];
  back: string;
  closeHref: string;
}) {
  return <Modal title={`Link ${item.title}, ${shortDate(due)}`} closeHref={closeHref}>
    {choices.length === 0
      ? <EmptyState title="No unlinked transactions near this date" action={<ButtonLink size="sm" href={closeHref} scroll={false}>Back</ButtonLink>} />
      : <ActionForm action={linkPayment} submit="Link transaction" cancelHref={closeHref}>
        <input type="hidden" name="back" value={back} />
        <input type="hidden" name="item" value={item.id} />
        <input type="hidden" name="due" value={due} />
        <Field label="Transaction">
          <Select name="transaction" aria-label="Transaction" required placeholder="Choose a transaction"
            options={choices.map((row) => ({ value: String(row.id), label: `${dateWords(row.date)} · ${row.merchant} · ${money(Math.abs(row.amount_cents))}` }))} />
        </Field>
      </ActionForm>}
  </Modal>;
}
