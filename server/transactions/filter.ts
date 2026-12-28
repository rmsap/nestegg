import { parseAmount } from "../../lib/finance.ts";
import { dateRange, idDimensions, type TransactionFilter } from "../../lib/transaction-filters.ts";

export type FilterSql = { where: string; params: Record<string, string | number> };

const escapeLike = (text: string) => text.replace(/[\\%_]/g, "\\$&");
const list = (name: string) => `(SELECT value FROM json_each($${name}))`;

/**
 * A condition on the `ledger` view aliased `l`, always limited to one user. Use it as
 * `SELECT ... FROM ledger l WHERE ${where}` and pass `params` with any extra named values.
 */
export function filterSql(userId: number, filter: TransactionFilter, today: string): FilterSql {
  const clauses = ["l.user_id = $user"];
  const params: Record<string, string | number> = { user: userId };
  const bind = (name: string, value: string | number, clause: string) => {
    params[name] = value;
    clauses.push(clause);
  };

  const { start, end } = dateRange(filter, today);
  if (start) bind("start", start, "l.date >= $start");
  if (end) bind("end", end, "l.date <= $end");

  if (filter.q) {
    const columns = ["merchant", "original_description", "memo", "category_name", "account_name"]
      .map((column) => `l.${column} LIKE $search ESCAPE '\\'`);
    const amount = parseAmount(filter.q);
    if (amount !== null) {
      params.searchAmount = amount;
      columns.push("ABS(l.amount_cents) = $searchAmount");
    }
    bind("search", `%${escapeLike(filter.q)}%`, `(${columns.join(" OR ")})`);
  }

  const columns = { category: "category_id", merchant: "merchant_id", account: "account_id" };
  for (const name of idDimensions) {
    const { ids, exclude } = filter[name];
    if (name === "category" && (ids.length || filter.uncategorized)) continue;
    if (ids.length) bind(name, JSON.stringify(ids), `COALESCE(l.${columns[name]}, 0) ${exclude ? "NOT IN" : "IN"} ${list(name)}`);
  }
  const { ids, exclude } = filter.category;
  if (ids.length) {
    // A group stands for everything under it.
    const tree = `(WITH RECURSIVE tree(id) AS (
      SELECT value FROM json_each($category)
      UNION SELECT c.id FROM categories c JOIN tree ON c.parent_id = tree.id WHERE c.user_id = $user
    ) SELECT id FROM tree)`;
    const none = "l.category_id IS NULL";
    bind("category", JSON.stringify(ids), filter.category.exact && !exclude
      ? filter.uncategorized ? `(l.category_id IN ${list("category")} OR ${none})` : `l.category_id IN ${list("category")}`
      : exclude
      ? `COALESCE(l.category_id, 0) NOT IN ${tree}${filter.uncategorized ? ` AND NOT ${none}` : ""}`
      : filter.uncategorized ? `(l.category_id IN ${tree} OR ${none})` : `l.category_id IN ${tree}`);
  } else if (filter.uncategorized) {
    clauses.push("l.category_id IS NULL");
  }

  if (filter.tag.ids.length) {
    const tagged = `FROM transaction_tags tt WHERE tt.transaction_id = l.id AND tt.tag_id IN ${list("tag")}`;
    bind("tag", JSON.stringify(filter.tag.ids),
      filter.tag.mode === "all" ? `(SELECT COUNT(*) ${tagged}) = ${filter.tag.ids.length}`
        : `${filter.tag.mode === "none" ? "NOT " : ""}EXISTS (SELECT 1 ${tagged})`);
  }

  const anyTag = "SELECT 1 FROM transaction_tags tt WHERE tt.transaction_id = l.id";
  if (filter.hasTag) bind("hasTag", filter.hasTag, `EXISTS (${anyTag} AND tt.tag_id = $hasTag)`);
  if (filter.untagged) clauses.push(`NOT EXISTS (${anyTag})`);
  if (filter.min !== null) bind("min", filter.min, "ABS(l.amount_cents) >= $min");
  if (filter.max !== null) bind("max", filter.max, "ABS(l.amount_cents) <= $max");
  if (filter.direction) clauses.push(filter.direction === "in" ? "l.amount_cents > 0" : "l.amount_cents < 0");
  if (filter.type) bind("type", filter.type, "l.type = $type");
  if (filter.review) clauses.push(`l.reviewed = ${filter.review === "needs" ? 0 : 1}`);
  if (filter.pending) clauses.push(`l.pending = ${filter.pending === "only" ? 1 : 0}`);
  if (filter.hidden !== "all") clauses.push(`l.hidden = ${filter.hidden === "only" ? 1 : 0}`);
  if (filter.split) clauses.push(`l.split_parent_id IS ${filter.split === "only" ? "NOT " : ""}NULL`);
  if (filter.manual) {
    // Parts of a split are stored as manual rows but came from whatever they split.
    const manual = "(l.source = 'manual' AND l.split_parent_id IS NULL)";
    clauses.push(filter.manual === "only" ? manual : `NOT ${manual}`);
  }
  return { where: clauses.join(" AND "), params };
}

/** Whether a matched row adds to money totals. Hidden rows count only when they are all that was asked for. */
export const countedSql = (filter: TransactionFilter) => filter.hidden === "only" ? "l.counted = 1" : "l.counted = 1 AND l.hidden = 0";
