import { LayoutGrid } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { CSSProperties } from "react";
import { PageHeading } from "../components/page-heading";
import { Button, ButtonLink } from "../components/ui/button";
import { attempt, column, widgetNames, type Side } from "../lib/dashboard";
import { addMonths, today } from "../lib/dates";
import { currentMonth, monthHref, monthLabel, reportingMonth } from "../lib/reporting";
import { overview } from "../server/dashboard/data";
import { loadLayout } from "../server/dashboard/layout";
import { database } from "../server/db/connection";
import { reviewOffer } from "../server/review/review";
import { currentUser } from "../server/session";
import { releaseUrl, updateStatus } from "../server/updates/updates";
import { preferences } from "../server/users/preferences";
import { Customize } from "./dashboard/customize";
import { Strip } from "./dashboard/strip";
import { render, type Options } from "./dashboard/widgets";
import { dismissReview } from "./review/actions";
import { dismissUpdate } from "./settings/actions";

export const dynamic = "force-dynamic";

const legacyRoutes = new Map([
  ["budget", "/budget"],
  ["transactions", "/transactions"],
  ["accounts", "/accounts"],
  ["goals", "/goals"],
]);

export default async function OverviewPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { view, ...filters } = await searchParams;
  const route = typeof view === "string" ? legacyRoutes.get(view) : undefined;
  if (route) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) {
      if (typeof value === "string") query.set(key, value);
    }
    redirect(query.size ? route + "?" + query.toString() : route);
  }

  const now = today();
  // A month far outside the records would only walk through empty years.
  const asked = reportingMonth(filters.month);
  const month = asked >= "2000-01" && asked <= addMonths(currentMonth(), 12) ? asked : currentMonth();
  const user = await currentUser();
  const db = database();
  const ctx = overview(db, user.id, month, now);
  const layout = loadLayout(db, user.id);
  const offer = reviewOffer(db, user.id, now);
  const { notice: update } = updateStatus(db, user.id, process.env.NESTEGG_VERSION);
  const base: Record<string, string> = { month: month === currentMonth() ? "" : month, compare: filters.compare === "average" ? "average" : "" };
  const href = (extra: Record<string, string>) => monthHref("/", { ...base, ...extra });
  const options: Options = { compare: base.compare ? "average" : "last", href };

  const widgets = (side: Side) => column(layout, side).filter((item) => !item.hidden).map((item, index) => {
    const body = attempt(widgetNames[item.key], () => render[item.key](ctx, options));
    // One column on a narrow screen interleaves the two, with what needs attention first.
    const order = item.key === "attention" ? -1 : index * 2 + (side === "right" ? 1 : 0);
    return <div key={item.key} data-widget={item.key} className="min-w-0 max-[999px]:order-(--order)" style={{ "--order": order } as CSSProperties}>
      {body ? body.value : <section aria-label={widgetNames[item.key]} className="rounded-xl border border-line bg-surface p-4">
        <h2 className="mb-1">{widgetNames[item.key]}</h2>
        <p className="mb-2 text-sm text-danger" role="alert">This could not be loaded</p>
        <ButtonLink size="sm" href={href({})}>Try again</ButtonLink>
      </section>}
    </div>;
  });
  const hidden = layout.every((item) => item.hidden);
  const customize = <ButtonLink size="sm" scroll={false} href={href({ customize: "1" })}><LayoutGrid size={14} aria-hidden="true" />Customize</ButtonLink>;

  return <>
    <PageHeading title="Overview" period={{ month, path: "/", filters: { compare: base.compare } }} action={customize} />
    {typeof filters.notice === "string" && <p className="mb-3 rounded-lg bg-accent px-2.5 py-1.5 text-sm" role="status">{filters.notice}</p>}
    {user.sessionId === null && <p className="mb-3 text-sm text-muted">Sign-in is off. <Link href="/settings/sign-in">Set a password</Link></p>}
    {update && <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
      <span className="tabular-nums">Nestegg {update} is available</span>
      <a href={releaseUrl(update)} target="_blank" rel="noopener noreferrer">What&apos;s new</a>
      <form action={dismissUpdate}>
        <input type="hidden" name="version" value={update} />
        <Button type="submit" size="sm">Dismiss</Button>
      </form>
    </div>}
    {offer && <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-2">
      <span className="font-medium">{monthLabel(offer)} is ready to review</span>
      <div className="flex gap-2">
        <ButtonLink size="sm" variant="primary" href={`/review?month=${offer}`}>Start review</ButtonLink>
        <form action={dismissReview}>
          <input type="hidden" name="month" value={offer} />
          <Button type="submit" size="sm">Dismiss</Button>
        </form>
      </div>
    </div>}
    <Strip ctx={ctx} countPending={preferences(db, user.id).countPending} />
    {hidden && <p className="rounded-xl border border-line bg-surface p-4 text-center">Every widget is hidden. <Link href={href({ customize: "1" })}>Customize</Link></p>}
    <div className="flex flex-col gap-3 min-[1000px]:grid min-[1000px]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] min-[1000px]:items-start">
      {(["left", "right"] as const).map((side) => <div key={side} className="grid gap-3 max-[999px]:contents">{widgets(side)}</div>)}
    </div>
    {filters.customize === "1" && <Customize initial={layout} closeHref={href({})} />}
  </>;
}
