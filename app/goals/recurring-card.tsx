import Link from "next/link";
import { CategoryIcon } from "../../components/ui/category-icon";
import { Panel } from "../../components/ui/panel";
import { ProgressBar } from "../../components/ui/progress-bar";
import { money } from "../../lib/finance";
import { periodLabel } from "../../lib/periods";
import { currentStatuses, schedules, type CurrentStatus } from "../../lib/recurring-goals";
import type { GoalProgress } from "../../server/goals/recurring";
import { HistoryStrip } from "./history-strip";

const tones: Record<CurrentStatus, string> = {
  done: "text-positive", "on-track": "text-ink", behind: "text-warning-text", "not-started": "text-muted", paused: "text-muted",
};

export const statusWord = (item: GoalProgress) =>
  item.current ? currentStatuses[item.current.status] : item.ended ? "Ended" : `Starts ${periodLabel(item.plan.start, item.plan.schedule)}`;

export function CurrentPeriod({ item }: { item: GoalProgress }) {
  const { current, goal } = item;
  if (!current) return <p className="text-muted">{statusWord(item)}</p>;
  const name = periodLabel(current.period, goal.schedule);
  return <div className="grid gap-1">
    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
      <span className="tabular-nums"><strong className="text-[1.25rem]">{money(current.counted)}</strong> of {money(current.target)} · {name}</span>
      <span className={`text-sm font-semibold ${tones[current.status]}`}>{currentStatuses[current.status]}</span>
    </div>
    <ProgressBar label={`${goal.name}, ${name}`} value={current.counted} limit={current.target}
      pace={current.status === "paused" ? undefined : current.pace} overIsGood />
    <div className="flex flex-wrap justify-between gap-x-3 text-sm text-muted tabular-nums">
      <span>{current.over > 0 ? `Over by ${money(current.over)}` : `${money(current.left)} left`} · {current.daysLeft} {current.daysLeft === 1 ? "day" : "days"} left</span>
      {current.left > 0 && current.status !== "paused" && <span>{money(current.each)} a {current.per} to finish</span>}
    </div>
  </div>;
}

export function RecurringCard({ item }: { item: GoalProgress }) {
  const { goal } = item;
  return <Panel aria-label={goal.name} className="grid content-start gap-3">
    <div className="flex items-center gap-2">
      <CategoryIcon icon={goal.icon} />
      <div className="min-w-0">
        <h2 className="wrap-anywhere"><Link href={`/goals/recurring/${goal.id}`} className="hover:underline">{goal.name}</Link></h2>
        <p className="text-sm text-muted wrap-anywhere">{schedules[goal.schedule]} · {item.from}</p>
      </div>
    </div>
    <CurrentPeriod item={item} />
    {item.periods.length > 0 && <HistoryStrip periods={item.periods} schedule={goal.schedule} />}
    <p className="text-sm text-muted tabular-nums">Streak {item.streak} · {money(item.total)} contributed</p>
  </Panel>;
}
