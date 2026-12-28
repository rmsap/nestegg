import { Check, Minus, Pause, X } from "lucide-react";
import { money } from "../../lib/finance";
import { periodLabel } from "../../lib/periods";
import type { PeriodResult, Schedule } from "../../lib/recurring-goals";

export const periodStates = { met: "Met", partly: "Partly met", missed: "Missed", paused: "Paused", open: "Open" } as const;
const marks = { met: Check, partly: Minus, missed: X, paused: Pause, open: null };

/** Past periods side by side, oldest first. Each has a mark and a fill, so colour is never the only signal. */
export function HistoryStrip({ periods, schedule, last = 12 }: { periods: PeriodResult[]; schedule: Schedule; last?: number }) {
  return <ol aria-label="History" className="flex gap-1">
    {periods.slice(-last).map((item) => {
      const Icon = marks[item.state];
      const label = `${periodLabel(item.period, schedule)}: ${periodStates[item.state]}, ${money(item.counted)} of ${money(item.target)}`;
      return <li key={item.period} title={label} className="min-w-0 max-w-16 flex-1 text-center text-xs text-muted">
        <span className="sr-only">{label}</span>
        <span aria-hidden="true" className={`relative grid h-8 place-items-center overflow-hidden rounded-md border ${
          item.state === "met" ? "border-positive-fill" : item.state === "open" ? "border-dashed border-control" : "border-line"}`}>
          <span className={`absolute inset-x-0 bottom-0 ${item.state === "paused" ? "" : "bg-positive-fill/30"}`}
            style={{ height: `${Math.min(100, Math.max(0, item.counted / item.target * 100))}%` }} />
          {Icon && <Icon size={13} className={`relative ${item.state === "met" ? "text-ink" : item.state === "missed" ? "text-danger" : "text-muted"}`} />}
        </span>
        <span aria-hidden="true" className="block truncate">{short(item.period, schedule)}</span>
      </li>;
    })}
  </ol>;
}

const short = (period: string, schedule: Schedule) => schedule === "year" ? period
  : schedule === "quarter" ? `Q${period.slice(6)}` : periodLabel(period, "month", true).split(" ")[0];
