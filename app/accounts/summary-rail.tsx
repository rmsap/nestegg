import { Panel } from "../../components/ui/panel";
import { Tabs } from "../../components/ui/tabs";
import { layout } from "../../components/charts/segments";
import { money } from "../../lib/finance";

export type Share = { name: string; value: number; color: string };

function Side({ label, parts, percent }: { label: string; parts: Share[]; percent: boolean }) {
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  const items = layout(parts);
  return <section aria-label={label} className="border-t border-line py-3">
    <h3 className="flex justify-between gap-3 text-sm!"><span>{label}</span><span className="tabular-nums">{money(total)}</span></h3>
    <div aria-hidden="true" className="my-2 flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-inset">
      {items.filter((item) => item.share > 0).map((item) => <span key={item.name} className="min-w-0.5" style={{ flex: `${item.share} 1 0`, background: item.color }} />)}
    </div>
    <ul className="grid gap-1 text-sm">
      {items.map((item) => <li key={item.name} className="flex items-center gap-2">
        <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: item.color }} />
        <span className="min-w-0">{item.name}</span>
        <span className="ms-auto tabular-nums">{percent ? item.percent : money(item.value)}</span>
      </li>)}
    </ul>
  </section>;
}

export function SummaryRail({ assets, liabilities, percent, hrefs }: {
  assets: Share[];
  liabilities: Share[];
  percent: boolean;
  hrefs: { totals: string; percent: string };
}) {
  return <Panel heading="Summary" headingAside={<Tabs label="Summary figures" items={[
    { href: hrefs.totals, label: "Totals", current: !percent }, { href: hrefs.percent, label: "Percent", current: percent },
  ]} />}>
    <Side label="Assets" parts={assets} percent={percent} />
    <Side label="Liabilities" parts={liabilities} percent={percent} />
  </Panel>;
}
