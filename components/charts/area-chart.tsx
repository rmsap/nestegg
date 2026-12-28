import { useId } from "react";
import { areaPath, chartColor, labelIndexes, linePath, niceScale, scale, spread } from "../../lib/charts";
import { money } from "../../lib/finance";
import { ChartReadout, type ReadoutPoint } from "./chart-readout";
import { DataTable, Frame, Gridlines, Legend } from "./frame";

export type AreaSeries = {
  name: string;
  /** Cents at each label; null where there is no value. */
  values: (number | null)[];
  color?: string;
  /** Index of the first estimated value. It and what follows are dashed. */
  estimatedFrom?: number;
  /** Index of the first recorded value. What comes before is dashed. */
  estimatedUntil?: number;
};

const estimated = ({ estimatedFrom, estimatedUntil }: AreaSeries, index: number) =>
  (estimatedFrom !== undefined && index >= estimatedFrom) || (estimatedUntil !== undefined && index < estimatedUntil);

/** One or two lines over time. The first series carries the fill. */
export function AreaChart({ label, labels, series, zero }: {
  /** The accessible name. */
  label: string;
  labels: string[];
  series: [AreaSeries] | [AreaSeries, AreaSeries];
  /** Keep zero on the money axis. */
  zero?: boolean;
}) {
  const fadeId = useId();
  const { min, max, ticks } = niceScale(series.flatMap((item) => item.values.filter((value) => value !== null)), { zero });
  const xs = spread(labels.length);
  const y = (value: number) => scale(value, min, max, 100, 0);
  const colors = series.map((item, index) => item.color ?? (index ? "var(--color-chart-axis)" : chartColor(0)));
  const lines = series.map((item) => item.values.flatMap((value, index) => value === null || index >= xs.length ? [] : [{ x: xs[index], y: y(value), index }]));
  const baseline = y(Math.min(Math.max(0, min), max));
  const points: ReadoutPoint[] = labels.map((title, index) => {
    const known = series.flatMap((item, position) => {
      const value = item.values[index];
      return value === null || value === undefined ? [] : [{ item, value, position }];
    });
    return {
      x: xs[index], title,
      dots: known.map(({ value, position }) => ({ y: y(value), color: colors[position] })),
      rows: known.length ? known.map(({ item, value, position }) => ({
        name: estimated(item, index) ? `${item.name} (estimate)` : item.name,
        value: money(value), color: colors[position],
      })) : [{ value: "No data" }],
    };
  });

  return <figure className="min-w-0">
    <Frame ticks={ticks} min={min} max={max} xLabels={labelIndexes(labels.length).map((index) => ({ x: xs[index], text: labels[index] }))}>
      <ChartReadout label={label} points={points} crosshair>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" className="block h-52 w-full overflow-visible compact:h-44">
          <defs>
            <linearGradient id={fadeId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" style={{ stopColor: colors[0], stopOpacity: 0.22 }} />
              <stop offset="1" style={{ stopColor: colors[0], stopOpacity: 0 }} />
            </linearGradient>
          </defs>
          <Gridlines ticks={ticks} min={min} max={max} />
          <path d={areaPath(lines[0], baseline)} fill={`url(#${fadeId})`} />
          {/* Drawn last to first so that the first series is on top. */}
          {series.map((item, position) => position).reverse().map((position) => {
            const from = series[position].estimatedFrom ?? labels.length;
            const until = series[position].estimatedUntil ?? 0;
            const solid = lines[position].filter((point) => point.index < from && point.index >= until);
            const dashed = lines[position].filter((point) => point.index >= from - 1);
            const early = lines[position].filter((point) => point.index <= until);
            const stroke = { stroke: colors[position], strokeWidth: 2, fill: "none", strokeLinejoin: "round", strokeLinecap: "round", vectorEffect: "non-scaling-stroke" } as const;
            return <g key={position}>
              <path d={linePath(solid)} {...stroke} />
              {from < labels.length && <path d={linePath(dashed)} {...stroke} strokeDasharray="5 4" />}
              {until > 0 && <path d={linePath(early)} {...stroke} strokeDasharray="5 4" />}
            </g>;
          })}
        </svg>
      </ChartReadout>
    </Frame>
    {series.length > 1 && <Legend items={series.map((item, index) => ({ name: item.name, color: colors[index] }))} />}
    <DataTable caption={label} columns={["Point", ...series.map((item) => item.name)]}
      rows={labels.map((title, index) => [title, ...series.map((item) => {
        const value = item.values[index];
        if (value === null || value === undefined) return "No data";
        return estimated(item, index) ? `${money(value)} (estimate)` : money(value);
      })])} />
  </figure>;
}
