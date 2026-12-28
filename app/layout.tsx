import type { Metadata } from "next";
import { cookies } from "next/headers";
import { connection } from "next/server";
import type { CSSProperties } from "react";
import { Navigation } from "../components/navigation";
import { sidebarCookie, sidebarPinned } from "../lib/navigation";
import { themeVariables } from "../lib/theme";
import { database } from "../server/db/connection";
import { currentUser } from "../server/session";
import { userAppearance } from "../server/users/users";
import "./globals.css";

export const metadata: Metadata = {
  title: "Nestegg",
  description: "A personal budgeting workspace",
};

export default async function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  await connection();
  const user = await currentUser();
  const { color, mode } = userAppearance(database(), user.id);
  const palette = themeVariables(color) as CSSProperties;
  const pinned = sidebarPinned((await cookies()).get(sidebarCookie)?.value);

  return <html lang="en" data-color-mode={mode} style={palette}><body>
    <div className="grid min-h-dvh grid-cols-[auto_minmax(0,1fr)] compact:block">
      <Navigation initialPinned={pinned} />
      <main className="min-w-0 p-[clamp(14px,2.5vw,32px)]"><div className="mx-auto max-w-[1372px]">{children}</div></main>
    </div>
  </body></html>;
}
