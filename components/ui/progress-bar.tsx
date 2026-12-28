import { money, progress } from "../../lib/finance";

export function ProgressBar({ label, value, limit, pace, overIsGood }: {
  label: string;
  /** Cents used. */
  value: number;
  /** Cents allowed. */
  limit: number;
  /** How far through the period it is, from 0 to 1, drawn as a tick. */
  pace?: number;
  /** Passing the limit is welcome, as with income. */
  overIsGood?: boolean;
}) {
  const { fraction, over } = progress(value, limit);
  return <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(fraction * 100)}
    aria-valuetext={`${money(value)} of ${money(limit)}${over ? overIsGood ? ", above plan" : ", over limit" : ""}`} className="relative py-0.5">
    <div className="h-1.5 overflow-hidden rounded-full bg-inset">
      <div className={`h-full rounded-full ${over && !overIsGood ? "bg-negative-fill" : "bg-positive-fill"}`} style={{ width: `${fraction * 100}%` }} />
    </div>
    {pace !== undefined && <span aria-hidden="true" className="absolute top-0 h-2.5 w-0.5 -translate-x-1/2 bg-muted"
      style={{ left: `${Math.min(Math.max(pace, 0), 1) * 100}%` }} />}
  </div>;
}
