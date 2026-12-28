"use client";

import { useRef, useState, type ReactNode } from "react";

/** A scrolling table that says so when some of its columns are out of view. */
export function ScrollRegion({ label, children }: { label: string; children: ReactNode }) {
  const [wider, setWider] = useState(false);
  const observer = useRef<ResizeObserver>(null);
  const watch = (node: HTMLDivElement | null) => {
    observer.current?.disconnect();
    if (!node) return;
    observer.current = new ResizeObserver(() => setWider(node.scrollWidth > node.clientWidth));
    observer.current.observe(node);
    if (node.firstElementChild) observer.current.observe(node.firstElementChild);
  };
  return <>
    {wider && <p className="mb-1.5 text-sm text-muted">Scroll sideways for more columns</p>}
    <div ref={watch} className="max-h-[480px] overflow-auto rounded-sm" role="region" aria-label={label} tabIndex={0}>{children}</div>
  </>;
}
