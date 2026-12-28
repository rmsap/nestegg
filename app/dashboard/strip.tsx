import Link from "next/link";
import { attempt } from "../../lib/dashboard";
import { money, signedMoney } from "../../lib/finance";
import { monthLabel } from "../../lib/reporting";
import { budget, income, netWorth, spending, type Context } from "../../server/dashboard/data";

type Cell = { label: string; value: string; note: string; href: string; tone?: "critical" | "caution" | "positive" };

const notes = { critical: "text-danger font-medium", caution: "text-caution", positive: "text-positive", plain: "text-muted" };

/** How the month is going, in four figures. */
export function Strip({ ctx, countPending }: { ctx: Context; countPending: boolean }) {
  const month = monthLabel(ctx.month).split(" ")[0];
  const cells: (() => Cell | null)[] = [
    () => {
      const data = spending(ctx, "last");
      const before = monthLabel(data.previous).split(" ")[0];
      const by = data.whole ? "" : " so far";
      return {
        label: countPending ? "Total spending" : "Posted spending", value: money(data.total), href: data.href,
        ...data.change === null || !data.hasData ? { note: `In ${month}` }
          : data.change === 0 ? { note: `Level with ${before}${by}` }
          : { note: `${money(Math.abs(data.change))} ${data.change > 0 ? "more" : "less"} than ${before}${by}`, tone: data.change > 0 ? "caution" as const : "positive" as const },
      };
    },
    () => {
      const data = income(ctx);
      return { label: "Income", value: money(data.income), href: data.href, note: data.expected ? `of ${money(data.expected)} expected` : `In ${month}` };
    },
    () => {
      const data = budget(ctx);
      if (!data.planned) return { label: "Left to spend", value: "No budget", note: `Set one for ${month}`, href: data.href };
      const { remaining, planned, carry } = data.view.expense;
      return {
        label: "Left to spend", value: money(remaining), href: data.href,
        ...remaining < 0 ? { note: `Over a budget of ${money(planned + carry)}`, tone: "critical" as const } : { note: `of ${money(planned + carry)} budgeted` },
      };
    },
    () => {
      const data = netWorth(ctx);
      if (!data.known) return null;
      return {
        label: data.complete ? "Net worth" : "Net worth from known balances", value: money(data.value), href: "/accounts?range=1M",
        ...data.change === 0 ? { note: "No change in 30 days" }
          : { note: `${data.change > 0 ? signedMoney(data.change) : "-" + money(-data.change)} in 30 days`, tone: data.change > 0 ? "positive" as const : "critical" as const },
      };
    },
  ];
  const shown = cells.flatMap((read, index) => {
    const found = attempt(`figure ${index + 1}`, read);
    return found && !found.value ? [] : [found?.value ?? null];
  });

  return <ul aria-label="Month at a glance" className={`mb-3 grid gap-px overflow-hidden rounded-xl border border-line bg-line compact:grid-cols-2 compact:[&>li:last-child:nth-child(odd)]:col-span-2 ${shown.length === 4 ? "grid-cols-4 max-[900px]:grid-cols-2" : "grid-cols-3"}`}>
    {shown.map((cell, index) => cell
      ? <li key={cell.label} className={cell.tone === "critical" && cell.label === "Left to spend" ? "bg-danger-soft" : "bg-surface"}>
        <Link href={cell.href} className="block h-full px-4 py-3 text-ink! -outline-offset-3! hover:bg-ink/3">
          <span className="block text-sm text-muted">{cell.label}</span>
          <strong className="block text-[1.5rem] leading-tight font-semibold tabular-nums wrap-anywhere compact:text-[1.2rem]">{cell.value}</strong>
          <span className={`block text-sm tabular-nums ${notes[cell.tone ?? "plain"]}`}>{cell.note}</span>
        </Link>
      </li>
      : <li key={index} className="bg-surface px-4 py-3 text-sm text-muted">This figure could not be read</li>)}
  </ul>;
}
