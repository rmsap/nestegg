import { Field } from "../../components/ui/field";
import { Modal } from "../../components/ui/modal";
import { Select } from "../../components/ui/select";
import { Switch } from "../../components/ui/switch";
import { classOf, subtypes } from "../../lib/accounts";
import type { Account } from "../../server/accounts/queries";
import { ActionForm } from "./action-form";
import { closeAccount, removeAccount, saveAccount } from "./actions";

const decimal = (cents: number | null) => cents === null ? "" : (cents / 100).toFixed(2);

export function EditDialog({ account, assets, contents, closeHref }: {
  account: Account;
  assets: { id: number; name: string }[];
  contents: { transactions: number; balances: number; goals: number };
  closeHref: string;
}) {
  const manual = account.connection_id === null;
  const types = Object.entries(subtypes[account.kind]);
  const owed = classOf(account.kind) === "liability";
  const money = (name: string, label: string, cents: number | null) =>
    <Field label={label}><input name={name} inputMode="decimal" defaultValue={decimal(cents)} /></Field>;

  return <Modal title="Edit account" closeHref={closeHref} wide>
    <ActionForm action={saveAccount} submit="Save" cancelHref={closeHref}>
      <input type="hidden" name="account" value={account.id} />
      <div className="grid grid-cols-2 gap-3 compact:grid-cols-1">
        <Field label="Name"><input name="name" maxLength={80} required={manual} defaultValue={account.name} /></Field>
        {types.length > 0 && <Field label="Type">
          <Select name="subtype" defaultValue={account.subtype ?? ""} options={[{ value: "", label: "Not set" }, ...types.map(([value, label]) => ({ value, label }))]} />
        </Field>}
        {manual && <Field label="Institution"><input name="institution" maxLength={80} defaultValue={account.institution ?? ""} /></Field>}
        {account.kind === "credit_card" && money("creditLimit", "Credit limit", account.credit_limit_cents)}
        {owed && <>
          <Field label="Interest rate (%)"><input name="apr" inputMode="decimal" defaultValue={decimal(account.apr_bps)} /></Field>
          {money("minimumPayment", "Minimum payment", account.minimum_payment_cents)}
          {money("plannedPayment", "Planned payment", account.planned_payment_cents)}
          <Field label="Due day of month"><input name="dueDay" type="number" min={1} max={31} defaultValue={account.due_day ?? ""} /></Field>
          {money("statementBalance", "Statement balance", account.statement_balance_cents)}
          <Field label="Statement date"><input name="statementDate" type="date" min="1950-01-01" defaultValue={account.statement_date ?? ""} /></Field>
        </>}
        {account.kind === "loan" && assets.length > 0 && <Field label="Secured by">
          <Select name="securedBy" defaultValue={String(account.secured_by_account_id ?? "")}
            options={[{ value: "", label: "Nothing" }, ...assets.map((asset) => ({ value: String(asset.id), label: asset.name }))]} />
        </Field>}
      </div>
      <Field label="Notes"><textarea name="notes" rows={3} maxLength={1000} defaultValue={account.notes ?? ""} /></Field>
      <div className="grid gap-2">
        <Switch name="hidden" label="Hide from the account list" defaultChecked={Boolean(account.hidden)} />
        <Switch name="excludeFromNetWorth" label="Leave out of net worth" defaultChecked={Boolean(account.exclude_from_net_worth)} />
        <Switch name="excludeTransactions" label="Hide its transactions from budgets and totals" defaultChecked={Boolean(account.exclude_transactions)} />
      </div>
    </ActionForm>

    <div className="mt-4 grid gap-3 border-t border-line pt-3">
      <ActionForm action={closeAccount} variant="default" submit={account.closed_at ? "Reopen account" : "Close account"}>
        <input type="hidden" name="account" value={account.id} />
        <input type="hidden" name="closed" value={account.closed_at ? "0" : "1"} />
      </ActionForm>
      {manual && <details>
        <summary className="w-fit cursor-pointer text-sm font-medium text-danger pointer-coarse:min-h-11">Delete account</summary>
        <ActionForm action={removeAccount} variant="danger" submit="Delete for good" className="mt-2 grid gap-2">
          <input type="hidden" name="account" value={account.id} />
          <p className="text-sm">
            Removes {contents.transactions} transactions and {contents.balances} recorded balances
            {contents.goals > 0 && `, and unlinks ${contents.goals} ${contents.goals === 1 ? "goal" : "goals"}`}
          </p>
          <Field label={`Type ${contents.transactions} to confirm`}><input name="confirm" inputMode="numeric" required autoComplete="off" /></Field>
        </ActionForm>
      </details>}
    </div>
  </Modal>;
}
