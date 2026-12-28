import type { ReactNode } from "react";
import { AreaChart } from "../../components/charts/area-chart";
import { Delta } from "../../components/ui/delta";
import { Panel } from "../../components/ui/panel";
import { Tabs } from "../../components/ui/tabs";
import { ranges, type ChartData, type Range } from "../../lib/accounts";
import { money } from "../../lib/finance";

/** The headline figure, how it moved over the range, and its chart. */
export function BalancePanel({ label, value, change, from, goodWhen, range, hrefFor, chart, select, children }: {
  label: string;
  value: number | null;
  change: number;
  from: number;
  goodWhen: "up" | "down";
  range: Range;
  hrefFor: (range: Range) => string;
  chart: ChartData;
  select?: ReactNode;
  children?: ReactNode;
}) {
  return <Panel className="mb-4" aria-label={label}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="text-sm! font-medium! text-muted">{label}</h2>
        <p className="text-[1.75rem] leading-tight font-semibold tabular-nums">{value === null ? "No balance yet" : money(value)}</p>
        {value !== null && chart.values.length > 1 &&
          <Delta change={change} from={from} goodWhen={goodWhen} comparison={ranges[range].toLowerCase()} />}
      </div>
      {select}
    </div>
    <Tabs label="Range" items={(Object.keys(ranges) as Range[]).map((key) => ({ href: hrefFor(key), label: key, current: key === range }))} />
    {chart.values.length > 0 && <AreaChart label={`${label} over ${ranges[range].toLowerCase()}`} labels={chart.labels}
      series={[{ name: label, values: chart.values, estimatedUntil: chart.estimatedUntil }]} />}
    {chart.estimatedUntil > 0 && <p className="mt-2 flex items-center gap-1.5 text-sm text-muted">
      <span aria-hidden="true" className="w-4 border-t-2 border-dashed border-muted" />Estimated
    </p>}
    {children}
  </Panel>;
}
