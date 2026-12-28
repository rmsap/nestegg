"use client";

import { ChevronDown } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";

export type PickerOption = { value: string; name: string; group?: string };

export function ChipPicker({ label, icon, accessibleLabel, optionsLabel, searchLabel, value, options, disabled, onSelect }: {
  label: string;
  icon?: ReactNode;
  accessibleLabel: string;
  optionsLabel: string;
  /** Adds a search field with this name above the options. */
  searchLabel?: string;
  value: string;
  options: PickerOption[];
  disabled?: boolean;
  onSelect: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const editor = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const optionsId = useId();
  const focusSearch = useCallback((node: HTMLInputElement | null) => { node?.focus({ preventScroll: true }); }, []);
  const search = query.trim().toLowerCase();
  const shown = options.filter((option) => `${option.group ?? ""} ${option.name}`.toLowerCase().includes(search));

  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !editor.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  function choose(next: string) {
    close();
    if (!disabled && next !== value) onSelect(next);
  }

  return <div className="relative w-fit max-w-full" ref={editor}
    onBlur={(event) => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}
    onKeyDown={(event) => {
      if (event.key === "Escape" && open) {
        event.preventDefault();
        close();
      }
    }}>
    <button type="button" ref={trigger} data-picker aria-label={accessibleLabel}
      className="flex max-w-full cursor-pointer touch-manipulation items-center gap-2 rounded-md border border-transparent py-0.5 pe-1 text-left text-sm select-none hover:border-control pointer-coarse:min-h-11"
      aria-expanded={open} aria-controls={open ? optionsId : undefined}
      aria-disabled={disabled} onClick={() => { if (!disabled) { setQuery(""); setOpen(!open); } }}>
      {icon}
      <span className="min-w-0 wrap-break-word">{label}</span>
      <ChevronDown size={13} aria-hidden="true" className="shrink-0 text-muted" />
    </button>
    {open && <div id={optionsId} data-popover
      className="absolute start-0 top-[calc(100%+4px)] z-10 flex max-h-72 w-60 flex-col rounded-lg border border-line bg-surface shadow-popover compact:fixed compact:inset-x-3 compact:top-auto compact:bottom-3 compact:max-h-[60dvh] compact:w-auto">
      {searchLabel && <div className="border-b border-line p-1.5">
        <input type="search" ref={focusSearch} aria-label={searchLabel} placeholder="Search" value={query} className="w-full py-1!"
          onChange={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            if (search && shown[0]) choose(shown[0].value);
          }} />
      </div>}
      <ul className="min-h-0 flex-1 list-none overflow-y-auto p-1" aria-label={optionsLabel}>
        {shown.map((option, index) => <li key={option.value}>
          {option.group && option.group !== shown[index - 1]?.group &&
            <span className="block px-2.5 pt-2 pb-0.5 text-xs font-semibold text-muted">{option.group}</span>}
          <button type="button"
            className="block w-full cursor-pointer rounded-[5px] px-2.5 py-1.5 text-left wrap-anywhere hover:bg-accent aria-[current=true]:bg-accent pointer-coarse:min-h-11"
            aria-current={option.value === value ? "true" : undefined}
            onClick={() => choose(option.value)}>
            {option.name}
          </button>
        </li>)}
        {shown.length === 0 && <li className="px-2.5 py-1.5 text-sm text-muted">No matches</li>}
      </ul>
    </div>}
  </div>;
}
