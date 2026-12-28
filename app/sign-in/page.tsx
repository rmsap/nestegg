import { redirect } from "next/navigation";
import { Button } from "../../components/ui/button";
import { Field } from "../../components/ui/field";
import { Logo } from "../../components/ui/logo";
import { Panel } from "../../components/ui/panel";
import { safeNext } from "../../lib/auth";
import { viewer } from "../../server/session";
import { signIn } from "./actions";

export const dynamic = "force-dynamic";

export default async function SignInPage({ searchParams }: {
  searchParams: Promise<{ next?: string | string[]; failed?: string | string[] }>;
}) {
  const { next: target, failed } = await searchParams;
  const next = safeNext(target);
  if (await viewer()) redirect(next);
  return <div className="grid w-full max-w-[360px] gap-4">
    <p className="flex items-center justify-center gap-3 text-[1.25rem] font-semibold tracking-[-.025em]"><Logo />nestegg</p>
    <Panel className="p-6!">
      <h1 className="mb-4">Sign in</h1>
      <form action={signIn} className="grid gap-3">
        <input type="hidden" name="next" value={next} />
        <Field label="Username">
          <input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={64} required autoFocus />
        </Field>
        <Field label="Password">
          <input type="password" name="password" autoComplete="current-password" maxLength={200} required />
        </Field>
        {failed && <p role="alert" className="text-sm text-danger">
          Could not sign in. Check your username and password, or wait a few minutes and try again
        </p>}
        <Button type="submit" variant="primary" className="mt-1 justify-center pointer-coarse:min-h-11">Sign in</Button>
      </form>
    </Panel>
    <p className="text-center text-sm text-muted">Forgot your password? Run npm run reset-password on the server</p>
  </div>;
}
