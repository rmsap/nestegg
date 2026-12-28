import { Panel } from "../../components/ui/panel";
import { ago, dateTime } from "../../lib/dates";
import { passwordRequired } from "../../server/auth/sessions";
import { releaseUrl, type updateStatus } from "../../server/updates/updates";
import { CheckSwitch, CopyCommand } from "./updates-controls";

export function UpdatesPanel({ status }: { status: ReturnType<typeof updateStatus> }) {
  const { version, enabled, latest, available, checkedAt, failed } = status;
  return <Panel heading="Updates" className="mt-3">
    {!version ? <>
      <p>Development build</p>
      <p className="text-sm text-muted">It does not check for updates</p>
    </> : <div className="grid gap-3">
      <div>
        <p className="tabular-nums">Version {version}</p>
        {enabled && <>
          {available
            ? <p className="font-medium tabular-nums">Version {available} is available · <a href={releaseUrl(available)} target="_blank" rel="noopener noreferrer">What&apos;s new</a></p>
            : (latest || !checkedAt) && <p>{latest ? "Up to date" : "Not checked yet"}</p>}
          {checkedAt && <p className="text-sm text-muted" title={dateTime(checkedAt)}>
            {failed ? `The last check, ${ago(checkedAt)}, did not work` : `Last checked ${ago(checkedAt)}`}
          </p>}
        </>}
      </div>
      {available && passwordRequired() && <CopyCommand command="docker compose pull && docker compose up -d" />}
      <div>
        <CheckSwitch enabled={enabled} />
        <p className="text-sm text-muted">Asks GitHub once a day and sends nothing about you</p>
      </div>
    </div>}
  </Panel>;
}
