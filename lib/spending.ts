type Row = { date: string; amount_cents: number; kind: string; pending: number; hidden?: number };

/** Running posted spending for each day from the first through `days`. Refunds lower it. */
export function cumulativeSpending(rows: Row[], days: number) {
  const daily = new Array<number>(days).fill(0);
  for (const row of rows) {
    const day = Number(row.date.slice(8, 10));
    if (row.kind === "expense" && !row.pending && !row.hidden && day >= 1 && day <= days) daily[day - 1] -= row.amount_cents;
  }
  let total = 0;
  return daily.map((amount) => total += amount);
}
