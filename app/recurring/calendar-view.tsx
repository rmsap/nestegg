import Link from "next/link";
import { Panel } from "../../components/ui/panel";
import { daysInMonth } from "../../lib/dates";
import { monthLabel } from "../../lib/reporting";
import { statusWords } from "../../lib/recurring";
import type { Line } from "./month-view";
import { amountWords, shortDate, StatusIcon } from "./parts";

const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const label = (line: Line) => `${line.title}, ${statusWords(line.status, line.income).toLowerCase()}, ${amountWords(line.cents)}`;

function Entry({ line, wrap }: { line: Line; wrap?: boolean }) {
  return <Link href={line.href} scroll={false} aria-label={label(line)} title={label(line)}
    className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-1.5 rounded-sm py-0.5 text-sm text-ink! hover:bg-accent pointer-coarse:min-h-11">
    <StatusIcon status={line.status} size={12} />
    <span className={wrap ? "wrap-anywhere" : "truncate"}>{line.title}</span>
    <span className={`tabular-nums ${wrap ? "" : "col-start-2 row-start-2 truncate text-xs"} ${line.cents !== null && line.cents > 0 ? "text-positive" : "text-muted"}`}>
      {line.cents === null ? "" : amountWords(line.cents)}
    </span>
  </Link>;
}

/** A month grid, or a list of its days on a phone. Entries sit on the day they are due or were paid. */
export function CalendarView({ month, today, lines }: { month: string; today: string; lines: Line[] }) {
  const blanks = new Date(month + "-01T00:00:00Z").getUTCDay();
  const days = Array.from({ length: daysInMonth(month) }, (_, index) => `${month}-${String(index + 1).padStart(2, "0")}`);
  // A payment just outside the month stays on the edge of it.
  const on = (date: string) => lines.filter((line) => (line.due < days[0] ? days[0] : line.due > days.at(-1)! ? days.at(-1)! : line.due) === date);
  const busy = days.filter((date) => on(date).length);
  return <Panel aria-label={`Calendar for ${monthLabel(month)}`} className="overflow-hidden p-0! compact:p-3!">
    <div className="compact:hidden">
      <div className="grid grid-cols-7 border-b border-line text-sm text-muted">
        {weekdays.map((day) => <div key={day} className="px-2 py-1.5">{day}</div>)}
      </div>
      <ol className="grid grid-cols-7">
        {Array.from({ length: blanks }, (_, index) => <li key={index} aria-hidden="true" className="border-b border-line" />)}
        {days.map((date) => <li key={date} className="min-h-[92px] min-w-0 border-b border-line px-2 py-1">
          <span className={`inline-block min-w-6 rounded-md px-1 text-center text-sm tabular-nums ${date === today ? "bg-accent font-semibold" : "text-muted"}`}
            aria-current={date === today ? "date" : undefined}>
            <span className="sr-only">{shortDate(date)} </span><span aria-hidden="true">{Number(date.slice(8))}</span>
          </span>
          <ul>{on(date).map((line) => <li key={line.key}><Entry line={line} /></li>)}</ul>
        </li>)}
      </ol>
    </div>
    <ol className="hidden compact:grid compact:gap-3" aria-label="Agenda">
      {busy.map((date) => <li key={date}>
        <h3 className="border-b border-line pb-1 text-sm!">{shortDate(date)}{date === today ? ", today" : ""}</h3>
        <ul>{on(date).map((line) => <li key={line.key}><Entry line={line} wrap /></li>)}</ul>
      </li>)}
    </ol>
  </Panel>;
}
