import type { ReactNode } from "react";
import { money } from "../../lib/finance";

/** Name, budget, actual, remaining and a menu; on a phone the figures take a second line. */
export const columns = "grid grid-cols-[minmax(0,1fr)_6.75rem_6.75rem_7.5rem_1.75rem] items-center gap-x-2 compact:grid-cols-[repeat(3,minmax(0,1fr))_2.75rem]";

export function Figure({ label, className = "", children }: { label: string; className?: string; children: ReactNode }) {
  return <div className={`text-right text-[.9375rem] tabular-nums compact:text-left compact:text-sm ${className}`}>
    <span className="hidden text-xs text-muted compact:block">{label}</span>
    {children}
  </div>;
}

export function Remaining({ cents, income }: { cents: number; income?: boolean }) {
  if (cents >= 0) return <span className="whitespace-nowrap">{money(cents)}</span>;
  return <span className={`font-medium ${income ? "text-positive" : "text-danger"}`}>
    {income ? `${money(-cents)} extra` : `Over by ${money(-cents)}`}
  </span>;
}
