import { Field } from "../../components/ui/field";
import { Modal } from "../../components/ui/modal";
import { ActionForm } from "./action-form";
import { saveValue } from "./actions";

export function ValueDialog({ accountId, title, label, today, entry, closeHref }: {
  accountId: number;
  title: string;
  label: string;
  today: string;
  /** The recorded value being changed. */
  entry?: { date: string; balance_cents: number };
  closeHref: string;
}) {
  return <Modal title={title} closeHref={closeHref}>
    <ActionForm key={entry?.date ?? "new"} action={saveValue} submit="Save value" cancelHref={closeHref}>
      <input type="hidden" name="account" value={accountId} />
      {entry && <input type="hidden" name="replaces" value={entry.date} />}
      <Field label={label}>
        <input name="value" required inputMode="decimal" placeholder="0.00" defaultValue={entry ? (entry.balance_cents / 100).toFixed(2) : ""} />
      </Field>
      <Field label="On"><input type="date" min="1950-01-01" name="date" required max={today} defaultValue={entry?.date ?? today} /></Field>
    </ActionForm>
  </Modal>;
}
