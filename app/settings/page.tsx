import { Panel } from "../../components/ui/panel";
import { database } from "../../server/db/connection";
import { currentUser } from "../../server/session";
import { updateStatus } from "../../server/updates/updates";
import { userAppearance } from "../../server/users/users";
import { SettingsHeading } from "./settings-heading";
import { ThemePicker } from "./theme-picker";
import { UpdatesPanel } from "./updates-panel";

export default async function AppearancePage() {
  const user = await currentUser();
  const { color, mode } = userAppearance(database(), user.id);
  return <>
    <SettingsHeading current="/settings" />
    <Panel heading="Appearance">
      <ThemePicker key={color + mode} initialColor={color} initialMode={mode} />
    </Panel>
    <UpdatesPanel status={updateStatus(database(), user.id, process.env.NESTEGG_VERSION)} />
  </>;
}
