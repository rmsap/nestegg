import { Button } from "../../../components/ui/button";
import { Field } from "../../../components/ui/field";
import { Panel } from "../../../components/ui/panel";
import { Select } from "../../../components/ui/select";
import { Switch } from "../../../components/ui/switch";
import { database } from "../../../server/db/connection";
import { currentUser } from "../../../server/session";
import { preferences } from "../../../server/users/preferences";
import { SettingsHeading } from "../settings-heading";
import { saveTransactionPreferences } from "./actions";

export default async function TransactionSettingsPage({ searchParams }: {
  searchParams: Promise<{ notice?: string | string[] }>;
}) {
  const { notice } = await searchParams;
  const user = await currentUser();
  const { reviewMode, countPending } = preferences(database(), user.id);
  return <>
    <SettingsHeading current="/settings/transactions" notice={notice} />
    <Panel heading="Transactions">
      <form key={`${reviewMode}${countPending}`} action={saveTransactionPreferences} className="grid max-w-[360px] gap-3">
        <Field label="New transactions to review">
          <Select name="review" defaultValue={reviewMode} options={[
            { value: "uncertain", label: "Uncategorized or unsure" },
            { value: "all", label: "All new" },
            { value: "none", label: "None" },
          ]} />
        </Field>
        <Switch name="pending" label="Count pending transactions in totals" defaultChecked={countPending} />
        <div><Button type="submit" variant="primary" size="sm">Save settings</Button></div>
      </form>
    </Panel>
  </>;
}
