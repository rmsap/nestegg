import { ChevronRight, ReceiptText } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ButtonLink } from "../../../components/ui/button";
import { EmptyState } from "../../../components/ui/empty-state";
import { Panel } from "../../../components/ui/panel";
import { ProgressBar } from "../../../components/ui/progress-bar";
import { Select } from "../../../components/ui/select";
import { chartData, classOf, estimatable, parseRange, rangeStart, securable, typeName } from "../../../lib/accounts";
import { categoryChoices } from "../../../lib/category-choices";
import { dateTime, dateWords, today } from "../../../lib/dates";
import { money, percentChange } from "../../../lib/finance";
import { readId } from "../../../lib/forms";
import { emptyFilter, serializeFilter, transactionsHref } from "../../../lib/transaction-filters";
import { history } from "../../../server/accounts/history";
import { accountContents, valueHistory } from "../../../server/accounts/queries";
import { categoryList } from "../../../server/categories/categories";
import { database } from "../../../server/db/connection";
import { goalChoices } from "../../../server/goals/goals";
import { itemForTransaction } from "../../../server/recurring/items";
import { currentUser } from "../../../server/session";
import { tagList } from "../../../server/tags/tags";
import { changeHistory } from "../../../server/transactions/changes";
import { accountChoices } from "../../../server/transactions/choices";
import { dayNets, listTransactions, parseCursor, summarize, transactionDetail } from "../../../server/transactions/queries";
import { DetailDrawer } from "../../transactions/detail-drawer";
import { LedgerList, type Day } from "../../transactions/ledger-list";
import { ActionForm } from "../action-form";
import { linkLoan, removeValue } from "../actions";
import { BalancePanel } from "../balance-panel";
import { EditDialog } from "../edit-dialog";
import { ValueDialog } from "../value-dialog";
import { connectionWarning, updatedWords } from "../words";

export const dynamic = "force-dynamic";

const SHOWN = 6;

const sources: Record<string, string> = { manual: "Entered", synced: "From the bank", estimated: "Estimated" };

export default async function AccountPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const id = readId((await params).id);
  const query = await searchParams;
  const one = (name: string) => typeof query[name] === "string" ? query[name] : "";
  const user = await currentUser();
  const db = database();
  const now = today();
  const range = parseRange(one("range"));
  const data = history(db, user.id, { today: now, start: rangeStart(range, now) });
  const own = data.accounts.find((item) => item.account.id === id);
  if (!own) notFound();
  const account = own.account;
  const manual = account.connection_id === null;
  const owed = classOf(account.kind) === "liability";
  const valueName = owed ? "Balance owed" : estimatable(account.kind) || account.kind === "other" ? "Balance" : "Value";
  const known = own.values.filter((value) => value !== null);
  const first = known[0] ?? 0, last = known.at(-1) ?? 0;
  const contents = accountContents(db, user.id, id)!;

  const base = `/accounts/${id}`;
  const href = (next: Record<string, string> = {}) => {
    const search = new URLSearchParams();
    const merged = { range: one("range"), through: one("through"), ...next };
    for (const [name, item] of Object.entries(merged)) if (item) search.set(name, item);
    return search.size ? `${base}?${search}` : base;
  };

  const filter = { ...emptyFilter(), account: { ids: [id], exclude: false }, hidden: "all" as const };
  const { rows, more } = listTransactions(db, user.id, filter, { today: now, through: parseCursor(one("through")) });
  const nets = dayNets(db, user.id, filter, now, [...new Set(rows.map((row) => row.date))]);
  const days: Day[] = [];
  for (const row of rows) {
    if (days.at(-1)?.date !== row.date) days.push({ date: row.date, net: nets[row.date] ?? 0, rows: [] });
    days.at(-1)!.rows.push(row);
  }
  const choices = categoryChoices(categoryList(db, user.id));
  const goals = goalChoices(db, user.id);
  const tags = tagList(db, user.id).map(({ id: tag, name }) => ({ id: tag, name }));
  const detailId = readId(one("transaction"));
  const detail = detailId ? transactionDetail(db, user.id, detailId) : null;

  const others = data.accounts.map((item) => item.account);
  const loans = others.filter((other) => other.kind === "loan" && !other.closed_at);
  const linked = loans.filter((loan) => loan.secured_by_account_id === id);
  const unlinked = loans.filter((loan) => loan.secured_by_account_id === null);
  const securedBy = others.find((other) => other.id === account.secured_by_account_id);
  const assets = others.filter((other) => securable(other.kind) && !other.closed_at).map((other) => ({ id: other.id, name: other.name }));

  const values = manual ? valueHistory(db, user.id, id) : [];
  const editing = values.find((entry) => entry.date === one("value"));
  const limit = account.kind === "credit_card" ? account.credit_limit_cents : null;
  const used = account.balance_cents ?? 0;
  const warning = connectionWarning(account);
  const amount = (cents: number | null) => cents === null ? null : money(cents);
  const summary: [string, React.ReactNode][] = ([
    ["Type", typeName(account.kind, account.subtype)],
    ["Institution", account.institution],
    ["Ends in", account.last_four],
    ["Credit limit", amount(limit)],
    ["Credit remaining", limit === null ? null : money(limit - used)],
    ["Interest rate", account.apr_bps === null ? null : `${(account.apr_bps / 100).toFixed(2)}%`],
    ["Minimum payment", amount(account.minimum_payment_cents)],
    ["Planned payment", amount(account.planned_payment_cents)],
    ["Due day", account.due_day],
    ["Statement balance", amount(account.statement_balance_cents)],
    ["Statement date", account.statement_date && dateWords(account.statement_date)],
    ["Next payment due", account.next_due_date && dateWords(account.next_due_date)],
    ["Overdue", account.overdue ? <span key="overdue" className="font-medium text-danger">Yes</span> : null],
    ["Secured by", securedBy && <Link href={`/accounts/${securedBy.id}`}>{securedBy.name}</Link>],
    ["In net worth", account.exclude_from_net_worth || account.closed_at ? "No" : null],
    ["Transactions", <Link key="all" href={transactionsHref(filter)}>{contents.transactions}</Link>],
    ["Notes", account.notes],
  ] as [string, React.ReactNode][]).filter(([, item]) => item !== null && item !== undefined && item !== "");

  const valueRow = (entry: (typeof values)[number]) => <li key={entry.date} className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-line py-1.5">
    <span className="min-w-24">{dateWords(entry.date)}<span className="block text-sm text-muted">{sources[entry.source]}</span></span>
    <span className="ms-auto font-medium tabular-nums">{money(entry.balance_cents)}</span>
    <ButtonLink size="sm" scroll={false} href={href({ value: entry.date })} aria-label={`Edit value on ${dateWords(entry.date)}`}>Edit</ButtonLink>
    {values.length > 1 && <ActionForm action={removeValue} variant="default" submit="Delete" submitLabel={`Delete value on ${dateWords(entry.date)}`} className="flex items-center gap-2">
      <input type="hidden" name="account" value={id} /><input type="hidden" name="date" value={entry.date} />
    </ActionForm>}
  </li>;

  return <>
    <header className="mb-4 flex min-h-9 flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Link href="/accounts" className="text-sm pointer-coarse:min-h-11 pointer-coarse:content-center">Accounts</Link>
        <ChevronRight size={14} aria-hidden="true" className="text-muted" />
        <h1 className="wrap-anywhere">{account.name}</h1>
        {account.closed_at && <span className="rounded-full border border-line px-2 text-sm text-muted">Closed</span>}
      </div>
      <div className="flex gap-2">
        {account.kind === "investment" && !account.closed_at && <ButtonLink size="sm" href={`/investments?account=${id}`}>Holdings</ButtonLink>}
        <ButtonLink size="sm" scroll={false} href={href({ edit: "1" })}>Edit</ButtonLink>
        {manual && !account.closed_at && <ButtonLink size="sm" variant="primary" scroll={false} href={href({ value: "1" })}>
          {owed || estimatable(account.kind) ? "Update balance" : "Update value"}
        </ButtonLink>}
      </div>
    </header>

    {one("notice") && <p className="mb-3 rounded-lg bg-accent px-2.5 py-1.5 text-sm" role="status">{one("notice")}</p>}

    <BalancePanel label={valueName} value={account.balance_cents} change={last - first} from={first} goodWhen={owed ? "down" : "up"}
      range={range} hrefFor={(key) => href({ range: key })}
      chart={chartData(data.dates, own.values, own.recordedFrom)} />

    <div className="grid items-start gap-4 md:grid-cols-2">
      <Panel heading="Summary">
        {limit !== null && limit > 0 && <div className="mb-3">
          <div className="flex justify-between gap-3 text-sm"><span>Credit used</span><span className="tabular-nums">{percentChange(used, limit)}%</span></div>
          <ProgressBar label="Credit used" value={used} limit={limit} />
        </div>}
        <dl className="grid gap-1.5 text-sm">
          {summary.map(([label, item]) => <div key={label} className="flex justify-between gap-3">
            <dt className="text-muted">{label}</dt><dd className="min-w-0 text-right wrap-anywhere">{item}</dd>
          </div>)}
        </dl>
      </Panel>
      {!manual && <Panel heading="Connection">
        <dl className="grid gap-1.5 text-sm">
          <div className="flex justify-between gap-3"><dt className="text-muted">Through</dt><dd>{account.connection_label}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-muted">Last synced</dt>
            <dd title={account.last_synced_at ? dateTime(account.last_synced_at) : undefined}>{account.closed_at ? "Account closed" : updatedWords(account)}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-muted">Status</dt><dd>{warning ?? "Connected"}</dd></div>
        </dl>
        <p className="mt-3"><ButtonLink size="sm" href="/connections">Manage connection</ButtonLink></p>
      </Panel>}
      {securable(account.kind) && <Panel heading="Equity">
        <dl className="grid gap-1">
          <div className="flex justify-between gap-3"><dt>{valueName}</dt><dd className="tabular-nums">{money(used)}</dd></div>
          {linked.map((loan) => <div key={loan.id} className="flex items-center justify-between gap-3">
            <dt className="flex min-w-0 items-center gap-2">
              <Link href={`/accounts/${loan.id}`} className="wrap-anywhere">{loan.name}</Link>
              <ActionForm action={linkLoan} variant="default" submit="Unlink" className="contents">
                <input type="hidden" name="account" value={id} /><input type="hidden" name="loan" value={loan.id} />
                <input type="hidden" name="unlink" value="1" />
              </ActionForm>
            </dt>
            <dd className="tabular-nums">-{money(loan.balance_cents ?? 0)}</dd>
          </div>)}
          <div className="flex justify-between gap-3 border-t border-line pt-1 font-semibold">
            <dt>Equity</dt><dd className="tabular-nums">{money(used - linked.reduce((sum, loan) => sum + (loan.balance_cents ?? 0), 0))}</dd>
          </div>
        </dl>
        {unlinked.length > 0 ? <ActionForm action={linkLoan} variant="default" submit="Link loan" className="mt-3 flex flex-wrap items-end gap-2">
          <input type="hidden" name="account" value={id} />
          <div className="min-w-48">
            <Select name="loan" required aria-label="Loan" placeholder="Choose a loan" options={unlinked.map((loan) => ({ value: String(loan.id), label: loan.name }))} />
          </div>
        </ActionForm> : linked.length === 0 && <p className="mt-3"><ButtonLink size="sm" href="/accounts?add=loan">Add a loan</ButtonLink></p>}
      </Panel>}

      {manual && <Panel heading="Value history">
        {values.length === 0 ? <p className="text-sm text-muted">No values yet</p> : <ul>{values.slice(0, SHOWN).map(valueRow)}</ul>}
        {values.length > SHOWN && <details open={values.indexOf(editing!) >= SHOWN}>
          <summary className="w-fit cursor-pointer text-sm pointer-coarse:min-h-11">Show {values.length - SHOWN} older</summary>
          <ul className="mt-2">{values.slice(SHOWN).map(valueRow)}</ul>
        </details>}
      </Panel>}
    </div>

    {(rows.length > 0 || estimatable(account.kind)) && <Panel className="mt-4" heading="Transactions"
      headingAside={rows.length > 0 && <Link href={transactionsHref(filter)}>Search and filter</Link>}>
      {rows.length === 0 ? <EmptyState icon={ReceiptText} title="No transactions yet" />
        : <LedgerList days={days} viewHref={href()} view={serializeFilter(filter).toString()} total={summarize(db, user.id, filter, now).count}
          selecting={false} review={false} choices={choices} goals={goals} tags={tags} />}
      {more && <div className="flex justify-center border-t border-line pt-3">
        <ButtonLink size="sm" scroll={false} href={href({ through: more })}>Load more</ButtonLink>
      </div>}
    </Panel>}

    {one("edit") === "1" && <EditDialog account={account} assets={assets} contents={contents} closeHref={href()} />}
    {manual && one("value") && <ValueDialog accountId={id} today={now} label={valueName} entry={editing} closeHref={href()}
      title={editing ? "Edit value" : owed || estimatable(account.kind) ? "Update balance" : "Update value"} />}
    {detail && detail.account_id === id && <DetailDrawer detail={detail} history={changeHistory(db, user.id, detail.id)} choices={choices}
      accounts={accountChoices(db, user.id)} tags={tags} view={serializeFilter(filter).toString()} closeHref={href()}
      goals={goals.filter(({ accountId }) => accountId === id || account.kind === "credit_card")} partHref={(part) => href({ transaction: String(part) })}
      recurring={itemForTransaction(db, user.id, detail.id)} />}
  </>;
}
