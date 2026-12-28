import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE;

type Rule = { free: number; first: number; longest: number; forget: number };
export const accountRule: Rule = { free: 5, first: 30 * SECOND, longest: 15 * MINUTE, forget: 24 * HOUR };
// Looser, so that failures against other names delay the owner by a minute at most.
export const globalRule: Rule = { free: 20, first: SECOND, longest: MINUTE, forget: HOUR };

export const globalScope = "all";
// Hashed: what a stranger types is never stored.
export const usernameScope = (username: string) => "user:" + createHash("sha256").update(username.trim().toLowerCase()).digest("hex");
export const deviceScope = (userId: number, id: string) => "device:" + createHash("sha256").update(`${userId}.${id}`).digest("hex");
export const passwordChangeScope = (userId: number) => "change:" + userId;

export function blocked(db: DatabaseSync, scope: string, now = new Date()) {
  return Boolean(db.prepare("SELECT 1 FROM sign_in_throttle WHERE scope = ? AND blocked_until > ?").get(scope, now.toISOString()));
}

export function recordFailure(db: DatabaseSync, scope: string, rule: Rule, now = new Date()) {
  const time = now.getTime();
  db.prepare("DELETE FROM sign_in_throttle WHERE last_failure_at < ?").run(new Date(time - accountRule.forget).toISOString());
  const row = db.prepare("SELECT failures, last_failure_at FROM sign_in_throttle WHERE scope = ?").get(scope);
  const failures = row && time - Date.parse(String(row.last_failure_at)) < rule.forget ? Number(row.failures) + 1 : 1;
  const delay = failures < rule.free ? 0 : Math.min(rule.first * 2 ** (failures - rule.free), rule.longest);
  db.prepare(`INSERT INTO sign_in_throttle (scope, failures, blocked_until, last_failure_at) VALUES (?, ?, ?, ?)
    ON CONFLICT (scope) DO UPDATE SET failures = excluded.failures, blocked_until = excluded.blocked_until, last_failure_at = excluded.last_failure_at`)
    .run(scope, failures, new Date(time + delay).toISOString(), now.toISOString());
}

export function clearFailures(db: DatabaseSync, scope: string) {
  db.prepare("DELETE FROM sign_in_throttle WHERE scope = ?").run(scope);
}
