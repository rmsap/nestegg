import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { deviceLabel, pathHeader, secureRequest, sessionCookie, signInPath } from "../lib/auth";
import { absoluteLimit, resolveViewer } from "./auth/sessions";
import { database } from "./db/connection";

export async function sessionToken() {
  return (await cookies()).get(sessionCookie)?.value;
}

/** For the layout and the sign-in page, which must not redirect. Everything else uses currentUser. */
export async function viewer() {
  const token = await sessionToken();
  return resolveViewer(database(), token);
}

export async function currentUser() {
  const user = await viewer();
  if (!user) redirect(signInPath((await headers()).get(pathHeader)));
  return user;
}

export async function requestDevice() {
  return deviceLabel((await headers()).get("user-agent"));
}

export async function setSessionCookie(token: string) {
  const secure = secureRequest((await headers()).get("x-forwarded-proto"));
  // Lives as long as a session ever can; the idle limit is enforced by the server.
  (await cookies()).set(sessionCookie, token, { httpOnly: true, sameSite: "lax", path: "/", secure, maxAge: absoluteLimit / 1000 });
}

export async function clearSessionCookie() {
  (await cookies()).delete(sessionCookie);
}
