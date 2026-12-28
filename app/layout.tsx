import type { Metadata } from "next";
import { cookies } from "next/headers";
import { connection } from "next/server";
import type { CSSProperties } from "react";
import { Navigation } from "../components/navigation";
import { sidebarCookie, sidebarPinned } from "../lib/navigation";
import { primaryColor, themeVariables } from "../lib/theme";
import { database } from "../server/db/connection";
import { suggestionCount } from "../server/recurring/items";
import { viewer } from "../server/session";
import { userAppearance } from "../server/users/users";
import "./globals.css";

export const metadata: Metadata = {
  title: "Nestegg",
  description: "A personal budgeting workspace",
};

export default async function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  await connection();
  const user = await viewer();
  // A signed-out visitor gets the default look and no navigation.
  const { color, mode } = user ? userAppearance(database(), user.id) : { color: primaryColor(null), mode: "system" };
  const palette = themeVariables(color) as CSSProperties;
  const pinned = sidebarPinned((await cookies()).get(sidebarCookie)?.value);

  return <html lang="en" data-color-mode={mode} style={palette}><body>
    {user ? <div className="grid min-h-dvh grid-cols-[auto_minmax(0,1fr)] compact:block">
      <Navigation initialPinned={pinned} signedIn={user.sessionId !== null}
        suggestions={suggestionCount(database(), user.id)} />
      <main className="min-w-0 p-[clamp(14px,2.5vw,32px)]"><div className="mx-auto max-w-[1372px]">{children}</div></main>
    </div> : <main className="grid min-h-dvh place-items-center p-4">{children}</main>}
  </body></html>;
}
