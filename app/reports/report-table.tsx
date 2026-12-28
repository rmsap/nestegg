import Link from "next/link";
import { money } from "../../lib/finance";
import type { Column, Table, TableRow } from "../../server/reports/build";

function Cells({ row, columns }: { row: TableRow; columns: Column[] }) {
  return row.values.map((value, index) => <td key={index} className="py-1.5 ps-4 text-right whitespace-nowrap tabular-nums">
    {columns[index].format === "money"
      ? value === null ? "" : money(value)
      : value === null ? <span className="text-muted">{row.note ?? ""}</span> : `${value.toFixed(1)}%`}
  </td>);
}

export function ReportTable({ caption, table }: { caption: string; table: Table }) {
  const line = (row: TableRow, key: string | number, strong = false) => <tr key={key} className={`border-t border-line ${strong ? "font-semibold" : ""}`}>
    <th scope="row" className={`py-1.5 text-left wrap-anywhere ${strong ? "font-semibold" : "font-normal"}`}>
      {row.href
        ? <Link href={row.href} className="text-ink! underline-offset-4 hover:underline pointer-coarse:inline-block pointer-coarse:min-h-11 pointer-coarse:content-center">{row.label}</Link>
        : row.label}
    </th>
    <Cells row={row} columns={table.columns} />
  </tr>;
  return <div className="max-w-full overflow-x-auto">
    <table className="w-full border-collapse">
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr className="text-sm text-muted">
          <th scope="col" className="py-1.5 text-left font-normal">{table.first}</th>
          {table.columns.map((column) => <th key={column.label} scope="col" className="py-1.5 ps-4 text-right font-normal">{column.label}</th>)}
        </tr>
      </thead>
      {table.sections.map((section, index) => <tbody key={index}>
        {section.heading && <tr className="border-t border-line">
          <th scope="colgroup" colSpan={table.columns.length + 1} className="pt-3 pb-1 text-left text-sm font-semibold text-muted">{section.heading}</th>
        </tr>}
        {section.rows.map((row, position) => line(row, position))}
        {section.total && line(section.total, "total", true)}
      </tbody>)}
      <tfoot>{line(table.total, "total", true)}</tfoot>
    </table>
    {table.note && <p className="mt-2 text-sm text-muted">{table.note}</p>}
  </div>;
}
