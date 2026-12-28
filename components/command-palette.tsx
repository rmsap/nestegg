"use client";

import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { startTransition, useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { syncAll } from "../app/accounts/actions";
import { searchRecords } from "../app/search/actions";
import { goTarget, matchingCommands, type Command } from "../lib/commands";
import type { Found } from "../server/search/search";
import { useDialog } from "./ui/use-dialog";

type Option = { group: string; label: string; detail?: string; keys?: string; href?: string };

const typing = "input, textarea, select, [contenteditable=true], [role=combobox], [role=listbox], [data-popover]";

export const openPalette = "nestegg:search";

const keycap = "min-w-5 rounded border border-line bg-inset px-1 text-center font-sans text-xs text-muted uppercase";

/** Cmd or Ctrl K opens search from anywhere; g then a letter goes to a page. */
export function CommandPalette() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const going = useRef(0);

  const onKey = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey) {
      // A dialog already open keeps the keyboard.
      if (!open && document.querySelector("[role=dialog]")) return;
      event.preventDefault();
      setOpen(!open);
      return;
    }
    const started = going.current;
    going.current = 0;
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
    if (document.querySelector("[role=dialog]") || (event.target instanceof Element && event.target.closest(typing))) return;
    const href = started && event.timeStamp - started < 1500 ? goTarget(event.key) : null;
    if (href) {
      event.preventDefault();
      router.push(href);
    } else if (event.key === "g") going.current = event.timeStamp;
  });

  useEffect(() => {
    const show = () => setOpen(true);
    // Capture, so that a page's own single-letter shortcuts see the second key as taken.
    document.addEventListener("keydown", onKey, true);
    window.addEventListener(openPalette, show);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener(openPalette, show);
    };
  }, []);

  return open ? createPortal(<Palette close={() => setOpen(false)} />, document.body) : null;
}

function Palette({ close }: { close: () => void }) {
  const router = useRouter();
  const id = useId();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ query: string; list: Found[]; failed?: boolean }>({ query: "", list: [] });
  const [active, setActive] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = useRef(0);
  const { panelRef, leave, trap } = useDialog(close, "Search");

  function type(value: string) {
    setQuery(value);
    setActive(0);
    clearTimeout(timer.current);
    const request = ++latest.current;
    const text = value.trim();
    if (!text) return setFound({ query: "", list: [] });
    timer.current = setTimeout(async () => {
      try {
        const list = await searchRecords(text);
        if (request === latest.current) setFound({ query: text, list });
      } catch {
        if (request === latest.current) setFound({ query: text, list: [], failed: true });
      }
    }, 180);
  }

  const text = query.trim();
  const options: Option[] = [
    ...matchingCommands(query).map((command: Command) => ({ group: command.group, label: command.label, href: command.href, keys: command.keys })),
    // Results for an earlier spelling stay until the new ones arrive, so the list does not flicker.
    ...(text ? found.list : []),
    ...(text ? [{ group: "Transactions", label: `Search transactions for “${text}”`, href: `/transactions?${new URLSearchParams({ q: text })}` }] : []),
  ];
  // Records first once something is typed: a name is what people type here.
  if (text) options.sort((a, b) => rank(a.group) - rank(b.group));
  const at = Math.min(active, options.length - 1);
  const waiting = text !== "" && found.query !== text;

  function choose(option: Option | undefined) {
    if (!option) return;
    close();
    if (option.href) router.push(option.href);
    else startTransition(() => syncAll());
  }

  function move(event: KeyboardEvent<HTMLInputElement>) {
    const to = event.key === "ArrowDown" ? (at + 1) % options.length
      : event.key === "ArrowUp" ? (at - 1 + options.length) % options.length : null;
    if (to !== null) {
      event.preventDefault();
      setActive(to);
      document.getElementById(`${id}-${to}`)?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      choose(options[at]);
    }
  }

  const groups = [...new Set(options.map((option) => option.group))];

  return <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-4 pt-[12vh] compact:p-0"
    onPointerDown={(event) => { if (event.target === event.currentTarget) leave(); }}>
    <div ref={panelRef} role="dialog" aria-modal="true" aria-label="Search" tabIndex={-1} onKeyDown={trap}
      className="flex max-h-[70vh] w-full max-w-[560px] flex-col overflow-hidden rounded-[14px] border border-line bg-surface shadow-popover compact:h-dvh compact:max-h-none compact:rounded-none compact:border-0">
      <div className="flex items-center gap-2 border-b border-line ps-4 pe-2">
        <Search size={16} className="shrink-0 text-muted" aria-hidden="true" />
        <input role="combobox" aria-label="Search everything" aria-expanded="true" aria-controls={`${id}-list`} aria-autocomplete="list"
          aria-activedescendant={at >= 0 ? `${id}-${at}` : undefined} autoComplete="off" spellCheck={false} maxLength={100}
          placeholder="Accounts, merchants, goals, pages" value={query} onChange={(event) => type(event.currentTarget.value)} onKeyDown={move}
          className="min-w-0 flex-1 border-0! bg-transparent! py-3! outline-none!" />
        <button type="button" onClick={leave} className="cursor-pointer rounded-md px-2 py-1 text-sm text-muted hover:bg-accent pointer-coarse:min-h-11">Close</button>
      </div>
      <p role="status" className="sr-only">{waiting ? "Searching" : `${options.length} results`}</p>
      {found.failed && !waiting && <p className="px-4 py-2 text-sm text-danger">Records could not be searched. Try again</p>}
      {text !== "" && !waiting && !found.failed && found.list.length === 0 && <p className="px-4 pt-3 text-sm text-muted">No matching records</p>}
      <div id={`${id}-list`} role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-y-auto p-2">
        {groups.map((group) => <div key={group} role="group" aria-label={group}>
          <div aria-hidden="true" className="px-2 pt-2 pb-1 text-xs text-muted">{group}</div>
          {options.map((option, index) => option.group === group && <div key={index} id={`${id}-${index}`} role="option" aria-selected={index === at}
            className={`flex cursor-pointer items-center justify-between gap-3 rounded-lg px-2 py-1.5 pointer-coarse:min-h-11 ${index === at ? "bg-accent" : ""}`}
            onPointerMove={() => setActive(index)} onPointerDown={(event) => event.preventDefault()} onClick={() => choose(option)}>
            <span className="min-w-0 truncate">{option.label}</span>
            {option.detail && <span className="shrink-0 text-sm text-muted">{option.detail}</span>}
            {option.keys && <span aria-hidden="true" className="flex shrink-0 gap-1 pointer-coarse:hidden"><kbd className={keycap}>g</kbd><kbd className={keycap}>{option.keys}</kbd></span>}
          </div>)}
        </div>)}
      </div>
    </div>
  </div>;
}

const order = ["Accounts", "Categories", "Merchants", "Tags", "Goals", "Saved reports", "Actions", "Pages", "Transactions"];
const rank = (group: string) => order.indexOf(group);
