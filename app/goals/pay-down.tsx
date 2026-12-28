import { CreditCard } from "lucide-react";
import Link from "next/link";
import { AreaChart } from "../../components/charts/area-chart";
import { Button } from "../../components/ui/button";
import { EmptyState } from "../../components/ui/empty-state";
import { Field } from "../../components/ui/field";
import { Panel } from "../../components/ui/panel";
import { Select } from "../../components/ui/select";
import { StatTile } from "../../components/ui/stat-tile";
import { addMonths } from "../../lib/dates";
import { money, parseAmount } from "../../lib/finance";
import { payoff, strategies, type Strategy } from "../../lib/payoff";
import { periodLabel } from "../../lib/periods";
import type { database } from "../../server/db/connection";
import { debtExtra, liabilities, paymentOf, projectable, type Liability } from "../../server/goals/paydown";
import { saveExtra, saveTerms } from "./actions";
import { FundingNotice } from "./goal-funding";

const decimal = (cents: number | null) => cents === null || cents === 0 ? "" : (cents / 100).toFixed(2);

function Terms({ account, home }: { account: Liability; home: string }) {
  return <form action={saveTerms} className="flex flex-wrap items-end gap-2">
    <input type="hidden" name="account" value={account.id} />
    <input type="hidden" name="back" value={home} />
    <Field label="Rate (%)"><input name="rate" inputMode="decimal" required className="w-24"
      defaultValue={account.apr_bps === null ? "" : (account.apr_bps / 100).toFixed(2)} aria-label={`Rate for ${account.name}`} /></Field>
    <Field label="Monthly payment"><input name="payment" inputMode="decimal" required className="w-32"
      defaultValue={decimal(paymentOf(account))} aria-label={`Monthly payment for ${account.name}`} /></Field>
    <Button type="submit" size="sm" aria-label={`Save ${account.name}`}>Save</Button>
  </form>;
}

export function PayDown({ db, userId, today, strategy, extra, once, notice }: {
  db: ReturnType<typeof database>; userId: number; today: string; strategy?: string; extra?: string; once?: string; notice?: string;
}) {
  const accounts = liabilities(db, userId);
  if (!accounts.length) return <Panel><EmptyState title="Nothing owed" icon={CreditCard} /></Panel>;
  const debts = projectable(accounts);
  const chosen: Strategy = strategy && Object.hasOwn(strategies, strategy) ? strategy as Strategy : "avalanche";
  const saved = debtExtra(db, userId);
  const extraCents = extra === undefined ? saved : parseAmount(extra) ?? 0;
  const onceCents = parseAmount(once) ?? 0;
  const planned = payoff(debts, "planned");
  const result = chosen === "planned" ? planned : payoff(debts, chosen, { extra: extraCents, once: onceCents });
  const results = new Map(result.debts.map((item) => [item.id, item]));
  const month = (months: number) => periodLabel(addMonths(today.slice(0, 7), months), "month");
  const home = `/goals?tab=paydown&strategy=${chosen}${extraCents ? `&extra=${Math.floor(extraCents / 100)}` : ""}`;
  // Months beyond the longer plan carry nothing worth drawing.
  const length = Math.min(Math.max(result.balances.length, planned.balances.length), 601);
  const at = (values: number[]) => Array.from({ length }, (_, index) => values[index] ?? (values.at(-1) === 0 ? 0 : null));
  const difference = planned.months !== null && result.months !== null ? planned.interest - result.interest : null;

  return <div className="grid gap-4">
    <FundingNotice notice={notice === "Saved to the budget" ? undefined : notice} />
    {notice === "Saved to the budget" && <p role="status" className="rounded-lg bg-accent px-2.5 py-1.5 text-sm">{notice}</p>}
    <div className="grid grid-cols-4 gap-3 max-[900px]:grid-cols-2">
      <StatTile label="Owed now" value={money(accounts.reduce((sum, account) => sum + account.balance_cents, 0))} href="/accounts" />
      <StatTile label="Debt-free" value={!debts.length ? "Not known" : result.months === null ? "Never" : month(result.months)} />
      <StatTile label="Total interest" value={!debts.length || result.months === null ? "Not known" : money(result.interest)} />
      <StatTile label="Saved against planned" value={difference === null ? "Not known" : money(difference)} tone={difference && difference > 0 ? "positive" : "default"} />
    </div>
    <Panel heading="Plan">
      <form method="get" className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="tab" value="paydown" />
        <Field label="Order" className="min-w-52">
          <Select name="strategy" defaultValue={chosen} options={Object.entries(strategies).map(([value, label]) => ({ value, label }))} />
        </Field>
        <Field label="Extra each month"><input name="extra" inputMode="decimal" className="w-32" defaultValue={decimal(extraCents)} /></Field>
        <Field label="One-time amount"><input name="once" inputMode="decimal" className="w-32" defaultValue={decimal(onceCents)} /></Field>
        <Button type="submit">Update</Button>
      </form>
      <form action={saveExtra} className="mt-3 flex flex-wrap items-center gap-3 border-t border-line pt-3">
        <input type="hidden" name="back" value={home} />
        <input type="hidden" name="extra" value={chosen === "planned" ? "0" : (extraCents / 100).toFixed(2)} />
        <Button type="submit" size="sm">Save extra to budget</Button>
        <span className="text-sm text-muted tabular-nums">{money(saved)} a month in the budget</span>
      </form>
    </Panel>
    {debts.length > 0 && <Panel heading="Owed over time">
      <AreaChart label="Total owed over time" zero
        labels={Array.from({ length }, (_, index) => periodLabel(addMonths(today.slice(0, 7), index), "month", true))}
        series={chosen === "planned" ? [{ name: strategies.planned, values: at(planned.balances), estimatedFrom: 1 }]
          : [{ name: strategies[chosen], values: at(result.balances), estimatedFrom: 1 }, { name: strategies.planned, values: at(planned.balances), estimatedFrom: 1 }]} />
    </Panel>}
    <Panel heading="Debts">
      <ul className="grid">
        {accounts.map((account) => {
          const item = results.get(account.id);
          return <li key={account.id} aria-label={account.name} className="grid gap-2 border-t border-line py-3 first:border-t-0">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <Link href={`/accounts/${account.id}`} className="font-semibold hover:underline">{account.name}</Link>
              <span className="tabular-nums">{money(account.balance_cents)}</span>
            </div>
            {item ? <>
              <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-sm text-muted tabular-nums">
                <span>{(account.apr_bps! / 100).toFixed(2)}% · {money(paymentOf(account)!)} a month</span>
                <span>{item.months === null ? "Never paid off at this payment" : `Paid off ${month(item.months)} · ${money(item.interest)} interest`}</span>
              </div>
              {item.shortOfInterest && <p className="text-sm text-danger">The payment does not cover a month&apos;s interest</p>}
              <details>
                <summary className="cursor-pointer text-sm text-muted" aria-label={`Change rate and payment for ${account.name}`}>Change rate and payment</summary>
                <div className="mt-2"><Terms account={account} home={home} /></div>
              </details>
            </> : <>
              <p className="text-sm text-muted">Add a rate and payment to include this</p>
              <Terms account={account} home={home} />
            </>}
          </li>;
        })}
      </ul>
    </Panel>
  </div>;
}
