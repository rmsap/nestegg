"use client";

import { useId, type ReactNode } from "react";
import { CloseButton } from "./close-button";
import { useDialog } from "./use-dialog";

export function Modal({ title, closeHref, wide, step, children }: {
  title: string;
  /** Where closing goes, or what it calls. */
  closeHref: string | (() => void);
  wide?: boolean;
  step?: { current: number; total: number };
  children: ReactNode;
}) {
  const titleId = useId();
  const { panelRef, closeRef, leave, trap } = useDialog(closeHref, title);

  return <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4 transition-opacity duration-150 starting:opacity-0 motion-reduce:transition-none compact:items-end compact:p-0"
    onPointerDown={(event) => { if (event.target === event.currentTarget) leave(); }}>
    <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onKeyDown={trap}
      className={`max-h-[calc(100dvh-32px)] w-full ${wide ? "max-w-[780px]" : "max-w-[480px]"} overflow-y-auto rounded-[14px] border border-line bg-surface p-5 shadow-popover outline-none compact:max-w-none compact:rounded-b-none compact:p-4`}>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0 wrap-anywhere">
          {step && <p className="text-sm text-muted">Step {step.current} of {step.total}</p>}
          <h2 id={titleId}>{title}</h2>
        </div>
        <CloseButton ref={closeRef} onClick={leave} />
      </div>
      {children}
    </div>
  </div>;
}
