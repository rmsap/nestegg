"use client";

import { useId, type ReactNode } from "react";
import { CloseButton } from "./close-button";
import { useDialog } from "./use-dialog";

/** A right-side panel for one record, closed by going to `closeHref`. */
export function Drawer({ title, closeHref, actions, children }: {
  title: string;
  closeHref: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const titleId = useId();
  const { panelRef, closeRef, leave, trap } = useDialog(closeHref, title);

  return <div className="fixed inset-0 z-40 flex justify-end bg-black/40 transition-opacity duration-150 starting:opacity-0 motion-reduce:transition-none"
    onPointerDown={(event) => { if (event.target === event.currentTarget) leave(); }}>
    <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onKeyDown={trap}
      className="flex h-dvh w-full max-w-[480px] flex-col border-s border-line bg-surface shadow-popover outline-none transition-transform duration-150 starting:translate-x-6 motion-reduce:transition-none compact:max-w-none compact:border-s-0">
      <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-3 compact:px-4">
        <h2 id={titleId} className="min-w-0 self-center wrap-anywhere">{title}</h2>
        <div className="flex shrink-0 items-center gap-2">
          {actions}
          <CloseButton ref={closeRef} onClick={leave} />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-5 compact:p-4">{children}</div>
    </div>
  </div>;
}
