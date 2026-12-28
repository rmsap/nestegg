import { Plus, Repeat } from "lucide-react";
import { PageHeading } from "../../components/page-heading";
import { Button, ButtonLink } from "../../components/ui/button";
import { EmptyState } from "../../components/ui/empty-state";
import { Panel } from "../../components/ui/panel";
import { categoryChoices } from "../../lib/category-choices";
import { today } from "../../lib/dates";
import { nextDue } from "../../lib/recurring";
import { monthHref, reportingMonth } from "../../lib/reporting";
import { categoryList } from "../../server/categories/categories";
import { database } from "../../server/db/connection";
import { bills } from "../../server/recurring/bills";
import { itemDetail, linkChoices, monthEntries, otherBills, payableAccounts, summaries, suggestions } from "../../server/recurring/items";
import { currentUser } from "../../server/session";
import { accountChoices, merchantChoices } from "../../server/transactions/choices";
import { lookAgain } from "./actions";
import { AllView } from "./all-view";
import { CalendarView } from "./calendar-view";
import { ItemForm, LinkDialog, ReviewDialog } from "./dialogs";
import { ItemDrawer } from "./item-drawer";
import { billLine, itemLine, MonthView } from "./month-view";

export const dynamic = "force-dynamic";

export default async function RecurringPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const one = (name: string) => typeof params[name] === "string" ? params[name] : "";
  const view = one("view") === "all" || one("view") === "calendar" ? one("view") : "month";
  const month = reportingMonth(params.month);
  const user = await currentUser();
  const db = database();
  const now = today();

  const base: Record<string, string> = { view: view === "month" ? "" : view, month: view !== "all" && month !== now.slice(0, 7) ? month : "" };
  const href = (extra: Record<string, string>) => monthHref("/recurring", { ...base, ...extra });
  const closeHref = href({});
  const back = closeHref.split("?")[1] ?? "";

  const suggested = suggestions(db, user.id, now);
  const items = summaries(db, user.id, now);
  const dismissed = summaries(db, user.id, now, ["dismissed"]);
  const entries = view === "all" ? [] : monthEntries(db, user.id, month, now);
  const owed = view === "all" ? [] : otherBills(bills(db, user.id, month, now), entries);
  const lines = (type: string) => entries.filter((entry) => entry.item.type === type).map((entry) => itemLine(entry, href));
  const sections = [
    { id: "income", title: "Income", income: true, lines: lines("income") },
    { id: "expenses", title: "Expenses", income: false, lines: lines("expense") },
    { id: "transfers", title: "Transfers", income: false, lines: lines("transfer") },
    { id: "bills", title: "Card and loan bills", income: false, lines: owed.map(billLine).sort((a, b) => a.due.localeCompare(b.due)) },
  ];
  const all = sections.flatMap((section) => section.lines);
  const empty = view === "all" ? !items.length && !dismissed.length : !all.length;

  const id = Number(one("item"));
  const detail = Number.isSafeInteger(id) && id > 0 ? itemDetail(db, user.id, id, now) : null;
  const form = one("add") === "1" || Boolean(detail && one("edit"));
  const linking = detail && one("link");
  const accounts = form ? accountChoices(db, user.id) : [];
  const add = <ButtonLink size="sm" variant="primary" scroll={false} href={href({ add: "1" })}><Plus size={14} aria-hidden="true" />Add</ButtonLink>;

  return <>
    <PageHeading title="Recurring"
      tabs={[
        { href: monthHref("/recurring", { month: base.month }), label: "This month", current: view === "month" },
        { href: monthHref("/recurring", { view: "all" }), label: "All", current: view === "all" },
        { href: monthHref("/recurring", { view: "calendar", month: base.month }), label: "Calendar", current: view === "calendar" },
      ]}
      period={view === "all" ? undefined : { month, path: "/recurring", filters: { view: base.view } }}
      action={<div className="flex flex-wrap gap-2">
        <form action={lookAgain}>
          <input type="hidden" name="back" value={back} />
          <Button type="submit" size="sm">Look again</Button>
        </form>
        {add}
      </div>} />

    {one("notice") && <p className="mb-3 rounded-lg bg-accent px-2.5 py-1.5 text-sm" role="status">{one("notice")}</p>}
    {one("item") && !detail && <p className="mb-3 rounded-lg bg-accent px-2.5 py-1.5 text-sm" role="status">That item is no longer available</p>}
    {suggested.length > 0 && <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-2">
      <span className="font-medium">{suggested.length} {suggested.length === 1 ? "suggestion" : "suggestions"} to review</span>
      <ButtonLink size="sm" scroll={false} href={href({ review: "1" })}>Review</ButtonLink>
    </div>}

    {empty
      ? <Panel><EmptyState icon={Repeat} title={view === "all" || !items.length ? "Nothing recurring yet" : "Nothing due this month"} action={add} /></Panel>
      : view === "all" ? <AllView items={items} dismissed={dismissed} back={back} href={href} />
        : view === "calendar" ? <CalendarView month={month} today={now} lines={all} />
          : <MonthView sections={sections} />}

    {one("review") === "1" && <ReviewDialog suggestions={suggested} back={back} closeHref={closeHref} />}
    {form && <ItemForm item={one("add") === "1" ? null : detail!.item} next={one("add") === "1" ? null : nextDue(detail!.item, now)} date={now} accounts={accounts} payable={form ? payableAccounts(db, user.id) : []}
      choices={categoryChoices(categoryList(db, user.id))} merchants={merchantChoices(db, user.id)} back={back}
      closeHref={one("add") === "1" ? closeHref : href({ item: String(detail!.item.id) })} />}
    {linking && !form && <LinkDialog item={detail.item} due={linking} choices={linkChoices(db, user.id, detail.item.id, linking, now)} back={href({ item: String(detail.item.id) }).split("?")[1]}
      closeHref={href({ item: String(detail.item.id) })} />}
    {detail && !form && !linking && <ItemDrawer detail={detail} back={href({ item: String(detail.item.id) }).split("?")[1]} closeHref={closeHref} href={href} />}
  </>;
}
