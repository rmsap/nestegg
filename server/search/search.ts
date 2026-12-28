import type { DatabaseSync } from "node:sqlite";
import { kinds, type AccountKind } from "../../lib/accounts.ts";
import { parseReport, reportHref } from "../../lib/reports.ts";
import { emptyFilter, transactionsHref } from "../../lib/transaction-filters.ts";
import { savedReports } from "../reports/saved.ts";

export type Found = { group: "Accounts" | "Categories" | "Merchants" | "Tags" | "Goals" | "Saved reports"; label: string; detail: string; href: string };

export const perType = 5;

/** The user's own records whose names contain the text, a few of each type. */
export function search(db: DatabaseSync, userId: number, query: string): Found[] {
  const text = query.trim().slice(0, 100);
  if (!text) return [];
  const like = `%${text.replace(/[\\%_]/g, "\\$&")}%`;
  // Names that start with the text come first.
  const find = (sql: string) => db.prepare(`${sql} LIMIT ${perType}`)
    .all({ $user: userId, $like: like, $start: like.slice(1) }) as { id: number; name: string; extra: string | null }[];
  const matching = (name: string) => `${name} LIKE $like ESCAPE '\\' ORDER BY ${name} LIKE $start ESCAPE '\\' DESC, ${name} COLLATE NOCASE, id`;
  const filtered = (change: object) => transactionsHref({ ...emptyFilter(), ...change });

  const accounts = find(`SELECT id, COALESCE(display_name, name) AS name, kind AS extra FROM accounts
    WHERE user_id = $user AND ${matching("COALESCE(display_name, name)")}`)
    .map((row): Found => ({ group: "Accounts", label: row.name, detail: kinds[row.extra as AccountKind].name, href: `/accounts/${row.id}` }));
  const categories = find(`SELECT id, name, type AS extra FROM categories WHERE user_id = $user AND ${matching("name")}`)
    .map((row): Found => ({ group: "Categories", label: row.name, detail: "Transactions", href: filtered({ category: { ids: [row.id], exclude: false } }) }));
  const merchants = find(`SELECT id, name, NULL AS extra FROM merchants WHERE user_id = $user AND ${matching("name")}`)
    .map((row): Found => ({ group: "Merchants", label: row.name, detail: "Transactions", href: filtered({ merchant: { ids: [row.id], exclude: false } }) }));
  const tags = find(`SELECT id, name, NULL AS extra FROM tags WHERE user_id = $user AND ${matching("name")}`)
    .map((row): Found => ({ group: "Tags", label: row.name, detail: "Transactions", href: filtered({ tag: { ids: [row.id], mode: "any" } }) }));
  const saving = find(`SELECT id, name, NULL AS extra FROM goals WHERE user_id = $user AND archived_at IS NULL AND ${matching("name")}`)
    .map((row): Found => ({ group: "Goals", label: row.name, detail: "Savings goal", href: `/goals/${row.id}` }));
  const recurring = find(`SELECT id, name, NULL AS extra FROM recurring_goals WHERE user_id = $user AND archived_at IS NULL AND ${matching("name")}`)
    .map((row): Found => ({ group: "Goals", label: row.name, detail: "Recurring goal", href: `/goals/recurring/${row.id}` }));
  const lower = text.toLowerCase();
  const reports = savedReports(db, userId).filter((report) => report.name.toLowerCase().includes(lower)).slice(0, perType)
    .map((report): Found => ({ group: "Saved reports", label: report.name, detail: "Report", href: reportHref(parseReport(report.params), {}, { saved: String(report.id) }) }));

  return [...accounts, ...categories, ...merchants, ...tags, ...[...saving, ...recurring].slice(0, perType), ...reports];
}
