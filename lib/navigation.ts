export type Page = { href: string; label: string };

export const mainPages = [
  { href: "/", label: "Overview" },
  { href: "/accounts", label: "Accounts" },
  { href: "/transactions", label: "Transactions" },
  { href: "/cash-flow", label: "Cash flow" },
  { href: "/reports", label: "Reports" },
  { href: "/budget", label: "Budget" },
  { href: "/recurring", label: "Recurring" },
  { href: "/goals", label: "Goals" },
  { href: "/investments", label: "Investments" },
  { href: "/forecast", label: "Forecast" },
] as const satisfies readonly Page[];

export const footerPages = [
  { href: "/connections", label: "Connections" },
  { href: "/settings", label: "Settings" },
] as const satisfies readonly Page[];

export type PageHref = (typeof mainPages)[number]["href"] | (typeof footerPages)[number]["href"];

export function isCurrentPage(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(href + "/");
}

export const sidebarCookie = "nestegg-sidebar";

export const sidebarPinned = (value: string | undefined) => value === "pinned";
