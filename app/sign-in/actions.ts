"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { safeNext, signInPath } from "../../lib/auth";
import { signIn as startSession, signOutSession } from "../../server/auth/sign-in";
import { database } from "../../server/db/connection";
import { clearSessionCookie, currentUser, knownDevice, requestDevice, sessionToken, setSessionCookie } from "../../server/session";

export async function signIn(form: FormData) {
  const next = safeNext(form.get("next"));
  const session = startSession(database(), {
    username: form.get("username"), password: form.get("password"),
    device: await requestDevice(), previous: await sessionToken(), known: await knownDevice(),
  });
  if (!session) redirect(signInPath(next, true));
  await setSessionCookie(session.token, session.userId);
  revalidatePath("/", "layout");
  redirect(next);
}

export async function signOut() {
  const user = await currentUser();
  if (user.sessionId !== null) signOutSession(database(), user.id, user.sessionId);
  await clearSessionCookie();
  revalidatePath("/", "layout");
  redirect("/sign-in");
}
