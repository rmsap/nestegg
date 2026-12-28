import { signedMoney } from "../../lib/finance";

/** A transaction amount: money in is marked with a plus, money out reads plain. */
export function Amount({ cents, className }: { cents: number; className?: string }) {
  return <span className={`whitespace-nowrap tabular-nums ${cents > 0 ? "text-positive" : ""} ${className ?? ""}`}>
    {signedMoney(cents)}
  </span>;
}
