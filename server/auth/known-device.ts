import { randomBytes } from "node:crypto";
import { sign, verify } from "../secrets.ts";

export type KnownDevice = { userId: number; version: number; id: string };

const purpose = "known-device";
export const deviceLifetime = 365 * 86_400_000;

/** Marks a browser that has signed in as this user. It never signs anyone in; it only gives them their own failure count. */
export function issueDevice(key: Buffer, user: { id: number; session_version: number }, now = new Date()) {
  const data = [user.id, user.session_version, now.getTime(), randomBytes(16).toString("base64url")].join(".");
  return `${data}.${sign(key, purpose, data)}`;
}

export function readDevice(key: Buffer, value: string | undefined, now = new Date()): KnownDevice | null {
  const match = /^(([1-9]\d{0,14})\.([1-9]\d{0,14})\.(\d{1,15})\.([A-Za-z0-9_-]{22}))\.([A-Za-z0-9_-]{43})$/.exec(value ?? "");
  if (!match || !verify(key, purpose, match[1], match[6])) return null;
  const age = now.getTime() - Number(match[4]);
  if (age < 0 || age >= deviceLifetime) return null;
  return { userId: Number(match[2]), version: Number(match[3]), id: match[5] };
}
