"use client";

import { ArrowLeftRight, ChartColumn, ChartPie, ChartSpline, Landmark, LayoutDashboard, Link2, LogOut, Menu, PanelLeftClose, PanelLeftOpen, Repeat, Search, Settings, Target, TrendingUp, Wallet, X, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { signOut } from "../app/sign-in/actions";
import { CommandPalette, openPalette } from "./command-palette";
import { Logo } from "./ui/logo";
import { footerPages, isCurrentPage, mainPages, sidebarCookie, type Page, type PageHref } from "../lib/navigation";

const icons: Record<PageHref, LucideIcon> = {
  "/": LayoutDashboard, "/accounts": Landmark, "/transactions": ArrowLeftRight, "/cash-flow": ChartColumn, "/reports": ChartPie, "/budget": Wallet, "/recurring": Repeat, "/goals": Target, "/investments": TrendingUp, "/forecast": ChartSpline,
  "/connections": Link2, "/settings": Settings,
};

const item = "flex min-h-10 w-full min-w-0 items-center gap-3 overflow-hidden rounded-lg px-3 font-medium text-ink hover:bg-accent aria-[current=page]:bg-accent pointer-coarse:min-h-11";

export function Navigation({ initialPinned, signedIn, suggestions }: {
  initialPinned: boolean;
  signedIn: boolean;
  /** Recurring items waiting for an answer. */
  suggestions: number;
}) {
  const pathname = usePathname();
  const [pinned, setPinned] = useState(initialPinned);
  // The page the phone menu was opened on, so that moving to another page closes it.
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  const open = openedOn === pathname;

  function pin() {
    document.cookie = `${sidebarCookie}=${pinned ? "" : "pinned"}; path=/; max-age=${pinned ? 0 : 31_536_000}; samesite=lax`;
    setPinned(!pinned);
  }

  const search = () => window.dispatchEvent(new Event(openPalette));

  const links = (pages: readonly (Page & { href: PageHref })[]) => pages.map(({ href, label }) => {
    const Icon = icons[href];
    const count = href === "/recurring" ? suggestions : 0;
    return <li key={href} className="relative min-w-0">
      <Link href={href} aria-label={label} aria-describedby={count ? "recurring-count" : undefined} className={item} aria-current={isCurrentPage(pathname, href) ? "page" : undefined}
        onClick={() => setOpenedOn(null)}>
        <Icon size={20} className="shrink-0" aria-hidden="true" />
        <span aria-hidden="true" className="whitespace-nowrap">{label}</span>
        {count > 0 && <span aria-hidden="true" className="absolute top-1 left-7 min-w-4 rounded-full border border-line bg-surface px-1 text-center text-[.65rem] leading-4 tabular-nums">{count}</span>}
      </Link>
      {count > 0 && <span id="recurring-count" className="sr-only">{count} to review</span>}
    </li>;
  });

  const width = pinned ? "w-[210px]" : "w-[68px] transition-[width] duration-150 hover:w-[210px] hover:delay-750 has-[:focus-visible]:w-[210px] has-[:focus-visible]:delay-0 motion-reduce:duration-0";
  const PinIcon = pinned ? PanelLeftClose : PanelLeftOpen;

  // An expired session can reach the sign-in page with this layout still mounted.
  if (pathname === "/sign-in") return <div />;

  return <aside className={`sticky top-0 flex h-dvh flex-col overflow-x-hidden overflow-y-auto border-e border-line bg-sidebar px-3 py-4 compact:static compact:h-auto compact:w-full! compact:border-e-0 compact:border-b compact:py-2 ${width}`}
    onKeyDown={(event) => {
      if (event.key !== "Escape" || !open) return;
      setOpenedOn(null);
      event.currentTarget.querySelector<HTMLButtonElement>("[aria-controls=main-navigation]")?.focus();
    }}>
    <div className="flex items-center justify-between gap-3">
      <Link href="/" aria-label="Nestegg home" onClick={() => setOpenedOn(null)}
        className="flex min-h-11 min-w-0 items-center gap-3 overflow-hidden px-[6px] text-[1.25rem] font-semibold tracking-[-.025em] text-ink">
        <Logo />
        <span aria-hidden="true" className="whitespace-nowrap">nestegg</span>
      </Link>
      <button type="button" aria-label="Search everything" onClick={search}
        className="ms-auto hidden size-11 shrink-0 cursor-pointer place-items-center rounded-lg hover:bg-accent compact:grid">
        <Search size={20} aria-hidden="true" />
      </button>
      <button type="button" aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} aria-controls="main-navigation"
        className="hidden size-11 shrink-0 cursor-pointer place-items-center rounded-lg hover:bg-accent compact:grid"
        onClick={() => setOpenedOn(open ? null : pathname)}>
        {open ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
      </button>
    </div>
    <nav id="main-navigation" aria-label="Main navigation" className={`mt-4 flex flex-1 flex-col justify-between gap-4 compact:mt-2 compact:gap-2 ${open ? "" : "compact:hidden"}`}>
      <ul className="grid grid-cols-[minmax(0,1fr)] gap-1">
        <li className="min-w-0 compact:hidden">
          <button type="button" aria-label="Search everything" title="Search (Ctrl K)" aria-keyshortcuts="Meta+K Control+K" className={`${item} cursor-pointer`} onClick={search}>
            <Search size={20} className="shrink-0" aria-hidden="true" />
            <span aria-hidden="true" className="whitespace-nowrap">Search</span>
          </button>
        </li>
        {links(mainPages)}
      </ul>
      <ul className="grid grid-cols-[minmax(0,1fr)] gap-1 compact:border-t compact:border-line compact:pt-2">
        {links(footerPages)}
        {signedIn && <li className="min-w-0">
          <form action={signOut}>
            <button type="submit" aria-label="Sign out" className={`${item} cursor-pointer`}>
              <LogOut size={20} className="shrink-0" aria-hidden="true" />
              <span aria-hidden="true" className="whitespace-nowrap">Sign out</span>
            </button>
          </form>
        </li>}
        <li className="compact:hidden">
          <button type="button" aria-label="Keep sidebar open" aria-pressed={pinned} title={pinned ? "Collapse sidebar" : "Keep sidebar open"}
            className={`${item} cursor-pointer text-muted!`} onClick={pin}>
            <PinIcon size={20} className="shrink-0" aria-hidden="true" />
            <span aria-hidden="true" className="whitespace-nowrap">Keep open</span>
          </button>
        </li>
      </ul>
    </nav>
    <CommandPalette />
  </aside>;
}
