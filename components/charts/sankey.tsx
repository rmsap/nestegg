import Link from "next/link";
import { money } from "../../lib/finance";
import { layoutSankey, sankeySize, type Flow, type PlacedNode } from "../../lib/sankey";

function colorOf({ kind, color }: PlacedNode) {
  if (kind === "source" || kind === "refunds") return "var(--color-positive-fill)";
  if (kind === "savings") return "var(--color-primary-text)";
  if (kind === "from-savings") return "var(--color-caution-fill)";
  // Mixing with the ink lifts a user's dark colour in dark mode.
  return color && kind !== "hub" ? `color-mix(in srgb, ${color} 72%, var(--color-ink))` : "var(--color-chart-axis)";
}

const short = (name: string) => name.length > 26 ? `${name.slice(0, 25)}…` : name;

/** Money from its sources to where it went. Scrolls inside itself when the space is narrow. */
export function Sankey({ label, flow }: { label: string; flow: Flow }) {
  const { width, height, nodes, links } = layoutSankey(flow);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  return <div className="max-w-full overflow-x-auto" role="region" aria-label={`${label}, scrolls sideways`} tabIndex={0}>
    <svg viewBox={`0 -12 ${width} ${height + 24}`} role="group" aria-label={label} className="block w-full min-w-[900px]">
      {links.map((link) => {
        const source = byId.get(link.source)!, target = byId.get(link.target)!;
        const end = source.kind === "hub" || source.kind === "group" ? target : source;
        const text = `${source.name} to ${target.name}: ${money(link.value)}`;
        const ribbon = <path d={link.path} fill={colorOf(end)} className="opacity-25 transition-opacity hover:opacity-50 motion-reduce:transition-none">
          <title>{text}</title>
        </path>;
        return end.href
          ? <Link key={link.source + link.target} href={end.href} tabIndex={-1} aria-hidden="true">{ribbon}</Link>
          : <g key={link.source + link.target}>{ribbon}</g>;
      })}
      {nodes.map((node) => {
        const before = node.column === 0;
        const x = before ? node.x - 8 : node.x + sankeySize.node + 8;
        const middle = node.y + node.height / 2;
        const value = money(node.kind === "hub" ? incomeOf(flow) : node.value);
        // The bar and its words are one target, gaps included.
        const reach = 8 + 7 * (node.lines === 2 ? Math.max(short(node.name).length, value.length) : short(node.name).length + value.length + 1);
        const tall = Math.max(node.height, node.lines === 2 ? 32 : 17);
        const body = <>
          <title>{`${node.name}: ${value}`}</title>
          <rect x={before ? node.x - reach : node.x} y={middle - tall / 2} width={reach + sankeySize.node} height={tall} fill="transparent" />
          <rect x={node.x} y={node.y} width={sankeySize.node} height={Math.max(node.height, 1.5)} rx="2" fill={colorOf(node)} />
          <text textAnchor={before ? "end" : "start"} paintOrder="stroke" strokeWidth="3.5" strokeLinejoin="round"
            className="fill-ink stroke-surface text-[12.5px]">
            {node.lines === 2
              ? <>
                <tspan x={x} y={middle - 3} className="font-medium">{short(node.name)}</tspan>
                <tspan x={x} y={middle + 13} className="fill-muted tabular-nums">{value}</tspan>
              </>
              : <tspan x={x} y={middle + 4.5}>
                <tspan className="font-medium">{short(node.name)}</tspan>
                <tspan dx="6" className="fill-muted tabular-nums">{value}</tspan>
              </tspan>}
          </text>
        </>;
        return node.href
          ? <Link key={node.id} href={node.href} aria-label={`${node.name}: ${value}`} className="hover:underline">{body}</Link>
          : <g key={node.id}>{body}</g>;
      })}
    </svg>
  </div>;
}

/** The hub is named Income, so it reads the income itself, without refunds or savings drawn in. */
function incomeOf({ nodes, links }: Flow) {
  const sources = nodes.filter((node) => node.kind === "source").reduce((total, node) => total + node.value, 0);
  const reversed = links.filter((link) => link.target === "reversed").reduce((total, link) => total + link.value, 0);
  return sources - reversed;
}
