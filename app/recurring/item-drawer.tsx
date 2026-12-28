import Link from "next/link";
import { ButtonLink } from "../../components/ui/button";
import { Drawer } from "../../components/ui/drawer";
import { money } from "../../lib/finance";
import { cadenceLabels, perYear } from "../../lib/recurring";
import type { itemDetail } from "../../server/recurring/items";
import { acceptSuggestion, dismissItem, endItem, restoreItem, skipDate, unlinkPayment } from "./actions";
import { Figure, PostButton, shortDate, StatusText } from "./parts";

export function ItemDrawer({ detail: { item, entries, next }, back, closeHref, href }: {
  detail: NonNullable<ReturnType<typeof itemDetail>>;
  back: string;
  closeHref: string;
  href: (extra: Record<string, string>) => string;
}) {
  const live = item.status === "active";
  const fields = { item: item.id, back };
  const facts: [string, React.ReactNode][] = [
    ["Amount", <Figure key="amount" cents={item.expected_cents} approximate={Boolean(item.amount_varies)} />],
    ["How often", cadenceLabels[item.cadence]],
    ["A year", <span key="year" className="tabular-nums">{money(Math.abs(item.expected_cents) * perYear[item.cadence])}</span>],
    ["Next", next ? shortDate(next) : "None"],
    ["Merchant", <Link key="merchant" href={`/transactions?merchant=${item.merchant_id}`}>{item.merchant}</Link>],
    ["Account", <Link key="account" href={`/accounts/${item.account_id}`}>{item.account}</Link>],
    ["Category", item.category ?? "Uncategorized"],
    ...item.pays ? [["Pays", <Link key="pays" href={`/accounts/${item.pays_account_id}`}>{item.pays}</Link>] as [string, React.ReactNode]] : [],
  ];
  return <Drawer title={item.title} closeHref={closeHref}>
    <div className="grid gap-4">
      {item.status === "ended" && <p className="rounded-lg bg-accent px-2.5 py-1.5 text-sm">Ended</p>}
      {item.status === "dismissed" && <p className="rounded-lg bg-accent px-2.5 py-1.5 text-sm">Not recurring</p>}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4 gap-y-1">
        {facts.map(([label, value]) => <div key={label} className="contents">
          <dt className="text-sm text-muted">{label}</dt>
          <dd className="text-right wrap-anywhere">{value}</dd>
        </div>)}
      </dl>
      <div className="flex flex-wrap gap-2">
        {item.status === "suggested" && <PostButton action={acceptSuggestion} fields={fields} variant="primary">Accept</PostButton>}
        <ButtonLink size="sm" scroll={false} href={href({ item: String(item.id), edit: "1" })}>Edit</ButtonLink>
        {live && <PostButton action={endItem} fields={fields}>End</PostButton>}
        {(live || item.status === "suggested") && <PostButton action={dismissItem} fields={fields}>Not recurring</PostButton>}
        {(item.status === "ended" || item.status === "dismissed") && <PostButton action={restoreItem} fields={fields}>Restore</PostButton>}
      </div>
      <section aria-label="Dates" className="border-t border-line pt-3">
        <h3 className="text-sm!">Dates</h3>
        {entries.length === 0 && <p className="text-sm text-muted">None yet</p>}
        <ul>{entries.map((entry) => {
          const paid = entry.state === "paid";
          const date = paid ? entry.paid_date! : entry.due_date;
          return <li key={entry.due_date} className="flex flex-wrap items-center justify-between gap-2 border-t border-line py-2 first:border-t-0">
            <div>
              <StatusText status={entry.status} income={item.type === "income"} date={date} />
              <span className="block text-sm"><Figure cents={paid ? entry.paid_cents : entry.expected_cents} approximate={!paid && Boolean(item.amount_varies)} /></span>
            </div>
            <div className="flex flex-wrap gap-2">
              {paid && <ButtonLink size="sm" href={`/transactions?transaction=${entry.transaction_id}`} aria-label={`View ${shortDate(date)}`}>View</ButtonLink>}
              {live && paid && <PostButton action={unlinkPayment} fields={{ ...fields, due: entry.due_date }} label={`Unlink ${shortDate(date)}`}>Unlink</PostButton>}
              {live && entry.state === "expected" && <>
                <ButtonLink size="sm" scroll={false} href={href({ item: String(item.id), link: entry.due_date })} aria-label={`Link ${shortDate(date)}`}>Link</ButtonLink>
                <PostButton action={skipDate} fields={{ ...fields, due: entry.due_date, skipped: "1" }} label={`Skip ${shortDate(date)}`}>Skip</PostButton>
              </>}
              {live && entry.state === "skipped" &&
                <PostButton action={skipDate} fields={{ ...fields, due: entry.due_date, skipped: "0" }} label={`Undo skip ${shortDate(date)}`}>Undo skip</PostButton>}
            </div>
          </li>;
        })}</ul>
      </section>
    </div>
  </Drawer>;
}
