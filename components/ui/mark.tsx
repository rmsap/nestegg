import { chartColor } from "../../lib/charts";
import { initials, nameSlot } from "../../lib/marks";

const sizes = { sm: "size-6 text-[.65rem]", md: "size-8 text-xs" };

/** Round initials for a merchant or institution. Decorative, so show the name beside it. */
export function Mark({ name, size = "md" }: { name: string; size?: keyof typeof sizes }) {
  const color = chartColor(nameSlot(name));
  return <span aria-hidden="true" className={`inline-grid shrink-0 place-items-center rounded-full font-semibold text-ink ${sizes[size]}`}
    style={{ background: `color-mix(in srgb, ${color} 22%, var(--color-surface))`, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} 45%, transparent)` }}>
    {initials(name)}
  </span>;
}
