import { TransactionRow } from "../app/transactions/transaction-row";
import type { Transaction } from "../server/transactions/queries";

/** A short, read-only list of transactions. */
export function Activity({ list }: { list: Transaction[] }) {
  if (list.length === 0) return <p className="text-sm text-muted">No matching transactions.</p>;
  return <div>
    {list.map((transaction) => <TransactionRow key={transaction.id} transaction={transaction}
      href={`/transactions?transaction=${transaction.id}`} showDate />)}
  </div>;
}
