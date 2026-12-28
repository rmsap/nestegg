import Link from "next/link";
import { ProgressBar } from "../../components/ui/progress-bar";
import { Panel } from "../../components/ui/panel";
import type { BudgetSection, MonthView } from "../../lib/budget";
import { money } from "../../lib/finance";
import type { Planned } from "../../server/goals/planned";

function Bar({ label, section, income, pace }: { label: string; section: BudgetSection; income?: boolean; pace?: number }) {
  const left = section.remaining;
  return <div className="border-t border-line pt-3">
    <div className="flex items-baseline justify-between gap-2 text-sm">
      <span className="font-medium">{label}</span>
      <span className="text-muted tabular-nums">{money(section.planned)} planned</span>
    </div>
    <ProgressBar label={`${label} total`} value={section.actual} limit={section.planned + section.carry} pace={pace} overIsGood={income} />
    <div className="flex items-baseline justify-between gap-2 text-xs tabular-nums">
      <span>{money(section.actual)} {income ? "received" : "spent"}</span>
      <span className={left < 0 ? income ? "text-positive" : "text-danger" : "text-muted"}>
        {left < 0 ? `${money(-left)} ${income ? "extra" : "over"}` : `${money(left)} ${income ? "to come" : "left"}`}
      </span>
    </div>
  </div>;
}

export function Summary({ view, pace, contributions }: { view: MonthView; pace?: number; contributions: Planned[] }) {
  const over = view.leftToBudget < 0;
  return <Panel aria-label="Summary" className="grid content-start gap-3">
    <div className="text-center">
      <strong className={`block text-[1.75rem] font-semibold tabular-nums wrap-anywhere ${over ? "text-danger" : "text-positive"}`}>
        {money(Math.abs(view.leftToBudget))}
      </strong>
      <span className="text-sm text-muted">{over ? "Over budgeted" : "Left to budget"}</span>
    </div>
    <Bar label="Income" section={view.income} income pace={pace} />
    {view.flex ? <>
      <Bar label="Fixed" section={view.flex.fixed} pace={pace} />
      <Bar label="Flexible" section={view.flex.flexible} pace={pace} />
      <Bar label="Non-monthly" section={view.flex.nonMonthly} pace={pace} />
    </> : <Bar label="Expenses" section={view.expense} pace={pace} />}
    <section aria-label="Contributions" className="border-t border-line pt-3 text-sm">
      <div className="flex justify-between gap-2">
        <span className="font-medium">Contributions</span>
        <span className="tabular-nums">{money(view.goals)}</span>
      </div>
      {contributions.length > 0 && <ul className="mt-1">
        {contributions.map((item) => <li key={item.href} className="flex justify-between gap-2">
          <Link href={item.href} className="min-w-0 truncate text-muted hover:underline pointer-coarse:min-h-11">{item.name}</Link>
          <span className="shrink-0 text-muted tabular-nums">{item.inCategory ? "In a category" : money(item.cents)}</span>
        </li>)}
      </ul>}
    </section>
  </Panel>;
}
