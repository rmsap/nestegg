import Link from "next/link";

/** A row of links where one is the current choice. */
export function Segmented({ label, items }: { label: string; items: { href: string; label: string; current: boolean }[] }) {
  return <nav aria-label={label} className="min-w-0 max-w-full overflow-x-auto">
    <ul className="flex w-max gap-0.5 rounded-lg border border-line bg-surface p-0.5">
      {items.map((item) => <li key={item.label}>
        <Link href={item.href} scroll={false} aria-current={item.current ? "true" : undefined}
          className="flex items-center rounded-md px-2.5 py-0.5 text-sm whitespace-nowrap text-muted hover:text-ink aria-[current=true]:bg-accent aria-[current=true]:font-semibold aria-[current=true]:text-ink pointer-coarse:min-h-11">
          {item.label}
        </Link>
      </li>)}
    </ul>
  </nav>;
}
