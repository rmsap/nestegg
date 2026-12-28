import Link from "next/link";
import { onCircle, ringPath } from "../../lib/charts";
import { money } from "../../lib/finance";
import { ChartReadout } from "./chart-readout";
import { DataTable } from "./frame";
import { layout, SegmentLegend, type Segment } from "./segments";

export function Donut({ label, segments, center }: {
  /** The accessible name. */
  label: string;
  segments: Segment[];
  center?: { value: string; label: string };
}) {
  const items = layout(segments);
  const drawn = items.filter((item) => item.share > 0);
  return <figure className="flex min-w-0 flex-wrap items-center justify-center gap-5">
    <div className="relative w-40 shrink-0">
      <ChartReadout label={label} points={drawn.map((item) => ({
        ...onCircle(50, 41, item.from + item.share / 2), title: item.name,
        rows: [{ value: `${money(item.value)} (${item.percent})`, color: item.color }],
      }))}>
        <svg viewBox="0 0 100 100" aria-hidden="true" className="block aspect-square w-full">
          {drawn.length === 0 && <path d={ringPath(50, 48, 34, 0, 1)} className="fill-inset" />}
          {drawn.map((item, index) => {
            const arc = <path key={index} d={ringPath(50, 48, 34, item.from, item.from + item.share)}
              fill={item.color} className="stroke-surface" strokeWidth={drawn.length > 1 ? 1 : 0} />;
            // The legend carries the same links for the keyboard.
            return item.href ? <Link key={index} href={item.href} tabIndex={-1}>{arc}</Link> : arc;
          })}
        </svg>
      </ChartReadout>
      {center && <div className="pointer-events-none absolute inset-0 grid place-content-center px-8 text-center">
        <strong className="text-sm tabular-nums">{center.value}</strong>
        <span className="text-xs text-muted">{center.label}</span>
      </div>}
    </div>
    <div className="min-w-[min(100%,200px)] flex-1"><SegmentLegend items={items} /></div>
    <DataTable caption={label} columns={["Part", "Amount", "Share"]} rows={items.map((item) => [item.name, money(item.value), item.percent])} />
  </figure>;
}
