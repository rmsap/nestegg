import { sessionList } from "../../../server/auth/sessions";
import { database } from "../../../server/db/connection";
import { currentUser } from "../../../server/session";
import { SettingsHeading } from "../settings-heading";
import { ClaimPanel, DevicesPanel, PasswordPanel } from "../sign-in-panels";

export default async function SignInSettingsPage({ searchParams }: { searchParams: Promise<{ notice?: string | string[] }> }) {
  const { notice } = await searchParams;
  const user = await currentUser();
  const now = new Date();
  return <>
    <SettingsHeading current="/settings/sign-in" notice={notice} />
    {user.sessionId === null
      ? <ClaimPanel />
      : <div className="grid items-start gap-4 min-[980px]:grid-cols-2">
        <PasswordPanel />
        <DevicesPanel sessions={sessionList(database(), user.id, now)} currentId={user.sessionId} now={now} />
      </div>}
  </>;
}
