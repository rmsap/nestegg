import Link from "next/link";
import type { ReactNode } from "react";
import { money } from "../../lib/finance";

export type ShareRow = {
  key: string; name: string; value: number;
  /** Of the positive total; null for a credit. */
  percent: number | null;
  href?: string; leading?: ReactNode;
};

/** Amounts side by side, each with a bar for its share. A credit is named and draws no bar. */
export function ShareBars({ label, rows }: { label: string; rows: ShareRow[] }) {
  const largest = Math.max(0, ...rows.map((row) => row.value));
  return <ul aria-label={label} className="grid">
    {rows.map((row) => {
      const body = <>
        {row.leading}
        <span className="grid min-w-0 flex-1 gap-1">
          <span className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate">{row.name}</span>
            <span className="shrink-0 tabular-nums">
              {row.value < 0 ? <><span className="me-2 text-sm text-muted">Credit</span><span className="text-positive">+{money(-row.value)}</span></> : money(row.value)}
              {row.percent !== null && <span className="ms-2 inline-block w-[3.6em] text-right text-sm text-muted">{row.percent.toFixed(1)}%</span>}
              {row.percent === null && row.value >= 0 && <span className="ms-2 inline-block w-[3.6em]" />}
            </span>
          </span>
          <span aria-hidden="true" className="h-1.5 rounded-full bg-inset">
            {row.value > 0 && <span className="block h-full min-w-1 rounded-full bg-progress" style={{ width: `${row.value / largest * 100}%` }} />}
          </span>
        </span>
      </>;
      const style = "flex items-center gap-3 rounded-md px-1.5 py-1.5 text-ink! pointer-coarse:min-h-11";
      return <li key={row.key}>
        {row.href ? <Link href={row.href} className={`${style} hover:bg-accent`}>{body}</Link> : <div className={style}>{body}</div>}
      </li>;
    })}
  </ul>;
}
