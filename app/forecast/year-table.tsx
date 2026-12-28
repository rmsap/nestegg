import type { Figures, YearRow } from "../../lib/forecast";
import { whole } from "../budget/whole";
import { ScrollRegion } from "./scroll-region";

const columns: [keyof Figures, string][] = [
  ["net", "Net worth"], ["income", "Income"], ["spending", "Spending"], ["debtPayments", "Loan payments"], ["shortfall", "Short by"], ["unfunded", "Unfunded"],
  ["cash", "Cash"], ["investments", "Investments"], ["property", "Property"], ["vehicles", "Vehicles"], ["other", "Other"],
  ["debt", "Debts"],
];
const always = new Set<keyof Figures>(["income", "spending", "cash", "investments", "net"]);

export function YearTable({ years, money }: { years: YearRow[]; money: "real" | "nominal" }) {
  const shown = columns.filter(([key]) => always.has(key) || years.some((row) => row[money][key] !== 0));
  const cell = "border-t border-line px-1.5 py-1.5 text-right whitespace-nowrap tabular-nums";
  return <ScrollRegion label="Year by year figures">
    <table className="w-full border-separate border-spacing-0 text-sm">
      <thead>
        <tr>
          <th scope="col" className="sticky top-0 left-0 z-20 bg-surface py-1.5 pe-2 text-left font-medium text-muted">Year</th>
          {shown.map(([key, label]) => <th key={key} scope="col" className="sticky top-0 z-10 bg-surface px-1.5 py-1.5 text-right font-medium whitespace-nowrap text-muted">{label}</th>)}
        </tr>
      </thead>
      <tbody>
        {years.map((row) => <tr key={row.year}>
          <th scope="row" className="sticky left-0 z-10 border-t border-line bg-surface py-1.5 pe-2 text-left font-medium whitespace-nowrap">
            {row.year}{row.months < 12 && <span className="font-normal text-muted"> ({row.months} {row.months === 1 ? "month" : "months"})</span>}
          </th>
          {shown.map(([key]) => <td key={key} className={`${cell} ${key === "net" ? "font-semibold" : ""} ${key === "shortfall" && row[money][key] ? "text-danger" : ""}`}>
            {whole(row[money][key])}
          </td>)}
        </tr>)}
      </tbody>
    </table>
  </ScrollRegion>;
}
