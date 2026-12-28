import { redirect } from "next/navigation";
import { Button } from "../../components/ui/button";
import { Field } from "../../components/ui/field";
import { Logo } from "../../components/ui/logo";
import { Panel } from "../../components/ui/panel";
import { safeNext } from "../../lib/auth";
import { passwordRequired } from "../../server/auth/sessions";
import type { ClaimProblem } from "../../server/auth/sign-in";
import { database } from "../../server/db/connection";
import { viewer } from "../../server/session";
import { isProtected } from "../../server/users/users";
import { createSignIn, signIn } from "./actions";

export const dynamic = "force-dynamic";

const problems: Record<ClaimProblem, string> = {
  mismatch: "The passwords do not match",
  username: "Use 3 to 32 letters, numbers, dots, dashes or underscores for the username",
  password: "Use 10 to 200 characters for the password",
};

export default async function SignInPage({ searchParams }: {
  searchParams: Promise<{ next?: string | string[]; failed?: string | string[]; problem?: string | string[] }>;
}) {
  const { next: target, failed, problem } = await searchParams;
  const next = safeNext(target);
  if (await viewer()) redirect(next);
  const unclaimed = passwordRequired() && !isProtected(database());
  return <div className="grid w-full max-w-[360px] gap-4">
    <p className="flex items-center justify-center gap-3 text-[1.25rem] font-semibold tracking-[-.025em]"><Logo />nestegg</p>
    <Panel className="p-6!">
      <h1 className="mb-4">{unclaimed ? "Create your sign-in" : "Sign in"}</h1>
      {unclaimed ? <CreateForm next={next} problem={typeof problem === "string" && Object.hasOwn(problems, problem)
        ? problems[problem as ClaimProblem] : null} /> : <form action={signIn} className="grid gap-3">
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
      </form>}
    </Panel>
    {!unclaimed && <p className="text-center text-sm text-muted">Forgot your password? Run {passwordRequired() ? "docker compose exec nestegg npm run reset-password" : "npm run reset-password"} on the server</p>}
  </div>;
}

function CreateForm({ next, problem }: { next: string; problem: string | null }) {
  return <form action={createSignIn} className="grid gap-3">
    <input type="hidden" name="next" value={next} />
    <Field label="Username">
      <input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false}
        minLength={3} maxLength={32} pattern="[A-Za-z0-9._\-]+" title="Letters, numbers, dots, dashes and underscores" required autoFocus />
    </Field>
    <Field label="Password, at least 10 characters">
      <input type="password" name="password" autoComplete="new-password" minLength={10} maxLength={200} required />
    </Field>
    <Field label="Confirm password">
      <input type="password" name="confirm" autoComplete="new-password" minLength={10} maxLength={200} required />
    </Field>
    {problem && <p role="alert" className="text-sm text-danger">{problem}</p>}
    <Button type="submit" variant="primary" className="mt-1 justify-center pointer-coarse:min-h-11">Create sign-in</Button>
  </form>;
}
