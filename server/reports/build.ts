import type { DatabaseSync } from "node:sqlite";
import { csvAmount, type Cell } from "../../lib/csv.ts";
import { periodLabel, type Unit } from "../../lib/periods.ts";
import {
  autoUnit, breakdown, dated, dimensions, itemHref, percentages, tagBreakdown, totals, trend,
  type Bucket, type Item, type ReportState, type Side,
} from "../../lib/reports.ts";
import { buildFlow, type Flow } from "../../lib/sankey.ts";
import { transactionsHref } from "../../lib/transaction-filters.ts";
import { categoryList } from "../categories/categories.ts";
import { reportRows, tagRows } from "./reports.ts";

export type TableRow = {
  label: string; href?: string; color?: string;
  /** Cents for money columns, a percent for share columns; null where there is nothing to say. */
  values: (number | null)[];
  note?: string;
};
export type Column = { label: string; format: "money" | "share" };
export type Table = {
  first: string;
  columns: Column[];
  sections: { heading?: string; rows: TableRow[]; total?: TableRow }[];
  total: TableRow;
  note?: string;
};

export type ShownItem = Item & { percent: number | null; href?: string };

const amountColumns: Column[] = [{ label: "Amount", format: "money" }, { label: "Share", format: "share" }];

export function buildReport(db: DatabaseSync, userId: number, state: ReportState, today: string) {
  const { filter, tab, chart, by } = state;
  const rows = reportRows(db, userId, filter, today);
  const categories = categoryList(db, userId);
  const sum = totals(rows);
  const side: Side = tab === "income" ? "income" : "expense";
  const shown = (of: Side): ShownItem[] => {
    const items = by === "tag" ? tagBreakdown(tagRows(db, userId, filter, today), of) : breakdown(rows, of, by, categories);
    const shares = percentages(items.map((item) => item.value));
    return items.map((item, index) => ({ ...item, percent: shares[index], href: itemHref(filter, of, by, item) }));
  };
  const itemRow = (item: ShownItem): TableRow =>
    ({ label: item.name, href: item.href, color: item.color, values: [item.value, item.percent], note: item.value < 0 ? "Credit" : undefined });
  const sideRow = (of: Side, label: string): TableRow => ({
    label, href: transactionsHref({ ...filter, type: of }), values: [sum[of], sum[of] > 0 ? 100 : null],
  });
  // A net link would show transfers alone if there were nothing else, so it needs rows.
  const netHref = rows.length ? transactionsHref(filter) : undefined;

  let items: ShownItem[] = [], buckets: (Bucket & { label: string; href?: string })[] = [], flow: Flow | null = null;
  let unit: Unit = "month";
  let table: Table;

  if (chart === "trend") {
    unit = state.unit ?? autoUnit(rows, filter, today);
    buckets = trend(rows, filter, today, unit).map((bucket) => {
      const within = dated(filter, bucket.from, bucket.to);
      return {
        ...bucket, label: periodLabel(bucket.key, unit),
        href: bucket.rows ? transactionsHref(tab === "cashflow" ? within : { ...within, type: side }) : undefined,
      };
    });
    const link = (bucket: Bucket, of: Side | null) => {
      const within = dated(filter, bucket.from, bucket.to);
      return transactionsHref(of ? { ...within, type: of } : within);
    };
    table = tab === "cashflow" ? {
      first: "Period",
      columns: [{ label: "Income", format: "money" }, { label: "Expenses", format: "money" }, { label: "Net", format: "money" }],
      sections: [{ rows: buckets.map((bucket) => ({ label: bucket.label, href: bucket.rows ? link(bucket, null) : undefined, values: [bucket.income, bucket.expense, bucket.net] })) }],
      total: { label: "Total", href: netHref, values: [sum.income, sum.expense, sum.net] },
    } : {
      first: "Period",
      columns: [{ label: tab === "income" ? "Income" : "Spending", format: "money" }],
      sections: [{ rows: buckets.map((bucket) => ({ label: bucket.label, href: bucket.rows ? link(bucket, side) : undefined, values: [bucket[side]] })) }],
      total: { label: "Total", href: transactionsHref({ ...filter, type: side }), values: [sum[side]] },
    };
  } else if (chart === "sankey") {
    flow = buildFlow(filter, breakdown(rows, "income", "category", categories), breakdown(rows, "expense", "category", categories), categories, by === "group" ? "group" : "category");
    table = {
      first: dimensions[by], columns: amountColumns,
      sections: [
        { heading: "Income", rows: shown("income").map(itemRow), total: sideRow("income", "Total income") },
        { heading: "Expenses", rows: shown("expense").map(itemRow), total: sideRow("expense", "Total expenses") },
      ],
      total: { label: "Net", href: netHref, values: [sum.net, null] },
    };
  } else {
    items = shown(side);
    table = {
      first: dimensions[by], columns: amountColumns,
      sections: [{ rows: items.map(itemRow) }],
      total: sideRow(side, "Total"),
      note: by === "tag" ? "A transaction can have several tags" : undefined,
    };
  }
  return { rows, categories, totals: sum, side, netHref, items, buckets, unit, flow, table };
}

/** The shown table as CSV rows. */
export function tableCells({ first, columns, sections, total }: Table): Cell[][] {
  const cells = (row: TableRow): Cell[] => [row.label, ...row.values.map((value, index) =>
    value === null ? (columns[index].format === "share" && row.note) || "" : columns[index].format === "money" ? csvAmount(value) : value.toFixed(1))];
  return [
    [first, ...columns.map((column) => column.format === "share" ? `${column.label} (%)` : column.label)],
    ...sections.flatMap((section) => [
      ...(section.heading ? [[section.heading]] : []),
      ...section.rows.map(cells),
      ...(section.total ? [cells(section.total)] : []),
    ]),
    cells(total),
  ];
}
