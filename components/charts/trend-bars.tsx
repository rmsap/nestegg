import Link from "next/link";
import { average, labelIndexes, linePath, niceScale, scale } from "../../lib/charts";
import { money } from "../../lib/finance";
import { ChartReadout, type ReadoutPoint } from "./chart-readout";
import { DataTable, Frame, Gridlines, Legend } from "./frame";

export type TrendBar = {
  label: string;
  /** Cents at or above zero, drawn upward. */
  positive: number;
  /** Cents at or below zero, drawn downward. */
  negative: number;
};

export type BarLink = { href: string; label: string; current?: boolean };

export function TrendBars({ label, bars, names, showNet, showAverage, links, color }: {
  /** The accessible name. */
  label: string;
  bars: TrendBar[];
  /** Without a negative name there is a single series. */
  names: { positive: string; negative?: string };
  /** A line through positive plus negative. */
  showNet?: boolean;
  /** A dashed line at the average net. */
  showAverage?: boolean;
  /** One per bar: where selecting its column goes, and which one is selected. */
  links?: (BarLink | null)[];
  /** The colour of the upward bars. */
  color?: string;
}) {
  const up = color ?? "var(--color-positive-fill)";
  const single = names.negative === undefined;
  const nets = bars.map((bar) => bar.positive + bar.negative);
  const mean = average(nets);
  const { min, max, ticks } = niceScale(bars.flatMap((bar) => [bar.positive, bar.negative]), { zero: true });
  const slot = 100 / Math.max(bars.length, 1);
  const centers = bars.map((_, index) => slot * (index + 0.5));
  const y = (value: number) => scale(value, min, max, 100, 0);
  const points: ReadoutPoint[] = bars.map((bar, index) => ({
    x: centers[index], span: [slot * index, slot * (index + 1)], title: bar.label,
    dots: showNet ? [{ y: y(nets[index]), color: "var(--color-ink)" }] : undefined,
    rows: [
      { name: names.positive, value: money(bar.positive), color: up },
      ...(single ? [] : [{ name: names.negative, value: money(bar.negative), color: "var(--color-negative-fill)" }]),
      ...(showNet ? [{ name: "Net", value: money(nets[index]), color: "var(--color-ink)" }] : []),
    ],
  }));
  const legend = [
    // One series is already named by its heading.
    ...(single ? [] : [{ name: names.positive, color: up }, { name: names.negative!, color: "var(--color-negative-fill)" }]),
    ...(showNet ? [{ name: "Net", color: "var(--color-ink)" }] : []),
    ...(showAverage ? [{ name: `Average ${money(mean)}`, color: "var(--color-chart-axis)", dashed: true }] : []),
  ];

  return <figure className="min-w-0">
    <Frame ticks={ticks} min={min} max={max} xLabels={labelIndexes(bars.length).map((index) => ({ x: centers[index], text: bars[index].label }))}>
      <ChartReadout label={label} points={points}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" className="block h-56 w-full overflow-visible compact:h-48">
          {links?.map((link, index) => link?.current && <rect key={index} x={slot * index} width={slot} y="0" height="100" className="fill-accent" />)}
          <Gridlines ticks={ticks} min={min} max={max} />
          {bars.map((bar, index) => <g key={index}>
            <rect x={centers[index] - slot * 0.3} width={slot * 0.6} y={y(Math.max(bar.positive, 0))} height={y(0) - y(Math.max(bar.positive, 0))} fill={up} />
            <rect x={centers[index] - slot * 0.3} width={slot * 0.6} y={y(0)} height={y(Math.min(bar.negative, 0)) - y(0)} className="fill-negative-fill" />
          </g>)}
          {showAverage && bars.length > 0 && <line x1="0" x2="100" y1={y(mean)} y2={y(mean)} className="stroke-chart-axis" strokeWidth="1.5" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />}
          {showNet && <path d={linePath(nets.map((net, index) => ({ x: centers[index], y: y(net) })))} fill="none" className="stroke-ink" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
        </svg>
        {links && <div className="absolute inset-0 flex">
          {links.map((link, index) => link
            ? <Link key={index} href={link.href} scroll={false} aria-label={link.label} aria-current={link.current ? "true" : undefined}
              className="min-w-0 flex-1 rounded-sm -outline-offset-2! hover:bg-ink/5" />
            : <span key={index} className="min-w-0 flex-1" />)}
        </div>}
      </ChartReadout>
    </Frame>
    <Legend items={legend} />
    <DataTable caption={label} columns={single ? ["Period", names.positive] : ["Period", names.positive, names.negative!, "Net"]}
      rows={bars.map((bar, index) => single ? [bar.label, money(bar.positive)] : [bar.label, money(bar.positive), money(bar.negative), money(nets[index])])} />
  </figure>;
}
