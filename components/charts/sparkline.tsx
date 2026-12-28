import { linePath, scale, spread } from "../../lib/charts";
import { money } from "../../lib/finance";
import { DataTable } from "./frame";

/** A small unlabelled trend. */
export function Sparkline({ label, values, color = "var(--color-chart-axis)", className = "inline-block h-6 w-20 shrink-0" }: {
  /** The accessible name. */
  label: string;
  /** Cents, oldest first. */
  values: number[];
  color?: string;
  /** Size and display of the drawing. */
  className?: string;
}) {
  const min = values.reduce((least, value) => Math.min(least, value), values[0] ?? 0);
  const max = values.reduce((most, value) => Math.max(most, value), values[0] ?? 0);
  const xs = spread(values.length);
  return <div className={`relative align-middle ${className}`}>
    <div role="img" aria-label={label} className="size-full">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" className="block size-full overflow-visible">
        <path d={linePath(values.map((value, index) => ({ x: xs[index], y: scale(value, min, max, 92, 8) })))} fill="none" style={{ stroke: color }}
          strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
    <DataTable caption={label} columns={["Point", "Amount"]} rows={values.map((value, index) => [String(index + 1), money(value)])} />
  </div>;
}
