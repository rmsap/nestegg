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

const shortName = (name: string) => name.length > 26 ? `${name.slice(0, 25)}…` : name;

const phoneSize = { ...sankeySize, width: 360, node: 10, left: 4, right: 196, gap: 14, minimum: 320, perNode: 44 };

/** Money from its sources to where it went. A phone gets income and the groups it went to, which fit without scrolling. */
export function Sankey({ label, flow }: { label: string; flow: Flow }) {
  const sources = flow.nodes.filter((node) => node.column === 0);
  const outward = flow.nodes.filter((node) => node.column === 1 || node.column === 2);
  const kept = new Set(outward.map((node) => node.id));
  const short: Flow = { nodes: outward, links: flow.links.filter((link) => kept.has(link.source) && kept.has(link.target)) };
  return <>
    <div className="max-w-full overflow-x-auto compact:hidden" role="region" aria-label={`${label}, scrolls sideways`} tabIndex={0}>
      <Drawing label={label} flow={flow} size={sankeySize} className="block w-full min-w-[900px]" />
    </div>
    <div className="hidden compact:block">
      <ul aria-label="Money in" className="mb-2 text-sm">
        {sources.map((node) => <li key={node.id}>
          <Link href={node.href ?? "/transactions"} className="flex justify-between gap-3 py-0.5 text-ink! pointer-coarse:min-h-11 pointer-coarse:items-center">
            <span className="min-w-0 wrap-break-word">{node.name}</span><span className="tabular-nums">{money(node.value)}</span>
          </Link>
        </li>)}
      </ul>
      <p className="mb-1 border-t border-line pt-2 font-medium">Income <span className="tabular-nums">{money(incomeOf(flow))}</span></p>
      <Drawing label={label} flow={short} size={phoneSize} className="block w-full" compact />
    </div>
  </>;
}

function Drawing({ label, flow, size, className, compact }: { label: string; flow: Flow; size: typeof sankeySize; className: string; compact?: boolean }) {
  const { width, height, nodes, links } = layoutSankey(flow, size);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const name = (text: string) => compact && text.length > 22 ? `${text.slice(0, 21)}…` : shortName(text);
  return <svg viewBox={`0 -12 ${width} ${height + 24}`} role="group" aria-label={label} className={className}>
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
        // On a phone the hub's words are the line above the drawing.
        if (compact && node.kind === "hub") return <rect key={node.id} x={node.x} y={node.y} width={size.node} height={node.height} rx="2" fill={colorOf(node)} />;
        const x = before ? node.x - 8 : node.x + size.node + 8;
        const middle = node.y + node.height / 2;
        const value = money(node.kind === "hub" ? incomeOf(flow) : node.value);
        // The bar and its words are one target, gaps included.
        const reach = 8 + 7 * (node.lines === 2 ? Math.max(name(node.name).length, value.length) : name(node.name).length + value.length + 1);
        const tall = Math.max(node.height, node.lines === 2 ? 32 : 17);
        const body = <>
          <title>{`${node.name}: ${value}`}</title>
          <rect x={before ? node.x - reach : node.x} y={middle - tall / 2} width={reach + size.node} height={tall} fill="transparent" />
          <rect x={node.x} y={node.y} width={size.node} height={Math.max(node.height, 1.5)} rx="2" fill={colorOf(node)} />
          <text textAnchor={before ? "end" : "start"} paintOrder="stroke" strokeWidth="3.5" strokeLinejoin="round"
            className="fill-ink stroke-surface text-[12.5px]">
            {node.lines === 2
              ? <>
                <tspan x={x} y={middle - 3} className="font-medium">{name(node.name)}</tspan>
                <tspan x={x} y={middle + 13} className="fill-muted tabular-nums">{value}</tspan>
              </>
              : <tspan x={x} y={middle + 4.5}>
                <tspan className="font-medium">{name(node.name)}</tspan>
                <tspan dx="6" className="fill-muted tabular-nums">{value}</tspan>
              </tspan>}
          </text>
        </>;
        return node.href
          ? <Link key={node.id} href={node.href} aria-label={`${node.name}: ${value}`} className="hover:underline">{body}</Link>
          : <g key={node.id}>{body}</g>;
      })}
    </svg>;
}

/** The hub is named Income, so it reads the income itself, without refunds or savings drawn in. */
function incomeOf({ nodes, links }: Flow) {
  const sources = nodes.filter((node) => node.kind === "source").reduce((total, node) => total + node.value, 0);
  const reversed = links.filter((link) => link.target === "reversed").reduce((total, link) => total + link.value, 0);
  return sources - reversed;
}
