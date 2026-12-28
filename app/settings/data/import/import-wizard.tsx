"use client";

import { useRef, useState, useTransition } from "react";
import { Amount } from "../../../../components/ui/amount";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { Panel } from "../../../../components/ui/panel";
import { Select } from "../../../../components/ui/select";
import { Switch } from "../../../../components/ui/switch";
import { kinds } from "../../../../lib/accounts";
import { dateWords } from "../../../../lib/dates";
import { money } from "../../../../lib/finance";
import {
  balanceFields, dateFormats, maxImportBytes, signs, transactionFields, type AccountChoice, type CategoryChoice, type Columns,
  type DateFormat, type Field as ImportField, type ImportKind, type Sign,
} from "../../../../lib/import";
import type { Preview } from "../../../../server/data/import";
import { previewImport, runImport } from "../actions";

type Picked = {
  columns?: Columns; sign?: Sign; dateFormat?: DateFormat; owedIsNegative?: boolean; includeDuplicates?: boolean;
  accounts: Record<string, AccountChoice>; categories: Record<string, CategoryChoice>;
};

const nothing = (): Picked => ({ accounts: {}, categories: {} });
const options = (kind: ImportKind, picked: Picked) =>
  JSON.stringify({ ...picked, kind, accounts: Object.entries(picked.accounts), categories: Object.entries(picked.categories) });

function accountValue(choice: AccountChoice | null) {
  if (!choice) return "";
  return "id" in choice ? `id:${choice.id}` : "kind" in choice ? `new:${choice.kind}` : "skip";
}

function accountChoice(value: string): AccountChoice {
  if (value.startsWith("id:")) return { id: Number(value.slice(3)) };
  return value === "skip" ? { skip: true } : { kind: value.slice(4) as keyof typeof kinds };
}

export function ImportWizard({ kind }: { kind: ImportKind }) {
  const [file, setFile] = useState<File | null>(null);
  const [picked, setPicked] = useState<Picked>(nothing);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const [importing, startImport] = useTransition();
  const latest = useRef(0);

  function form(chosen: File, next: Picked) {
    const data = new FormData();
    data.set("file", chosen);
    data.set("options", options(kind, next));
    return data;
  }

  function read(chosen: File, next: Picked) {
    setPicked(next);
    setError("");
    if (chosen.size > maxImportBytes) {
      setPreview(null);
      setError("The file is larger than 10 MB");
      return;
    }
    const request = ++latest.current;
    start(async () => {
      const result = await previewImport(form(chosen, next)).catch(() => ({ error: "The file could not be read" }));
      if (request !== latest.current) return;
      if ("error" in result) {
        setError(result.error);
        setPreview(null);
      } else setPreview(result.preview);
    });
  }

  const change = (part: Partial<Picked>) => { if (file) read(file, { ...picked, ...part }); };
  const noun = kind === "balances" ? "balance" : "transaction";
  const fields = Object.entries(kind === "balances" ? balanceFields : transactionFields) as [ImportField, string][];
  const columns = preview?.options.columns ?? {};
  const sign = preview?.options.sign ?? "negative_out";
  const shownFields = fields.filter(([name]) => !(name === "amount" && sign === "two_columns") &&
    !((name === "moneyIn" || name === "moneyOut") && sign !== "two_columns") && !(name === "type" && sign !== "type_column"));
  const ready = preview && !preview.needs.length ? preview.counts.ready : 0;

  return <div className="grid gap-4">
    <Panel heading="File">
      <Field label="CSV file, up to 10 MB and 50,000 rows">
        <input type="file" accept=".csv,text/csv" className="w-full max-w-full" onChange={(event) => {
          const chosen = event.target.files?.[0] ?? null;
          setFile(chosen);
          setPreview(null);
          setError("");
          if (chosen) read(chosen, nothing());
        }} />
      </Field>
      {pending && <p className="mt-2 text-sm text-muted" role="status">Reading the file</p>}
      {error && <p className="mt-2 text-sm text-danger" role="alert">{error}</p>}
    </Panel>

    {preview && <>
      <Panel heading="Columns">
        <div className="grid grid-cols-3 gap-3 compact:grid-cols-1">
          {kind === "transactions" && <Field label="Amounts">
            <Select key={sign} name="sign" defaultValue={sign} options={Object.entries(signs).map(([value, label]) => ({ value, label }))}
              onValueChange={(value) => change({ sign: value as Sign })} />
          </Field>}
          {shownFields.map(([name, label]) => <Field key={name} label={`${label} column`}>
            <Select key={`${name}-${columns[name] ?? ""}`} name={name} defaultValue={String(columns[name] ?? "")} placeholder="Not in this file"
              options={[{ value: "", label: "Not in this file" }, ...preview.header.map((header, index) => ({ value: String(index), label: header }))]}
              onValueChange={(value) => {
                const next: Columns = { ...columns };
                if (value === "") delete next[name];
                else next[name] = Number(value);
                change({ columns: next, ...(name === "date" ? { dateFormat: undefined } : {}), ...(name === "account" ? { accounts: {} } : {}) });
              }} />
          </Field>)}
          {columns.date !== undefined && preview.formats.length > 0 && <Field label="Dates are written">
            <Select key={preview.options.dateFormat ?? "unknown"} name="dateFormat" defaultValue={preview.options.dateFormat ?? ""} placeholder="Choose the order"
              options={(preview.formats.length > 1 ? preview.formats : Object.keys(dateFormats) as DateFormat[])
                .map((value) => ({ value, label: dateFormats[value] }))}
              onValueChange={(value) => change({ dateFormat: value as DateFormat })} />
          </Field>}
        </div>
        {kind === "balances" && <Switch className="mt-3" label="Debts are negative numbers in this file" checked={preview.options.owedIsNegative}
          onChange={(event) => change({ owedIsNegative: event.target.checked })} />}
      </Panel>

      {preview.accounts.length > 0 && <Panel heading="Accounts">
        <div className="grid grid-cols-2 gap-3 compact:grid-cols-1">
          {preview.accounts.map((account) => <Field key={account.name} label={account.name ? `${account.name} (${account.count.toLocaleString("en-US")} ${account.count === 1 ? "row" : "rows"})` : "All rows go into"}>
            <Select key={accountValue(account.choice)} name={`account-${account.name}`} defaultValue={accountValue(account.choice)} placeholder="Choose an account"
              options={[
                ...preview.choices.accounts.map((item) => ({ value: `id:${item.id}`, label: item.name })),
                ...Object.entries(kinds).map(([value, { name }]) => ({ value: `new:${value}`, label: `New: ${name}` })),
                ...(account.name ? [{ value: "skip", label: "Leave these rows out" }] : []),
              ]}
              onValueChange={(value) => change({ accounts: { ...picked.accounts, [account.name]: accountChoice(value) } })} />
          </Field>)}
        </div>
      </Panel>}

      {preview.categories.length > 0 && <Panel heading="Categories">
        <div className="grid grid-cols-3 gap-3 compact:grid-cols-1">
          {preview.categories.map((category) => <Field key={category.name} label={`${category.name}${category.known ? "" : " (new name)"}`}>
            <Select key={String(category.choice)} name={`category-${category.name}`} defaultValue={String(category.choice)}
              options={[
                { value: "none", label: "Leave uncategorized" },
                ...(category.known ? [] : [{ value: "create", label: "Create this category" }]),
                ...preview.choices.categories.map((item) => ({ value: String(item.id), label: item.name })),
              ]}
              onValueChange={(value) => change({
                categories: { ...picked.categories, [category.name]: value === "none" || value === "create" ? value : Number(value) },
              })} />
          </Field>)}
        </div>
      </Panel>}

      <Panel heading="Preview">
        {preview.needs.length > 0 ? <ul className="text-sm" role="status">{preview.needs.map((need) => <li key={need}>{need}</li>)}</ul> : <>
          <p className="mb-2 font-medium" role="status">
            {preview.counts.ready.toLocaleString("en-US")} of {preview.total.toLocaleString("en-US")} rows will be imported
          </p>
          <Rows label="First rows to import" rows={preview.sample} balances={kind === "balances"} />
        </>}

        {preview.counts.duplicates > 0 && <details className="mt-3 border-t border-line pt-2">
          <summary className="w-fit cursor-pointer font-medium pointer-coarse:min-h-11">
            {kind === "balances" ? `${preview.counts.duplicates} dates already recorded` : `${preview.counts.duplicates} likely duplicates`}
          </summary>
          <Rows label="Duplicates" rows={preview.duplicates} balances={kind === "balances"} />
          {preview.counts.duplicates > preview.duplicates.length && <p className="text-sm text-muted">Showing the first {preview.duplicates.length}</p>}
        </details>}
        {kind === "transactions" && preview.counts.duplicates > 0 && <Switch className="mt-2" label="Import likely duplicates too"
          checked={preview.options.includeDuplicates} onChange={(event) => change({ includeDuplicates: event.target.checked })} />}

        {preview.counts.errors > 0 && <details className="mt-3 border-t border-line pt-2" open>
          <summary className="w-fit cursor-pointer font-medium text-danger pointer-coarse:min-h-11">
            {preview.counts.errors} {preview.counts.errors === 1 ? "row has an error and is" : "rows have errors and are"} left out
          </summary>
          <ul className="max-h-60 overflow-y-auto text-sm" tabIndex={0} aria-label="Rows with errors">
            {preview.errors.map((item) => <li key={item.line}>Line {item.line}: {item.reason}</li>)}
          </ul>
        </details>}

        <div className="mt-3">
          <Button type="button" variant="primary" disabled={!ready || pending || importing} className="disabled:cursor-default disabled:opacity-50"
            onClick={() => {
              if (!file) return;
              startImport(async () => {
                const result = await runImport(form(file, picked));
                if (result?.error) setError(result.error);
              });
            }}>
            {importing ? "Importing" : `Import ${ready.toLocaleString("en-US")} ${noun}${ready === 1 ? "" : "s"}`}
          </Button>
          {error && <p className="mt-2 text-sm text-danger" role="alert">{error}</p>}
        </div>
      </Panel>
    </>}
  </div>;
}

function Rows({ label, rows, balances }: { label: string; rows: Preview["sample"]; balances: boolean }) {
  return <ul aria-label={label} className="divide-y divide-line">
    {rows.map((row) => <li key={row.line} className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
      <div className="min-w-0">
        <p className="wrap-anywhere">{balances ? row.account : row.merchant}</p>
        <p className="text-muted wrap-anywhere">
          {dateWords(row.date)}{balances ? "" : `, ${row.account}`}{row.category && `, ${row.category}`}
        </p>
      </div>
      {balances ? <span className="whitespace-nowrap tabular-nums">{money(row.cents)}</span> : <Amount cents={row.cents} />}
    </li>)}
  </ul>;
}
