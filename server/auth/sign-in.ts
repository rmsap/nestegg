import type { DatabaseSync } from "node:sqlite";
import { recordEvent } from "../events.ts";
import { AccountError, authenticate, claimUser, isProtected, setPassword, verifyPassword, WrongPasswordError } from "../users/users.ts";
import type { KnownDevice } from "./known-device.ts";
import { createSession, hashToken, revokeOtherSessions, revokeSession } from "./sessions.ts";
import {
  accountRule, blocked, clearFailures, deviceScope, globalRule, globalScope, passwordChangeScope, recordFailure, usernameScope,
} from "./throttle.ts";

// Nothing here awaits, so no other request can slip between the throttle check and its count.
export function signIn(db: DatabaseSync, input: { username: unknown; password: unknown; device: string; previous?: string; known?: KnownDevice | null }, now = new Date()) {
  const username = typeof input.username === "string" ? input.username.trim() : "";
  const password = typeof input.password === "string" ? input.password : "";
  if (!username || !password || username.length > 64 || password.length > 200) return null;
  const owner = db.prepare("SELECT id, session_version FROM users WHERE username = ?").get(username);
  // Guesses from elsewhere must not keep the owner out, so a browser that has signed in before is counted alone.
  const known = input.known && owner && Number(owner.id) === input.known.userId &&
    Number(owner.session_version) === input.known.version ? input.known : null;
  const scope = known ? deviceScope(known.userId, known.id) : usernameScope(username);
  if ((!known && blocked(db, globalScope, now)) || blocked(db, scope, now)) return null;
  const user = authenticate(db, username, password);
  if (!user) {
    recordFailure(db, scope, accountRule, now);
    if (!known) recordFailure(db, globalScope, globalRule, now);
    recordEvent(db, {
      severity: "warning", type: "auth.sign_in_failed", actor: "system", message: "Failed sign-in",
      userId: owner ? Number(owner.id) : undefined,
    });
    return null;
  }
  clearFailures(db, scope);
  if (input.previous) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(input.previous));
  const session = createSession(db, user.id, input.device, now);
  recordEvent(db, { severity: "info", type: "auth.signed_in", actor: "owner", userId: user.id, message: "Signed in", detail: { device: input.device } });
  return { ...session, userId: user.id };
}

export type ClaimProblem = "mismatch" | "username" | "password";

/**
 * Gives the first user a sign-in from the signed-out page. Returns "closed" unless a password is required and nobody has one;
 * claimUser checks that again inside its transaction, so of two claims one wins.
 */
export function claimFirstUser(db: DatabaseSync, input: { username: unknown; password: unknown; confirm: unknown; device: string },
  required: boolean, now = new Date()) {
  if (!required || isProtected(db)) return "closed" as const;
  const username = typeof input.username === "string" ? input.username : "";
  const password = typeof input.password === "string" ? input.password : "";
  if (password !== input.confirm) return "mismatch" as const;
  const user = db.prepare("SELECT id FROM users ORDER BY id LIMIT 1").get();
  if (!user) throw new Error("No user exists");
  const userId = Number(user.id);
  try {
    claimUser(db, userId, { username, password });
  } catch (error) {
    if (!(error instanceof AccountError)) throw error;
    if (isProtected(db)) return "closed" as const;
    return error.message.startsWith("Username") ? "username" as const : "password" as const;
  }
  return { ...createSession(db, userId, input.device, now), userId };
}

/** Ends one of the user's own sessions; another user's is treated as missing. */
export function signOutSession(db: DatabaseSync, userId: number, sessionId: number) {
  if (!revokeSession(db, userId, sessionId)) return false;
  recordEvent(db, { severity: "info", type: "auth.signed_out", actor: "owner", userId, message: "Signed out" });
  return true;
}

export function signOutOthers(db: DatabaseSync, userId: number, keepId: number) {
  const ended = revokeOtherSessions(db, userId, keepId);
  if (ended) recordEvent(db, { severity: "info", type: "auth.signed_out", actor: "owner", userId, message: "Other devices signed out" });
  return ended;
}

/** Ends every session and returns a fresh one for the device that made the change. */
export function changePassword(db: DatabaseSync, userId: number, input: { current: string; next: string; confirm: string; device: string }, now = new Date()) {
  if (input.next !== input.confirm) throw new AccountError("The new passwords do not match");
  const scope = passwordChangeScope(userId);
  if (blocked(db, scope, now)) throw new AccountError("Too many attempts. Wait a few minutes and try again");
  try {
    setPassword(db, userId, input.current, input.next);
  } catch (error) {
    if (error instanceof WrongPasswordError) recordFailure(db, scope, accountRule, now);
    throw error;
  }
  clearFailures(db, scope);
  db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
  return createSession(db, userId, input.device, now);
}

/** What deleting all data asks for: the word typed out, and the password when there is one. */
export function checkErase(db: DatabaseSync, userId: number, input: { confirm: string; password: string }, now = new Date()) {
  if (input.confirm.trim().toLowerCase() !== "delete") throw new AccountError("Type delete to confirm");
  const hash = db.prepare("SELECT password_hash FROM users WHERE id = ?").get(userId)?.password_hash;
  if (!hash) return;
  const scope = passwordChangeScope(userId);
  if (blocked(db, scope, now)) throw new AccountError("Too many attempts. Wait a few minutes and try again");
  if (!verifyPassword(input.password, hash)) {
    recordFailure(db, scope, accountRule, now);
    throw new WrongPasswordError("The password is not correct");
  }
  clearFailures(db, scope);
}
