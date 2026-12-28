import { categoryHierarchy } from "./categories.ts";
import { itemHref, type CategoryInfo, type Item } from "./reports.ts";
import { transactionsHref, type TransactionFilter } from "./transaction-filters.ts";

export type NodeKind = "source" | "refunds" | "from-savings" | "hub" | "group" | "category" | "savings" | "reversed";
export type FlowNode = { id: string; column: 0 | 1 | 2 | 3; kind: NodeKind; name: string; value: number; color?: string; href?: string };
export type FlowLink = { source: string; target: string; value: number };
export type Flow = { nodes: FlowNode[]; links: FlowLink[] };

const sum = (list: { value: number }[]) => list.reduce((total, item) => total + item.value, 0);
const merged = (list: Item[]) => ({ ids: list.flatMap((item) => item.ids), none: list.some((item) => item.none) });
/** Below this share of the whole, a node is folded into "Other". */
const sliver = 0.015;

/** Keeps at most `slots` entries, folding the smallest, as long as folding gathers two or more and leaves one standing. */
function fold<T extends { value: number }>(list: T[], whole: number, slots: number, smallest = sliver) {
  let kept = list.filter((item) => item.value >= whole * smallest);
  if (kept.length > slots - (kept.length < list.length ? 1 : 0)) kept = kept.slice(0, slots - 1);
  const rest = list.filter((item) => !kept.includes(item));
  return kept.length && rest.length > 1 ? { kept, rest } : { kept: list, rest: [] as T[] };
}

/**
 * Income sources into Income, then out to groups and their categories. Credits never flow backwards:
 * refunds enter as a source and reversed income leaves as a destination, so every node balances to the cent.
 * `income` and `expense` are category breakdowns.
 */
export function buildFlow(filter: TransactionFilter, income: Item[], expense: Item[], categories: CategoryInfo[], by: "category" | "group"): Flow {
  const nodes: FlowNode[] = [], links: FlowLink[] = [];
  const earned = sum(income), spent = sum(expense), net = earned - spent;
  const sources = income.filter((item) => item.value > 0).sort((a, b) => b.value - a.value);
  const reversed = income.filter((item) => item.value < 0);
  const paid = expense.filter((item) => item.value > 0);
  const credits = expense.filter((item) => item.value < 0);
  const total = sum(sources) - sum(credits) + Math.max(-net, 0);
  if (total <= 0) return { nodes, links };

  const into = (node: FlowNode) => {
    nodes.push(node);
    links.push({ source: node.id, target: "hub", value: node.value });
  };
  const outOf = (node: FlowNode, from = "hub") => {
    nodes.push(node);
    links.push({ source: from, target: node.id, value: node.value });
  };

  const incoming = fold(sources, total, 7);
  for (const item of incoming.kept) {
    into({ id: `source-${item.key}`, column: 0, kind: "source", name: item.name, value: item.value, color: item.color, href: itemHref(filter, "income", "category", item) });
  }
  if (incoming.rest.length) {
    into({ id: "source-rest", column: 0, kind: "source", name: "Other income", value: sum(incoming.rest), href: itemHref(filter, "income", "category", merged(incoming.rest)) });
  }
  if (credits.length) {
    into({ id: "refunds", column: 0, kind: "refunds", name: "Refunds and credits", value: -sum(credits), href: itemHref(filter, "expense", "category", merged(credits)) });
  }
  if (net < 0) into({ id: "from-savings", column: 0, kind: "from-savings", name: "From savings", value: -net, href: transactionsHref(filter) });
  nodes.push({ id: "hub", column: 1, kind: "hub", name: "Income", value: total, href: transactionsHref({ ...filter, type: "income" }) });

  const info = new Map(categories.map((category) => [category.id, category]));
  const tops = new Map(categoryHierarchy(categories).map(({ category, ancestors }) => [category.id, ancestors[0] ?? category.id]));
  const grouped = new Map<string, Item[]>();
  for (const item of paid) {
    const key = String(tops.get(item.ids[0]) ?? 0);
    grouped.set(key, [...grouped.get(key) ?? [], item]);
  }
  const groups = [...grouped].map(([key, leaves]) => ({
    key, leaves: leaves.sort((a, b) => b.value - a.value), value: sum(leaves),
    name: info.get(Number(key))?.name ?? "Uncategorized", color: info.get(Number(key))?.color,
  })).sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
  const outgoing = fold(groups, total, 8);
  for (const group of outgoing.kept) {
    const id = `group-${group.key}`;
    outOf({ id, column: 2, kind: "group", name: group.name, value: group.value, color: group.color, href: itemHref(filter, "expense", "category", merged(group.leaves)) });
    // A group that is only itself has nothing to open into.
    if (by !== "category" || (group.leaves.length === 1 && group.leaves[0].key === group.key)) continue;
    const parts = fold(group.leaves, total, 40, sliver / 3);
    for (const leaf of parts.kept) {
      outOf({ id: `category-${leaf.key}`, column: 3, kind: "category", name: leaf.key === group.key ? `${leaf.name} (general)` : leaf.name,
        value: leaf.value, color: group.color, href: itemHref(filter, "expense", "category", leaf) }, id);
    }
    if (parts.rest.length) {
      outOf({ id: `category-rest-${group.key}`, column: 3, kind: "category", name: `Other ${group.name.toLowerCase()}`, value: sum(parts.rest),
        color: group.color, href: itemHref(filter, "expense", "category", merged(parts.rest)) }, id);
    }
  }
  if (outgoing.rest.length) {
    outOf({ id: "group-rest", column: 2, kind: "group", name: "Other", value: sum(outgoing.rest),
      href: itemHref(filter, "expense", "category", merged(outgoing.rest.flatMap((group) => group.leaves))) });
  }
  if (reversed.length) {
    outOf({ id: "reversed", column: 2, kind: "reversed", name: "Reversed income", value: -sum(reversed), href: itemHref(filter, "income", "category", merged(reversed)) });
  }
  if (net > 0) outOf({ id: "savings", column: 2, kind: "savings", name: "Savings", value: net, href: transactionsHref(filter) });
  return { nodes, links };
}

export type PlacedNode = FlowNode & {
  x: number; y: number; height: number;
  /** Two lines carry the name and amount; a small node keeps them on one. */
  lines: 1 | 2;
};
export type PlacedLink = FlowLink & { path: string; top: number; bottom: number; targetTop: number };

export const sankeySize = { width: 1080, node: 12, left: 172, right: 260, gap: 18, minimum: 420, perNode: 34, twoLines: 32 };

const round = (value: number) => Math.round(value * 100) / 100;

export function layoutSankey({ nodes, links }: Flow, size = sankeySize) {
  const columns = [0, 1, 2, 3].map((column) => nodes.filter((node) => node.column === column)).filter((list) => list.length);
  const height = Math.max(size.minimum, ...columns.map((list) => list.length * size.perNode));
  // One scale for every column, set by the fullest, so that equal money is equal height everywhere.
  const perCent = Math.min(...columns.map((list) => (height - (list.length - 1) * size.gap) / sum(list)));
  const last = columns.length - 1;
  const placed = new Map<string, PlacedNode>();
  columns.forEach((list, index) => {
    const used = sum(list) * perCent + (list.length - 1) * size.gap;
    let y = (height - used) / 2;
    const x = size.left + (last ? index * (size.width - size.left - size.right - size.node) / last : 0);
    for (const node of list) {
      const tall = node.value * perCent;
      placed.set(node.id, { ...node, x, y, height: tall, lines: tall >= size.twoLines ? 2 : 1 });
      y += tall + size.gap;
    }
  });
  const out = new Map<string, number>(), into = new Map<string, number>();
  const order = nodes.map((node) => node.id);
  const paths: PlacedLink[] = [...links]
    .sort((a, b) => order.indexOf(a.source) - order.indexOf(b.source) || order.indexOf(a.target) - order.indexOf(b.target))
    .map((link) => {
      const from = placed.get(link.source)!, to = placed.get(link.target)!;
      const wide = link.value * perCent;
      const top = from.y + (out.get(from.id) ?? 0), targetTop = to.y + (into.get(to.id) ?? 0);
      out.set(from.id, (out.get(from.id) ?? 0) + wide);
      into.set(to.id, (into.get(to.id) ?? 0) + wide);
      const x0 = from.x + size.node, x1 = to.x, middle = (x0 + x1) / 2;
      const path = `M${round(x0)} ${round(top)}C${round(middle)} ${round(top)} ${round(middle)} ${round(targetTop)} ${round(x1)} ${round(targetTop)}` +
        `L${round(x1)} ${round(targetTop + wide)}C${round(middle)} ${round(targetTop + wide)} ${round(middle)} ${round(top + wide)} ${round(x0)} ${round(top + wide)}Z`;
      return { ...link, path, top, bottom: top + wide, targetTop };
    });
  return { width: size.width, height, nodes: [...placed.values()], links: paths };
}
