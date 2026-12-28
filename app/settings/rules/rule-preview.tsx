import { ArrowRight } from "lucide-react";
import type { Preview, PreviewState } from "../../../server/rules/apply";

const fields: [keyof PreviewState, string][] = [
  ["merchant", "Merchant"], ["category", "Category"], ["tags", "Tags"], ["memo", "Memo"], ["hidden", "Hidden"], ["reviewed", "Reviewed"],
];

const shown = (value: PreviewState[keyof PreviewState]) => typeof value === "boolean" ? value ? "Yes" : "No" : value || "None";

export function RulePreview({ preview }: { preview: Preview }) {
  return <ul className="max-h-64 overflow-y-auto" aria-label="Preview">
    {preview.rows.map((row) => {
      const differences = fields.filter(([field]) => row.before[field] !== row.after[field]);
      return <li key={row.id} className="grid gap-1 border-t border-line py-1.5 text-sm">
        <div className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 wrap-anywhere"><span className="text-muted">{row.date}</span> <span className="font-medium">{row.before.merchant}</span> <span className="text-muted">{row.before.category}</span></span>
          <span className="shrink-0 text-right tabular-nums">{row.amount}</span>
        </div>
        {differences.map(([field, label]) => <div key={field} className="flex flex-wrap items-center gap-1.5">
          <span className="text-muted">{label}</span>
          <span className="text-muted line-through wrap-anywhere">{shown(row.before[field])}</span>
          <ArrowRight size={12} aria-label="becomes" className="shrink-0 text-muted" />
          <span className="font-medium wrap-anywhere">{shown(row.after[field])}</span>
        </div>)}
        {row.after.split && <div className="wrap-anywhere"><span className="text-muted">Split into</span> {row.after.split}</div>}
        {differences.length === 0 && !row.after.split && <span className="text-muted">No change</span>}
      </li>;
    })}
  </ul>;
}
