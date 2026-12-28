import { Download, Upload } from "lucide-react";
import { Button, ButtonLink, buttonClass } from "../../../components/ui/button";
import { Field } from "../../../components/ui/field";
import { Modal } from "../../../components/ui/modal";
import { Panel } from "../../../components/ui/panel";
import { dateTime } from "../../../lib/dates";
import { listImports } from "../../../server/data/import";
import { database } from "../../../server/db/connection";
import { currentUser } from "../../../server/session";
import { SettingsHeading } from "../settings-heading";
import { deleteEverything, undo } from "./actions";

export const dynamic = "force-dynamic";

const downloads = [
  { href: "/settings/data/export/transactions?hidden=all", label: "Transactions (CSV)" },
  { href: "/settings/data/export/balances", label: "Balances (CSV)" },
  { href: "/settings/data/export/archive", label: "Everything (JSON)" },
];

export default async function DataPage({ searchParams }: {
  searchParams: Promise<{ erase?: string | string[]; notice?: string | string[] }>;
}) {
  const params = await searchParams;
  const user = await currentUser();
  const db = database();
  const imports = listImports(db, user.id);
  const protectedUser = Boolean(db.prepare("SELECT 1 FROM users WHERE id = ? AND password_hash IS NOT NULL").get(user.id));
  const erasing = params.erase === "1";
  const small = buttonClass({ size: "sm", className: "text-ink! no-underline" });

  return <>
    <SettingsHeading current="/settings/data" notice={erasing ? undefined : params.notice} />
    <div className="grid gap-4">
      <Panel heading="Export">
        <p className="mb-3 text-sm text-muted">Passwords, bank credentials and provider keys are never included</p>
        <div className="flex flex-wrap gap-2">
          {downloads.map((item) => <a key={item.href} href={item.href} download className={small}>
            <Download size={14} aria-hidden="true" />{item.label}
          </a>)}
        </div>
      </Panel>

      <Panel heading="Import history">
        <p className="mb-3 text-sm text-muted">A one-time copy of past records from another app, read from a CSV file. New activity still arrives through Connections</p>
        <div className="flex flex-wrap gap-2">
          <ButtonLink size="sm" href="/settings/data/import?kind=transactions"><Upload size={14} aria-hidden="true" />Import transactions</ButtonLink>
          <ButtonLink size="sm" href="/settings/data/import?kind=balances"><Upload size={14} aria-hidden="true" />Import balances</ButtonLink>
        </div>
        {imports.length > 0 && <ul aria-label="Past imports" className="mt-3 divide-y divide-line border-t border-line">
          {imports.map((item) => {
            const noun = item.kind === "balances" ? "balance" : "transaction";
            return <li key={item.id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-2">
              <div className="min-w-0">
                <p className="font-medium wrap-anywhere">{item.file_name}</p>
                <p className="text-sm text-muted">{item.row_count.toLocaleString("en-US")} {noun}{item.row_count === 1 ? "" : "s"}, {dateTime(item.created_at)}</p>
              </div>
              <details className="text-sm">
                <summary aria-label={`Undo import of ${item.file_name}`} className={small + " list-none"}>Undo</summary>
                <form action={undo} className="mt-2 grid max-w-[32ch] justify-items-start gap-2">
                  <input type="hidden" name="import" value={item.id} />
                  <p>Removes what this file added, including later edits to those rows</p>
                  <Button type="submit" size="sm" variant="danger">Remove imported rows</Button>
                </form>
              </details>
            </li>;
          })}
        </ul>}
      </Panel>

      <Panel heading="Delete all data">
        <p className="mb-3 text-sm text-muted">Removes accounts, transactions, connections, budgets, goals and settings. Your sign-in stays</p>
        <ButtonLink size="sm" scroll={false} href="/settings/data?erase=1" className="text-danger!">Delete all data</ButtonLink>
      </Panel>
    </div>

    {erasing && <Modal title="Delete all data" closeHref="/settings/data">
      <form action={deleteEverything} className="grid gap-3">
        {typeof params.notice === "string" && <p className="text-sm text-danger" role="alert">{params.notice}</p>}
        <p className="text-sm">This cannot be undone. Export first if you may want any of it back</p>
        <Field label="Type delete to confirm"><input name="confirm" required autoComplete="off" autoCapitalize="none" /></Field>
        {protectedUser && <Field label="Password"><input name="password" type="password" required autoComplete="current-password" maxLength={200} /></Field>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="danger">Delete everything</Button>
          <ButtonLink href="/settings/data">Cancel</ButtonLink>
        </div>
      </form>
    </Modal>}
  </>;
}
