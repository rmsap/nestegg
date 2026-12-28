import { Field } from "../../components/ui/field";
import { Modal } from "../../components/ui/modal";
import { Select } from "../../components/ui/select";
import { securityTypes } from "../../lib/investments";
import type { Holding } from "../../server/investments/queries";
import { ActionForm } from "../accounts/action-form";
import { removeHolding, saveHolding } from "./actions";

export function HoldingDialog({ holding, accounts, accountId, closeHref }: {
  holding?: Holding;
  /** Manual investment accounts. */
  accounts: { id: number; name: string }[];
  accountId?: number;
  closeHref: string;
}) {
  return <Modal title={holding ? "Edit holding" : "Add holding"} closeHref={closeHref}>
    <ActionForm action={saveHolding} submit="Save" cancelHref={closeHref}>
      <input type="hidden" name="view" value={accountId ?? ""} />
      {holding && <>
        <input type="hidden" name="account" value={holding.account_id} />
        <input type="hidden" name="security" value={holding.security_id} />
      </>}
      <div className="grid grid-cols-2 gap-3 compact:grid-cols-1">
        {!holding && <Field label="Account">
          <Select name="account" required defaultValue={String(accounts.find((item) => item.id === accountId)?.id ?? accounts[0].id)}
            options={accounts.map((item) => ({ value: String(item.id), label: item.name }))} />
        </Field>}
        <Field label="Ticker"><input name="ticker" maxLength={20} autoComplete="off" defaultValue={holding?.ticker ?? ""} /></Field>
        <Field label="Name"><input name="name" maxLength={120} required autoComplete="off" defaultValue={holding?.name ?? ""} /></Field>
        <Field label="Type">
          <Select name="type" required defaultValue={holding?.type ?? "stock"} options={Object.entries(securityTypes).map(([value, label]) => ({ value, label }))} />
        </Field>
        <Field label="Quantity"><input name="quantity" inputMode="decimal" required defaultValue={holding?.quantity ?? ""} /></Field>
        <Field label="Price each"><input name="price" inputMode="decimal" required defaultValue={holding?.price ?? ""} /></Field>
        <Field label="Total cost"><input name="cost" inputMode="decimal"
          defaultValue={holding?.cost_basis_cents == null ? "" : (holding.cost_basis_cents / 100).toFixed(2)} /></Field>
      </div>
      <p className="text-sm text-muted">The account&apos;s value changes by the same amount as its holdings</p>
    </ActionForm>
    {holding && <div className="mt-4 border-t border-line pt-3">
      <ActionForm action={removeHolding} variant="danger" submit="Remove holding">
        <input type="hidden" name="view" value={accountId ?? ""} />
        <input type="hidden" name="account" value={holding.account_id} />
        <input type="hidden" name="security" value={holding.security_id} />
      </ActionForm>
    </div>}
  </Modal>;
}
