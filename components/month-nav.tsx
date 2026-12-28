import { ChevronLeft, ChevronRight } from "lucide-react";
import { addMonths } from "../lib/dates";
import { currentMonth, monthHref, monthLabel, parseMonth } from "../lib/reporting";
import { ButtonLink } from "./ui/button";

const step = "justify-center pointer-coarse:min-w-11";

export function MonthNav({ month, path, filters = {} }: {
  month: string;
  path: string;
  /** Other search params to keep while changing month. */
  filters?: Record<string, string> | URLSearchParams;
}) {
  const link = (offset: number, label: string, icon: React.ReactNode) => {
    const target = parseMonth(addMonths(month, offset));
    return target && <ButtonLink href={monthHref(path, filters, target)} size="sm" className={step} aria-label={label} title={label}>
      {icon}
    </ButtonLink>;
  };
  return <nav aria-label="Month" className="flex flex-wrap items-center gap-2">
    {link(-1, "Previous month", <ChevronLeft size={16} aria-hidden="true" />)}
    <span className="min-w-[9.5em] text-center text-sm font-medium tabular-nums">{monthLabel(month)}</span>
    {link(1, "Next month", <ChevronRight size={16} aria-hidden="true" />)}
    {month !== currentMonth() && <ButtonLink href={monthHref(path, filters)} size="sm">Today</ButtonLink>}
  </nav>;
}
