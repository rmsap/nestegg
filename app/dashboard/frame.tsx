import { ChevronRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Panel } from "../../components/ui/panel";

/** A widget's box: its name, a way to the page behind it, and its contents. */
export function Widget({ title, href, link, aside, children }: {
  title: string; href: string; link: string; aside?: ReactNode; children: ReactNode;
}) {
  return <Panel aria-label={title} className="h-full">
    <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <h2>{title}</h2>
      <div className="ms-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
        {aside}
        <Link href={href} className="inline-flex items-center gap-0.5 rounded-sm text-sm hover:underline pointer-coarse:min-h-11">
          {link}<ChevronRight size={14} aria-hidden="true" />
        </Link>
      </div>
    </div>
    {children}
  </Panel>;
}

export const rowLink = "flex items-center gap-3 rounded-md px-1.5 py-1.5 text-ink! hover:bg-inset pointer-coarse:min-h-11";
