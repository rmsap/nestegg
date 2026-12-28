import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFlow, layoutSankey, sankeySize } from "./sankey.ts";
import { emptyFilter } from "./transaction-filters.ts";

const category = (id, name, parent_id = null) => ({ id, name, parent_id, color: "#123456", icon: "tag" });
const item = (id, value, extra = {}) => ({ key: String(id), name: "c" + id, value, ids: id ? [id] : [], none: !id, ...extra });

const categories = [category(1, "Food"), category(2, "Groceries", 1), category(3, "Dining", 1), category(4, "Home"), category(5, "Shop")];

/** Money into every node equals money out of it, and equals what the node says. */
function conserved({ nodes, links }) {
  for (const node of nodes) {
    const into = links.filter((link) => link.target === node.id).reduce((sum, link) => sum + link.value, 0);
    const out = links.filter((link) => link.source === node.id).reduce((sum, link) => sum + link.value, 0);
    if (into) assert.equal(into, node.value, `into ${node.id}`);
    if (out) assert.equal(out, node.value, `out of ${node.id}`);
    assert.ok(into || out, `${node.id} is linked`);
    assert.ok(node.value > 0, `${node.id} is positive`);
  }
}

test("a surplus flows to savings and every node balances", () => {
  const flow = buildFlow(emptyFilter(), [item(9, 1000)], [item(2, 300), item(3, 100), item(4, 200)], categories, "category");
  conserved(flow);
  assert.deepEqual(flow.nodes.map((node) => [node.id, node.column, node.value]), [
    ["source-9", 0, 1000], ["hub", 1, 1000], ["group-1", 2, 400], ["category-2", 3, 300], ["category-3", 3, 100],
    ["group-4", 2, 200], ["savings", 2, 400],
  ]);
});

test("overspending draws from savings", () => {
  const flow = buildFlow(emptyFilter(), [item(9, 100)], [item(4, 250)], categories, "category");
  conserved(flow);
  assert.equal(flow.nodes.find((node) => node.id === "from-savings").value, 150);
  assert.ok(!flow.nodes.some((node) => node.id === "savings"));
});

test("credits enter as a source and reversed income leaves, never as a negative ribbon", () => {
  const flow = buildFlow(emptyFilter(), [item(9, 1000), item(8, -50)], [item(4, 400), item(5, -25)], categories, "group");
  conserved(flow);
  assert.ok(flow.links.every((link) => link.value > 0));
  const value = (id) => flow.nodes.find((node) => node.id === id)?.value;
  assert.deepEqual([value("refunds"), value("reversed"), value("hub"), value("savings")], [25, 50, 1025, 575]);
});

test("slivers and long tails fold into Other without losing a cent", () => {
  const many = Array.from({ length: 20 }, (_, index) => category(100 + index, "g" + index));
  const spent = many.map((entry, index) => item(entry.id, 10_000 - index * 450));
  const income = Array.from({ length: 12 }, (_, index) => item(200 + index, 20_000 - index));
  const flow = buildFlow(emptyFilter(), income, spent, many, "category");
  conserved(flow);
  assert.ok(flow.nodes.filter((node) => node.column === 2).length <= 9);
  assert.ok(flow.nodes.filter((node) => node.column === 0).length <= 7);
  assert.ok(flow.nodes.some((node) => node.id === "group-rest"));
  const paid = flow.links.filter((link) => link.source === "hub" && link.target !== "savings").reduce((sum, link) => sum + link.value, 0);
  assert.equal(paid, spent.reduce((sum, entry) => sum + entry.value, 0));
});

test("no money at all makes no flow", () => {
  assert.deepEqual(buildFlow(emptyFilter(), [], [], categories, "category"), { nodes: [], links: [] });
});

test("nodes never overlap, ribbons stay inside their nodes and small nodes keep one line", () => {
  const list = [category(1, "Food"), ...Array.from({ length: 30 }, (_, index) => category(10 + index, "c" + index, 1))];
  const spent = list.slice(1).map((entry, index) => item(entry.id, index ? 2000 : 90_000));
  const flow = buildFlow(emptyFilter(), [item(99, 200_000)], spent, list, "category");
  conserved(flow);
  const { nodes, links, height, width } = layoutSankey(flow);
  for (const column of [0, 1, 2, 3]) {
    const stack = nodes.filter((node) => node.column === column).sort((a, b) => a.y - b.y);
    for (const [index, node] of stack.entries()) {
      assert.ok(node.y >= -0.001 && node.y + node.height <= height + 0.001 && node.x + sankeySize.node <= width);
      if (index) assert.ok(node.y - (stack[index - 1].y + stack[index - 1].height) >= sankeySize.gap - 0.001);
      assert.equal(node.lines, node.height >= sankeySize.twoLines ? 2 : 1);
    }
  }
  const byId = new Map(nodes.map((node) => [node.id, node]));
  for (const link of links) {
    const source = byId.get(link.source), target = byId.get(link.target);
    assert.ok(link.top >= source.y - 0.001 && link.bottom <= source.y + source.height + 0.001);
    assert.ok(link.targetTop >= target.y - 0.001 && link.targetTop + (link.bottom - link.top) <= target.y + target.height + 0.001);
  }
});
