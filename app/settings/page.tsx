import { PageHeading } from "../../components/page-heading";
import { Panel } from "../../components/ui/panel";
import { sessionList } from "../../server/auth/sessions";
import { database } from "../../server/db/connection";
import { currentUser } from "../../server/session";
import { userAppearance } from "../../server/users/users";
import { ClaimPanel, DevicesPanel, PasswordPanel } from "./sign-in-panels";
import { ThemePicker } from "./theme-picker";

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ notice?: string | string[] }> }) {
  const { notice } = await searchParams;
  const user = await currentUser();
  const db = database();
  const { color, mode } = userAppearance(db, user.id);
  const now = new Date();
  return <>
    <PageHeading title="Settings" />
    <div className="grid gap-4">
      {typeof notice === "string" && <p className="rounded-lg bg-accent px-2.5 py-1.5 text-sm" role="status">{notice}</p>}
      <Panel heading="Appearance">
        <ThemePicker key={color + mode} initialColor={color} initialMode={mode} />
      </Panel>
      {user.sessionId === null
        ? <ClaimPanel />
        : <div className="grid items-start gap-4 min-[980px]:grid-cols-2">
          <PasswordPanel />
          <DevicesPanel sessions={sessionList(db, user.id, now)} currentId={user.sessionId} now={now} />
        </div>}
    </div>
  </>;
}
