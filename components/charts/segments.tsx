import Link from "next/link";
import { chartColor, foldSegments, shares } from "../../lib/charts";
import { money } from "../../lib/finance";

export type Segment = {
  name: string;
  /** Cents. Zero and negative values are listed but not drawn. */
  value: number;
  color?: string;
  /** The records behind the figure. */
  href?: string;
};

/** Segments with their color, share and position, shared by the bar and the donut. */
export function layout(segments: Segment[]) {
  const list: Segment[] = segments.every((segment) => !segment.color) ? foldSegments(segments) : segments;
  const parts = shares(list.map((segment) => segment.value));
  let start = 0;
  return list.map((segment, index) => {
    const share = parts[index];
    const from = start;
    start += share;
    return { ...segment, color: segment.color ?? chartColor(index), share, from, percent: `${Math.round(share * 1000) / 10}%` };
  });
}

export function SegmentLegend({ items }: { items: ReturnType<typeof layout> }) {
  return <ul className="grid min-w-0 text-sm">
    {items.map((item, index) => <li key={index} className="flex items-center gap-2 py-0.5">
      <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ background: item.color }} />
      {item.href
        ? <Link href={item.href} className="min-w-0 text-ink wrap-anywhere hover:underline pointer-coarse:min-h-11 pointer-coarse:content-center">{item.name}</Link>
        : <span className="min-w-0 wrap-anywhere">{item.name}</span>}
      <span className="ms-auto ps-3 text-right tabular-nums">{money(item.value)}</span>
    </li>)}
  </ul>;
}
