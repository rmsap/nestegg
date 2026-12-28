import { Button } from "../../components/ui/button";
import { Chip } from "../../components/ui/chip";
import { Field } from "../../components/ui/field";
import { Panel } from "../../components/ui/panel";
import { ago, dateTime } from "../../lib/dates";
import type { SessionRow } from "../../server/auth/sessions";
import { changeOwnPassword, setUpSignIn, signOutDevice, signOutOtherDevices } from "./actions";

const form = "grid max-w-[320px] gap-3";

function PasswordInput({ label, name, current = false }: { label: string; name: string; current?: boolean }) {
  return <Field label={label}>
    <input type="password" name={name} autoComplete={current ? "current-password" : "new-password"}
      minLength={current ? undefined : 10} maxLength={200} required />
  </Field>;
}

export function ClaimPanel() {
  return <Panel heading="Sign-in">
    <p className="mb-3 text-sm text-muted">Anyone who can open this app can see it</p>
    <form action={setUpSignIn} className={form}>
      <Field label="Username">
        <input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false}
          minLength={3} maxLength={32} pattern="[A-Za-z0-9._\-]+" title="Letters, numbers, dots, dashes and underscores" required />
      </Field>
      <PasswordInput label="Password, at least 10 characters" name="password" />
      <PasswordInput label="Confirm password" name="confirm" />
      <div><Button type="submit" variant="primary">Turn on sign-in</Button></div>
    </form>
  </Panel>;
}

export function PasswordPanel() {
  return <Panel heading="Password">
    <form action={changeOwnPassword} className={form}>
      <PasswordInput label="Current password" name="current" current />
      <PasswordInput label="New password, at least 10 characters" name="next" />
      <PasswordInput label="Confirm new password" name="confirm" />
      <div><Button type="submit" variant="primary">Change password</Button></div>
    </form>
  </Panel>;
}

export function DevicesPanel({ sessions, currentId, now }: { sessions: SessionRow[]; currentId: number; now: Date }) {
  return <Panel heading="Signed-in devices">
    <ul className="divide-y divide-line">
      {sessions.map((session) => <li key={session.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
        <div className="min-w-0 wrap-anywhere">
          <span>{session.device}</span>
          {session.id === currentId && <>{" "}<Chip>This device</Chip></>}
          <p className="text-sm text-muted tabular-nums" title={dateTime(session.last_seen_at)}>Active {ago(session.last_seen_at, now)}</p>
        </div>
        <form action={signOutDevice}>
          <input type="hidden" name="session" value={session.id} />
          <Button type="submit" size="sm" aria-label={`Sign out ${session.device}${session.id === currentId ? ", this device" : ""}`}>Sign out</Button>
        </form>
      </li>)}
    </ul>
    {sessions.length > 1 && <form action={signOutOtherDevices} className="mt-3">
      <Button type="submit" size="sm">Sign out other devices</Button>
    </form>}
  </Panel>;
}
