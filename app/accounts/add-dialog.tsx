import { Banknote, Car, ChartLine, CreditCard, Gem, HandCoins, House, Link2, Wallet, Plus, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { Field } from "../../components/ui/field";
import { Modal } from "../../components/ui/modal";
import { Select } from "../../components/ui/select";
import { classOf, kinds, subtypes, type AccountKind } from "../../lib/accounts";
import { ActionForm } from "./action-form";
import { addAccount } from "./actions";

const choices: [AccountKind, LucideIcon][] = [
  ["property", House], ["vehicle", Car], ["bank", Banknote], ["credit_card", CreditCard], ["loan", HandCoins],
  ["investment", ChartLine], ["valuable", Gem], ["other", Wallet],
];
const names: Partial<Record<AccountKind, string>> = { property: "Home", vehicle: "Vehicle" };
const tile = "flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2.5 text-ink! hover:bg-accent pointer-coarse:min-h-11";

export function AddDialog({ kind, today, assets }: {
  /** Unset while the type is still to be chosen. */
  kind: AccountKind | null;
  today: string;
  /** Homes and vehicles a new loan can be linked to. */
  assets: { id: number; name: string }[];
}) {
  if (!kind) {
    return <Modal title="Add account" closeHref="/accounts">
      <ul className="grid grid-cols-2 gap-2">
        {choices.map(([key, Icon]) => <li key={key}>
          <Link href={`/accounts?add=${key}`} scroll={false} className={tile}><Icon size={16} aria-hidden="true" />{kinds[key].name}</Link>
        </li>)}
      </ul>
      <Link href="/connections?add=1" className={`mt-3 ${tile}`}><Link2 size={16} aria-hidden="true" />Connect a bank</Link>
    </Modal>;
  }
  const types = Object.entries(subtypes[kind]);
  const valueName = classOf(kind) === "liability" ? "Balance owed" : "Current value";

  return <Modal title={`Add ${kind === "investment" ? "investment" : kinds[kind].name.toLowerCase()}`} closeHref="/accounts">
    <ActionForm key={kind} action={addAccount} submit="Add account" cancelHref="/accounts">
      <input type="hidden" name="kind" value={kind} />
      <Field label="Name"><input name="name" required maxLength={80} defaultValue={names[kind]} /></Field>
      <Field label={valueName}><input name="value" required inputMode="decimal" placeholder="0.00" /></Field>
      {types.length > 0 && <Field label="Type">
        <Select name="subtype" defaultValue={types[0][0]} options={types.map(([value, label]) => ({ value, label }))} />
      </Field>}
      {kind === "loan" && assets.length > 0 && <Field label="Secured by">
        <Select name="securedBy" defaultValue="" options={[{ value: "", label: "Nothing" }, ...assets.map((asset) => ({ value: String(asset.id), label: asset.name }))]} />
      </Field>}
      <details>
        <summary className="w-fit cursor-pointer text-sm pointer-coarse:min-h-11"><Plus size={14} aria-hidden="true" className="me-1.5 inline" />Add an earlier value</summary>
        <div className="mt-2 grid grid-cols-2 gap-3">
          <Field label="Earlier date"><input type="date" min="1950-01-01" name="earlierDate" max={today} /></Field>
          <Field label="Value then"><input name="earlierValue" inputMode="decimal" placeholder="0.00" /></Field>
        </div>
      </details>
    </ActionForm>
  </Modal>;
}
