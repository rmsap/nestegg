import { CalendarDays, Check, Download, ListChecks, ListFilter, Plus, ReceiptText, Search, X } from "lucide-react";
import Link from "next/link";
import { PageHeading } from "../../components/page-heading";
import { Amount } from "../../components/ui/amount";
import { Button, buttonClass, ButtonLink } from "../../components/ui/button";
import { EmptyState } from "../../components/ui/empty-state";
import { Panel } from "../../components/ui/panel";
import { categoryChoices } from "../../lib/category-choices";
import { today } from "../../lib/dates";
import { money, signedMoney } from "../../lib/finance";
import {
  describeFilter, emptyFilter, parseFilter, serializeFilter, transactionsHref, type TransactionFilter,
} from "../../lib/transaction-filters";
import { categoryList } from "../../server/categories/categories";
import { database } from "../../server/db/connection";
import { goalChoices } from "../../server/goals/goals";
import { itemForTransaction } from "../../server/recurring/items";
import { currentUser } from "../../server/session";
import { tagList } from "../../server/tags/tags";
import { changeHistory } from "../../server/transactions/changes";
import { accountChoices, merchantChoices } from "../../server/transactions/choices";
import { dayNets, listTransactions, parseCursor, summarize, transactionDetail } from "../../server/transactions/queries";
import { AddForm } from "./add-form";
import { DetailDrawer } from "./detail-drawer";
import { FilterPanel } from "./filter-panel";
import { LedgerList, type Day } from "./ledger-list";

export const dynamic = "force-dynamic";

export default async function TransactionsPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const one = (name: string) => typeof params[name] === "string" ? params[name] : "";
  const filter = parseFilter(params);
  const user = await currentUser();
  const db = database();
  const now = today();
  const categories = categoryList(db, user.id);
  const choices = categoryChoices(categories);
  const accounts = accountChoices(db, user.id);
  const merchants = merchantChoices(db, user.id);
  const tags = tagList(db, user.id).map(({ id, name }) => ({ id, name }));
  const goals = goalChoices(db, user.id);

  const through = parseCursor(one("through"));
  const { rows, more } = listTransactions(db, user.id, filter, { today: now, through });
  const summary = summarize(db, user.id, filter, now);
  const nets = dayNets(db, user.id, filter, now, [...new Set(rows.map((row) => row.date))]);
  const days: Day[] = [];
  for (const row of rows) {
    if (days.at(-1)?.date !== row.date) days.push({ date: row.date, net: nets[row.date] ?? 0, rows: [] });
    days.at(-1)!.rows.push(row);
  }

  const selecting = one("select") === "1";
  const view = serializeFilter(filter).toString();
  const current = { select: selecting ? "1" : "", through: through ? one("through") : "" };
  const viewHref = transactionsHref(filter, current);
  const href = (next: Partial<TransactionFilter>) => transactionsHref({ ...filter, ...next }, { select: current.select });
  const withView = (extra: Record<string, string>) => transactionsHref(filter, { ...current, ...extra });
  const names = {
    category: new Map(choices.map((choice) => [choice.id, choice.name])),
    merchant: new Map(merchants.map((item) => [item.id, item.name])),
    account: new Map(accounts.map((item) => [item.id, item.name])),
    tag: new Map(tags.map((item) => [item.id, item.name])),
  };
  const chips = describeFilter(filter, names);
  const filtered = chips.length > 0;
  const reviewing = filter.review === "needs";
  const detailId = Number(one("transaction"));
  const detail = Number.isSafeInteger(detailId) && detailId > 0 ? transactionDetail(db, user.id, detailId) : null;
  const panel = one("filters");
  const searchFields = [...serializeFilter({ ...filter, q: "" })];

  return <>
    <PageHeading title="Transactions"
      tabs={[
        { href: transactionsHref({ ...filter, review: null }), label: "All", current: !reviewing },
        { href: transactionsHref({ ...filter, review: "needs" }), label: "Needs review", current: reviewing },
      ]}
      period={filter.month ? { month: filter.month, path: "/transactions", filters: serializeFilter({ ...filter, month: null }) } : undefined}
      action={<div className="flex flex-wrap gap-2 compact:gap-1">
        <ButtonLink size="sm" scroll={false} href={transactionsHref(filter, selecting ? {} : { select: "1" })}>
          {/* An icon on a phone, so the heading and its actions share a row. */}
          {selecting ? <Check size={14} aria-hidden="true" className="hidden compact:block" /> : <ListChecks size={14} aria-hidden="true" className="hidden compact:block" />}
          <span className="compact:sr-only">{selecting ? "Done" : "Select"}</span>
        </ButtonLink>
        <ButtonLink size="sm" variant="primary" scroll={false} href={withView({ add: "1" })}><Plus size={14} aria-hidden="true" /><span className="compact:sr-only">Add</span></ButtonLink>
      </div>} />

    {one("notice") && <p className="mb-3 rounded-lg bg-accent px-2.5 py-1.5 text-sm" role="status">{one("notice")}</p>}
    {one("transaction") && !detail && <p className="mb-3 rounded-lg bg-accent px-2.5 py-1.5 text-sm" role="status">That transaction is no longer available</p>}

    <div className="mb-3 flex flex-wrap items-center gap-2 compact:flex-nowrap compact:gap-1.5">
      <form action="/transactions" role="search" className="flex min-w-0 flex-[1_1_220px] items-center gap-2 compact:flex-1">
        {searchFields.map(([name, value], index) => <input key={index} type="hidden" name={name} value={value} />)}
        <input key={filter.q} type="search" name="q" aria-label="Search" placeholder="Merchant, memo, category or amount" defaultValue={filter.q}
          maxLength={100} className="w-full max-w-[360px] compact:min-w-0" />
        <Button type="submit" size="sm" aria-label="Run search" className="compact:sr-only"><Search size={15} aria-hidden="true" /></Button>
      </form>
      <ButtonLink size="sm" scroll={false} href={withView({ filters: "date" })} className="shrink-0 pointer-coarse:min-w-11">
        <CalendarDays size={14} aria-hidden="true" className="hidden compact:block" /><span className="compact:sr-only">Date</span>
      </ButtonLink>
      <ButtonLink size="sm" scroll={false} href={withView({ filters: "1" })} className="shrink-0 pointer-coarse:min-w-11"><ListFilter size={14} aria-hidden="true" /><span className="compact:sr-only">Filters</span></ButtonLink>
      <a href={`/settings/data/export/transactions${view ? `?${view}` : ""}`} download aria-label="Export these transactions as CSV"
        className={buttonClass({ size: "sm", className: "shrink-0 text-ink! no-underline pointer-coarse:min-w-11" })}><Download size={14} aria-hidden="true" /><span className="compact:hidden">Export</span></a>
    </div>

    {filtered && <ul className="mb-3 flex flex-wrap items-center gap-2" aria-label="Active filters">
      {chips.map((chip) => <li key={chip.key}>
        <Link href={transactionsHref(chip.without, { select: current.select })} scroll={false} aria-label={`Remove filter ${chip.label}`}
          className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-0.5 text-sm text-ink! hover:bg-accent pointer-coarse:min-h-11">
          {chip.label}<X size={13} aria-hidden="true" />
        </Link>
      </li>)}
      <li><Link className="text-sm" href={transactionsHref(emptyFilter(), { select: current.select })}>Clear all</Link></li>
    </ul>}

    <dl className="mb-3 grid grid-cols-4 divide-x divide-line rounded-xl border border-line bg-surface compact:grid-cols-2 compact:divide-x-0" aria-label="Totals">
      {[
        { label: "Transactions", value: <span className="tabular-nums">{summary.count.toLocaleString("en-US")}</span> },
        { label: "Money in", value: <Link className="text-ink!" href={href({ type: "income" })}><Amount cents={summary.moneyIn} /></Link> },
        { label: "Money out", value: <Link className="text-ink!" href={href({ type: "expense" })}><span className="tabular-nums">{money(summary.moneyOut)}</span></Link> },
        { label: "Net", value: <span className={`tabular-nums ${summary.net > 0 ? "text-positive" : ""}`}>{summary.net > 0 ? signedMoney(summary.net) : money(summary.net)}</span> },
      ].map(({ label, value }) => <div key={label} className="px-4 py-2">
        <dt className="text-sm text-muted">{label}</dt>
        <dd className="text-lg font-semibold">{value}</dd>
      </div>)}
    </dl>

    <Panel className="pt-0!">
      {rows.length === 0
        ? <EmptyState icon={ReceiptText} title={reviewing ? "Nothing to review" : filtered ? "No matching transactions" : "No transactions yet"}
          action={filtered ? <ButtonLink size="sm" href="/transactions">Clear filters</ButtonLink> : <ButtonLink size="sm" href="/connections">Go to Connections</ButtonLink>} />
        : <LedgerList key={view} days={days} viewHref={viewHref} view={view} total={summary.count} selecting={selecting} review={reviewing}
          choices={choices} goals={goals} tags={tags} />}
      {more && <div className="flex justify-center border-t border-line pt-3">
        <ButtonLink size="sm" scroll={false} href={transactionsHref(filter, { select: current.select, through: more })}>Load more</ButtonLink>
      </div>}
    </Panel>

    {panel && <FilterPanel view={view} start={panel === "date" ? "date" : "all"} closeHref={viewHref} options={{
      category: choices.map((choice) => ({ id: choice.id, name: choice.name, group: choice.group, child: choice.name !== choice.group })),
      merchant: merchants, account: accounts.map(({ id, name }) => ({ id, name })), tag: tags,
    }} />}
    {one("add") === "1" && <AddForm accounts={accounts} choices={choices} tags={tags} date={now} view={view} closeHref={viewHref} />}
    {detail && <DetailDrawer detail={detail} history={changeHistory(db, user.id, detail.id)} choices={choices} accounts={accounts} tags={tags}
      goals={goals.filter(({ accountId }) => accountId === detail.account_id ||
        accounts.some((account) => account.id === detail.account_id && account.kind === "credit_card"))} view={view} closeHref={viewHref}
      partHref={(id) => withView({ transaction: String(id) })} recurring={itemForTransaction(db, user.id, detail.id)} />}
  </>;
}
