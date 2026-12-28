import { flatten, type BudgetCategory, type BudgetNode } from "../../lib/budget";
import { categoryHierarchy } from "../../lib/categories";
import { emptyFilter, transactionsHref } from "../../lib/transaction-filters";
import type { RowData } from "./category-row";

export function actualHref(month: string, ids: number[]) {
  return transactionsHref({ ...emptyFilter(), month, category: { ids, exclude: false, exact: true } });
}

export function uncategorizedHref(month: string, type: "income" | "expense") {
  return transactionsHref({ ...emptyFilter(), month, type, uncategorized: true });
}

/** Turns calculated nodes into the plain data a row needs. */
export function rowMaker(categories: BudgetCategory[], month: string) {
  const hierarchy = categoryHierarchy(categories);
  const choice = ({ id, name }: BudgetCategory) => ({ id, name });
  return (node: BudgetNode): RowData => {
    const { category } = node;
    const same = hierarchy.filter((item) => item.category.type === category.type && item.category.id !== category.id);
    return {
      id: category.id, name: category.name, color: category.color, parentId: category.parent_id,
      system: category.system_key !== null, activity: category.activity, income: category.type === "income",
      limit: node.limit, planned: node.planned, fromChildren: node.fromChildren, setAside: node.setAside, unallocated: node.unallocated,
      actual: node.actual, carry: node.carry, rolls: node.rolls, remaining: node.remaining,
      href: actualHref(month, flatten([node]).map((item) => item.node.category.id)),
      parentChoices: same.filter((item) => !item.ancestors.includes(category.id)).map((item) => ({ id: item.category.id, name: item.label })),
      replacements: same.filter((item) => !item.category.disabled).map((item) => choice(item.category)),
      hasChildren: categories.some((item) => item.parent_id === category.id),
    };
  };
}
