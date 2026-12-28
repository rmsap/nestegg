import { footerPages, mainPages, type PageHref } from "./navigation.ts";

/** The letter typed after g to go to a page. */
export const goKeys: Record<PageHref, string> = {
  "/": "o", "/accounts": "a", "/transactions": "t", "/cash-flow": "c", "/reports": "r", "/budget": "b", "/recurring": "u",
  "/goals": "g", "/investments": "i", "/forecast": "f", "/connections": "n", "/settings": "s",
};

export const goTarget = (letter: string) => (Object.keys(goKeys) as PageHref[]).find((href) => goKeys[href] === letter.toLowerCase()) ?? null;

export type Command = {
  group: "Pages" | "Actions";
  label: string;
  /** Where it goes; without one, it syncs every connection. */
  href?: string;
  keys?: string;
};

const settingsPages = [
  ["Categories", "/settings/categories"], ["Merchants", "/settings/merchants"], ["Tags", "/settings/tags"], ["Rules", "/settings/rules"],
  ["Transaction settings", "/settings/transactions"], ["Sign-in settings", "/settings/sign-in"],
];

export const commands: Command[] = [
  { group: "Actions", label: "Add transaction", href: "/transactions?add=1" },
  { group: "Actions", label: "Add account", href: "/accounts?add=1" },
  { group: "Actions", label: "Add goal", href: "/goals?add=1" },
  { group: "Actions", label: "Add recurring goal", href: "/goals?tab=recurring&add=1" },
  { group: "Actions", label: "Add rule", href: "/settings/rules?add=1" },
  { group: "Actions", label: "Sync all" },
  { group: "Actions", label: "Customize overview", href: "/?customize=1" },
  ...[...mainPages, ...footerPages].map(({ href, label }): Command => ({ group: "Pages", label, href, keys: goKeys[href] })),
  { group: "Pages", label: "Monthly review", href: "/review" },
  ...settingsPages.map(([label, href]): Command => ({ group: "Pages", label, href })),
];

/** Those whose label has every word typed. With nothing typed: the actions, then the main pages. */
export function matchingCommands(query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return commands.filter((command) => command.group === "Actions" || command.keys);
  return commands.filter((command) => words.every((word) => command.label.toLowerCase().includes(word)));
}
