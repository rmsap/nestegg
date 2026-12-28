"use client";

import { useActionState, useState } from "react";
import { Button, ButtonLink } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Field } from "../../components/ui/field";
import { Modal } from "../../components/ui/modal";
import { Select } from "../../components/ui/select";
import { Switch } from "../../components/ui/switch";
import type { CategoryChoice } from "../../lib/category-choices";
import { uncategorized } from "../../lib/finance";
import type { AccountChoice, Named } from "../../server/transactions/choices";
import { addManualTransaction } from "./actions";
import { CategoryOptions } from "./category-options";

export function AddForm({ accounts, choices, tags, date, view, closeHref }: {
  accounts: AccountChoice[];
  choices: CategoryChoice[];
  tags: Named[];
  date: string;
  view: string;
  closeHref: string;
}) {
  const [error, submit, saving] = useActionState(addManualTransaction, null);
  const [accountId, setAccountId] = useState("");
  // Controlled, so a refused save keeps what was typed.
  const [values, setValues] = useState({ date, merchant: "", amount: "", category: "", memo: "" });
  const field = (name: keyof typeof values) => ({
    name, value: values[name],
    onChange: (event: { currentTarget: { value: string } }) => setValues({ ...values, [name]: event.currentTarget.value }),
  });
  const manual = accounts.some((account) => String(account.id) === accountId && account.manual);

  return <Modal title="Add transaction" closeHref={closeHref}>
    {accounts.length === 0 ? <div className="grid gap-3">
      <p className="text-sm">Add an account first</p>
      <div><ButtonLink href="/connections" size="sm">Go to Connections</ButtonLink></div>
    </div> : <form action={submit} className="grid gap-3">
      <input type="hidden" name="view" value={view} />
      <Field label="Account">
        <Select name="account" required placeholder="Choose an account" onValueChange={setAccountId}
          options={accounts.map((account) => ({ value: String(account.id), label: account.name }))} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Date"><input type="date" required {...field("date")} /></Field>
        <Field label="Merchant"><input required maxLength={80} {...field("merchant")} /></Field>
        <Field label="Direction">
          <Select name="direction" defaultValue="out" options={[{ value: "out", label: "Money out" }, { value: "in", label: "Money in" }]} />
        </Field>
        <Field label="Amount"><input inputMode="decimal" required placeholder="0.00" {...field("amount")} /></Field>
      </div>
      <Field label="Category">
        <select {...field("category")}>
          <option value="">{uncategorized}</option>
          <CategoryOptions choices={choices.filter((choice) => !choice.disabled)} value={(choice) => choice.id} />
        </select>
      </Field>
      <Field label="Memo (optional)"><input maxLength={500} {...field("memo")} /></Field>
      {tags.length > 0 && <fieldset>
        <legend className="text-sm">Tags</legend>
        <div className="flex flex-wrap gap-x-4">{tags.map((tag) => <Checkbox key={tag.id} label={tag.name} name="tag" value={tag.id} />)}</div>
      </fieldset>}
      {manual && <Switch name="adjust" label="Update account balance" defaultChecked />}
      {error && <p className="text-sm text-danger" role="alert">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" size="sm" disabled={saving}>{saving ? "Saving…" : "Add transaction"}</Button>
        <ButtonLink href={closeHref} size="sm">Cancel</ButtonLink>
      </div>
    </form>}
  </Modal>;
}
