import type { ReactNode } from "react";
import { axisMoney, scale } from "../../lib/charts";

export function Legend({ items }: { items: { name: string; color: string; dashed?: boolean }[] }) {
  return <ul className="mt-2 flex flex-wrap justify-center gap-x-4 gap-y-1 text-sm text-muted">
    {items.map((item) => <li key={item.name} className="flex items-center gap-1.5">
      <span aria-hidden="true" className={`w-3.5 border-t-2 ${item.dashed ? "border-dashed" : ""}`} style={{ borderColor: item.color }} />
      {item.name}
    </li>)}
  </ul>;
}

export function DataTable({ caption, columns, rows }: { caption: string; columns: string[]; rows: string[][] }) {
  // The wrapper does the hiding: a table ignores the fixed size that sr-only sets.
  return <div className="sr-only">
    <table>
      <caption>{caption}</caption>
      <thead><tr>{columns.map((column, index) => <th key={index} scope="col">{column}</th>)}</tr></thead>
      <tbody>
        {rows.map((row, index) => <tr key={index}>
          {row.map((cell, position) => position === 0 ? <th key={position} scope="row">{cell}</th> : <td key={position}>{cell}</td>)}
        </tr>)}
      </tbody>
    </table>
  </div>;
}

/** Money axis and category axis as HTML around a stretched SVG, so text never distorts. */
export function Frame({ ticks, min, max, xLabels, children }: {
  ticks: number[];
  min: number;
  max: number;
  xLabels: { x: number; text: string }[];
  children: ReactNode;
}) {
  return <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 pt-2 text-xs text-muted tabular-nums">
    <div aria-hidden="true" className="relative">
      {/* Sizes the column to the widest label. */}
      {ticks.map((tick) => <span key={tick} className="invisible block h-0 overflow-hidden">{axisMoney(tick)}</span>)}
      {ticks.map((tick) => <span key={"at" + tick} className="absolute right-0 -translate-y-1/2" style={{ top: `${scale(tick, min, max, 100, 0)}%` }}>
        {axisMoney(tick)}
      </span>)}
    </div>
    <div className="min-w-0">{children}</div>
    <div aria-hidden="true" className="relative col-start-2 mt-1.5 h-4">
      {xLabels.map((item, index) => <span key={index} className={`absolute whitespace-nowrap ${index % 2 ? "compact:hidden" : ""}`}
        style={{ left: `${item.x}%`, transform: `translateX(-${item.x < 8 ? 0 : item.x > 92 ? 100 : 50}%)` }}>
        {item.text}
      </span>)}
    </div>
  </div>;
}

export function Gridlines({ ticks, min, max }: { ticks: number[]; min: number; max: number }) {
  return ticks.map((tick) => <line key={tick} x1="0" x2="100" y1={scale(tick, min, max, 100, 0)} y2={scale(tick, min, max, 100, 0)}
    className={tick === 0 ? "stroke-chart-axis" : "stroke-chart-grid"} strokeWidth="1" vectorEffect="non-scaling-stroke" />);
}
