import { randomBytes } from "node:crypto";
import { sign, verify } from "../secrets.ts";

export type KnownDevice = { userId: number; id: string };

const purpose = "known-device";

/** Marks a browser that has signed in as this user. It never signs anyone in; it only gives them their own failure count. */
export function issueDevice(key: Buffer, userId: number) {
  const data = `${userId}.${randomBytes(16).toString("base64url")}`;
  return `${data}.${sign(key, purpose, data)}`;
}

export function readDevice(key: Buffer, value: string | undefined): KnownDevice | null {
  const match = /^([1-9]\d{0,14})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/.exec(value ?? "");
  if (!match || !verify(key, purpose, `${match[1]}.${match[2]}`, match[3])) return null;
  return { userId: Number(match[1]), id: match[2] };
}
