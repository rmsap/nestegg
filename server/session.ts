import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { deviceCookie, deviceLabel, pathHeader, secureRequest, sessionCookie, signInPath } from "../lib/auth";
import { issueDevice, readDevice } from "./auth/known-device";
import { absoluteLimit, resolveViewer } from "./auth/sessions";
import { database } from "./db/connection";
import { secretKey } from "./secret-key";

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

export async function knownDevice() {
  return readDevice(secretKey(), (await cookies()).get(deviceCookie)?.value);
}

export async function setSessionCookie(token: string, userId: number) {
  const secure = secureRequest((await headers()).get("x-forwarded-proto"));
  // Lives as long as a session ever can; the idle limit is enforced by the server.
  const store = await cookies(), options = { httpOnly: true, sameSite: "lax", path: "/", secure } as const;
  store.set(sessionCookie, token, { ...options, maxAge: absoluteLimit / 1000 });
  store.set(deviceCookie, issueDevice(secretKey(), userId), { ...options, maxAge: 31_536_000 });
}

export async function clearSessionCookie() {
  (await cookies()).delete(sessionCookie);
}
