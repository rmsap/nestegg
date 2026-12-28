import { ChevronDown, ChevronUp, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { Sparkline } from "../../components/charts/sparkline";
import { Button } from "../../components/ui/button";
import { Mark } from "../../components/ui/mark";
import { typeName } from "../../lib/accounts";
import { money } from "../../lib/finance";
import type { Account } from "../../server/accounts/queries";
import { reorderAccount } from "./actions";
import { connectionWarning, updatedWords } from "./words";

export function AccountRow({ account, trend, reorder }: {
  account: Account;
  /** Balances over the shown range. */
  trend: number[];
  reorder?: { first: boolean; last: boolean };
}) {
  const warning = connectionWarning(account);
  return <li className="flex items-center gap-2 border-t border-line py-2">
    {reorder && <form action={reorderAccount} className="flex shrink-0 gap-1 compact:flex-col">
      <input type="hidden" name="account" value={account.id} />
      <Button type="submit" size="sm" name="direction" value="up" disabled={reorder.first} aria-label={`Move ${account.name} up`}>
        <ChevronUp size={14} aria-hidden="true" />
      </Button>
      <Button type="submit" size="sm" name="direction" value="down" disabled={reorder.last} aria-label={`Move ${account.name} down`}>
        <ChevronDown size={14} aria-hidden="true" />
      </Button>
    </form>}
    <div className="min-w-0 flex-1">
      <Link href={`/accounts/${account.id}`} className="flex items-center gap-3 rounded-sm text-ink! hover:bg-accent pointer-coarse:min-h-11">
        {/* Reordering on a phone gives the name the room the mark and date would take. */}
        <span className={reorder ? "compact:hidden" : "contents"}><Mark name={account.institution ?? account.name} /></span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium wrap-break-word">{account.name}</span>
          <span className="block text-sm text-muted">
            {typeName(account.kind, account.subtype)}{account.last_four && ` · ${account.last_four}`}
            {account.exclude_from_net_worth ? " · Not in net worth" : ""}
          </span>
        </span>
        {trend.length > 1 && <span className="compact:hidden"><Sparkline label={`${account.name} trend`} values={trend} /></span>}
        <span className="shrink-0 text-right">
          <span className="block font-semibold tabular-nums">{account.balance_cents === null ? "No balance" : money(account.balance_cents)}</span>
          <span className={`block text-sm text-muted ${reorder ? "compact:hidden" : ""}`}>{updatedWords(account)}</span>
        </span>
      </Link>
      {warning && <Link href="/connections" className="ms-11 inline-flex items-center gap-1.5 text-sm text-warning-text! pointer-coarse:min-h-11">
        <TriangleAlert size={14} aria-hidden="true" />{warning}
      </Link>}
    </div>
  </li>;
}
