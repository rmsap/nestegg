import Link from "next/link";
import type { ReactNode } from "react";
import { panelSurface } from "./panel";

const tones = { default: "text-ink", positive: "text-positive", negative: "text-danger" };

export function StatTile({ label, value, note, href, tone = "default" }: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  /** The records behind the figure. */
  href?: string;
  tone?: keyof typeof tones;
}) {
  const figure = <strong className={`block text-[1.4rem] font-semibold tabular-nums wrap-anywhere ${tones[tone]}`}>{value}</strong>;
  return <div className={`${panelSurface} border-line bg-surface`}>
    <span className="block text-sm text-muted">{label}</span>
    {href
      ? <Link href={href} className="mt-0.5 block rounded-sm hover:underline pointer-coarse:min-h-11" aria-label={`${label}: ${typeof value === "string" ? value : "view records"}`}>{figure}</Link>
      : <div className="mt-0.5">{figure}</div>}
    {note && <div className="text-sm text-muted">{note}</div>}
  </div>;
}
