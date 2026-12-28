import type { ReactNode } from "react";
import { MonthNav } from "./month-nav";
import { Tabs, type Tab } from "./ui/tabs";

export function PageHeading({ title, tabs, period, action }: {
  title: string;
  tabs?: Tab[];
  period?: { month: string; path: string; filters?: Record<string, string> | URLSearchParams };
  action?: ReactNode;
}) {
  return <header className="mb-4 flex min-h-9 flex-wrap items-center justify-between gap-3 compact:gap-x-2">
    <div className="flex min-w-0 flex-wrap items-center gap-x-6 gap-y-2 compact:gap-x-2">
      <h1>{title}</h1>
      {tabs && <Tabs label={`${title} views`} items={tabs} />}
    </div>
    {(period || action) && <div className="flex flex-wrap items-center gap-3">
      {period && <MonthNav {...period} />}
      {action}
    </div>}
  </header>;
}
