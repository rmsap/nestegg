"use client";

import { useState } from "react";
import { Button, ButtonLink } from "../../components/ui/button";
import { Field } from "../../components/ui/field";
import { Select } from "../../components/ui/select";
import { periodLabel, periodOf, shiftPeriod } from "../../lib/periods";
import { schedules, type Schedule } from "../../lib/recurring-goals";
import type { Source } from "../../server/goals/recurring";
import { createRecurringGoal } from "./actions";
import { iconOptions } from "./options";

type Choice = { value: string; label: string };

const sourceOptions: { value: Source; label: string }[] = [
  { value: "account", label: "Money arriving in an account" }, { value: "merchant", label: "Payments to a merchant" },
  { value: "category", label: "Payments in a category" }, { value: "manual", label: "Entries by hand" },
];

const names = { account: "Account", merchant: "Merchant", category: "Category" } as const;

export function RecurringForm({ today, choices }: { today: string; choices: Record<Exclude<Source, "manual">, Choice[]> }) {
  const [schedule, setSchedule] = useState<Schedule>("year");
  const [source, setSource] = useState<Source>("account");
  const now = periodOf(today, schedule);
  const option = (offset: number) => {
    const value = shiftPeriod(now, schedule, offset);
    return { value, label: periodLabel(value, schedule) };
  };
  const back = { month: 24, quarter: 8, year: 5 }[schedule];
  return <form action={createRecurringGoal} className="grid gap-3">
    <Field label="Goal name"><input name="name" maxLength={60} required /></Field>
    <div className="grid grid-cols-2 gap-3 compact:grid-cols-1">
      <Field label="Amount each time"><input name="amount" inputMode="decimal" required /></Field>
      <Field label="Repeats">
        <Select name="schedule" defaultValue={schedule} onValueChange={(value) => setSchedule(value as Schedule)}
          options={Object.entries(schedules).map(([value, label]) => ({ value, label }))} />
      </Field>
    </div>
    <Field label="Count">
      <Select name="source" defaultValue={source} onValueChange={(value) => setSource(value as Source)} options={sourceOptions} />
    </Field>
    {source !== "manual" && <Field key={source} label={names[source]}>
      <Select name={source} options={choices[source]} required />
    </Field>}
    <div className="grid grid-cols-2 gap-3 compact:grid-cols-1">
      <Field label="Starts">
        <Select key={schedule} name="start" defaultValue={now}
          options={[option(1), ...Array.from({ length: back + 1 }, (_, index) => option(-index))]} />
      </Field>
      <Field label="Ends">
        <Select key={schedule} name="end" defaultValue="" placeholder="No end"
          options={[{ value: "", label: "No end" }, ...Array.from({ length: 24 }, (_, index) => option(index))]} />
      </Field>
    </div>
    <Field label="Icon"><Select name="icon" defaultValue="savings" options={iconOptions} /></Field>
    <div className="flex flex-wrap gap-2">
      <Button type="submit" variant="primary">Create goal</Button>
      <ButtonLink href="/goals?tab=recurring">Cancel</ButtonLink>
    </div>
  </form>;
}
