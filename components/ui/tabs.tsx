import Link from "next/link";

export type Tab = { href: string; label: string; current?: boolean };

/** Underlined links that switch between views of one page. */
export function Tabs({ label, items }: { label: string; items: Tab[] }) {
  return <nav aria-label={label} className="min-w-0 max-w-full overflow-x-auto">
    <ul className="flex gap-4 p-1 compact:flex-wrap compact:gap-x-3 compact:gap-y-1">
      {items.map((item) => <li key={item.href}>
        <Link href={item.href} aria-current={item.current ? "page" : undefined}
          className="flex items-center border-b-2 border-transparent py-1 font-medium whitespace-nowrap text-muted hover:text-ink aria-[current=page]:border-primary-text aria-[current=page]:text-ink pointer-coarse:min-h-11">
          {item.label}
        </Link>
      </li>)}
    </ul>
  </nav>;
}
