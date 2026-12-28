import { createHash, randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { isProtected } from "../users/users.ts";

const HOUR = 3_600_000, DAY = 24 * HOUR;
export const idleLimit = 30 * DAY;
export const absoluteLimit = 90 * DAY;

export type SessionRow = { id: number; device: string; created_at: string; last_seen_at: string };
export type Viewer = { id: number; sessionId: number | null };

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const iso = (time: number) => new Date(time).toISOString();

export function createSession(db: DatabaseSync, userId: number, device: string, now = new Date()) {
  const token = randomBytes(32).toString("base64url");
  const time = now.getTime();
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(iso(time));
  const row = db.prepare(`INSERT INTO sessions (user_id, token_hash, session_version, created_at, last_seen_at, expires_at, user_agent)
    SELECT id, ?, session_version, ?, ?, ?, ? FROM users WHERE id = ? RETURNING id`)
    .get(hashToken(token), iso(time), iso(time), iso(time + idleLimit), device.slice(0, 80), userId);
  if (!row) throw new Error("User not found");
  return { token, id: Number(row.id) };
}

export function findSession(db: DatabaseSync, token: string | undefined, now = new Date()) {
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const row = db.prepare(`SELECT s.id, s.user_id, s.created_at, s.last_seen_at, s.expires_at FROM sessions s
    JOIN users u ON u.id = s.user_id AND u.session_version = s.session_version AND u.password_hash IS NOT NULL
    WHERE s.token_hash = ?`).get(hashToken(token));
  if (!row) return null;
  const time = now.getTime();
  const end = Date.parse(String(row.created_at)) + absoluteLimit;
  if (time >= Date.parse(String(row.expires_at)) || time >= end) return null;
  if (time - Date.parse(String(row.last_seen_at)) >= HOUR) {
    db.prepare("UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?")
      .run(iso(time), iso(Math.min(time + idleLimit, end)), row.id);
  }
  return { id: Number(row.id), userId: Number(row.user_id) };
}

/** Set by the container image: an instance on a network shows nothing until it has a password. */
export const passwordRequired = () => process.env.NESTEGG_REQUIRE_PASSWORD === "1";

/** Who a request acts as: the session's user or nobody, or the first user while nobody has a password and none is required. */
export function resolveViewer(db: DatabaseSync, token: string | undefined, now = new Date(), required = passwordRequired()): Viewer | null {
  if (!isProtected(db)) {
    if (required) return null;
    const row = db.prepare("SELECT id FROM users ORDER BY id LIMIT 1").get();
    if (!row) throw new Error("No user exists");
    return { id: Number(row.id), sessionId: null };
  }
  const session = findSession(db, token, now);
  return session && { id: session.userId, sessionId: session.id };
}

export function sessionList(db: DatabaseSync, userId: number, now = new Date()) {
  return db.prepare(`SELECT s.id, s.user_agent AS device, s.created_at, s.last_seen_at FROM sessions s
    JOIN users u ON u.id = s.user_id AND u.session_version = s.session_version
    WHERE s.user_id = ? AND s.expires_at > ? ORDER BY s.last_seen_at DESC, s.id DESC`)
    .all(userId, now.toISOString()).map((row) => ({ ...row })) as SessionRow[];
}

export function revokeSession(db: DatabaseSync, userId: number, sessionId: number) {
  return db.prepare("DELETE FROM sessions WHERE id = ? AND user_id = ?").run(sessionId, userId).changes > 0;
}

export function revokeOtherSessions(db: DatabaseSync, userId: number, keepId: number) {
  return Number(db.prepare("DELETE FROM sessions WHERE user_id = ? AND id != ?").run(userId, keepId).changes);
}
