"use client";

import { useState } from "react";
import { Field } from "../../components/ui/field";
import { Select } from "../../components/ui/select";
import { iconOptions } from "./options";

export type AccountOption = { id: number; label: string; bank: boolean; selectable: boolean };

export function GoalFields({ accounts, goal }: {
  accounts: AccountOption[];
  goal?: {
    name: string; target: string; targetDate: string; monthly: string; icon: string; accountId: number | null;
    funding: "automatic" | "manual"; mode: "one-time" | "refillable";
  };
}) {
  const [funding, setFunding] = useState(goal?.funding ?? "automatic");
  const manual = funding === "manual";
  const options = accounts.filter((account) => (manual ? account.selectable : account.bank) || account.id === goal?.accountId);
  const only = !goal && options.length === 1 ? options[0].id : undefined;
  return <>
    <Field label="Goal name"><input name="name" maxLength={60} required defaultValue={goal?.name} /></Field>
    <Field label="Funding">
      <select name="funding" value={funding} onChange={(event) => setFunding(event.target.value === "manual" ? "manual" : "automatic")}>
        <option value="automatic">Automatic</option>
        <option value="manual">Manual</option>
      </select>
    </Field>
    <Field label={manual ? "Account" : "Bank account"}>
      <select key={funding} name="account" defaultValue={goal?.accountId ?? only ?? ""} required={goal?.accountId !== null}>
        <option value="" disabled={goal?.accountId !== null}>{goal?.accountId === null ? "No linked account" : "Choose an account"}</option>
        {options.map((account) => <option key={account.id} value={account.id}>{account.label}</option>)}
      </select>
    </Field>
    <div className="grid grid-cols-2 gap-3 compact:grid-cols-1">
      <Field label={manual ? "Target amount (optional)" : "Target amount"}>
        <input name="target" type="number" min="0.01" max="1000000" step="0.01" required={!manual} defaultValue={goal?.target} />
      </Field>
      <Field label="Target date (optional)"><input name="targetDate" type="date" min="1950-01-01" defaultValue={goal?.targetDate} /></Field>
      <Field label="Monthly plan (optional)">
        <input name="monthly" type="number" min="0.01" max="1000000" step="0.01" defaultValue={goal?.monthly} />
      </Field>
      <Field label="Icon"><Select name="icon" defaultValue={goal?.icon ?? "savings"} options={iconOptions} /></Field>
    </div>
    <Field label="Goal type">
      <select name="mode" defaultValue={goal?.mode ?? "one-time"}>
        <option value="one-time">One-time</option>
        <option value="refillable">Refillable</option>
      </select>
    </Field>
  </>;
}
