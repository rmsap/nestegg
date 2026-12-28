import { Field } from "../../components/ui/field";
import { Modal } from "../../components/ui/modal";
import { Segmented } from "../../components/ui/segmented";
import { Select } from "../../components/ui/select";
import type { ForecastEvent } from "../../lib/forecast";
import { percentText } from "../../lib/forecast-scenario";
import { ActionForm } from "../accounts/action-form";
import { addScenario, changeName, removeEvent, removeScenario, saveEvent } from "./actions";

export const eventTypes = { expense: "Expense", income: "Income", retirement: "Retirement", home: "Buy a home" } as const;

const amount = (cents: number | undefined) => cents === undefined ? "" : (cents / 100).toFixed(2).replace(/\.00$/, "");

export function EventDialog({ id, index, event, type, view, year, closeHref, typeHref }: {
  /** The scenario being changed, or 0 before any is saved. */
  id: number;
  index?: number;
  event?: ForecastEvent;
  type: ForecastEvent["type"];
  view: string;
  /** The default year. */
  year: number;
  closeHref: string;
  typeHref: (type: string) => string;
}) {
  const flow = event?.type === "income" || event?.type === "expense" ? event : undefined;
  const home = event?.type === "home" ? event : undefined;
  const retirement = event?.type === "retirement" ? event : undefined;
  const hidden = <>
    <input type="hidden" name="id" value={id} />
    <input type="hidden" name="view" value={view} />
    {index !== undefined && <input type="hidden" name="index" value={index} />}
  </>;
  const yearInput = (name: string, value: number | null | undefined, required = true) =>
    <input name={name} inputMode="numeric" pattern="\d{4}" maxLength={4} required={required} defaultValue={value ?? ""} />;
  const moneyInput = (name: string, cents: number | undefined, required = true) =>
    <input name={name} inputMode="decimal" required={required} defaultValue={amount(cents)} />;

  return <Modal title={event ? "Edit event" : "Add event"} closeHref={closeHref}>
    {!event && <div className="mb-3">
      <Segmented label="Event type" items={Object.entries(eventTypes).map(([key, label]) => ({ href: typeHref(key), label, current: key === type }))} />
    </div>}
    <ActionForm key={type} action={saveEvent} submit="Save" cancelHref={closeHref}>
      {hidden}
      <input type="hidden" name="type" value={type} />
      <div className="grid grid-cols-2 gap-3 compact:grid-cols-1">
        {type !== "retirement" && <Field label="Name">
          <input name="name" required maxLength={60} autoComplete="off" defaultValue={flow?.name ?? home?.name ?? ""} />
        </Field>}
        {(type === "income" || type === "expense") && <>
          <Field label="Amount">{moneyInput("amount", flow?.cents)}</Field>
          <Field label="Repeats">
            <Select name="repeat" required defaultValue={flow?.repeat ?? "once"}
              options={[{ value: "once", label: "Once" }, { value: "month", label: "Every month" }, { value: "year", label: "Every year" }]} />
          </Field>
          <Field label="Start year">{yearInput("from", flow?.from ?? year)}</Field>
          <Field label="End year, if it repeats">{yearInput("to", flow?.to, false)}</Field>
        </>}
        {type === "retirement" && <>
          <Field label="Year">{yearInput("year", retirement?.year ?? year + 25)}</Field>
          <Field label="Monthly pension">{moneyInput("pension", retirement?.pensionCents, false)}</Field>
        </>}
        {type === "home" && <>
          <Field label="Year">{yearInput("year", home?.year ?? year + 1)}</Field>
          <Field label="Home price">{moneyInput("value", home?.valueCents)}</Field>
          <Field label="Down payment">{moneyInput("down", home?.downCents)}</Field>
          <Field label="Loan, if not price less down payment">{moneyInput("loan", home?.loanCents, false)}</Field>
          <Field label="Loan rate, percent"><input name="rate" inputMode="decimal" required defaultValue={home ? percentText(home.aprBps) : "6"} /></Field>
          <Field label="Loan term, years"><input name="term" inputMode="numeric" required defaultValue={home?.termYears ?? 30} /></Field>
          <Field label="Monthly spending it replaces">{moneyInput("replaces", home?.replacesCents, false)}</Field>
        </>}
      </div>
      <p className="text-sm text-muted">{type === "retirement" ? "Income and goal contributions stop in January of that year. The pension is in today's money"
        : "Amounts are in today's money and rise with inflation"}</p>
    </ActionForm>
    {index !== undefined && <div className="mt-4 border-t border-line pt-3">
      <ActionForm action={removeEvent} variant="danger" submit="Remove event">{hidden}</ActionForm>
    </div>}
  </Modal>;
}

export function ScenarioDialog({ scenario, rename, view, closeHref }: {
  scenario?: { id: number; name: string };
  rename: boolean;
  view: string;
  closeHref: string;
}) {
  const hidden = <>
    <input type="hidden" name="id" value={scenario?.id ?? 0} />
    <input type="hidden" name="view" value={view} />
  </>;
  return <Modal title={rename ? "Edit scenario" : "New scenario"} closeHref={closeHref}>
    <ActionForm action={rename ? changeName : addScenario} submit="Save" cancelHref={closeHref}>
      {hidden}
      <Field label="Name"><input name="name" required maxLength={60} autoComplete="off" defaultValue={rename ? scenario?.name : ""} /></Field>
      {!rename && <p className="text-sm text-muted">Starts as a copy of the plan on screen</p>}
    </ActionForm>
    {rename && <div className="mt-4 border-t border-line pt-3">
      <ActionForm action={removeScenario} variant="danger" submit="Delete scenario">{hidden}</ActionForm>
    </div>}
  </Modal>;
}
