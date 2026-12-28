import { CalendarDays, Check, CircleAlert, SkipForward, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../components/ui/button";
import { dateWords } from "../../lib/dates";
import { money, signedMoney } from "../../lib/finance";
import { statusWords, type Status } from "../../lib/recurring";

const looks = {
  paid: [Check, "text-positive"], different: [TriangleAlert, "text-caution"], skipped: [SkipForward, "text-muted"],
  upcoming: [CalendarDays, "text-muted"], today: [CalendarDays, "text-ink"], due: [CalendarDays, "text-caution"],
  overdue: [CircleAlert, "text-danger"], passed: [CalendarDays, "text-muted"],
} as const;

export const shortDate = (date: string) => dateWords(date).replace(/, \d{4}$/, "");

export function StatusIcon({ status, size = 14 }: { status: Status; size?: number }) {
  const [Icon, tone] = looks[status];
  return <Icon size={size} className={`shrink-0 ${tone}`} aria-hidden="true" />;
}

export function StatusText({ status, income, date }: { status: Status; income: boolean; date: string }) {
  return <span className={`inline-flex items-center gap-1.5 text-sm ${looks[status][1]}`}>
    <StatusIcon status={status} />
    <span>{statusWords(status, income)} {shortDate(date)}</span>
  </span>;
}

/** Money in carries a plus; an unknown amount says so. */
export const amountWords = (cents: number | null) => cents === null ? "No amount" : cents > 0 ? signedMoney(cents) : money(-cents);

export function Figure({ cents, approximate }: { cents: number | null; approximate?: boolean }) {
  return <span className={`whitespace-nowrap tabular-nums ${cents === null ? "text-sm text-muted" : cents > 0 ? "text-positive" : ""}`}>
    {approximate && cents !== null && <><span aria-hidden="true">~</span><span className="sr-only">About </span></>}
    {amountWords(cents)}
  </span>;
}

/** One button that posts hidden fields. */
export function PostButton({ action, fields, children, variant, label }: {
  action: (form: FormData) => Promise<void>;
  fields: Record<string, string | number>;
  children: ReactNode;
  variant?: "default" | "primary";
  label?: string;
}) {
  return <form action={action}>
    {Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
    <Button type="submit" size="sm" variant={variant} aria-label={label}>{children}</Button>
  </form>;
}
