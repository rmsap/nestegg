import { Button, ButtonLink } from "../../components/ui/button";
import { Panel } from "../../components/ui/panel";
import { startPlan } from "./actions";

export function StartOffer({ month, copy, average, repeating }: { month: string; copy: boolean; average: boolean; repeating: boolean }) {
  const choice = (start: string, label: string) => <form action={startPlan}>
    <input type="hidden" name="month" value={month} />
    <input type="hidden" name="start" value={start} />
    <Button type="submit" size="sm">{label}</Button>
  </form>;
  return <Panel aria-label="Start this month" className="mb-4 flex flex-wrap items-center justify-between gap-2 py-2.5!">
    <p className="text-sm font-medium">No budget for this month</p>
    <div className="flex flex-wrap gap-2">
      {copy && choice("copy", "Copy last month")}
      {average && choice("average", "Use 6-month average")}
      {repeating && choice("repeating", "Use repeating amounts")}
      <ButtonLink href={`/budget?month=${month}&blank=1`} size="sm" scroll={false}>Start blank</ButtonLink>
    </div>
  </Panel>;
}
