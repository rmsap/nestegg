"use client";

import { X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Field } from "../../components/ui/field";
import { Modal } from "../../components/ui/modal";
import { parseAmount } from "../../lib/finance";
import {
  choiceFilters, datePresets, describeFilter, emptyFilter, parseFilter, serializeFilter,
  type ChoiceName, type DatePreset, type IdDimension, type TransactionFilter,
} from "../../lib/transaction-filters";

export type Option = { id: number; name: string; group?: string; child?: boolean };
export type Options = Record<IdDimension | "tag", Option[]>;

const dimensions = ["Date", "Categories", "Merchants", "Accounts", "Tags", "Amount", "Other"] as const;
type Dimension = typeof dimensions[number];
const keys = { Categories: "category", Merchants: "merchant", Accounts: "account", Tags: "tag" } as const;
const choiceLabels: Record<ChoiceName, string> = {
  direction: "Direction", type: "Type", review: "Review", pending: "Pending", hidden: "Hidden", split: "Split", manual: "Source",
};

const decimal = (cents: number | null) => cents === null ? "" : (cents / 100).toFixed(2);

export function FilterPanel({ view, options, closeHref, start, base = "/transactions", keep }: {
  /** The filter in effect, as a query string. */
  view: string;
  options: Options;
  closeHref: string;
  start: "date" | "all";
  /** The page that takes the filter, and its other parameters. */
  base?: string;
  keep?: string;
}) {
  const [draft, setDraft] = useState(() => parseFilter(view));
  const [dimension, setDimension] = useState<Dimension>(start === "date" ? "Date" : "Categories");
  const [query, setQuery] = useState("");
  const [amounts, setAmounts] = useState(() => ({ min: decimal(draft.min), max: decimal(draft.max) }));
  const router = useRouter();
  const change = (next: Partial<TransactionFilter>) => setDraft((current) => ({ ...current, ...next }));
  const names = Object.fromEntries(Object.entries(options).map(([name, list]) => [name, new Map(list.map((item) => [item.id, item.name]))])) as
    Record<IdDimension | "tag", Map<number, string>>;
  const chips = describeFilter(draft, names);
  const search = query.trim().toLowerCase();

  function idList(name: IdDimension | "tag") {
    const chosen = draft[name].ids;
    const matches = options[name].filter((item) => `${item.group ?? ""} ${item.name}`.toLowerCase().includes(search));
    const toggle = (id: number, checked: boolean) => {
      const ids = checked ? [...chosen, id] : chosen.filter((other) => other !== id);
      setDraft((current) => ({ ...current, [name]: { ...current[name], ids } }));
    };
    return <>
      <input type="search" aria-label={`Search ${dimension.toLowerCase()}`} placeholder="Search" value={query}
        onChange={(event) => setQuery(event.currentTarget.value)} />
      <Field label="Match">
        {name === "tag"
          ? <select value={draft.tag.mode} onChange={(event) => change({ tag: { ids: chosen, mode: event.currentTarget.value as TransactionFilter["tag"]["mode"] } })}>
            <option value="any">Any of these</option><option value="all">All of these</option><option value="none">None of these</option>
          </select>
          : <select value={draft[name].exclude ? "exclude" : "include"}
            onChange={(event) => change({ [name]: { ids: chosen, exclude: event.currentTarget.value === "exclude" } })}>
            <option value="include">Include</option><option value="exclude">Exclude</option>
          </select>}
      </Field>
      <ul>
        {name === "category" && "uncategorized".includes(search) && <li>
          <Checkbox label="Uncategorized" checked={draft.uncategorized} onChange={(event) => change({ uncategorized: event.currentTarget.checked })} />
        </li>}
        {matches.slice(0, 100).map((item) => <li key={item.id} className={item.child ? "ps-5" : ""}>
          <Checkbox label={item.name} checked={chosen.includes(item.id)} onChange={(event) => toggle(item.id, event.currentTarget.checked)} />
        </li>)}
      </ul>
      {matches.length === 0 && <p className="text-sm text-muted">No matches</p>}
      {matches.length > 100 && <p className="text-sm text-muted">Search to see more</p>}
    </>;
  }

  function amount(side: "min" | "max", value: string) {
    setAmounts((current) => ({ ...current, [side]: value }));
    change({ [side]: parseAmount(value) });
  }

  const date = <>
    <Field label="Period">
      <select value={draft.month ? "month" : draft.preset ?? (draft.from || draft.to ? "custom" : "")}
        onChange={(event) => {
          const value = event.currentTarget.value;
          if (value !== "month") change({ month: null, from: null, to: null, preset: value in datePresets ? value as DatePreset : null });
        }}>
        <option value="">All dates</option>
        {draft.month && <option value="month">One month</option>}
        {Object.entries(datePresets).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        {(draft.from || draft.to) && <option value="custom">Custom range</option>}
      </select>
    </Field>
    <Field label="From"><input type="date" min="1950-01-01" value={draft.from ?? ""} onChange={(event) => change({ from: event.currentTarget.value || null, month: null, preset: null })} /></Field>
    <Field label="To"><input type="date" min="1950-01-01" value={draft.to ?? ""} onChange={(event) => change({ to: event.currentTarget.value || null, month: null, preset: null })} /></Field>
  </>;

  return <Modal title="Filters" closeHref={closeHref} wide>
    <form onSubmit={(event) => {
      event.preventDefault();
      const search = new URLSearchParams(keep);
      for (const [name, value] of serializeFilter(parseFilter(serializeFilter(draft)))) search.append(name, value);
      router.push(search.size ? `${base}?${search}` : base, { scroll: false });
    }}>
      <div className="grid h-[min(420px,55dvh)] grid-cols-[9rem_minmax(0,1fr)_minmax(0,13rem)] gap-3 compact:h-[55dvh] compact:grid-cols-1 compact:grid-rows-[auto_minmax(0,1fr)]">
        <ul className="min-h-0 overflow-y-auto compact:flex compact:gap-1 compact:overflow-x-auto" aria-label="Filter by">
          {dimensions.map((item) => <li key={item}>
            <button type="button" aria-pressed={dimension === item}
              className="w-full cursor-pointer rounded-md px-2.5 py-1.5 text-left text-sm whitespace-nowrap hover:bg-accent aria-pressed:bg-accent aria-pressed:font-semibold pointer-coarse:min-h-11"
              onClick={() => { setDimension(item); setQuery(""); }}>{item}</button>
          </li>)}
        </ul>
        <div className="grid min-h-0 content-start gap-2 overflow-y-auto border-x border-line px-3 py-1 compact:border-x-0 compact:px-1">
          {dimension === "Date" && date}
          {(dimension === "Categories" || dimension === "Merchants" || dimension === "Accounts" || dimension === "Tags") && idList(keys[dimension])}
          {dimension === "Amount" && <>
            <Field label="At least"><input inputMode="decimal" value={amounts.min} onChange={(event) => amount("min", event.currentTarget.value)} /></Field>
            <Field label="At most"><input inputMode="decimal" value={amounts.max} onChange={(event) => amount("max", event.currentTarget.value)} /></Field>
          </>}
          {dimension === "Other" && (Object.keys(choiceFilters) as ChoiceName[]).map((name) => <Field key={name} label={choiceLabels[name]}>
            <select value={draft[name] ?? ""} onChange={(event) => change({ [name]: event.currentTarget.value || null })}>
              <option value="">{name === "hidden" ? "Leave hidden out" : "Any"}</option>
              {Object.entries(choiceFilters[name]).map(([value, label]) => <option key={value} value={value}>{label as string}</option>)}
            </select>
          </Field>)}
        </div>
        <div className="min-h-0 overflow-y-auto py-1 compact:hidden">
          <p className="text-sm text-muted">{chips.length} selected</p>
          <ul>
            {chips.map((chip) => <li key={chip.key} className="flex items-center justify-between gap-2 text-sm">
              <span className="min-w-0 wrap-anywhere">{chip.label}</span>
              <button type="button" aria-label={`Remove ${chip.label}`} className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-md text-muted hover:bg-accent pointer-coarse:size-11"
                onClick={() => { setDraft(chip.without); setAmounts({ min: decimal(chip.without.min), max: decimal(chip.without.max) }); }}>
                <X size={14} aria-hidden="true" />
              </button>
            </li>)}
          </ul>
        </div>
      </div>
      <div className="mt-3 flex justify-between gap-2 border-t border-line pt-3">
        <Button type="button" size="sm" onClick={() => { setDraft(emptyFilter()); setAmounts({ min: "", max: "" }); }}>Clear</Button>
        <div className="flex gap-2">
          <Button type="button" size="sm" onClick={() => router.push(closeHref, { scroll: false })}>Cancel</Button>
          <Button type="submit" size="sm" variant="primary">Apply</Button>
        </div>
      </div>
    </form>
  </Modal>;
}
