import { money } from "../../lib/finance";
import { ChartReadout } from "./chart-readout";
import { DataTable } from "./frame";
import { layout, SegmentLegend, type Segment } from "./segments";

/** One horizontal bar split into parts, with a legend. */
export function StackedBar({ label, segments }: { label: string; segments: Segment[] }) {
  const items = layout(segments);
  const drawn = items.filter((item) => item.share > 0);
  return <figure className="min-w-0">
    <ChartReadout label={label} className="mb-2" points={drawn.map((item) => ({
      x: (item.from + item.share / 2) * 100, span: [item.from * 100, (item.from + item.share) * 100],
      title: item.name, rows: [{ value: `${money(item.value)} (${item.percent})`, color: item.color }],
    }))}>
      <div aria-hidden="true" className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-inset">
        {drawn.map((item, index) => <span key={index} className="min-w-0.5" style={{ flex: `${item.share} 1 0`, background: item.color }} />)}
      </div>
    </ChartReadout>
    <SegmentLegend items={items} />
    <DataTable caption={label} columns={["Part", "Amount", "Share"]} rows={items.map((item) => [item.name, money(item.value), item.percent])} />
  </figure>;
}
