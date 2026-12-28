import { money } from "../lib/finance";
import { StatTile } from "./ui/stat-tile";

export function MetricGrid({ children }: { children: React.ReactNode }) {
  return <div className="mb-4 grid grid-cols-[repeat(auto-fit,minmax(min(100%,195px),1fr))] gap-3">
    {children}
  </div>;
}

/** A stat tile for an amount in cents. */
export function Metric({ label, value, href }: { label: string; value: number; href?: string }) {
  return <StatTile label={label} value={money(value)} href={href} tone={value < 0 ? "negative" : "default"} />;
}
