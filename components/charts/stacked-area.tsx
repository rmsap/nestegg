import { chartColor, labelIndexes, linePath, niceScale, scale, spread } from "../../lib/charts";
import { money } from "../../lib/finance";
import { ChartReadout, type ReadoutPoint } from "./chart-readout";
import { DataTable, Frame, Gridlines, Legend } from "./frame";

export type Band = { name: string; color?: string; /** Cents at each label; negative bands stack below zero. */ values: number[] };
export type Line = { name: string; values: (number | null)[]; dashed?: boolean };

/** Parts stacked above and below zero, with their total drawn over them and an optional line to compare. */
export function StackedArea({ label, labels, bands, total, compare }: {
  /** The accessible name. */
  label: string;
  labels: string[];
  bands: Band[];
  total: Line;
  compare?: Line;
}) {
  const shown = bands.map((band, index) => ({ ...band, color: band.color ?? chartColor(index) })).filter((band) => band.values.some((value) => value !== 0));
  const up = labels.map(() => 0), down = labels.map(() => 0);
  const stacks = shown.map((band) => {
    const edges = band.values.map((value, index) => {
      const sum = value < 0 ? down : up;
      const from = sum[index];
      sum[index] += value;
      return { from, to: sum[index] };
    });
    return { ...band, edges };
  });
  const known = [...up, ...down, ...total.values, ...compare?.values ?? []].filter((value) => value !== null);
  const { min, max, ticks } = niceScale(known, { zero: true });
  const xs = spread(labels.length);
  const y = (value: number) => scale(value, min, max, 100, 0);
  const lines = [{ ...total, color: "var(--color-ink)" }, ...compare ? [{ ...compare, color: "var(--color-chart-axis)" }] : []];
  const path = (values: (number | null)[]) =>
    linePath(values.flatMap((value, index) => value === null ? [] : [{ x: xs[index], y: y(value) }]));
  const points: ReadoutPoint[] = labels.map((title, index) => ({
    x: xs[index], title,
    dots: lines.flatMap((line) => line.values[index] === null ? [] : [{ y: y(line.values[index]!), color: line.color }]),
    rows: [
      ...lines.flatMap((line) => line.values[index] === null ? [] : [{ name: line.name, value: money(line.values[index]!), color: line.color }]),
      ...shown.filter((band) => band.values[index] !== 0).map((band) => ({ name: band.name, value: money(band.values[index]), color: band.color })),
    ],
  }));

  return <figure className="min-w-0">
    <Frame ticks={ticks} min={min} max={max} xLabels={labelIndexes(labels.length).map((index) => ({ x: xs[index], text: labels[index] }))}>
      <ChartReadout label={label} points={points} crosshair>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" className="block h-72 w-full overflow-visible compact:h-52">
          <Gridlines ticks={ticks} min={min} max={max} />
          {stacks.map((band) => <path key={band.name} style={{ fill: band.color, fillOpacity: 0.55 }}
            d={linePath([...band.edges.map((edge, index) => ({ x: xs[index], y: y(edge.to) })),
              ...band.edges.map((edge, index) => ({ x: xs[index], y: y(edge.from) })).reverse()]) + "Z"} />)}
          {[...lines].reverse().map((line) => <path key={line.name} d={path(line.values)} fill="none" strokeWidth={2} vectorEffect="non-scaling-stroke"
            strokeLinejoin="round" strokeLinecap="round" strokeDasharray={line.dashed ? "5 4" : undefined} style={{ stroke: line.color }} />)}
        </svg>
      </ChartReadout>
    </Frame>
    <Legend items={[...lines.map((line) => ({ name: line.name, color: line.color, dashed: line.dashed })), ...shown]} />
    <DataTable caption={label} columns={["Year", ...lines.map((line) => line.name), ...shown.map((band) => band.name)]}
      rows={labels.map((title, index) => [title,
        ...lines.map((line) => line.values[index] === null ? "No data" : money(line.values[index]!)),
        ...shown.map((band) => money(band.values[index]))])} />
  </figure>;
}
