"use client";

import { ArrowDown, ArrowRight, ArrowUp, GripVertical, Pencil, TriangleAlert } from "lucide-react";
import { useOptimistic, useState, useTransition } from "react";
import { ButtonLink } from "../../../components/ui/button";
import { Switch } from "../../../components/ui/switch";
import { reorderRules, toggleRule } from "./actions";

export type RuleItem = {
  id: number; enabled: boolean; problem: string | null; when: string[][]; then: string[][]; editHref: string;
};

const chip = "max-w-full rounded-md bg-inset px-2 py-0.5 text-sm wrap-anywhere";
const step = "grid size-7 cursor-pointer place-items-center rounded-md text-muted hover:bg-accent disabled:cursor-default disabled:opacity-30 pointer-coarse:size-11";

export function RuleList({ items, sortable }: { items: RuleItem[]; sortable: boolean }) {
  const [shown, change] = useOptimistic(items);
  const [dragged, setDragged] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, startTransition] = useTransition();

  function run(next: RuleItem[], work: () => Promise<string | null>) {
    startTransition(async () => {
      setError(null);
      change(next);
      try {
        setError(await work());
      } catch {
        setError("Could not save. Try again.");
      }
    });
  }

  function move(from: number, to: number) {
    if (saving || from === to || from < 0 || to < 0 || to >= shown.length) return;
    const next = [...shown];
    next.splice(to, 0, ...next.splice(from, 1));
    run(next, () => reorderRules(next.map((item) => item.id)));
  }

  return <>
    {error && <p className="mb-2 text-sm text-danger" role="alert">{error}</p>}
    <ol className="grid gap-2" aria-label="Rules">
      {shown.map((item, index) => <li key={item.id} aria-label={`Rule ${index + 1}`} draggable={sortable}
        onDragStart={(event) => { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", String(item.id)); setDragged(item.id); }}
        onDragEnd={() => setDragged(null)}
        onDragOver={(event) => { if (sortable && dragged !== null) event.preventDefault(); }}
        onDrop={(event) => { event.preventDefault(); move(shown.findIndex((other) => other.id === dragged), index); }}
        className={`grid grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)_auto] items-center gap-3 rounded-lg border border-line p-3 compact:grid-cols-[auto_minmax(0,1fr)] compact:gap-2 ${dragged === item.id ? "opacity-50" : ""}`}>
        <div className="flex items-center gap-0.5 compact:order-last">
          {sortable && <>
            <GripVertical size={16} aria-hidden="true" className="shrink-0 cursor-grab text-muted pointer-coarse:hidden" />
            <div className="grid compact:flex">
              <button type="button" className={step} aria-label={`Move rule ${index + 1} up`} disabled={saving || index === 0} onClick={() => move(index, index - 1)}>
                <ArrowUp size={14} aria-hidden="true" />
              </button>
              <button type="button" className={step} aria-label={`Move rule ${index + 1} down`} disabled={saving || index === shown.length - 1} onClick={() => move(index, index + 1)}>
                <ArrowDown size={14} aria-hidden="true" />
              </button>
            </div>
          </>}
        </div>
        <ul className={`grid min-w-0 gap-1 compact:col-span-2 ${item.enabled ? "" : "text-muted"}`} aria-label="Conditions">
          {item.when.map((parts, row) => <li key={row} className="flex min-w-0 flex-wrap items-center gap-1">
            <span className="w-7 shrink-0 text-sm text-muted">{row ? "and" : "If"}</span>
            {parts.map((part, place) => <span key={place} className={chip}>{part}</span>)}
          </li>)}
          {item.when.length === 0 && <li className="text-sm text-muted">Unreadable rule</li>}
        </ul>
        <ArrowRight size={16} aria-hidden="true" className="text-muted compact:hidden" />
        <ul className={`grid min-w-0 gap-1 compact:col-span-2 compact:border-t compact:border-line compact:pt-2 ${item.enabled ? "" : "text-muted"}`} aria-label="Actions">
          {item.then.map(([label, ...values], row) => <li key={row} className="flex min-w-0 flex-wrap items-center gap-1">
            <span className="text-sm text-muted">{label}</span>
            {values.map((value, place) => <span key={place} className={chip}>{value}</span>)}
          </li>)}
        </ul>
        <div className="flex items-center justify-end gap-2 compact:order-last">
          <Switch label={`Rule ${index + 1} on`} labelHidden checked={item.enabled} disabled={saving}
            onChange={(event) => {
              const enabled = event.currentTarget.checked;
              run(shown.map((other) => other.id === item.id ? { ...other, enabled } : other), () => toggleRule(item.id, enabled));
            }} />
          <ButtonLink href={item.editHref} size="sm" scroll={false} aria-label={`Edit rule ${index + 1}`}><Pencil size={14} aria-hidden="true" /></ButtonLink>
        </div>
        {item.problem && <p className="col-span-full flex items-center gap-1.5 text-sm text-warning-text">
          <TriangleAlert size={14} aria-hidden="true" className="shrink-0" />Needs attention: {item.problem}
        </p>}
      </li>)}
    </ol>
  </>;
}
