import { ArrowDownRight, ArrowRight, ArrowUpRight } from "lucide-react";
import { money, percentChange } from "../../lib/finance";

export function Delta({ change, from, comparison, goodWhen }: {
  /** Cents now less cents before. */
  change: number;
  /** Cents before, the base of the percent. */
  from: number;
  comparison: string;
  goodWhen: "up" | "down";
}) {
  const [Icon, direction] = change > 0 ? [ArrowUpRight, "Up"] : change < 0 ? [ArrowDownRight, "Down"] : [ArrowRight, "No change"];
  const tone = change === 0 ? "text-muted" : (change > 0) === (goodWhen === "up") ? "text-positive" : "text-danger";
  const percent = percentChange(change, from);
  return <span className="inline-flex flex-wrap items-center gap-x-1.5 text-sm">
    <span className={`inline-flex items-center gap-1 font-medium tabular-nums ${tone}`}>
      <Icon size={14} aria-hidden="true" />
      <span className="sr-only">{direction} </span>
      {money(Math.abs(change))}{percent !== null && ` (${Math.abs(percent)}%)`}
    </span>
    <span className="text-muted">{comparison}</span>
  </span>;
}
