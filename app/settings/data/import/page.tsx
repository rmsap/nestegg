import { ButtonLink } from "../../../../components/ui/button";
import { currentUser } from "../../../../server/session";
import { SettingsHeading } from "../../settings-heading";
import { ImportWizard } from "./import-wizard";

export const dynamic = "force-dynamic";

export default async function ImportPage({ searchParams }: { searchParams: Promise<{ kind?: string | string[] }> }) {
  await currentUser();
  const kind = (await searchParams).kind === "balances" ? "balances" : "transactions";
  return <>
    <SettingsHeading current="/settings/data" />
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2>{kind === "balances" ? "Import balance history" : "Import transaction history"}</h2>
      <ButtonLink size="sm" href="/settings/data">Cancel</ButtonLink>
    </div>
    <ImportWizard key={kind} kind={kind} />
  </>;
}
