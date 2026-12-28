"use client";

import { useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { nearestTarget } from "../../lib/charts";

/** Positions are percentages of the plot. Values arrive already formatted. */
export type ReadoutPoint = {
  x: number;
  y?: number;
  span?: [number, number];
  dots?: { y: number; color: string }[];
  title: string;
  rows: { name?: string; value: string; color?: string }[];
};

export function ChartReadout({ label, points, crosshair, className, children }: {
  label: string;
  points: ReadoutPoint[];
  crosshair?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const [index, setIndex] = useState<number | null>(null);
  const point = index === null ? undefined : points[index];

  function locate(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const next = nearestTarget(points, (event.clientX - box.left) / box.width * 100, (event.clientY - box.top) / box.height * 100);
    setIndex(next < 0 ? null : next);
  }

  function move(event: KeyboardEvent) {
    const last = points.length - 1;
    if (last < 0) return;
    let next: number | null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") next = Math.min((index ?? -1) + 1, last);
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = Math.max((index ?? points.length) - 1, 0);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;
    else if (event.key === "Escape" && index !== null) next = null;
    else return;
    event.preventDefault();
    setIndex(next);
  }

  return <div role="group" aria-label={label} tabIndex={points.length ? 0 : undefined} className={`relative touch-pan-y rounded-sm ${className ?? ""}`}
    onPointerMove={locate} onPointerDown={locate} onKeyDown={move} onBlur={() => setIndex(null)}
    onPointerLeave={(event) => { if (event.pointerType === "mouse") setIndex(null); }}>
    {children}
    {point && <>
      {crosshair && <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-px bg-chart-axis" style={{ left: `${point.x}%` }} />}
      {point.dots?.map((dot, position) => <span key={position} aria-hidden="true"
        className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface"
        style={{ left: `${point.x}%`, top: `${dot.y}%`, background: dot.color }} />)}
    </>}
    {/* Anchored by the side it is on so that it stays inside the plot. */}
    <div aria-live="polite" className={point
      ? "pointer-events-none absolute top-0 z-10 w-max max-w-[70%] rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm shadow-popover"
      : "sr-only"}
      style={point ? point.x > 50 ? { right: `calc(${100 - point.x}% + 8px)` } : { left: `calc(${point.x}% + 8px)` } : undefined}>
      {point && <>
        <span className="block text-muted">{point.title}</span>
        {point.rows.map((row, position) => <span key={position} className="flex items-center gap-1.5">
          {row.color && <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: row.color }} />}
          {row.name && <span className="text-muted">{row.name}</span>}
          <span className="ms-auto ps-2 font-medium tabular-nums">{row.value}</span>
        </span>)}
      </>}
    </div>
  </div>;
}
