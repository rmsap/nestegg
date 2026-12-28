import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { recentEvents } from "../connections/queries.ts";
import { initialize, migrations } from "../db/migrations.ts";
import { authenticate, claimUser, createUser, deleteUser, isProtected, resetPassword } from "../users/users.ts";
import {
  absoluteLimit, createSession, findSession, hashToken, idleLimit, resolveViewer, revokeSession, sessionList,
} from "./sessions.ts";
import { deviceLifetime, issueDevice, readDevice } from "./known-device.ts";
import { changePassword, claimFirstUser, signIn, signOutOthers, signOutSession } from "./sign-in.ts";
import { blocked, globalScope, usernameScope } from "./throttle.ts";

const PASSWORD = "correct horse battery";
const NEXT = "another long password";
const T0 = new Date("2026-11-10T12:00:00.000Z");
const HOUR = 3_600_000, DAY = 24 * HOUR;
const at = (milliseconds) => new Date(T0.getTime() + milliseconds);

const rows = (db, sql, ...args) => db.prepare(sql).all(...args).map((row) => ({ ...row }));
const count = (db, sql, ...args) => Number(db.prepare(sql).get(...args).n);

function open(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  return db;
}

function claimed(t) {
  const db = open(t);
  claimUser(db, 1, { username: "owner", password: PASSWORD });
  return db;
}

const attempt = (db, username, password, now = T0, extra = {}) =>
  signIn(db, { username, password, device: "Chrome on macOS", ...extra }, now);

test("an unprotected instance acts as the first user and a protected one needs a session", (t) => {
  const db = open(t);
  assert.equal(isProtected(db), false);
  assert.deepEqual(resolveViewer(db, undefined, T0), { id: 1, sessionId: null });
  claimUser(db, 1, { username: "owner", password: PASSWORD });
  assert.equal(isProtected(db), true);
  assert.equal(resolveViewer(db, undefined, T0), null);
  assert.equal(resolveViewer(db, "x".repeat(43), T0), null);
  const session = createSession(db, 1, "Chrome on macOS", T0);
  assert.deepEqual(resolveViewer(db, session.token, T0), { id: 1, sessionId: session.id });
});

test("a second user with a password protects the instance from anonymous use", (t) => {
  const db = open(t);
  createUser(db, { username: "partner", password: PASSWORD });
  assert.equal(resolveViewer(db, undefined, T0), null);
  assert.throws(() => claimUser(db, 1, { username: "owner", password: PASSWORD }), /already set up/);
});

test("the instance can be claimed once", (t) => {
  const db = claimed(t);
  assert.throws(() => claimUser(db, 1, { username: "intruder", password: NEXT }), /already set up/);
  assert.equal(authenticate(db, "intruder", NEXT), null);
  assert.equal(authenticate(db, "OWNER", PASSWORD).id, 1);
});

test("a claim with a bad username or password changes nothing", (t) => {
  const db = open(t);
  assert.throws(() => claimUser(db, 1, { username: "ab", password: PASSWORD }), /Username/);
  assert.throws(() => claimUser(db, 1, { username: "owner", password: "short" }), /Password/);
  assert.equal(isProtected(db), false);
});

test("the token is stored only as its hash and never reaches an event", (t) => {
  const db = claimed(t);
  const { token } = attempt(db, "owner", PASSWORD);
  assert.equal(Buffer.from(token, "base64url").length, 32);
  assert.equal(rows(db, "SELECT token_hash FROM sessions")[0].token_hash, hashToken(token));
  const stored = JSON.stringify([rows(db, "SELECT * FROM sessions"), rows(db, "SELECT * FROM events"), rows(db, "SELECT * FROM users")]);
  assert.ok(!stored.includes(token));
  assert.ok(!stored.includes(PASSWORD));
});

test("a session expires after 30 idle days and slides while it is used", (t) => {
  const db = claimed(t);
  const idle = createSession(db, 1, "a", T0);
  assert.ok(findSession(db, idle.token, at(idleLimit - 1)));
  const other = createSession(db, 1, "b", T0);
  assert.equal(findSession(db, other.token, at(idleLimit)), null);
  const used = createSession(db, 1, "c", T0);
  assert.ok(findSession(db, used.token, at(20 * DAY)));
  assert.ok(findSession(db, used.token, at(45 * DAY)));
});

test("a session ends after 90 days however often it is used", (t) => {
  const db = claimed(t);
  const { token } = createSession(db, 1, "a", T0);
  for (let day = 25; day < 90; day += 25) assert.ok(findSession(db, token, at(day * DAY)), String(day));
  assert.ok(findSession(db, token, at(absoluteLimit - 1)));
  assert.equal(findSession(db, token, at(absoluteLimit)), null);
});

test("last seen is written at most hourly", (t) => {
  const db = claimed(t);
  const { token } = createSession(db, 1, "a", T0);
  const seen = () => db.prepare("SELECT last_seen_at FROM sessions").get().last_seen_at;
  findSession(db, token, at(HOUR - 1));
  assert.equal(seen(), T0.toISOString());
  findSession(db, token, at(HOUR));
  assert.equal(seen(), at(HOUR).toISOString());
});

test("signing in drops the session the browser already held", (t) => {
  const db = claimed(t);
  const first = attempt(db, "owner", PASSWORD);
  const second = attempt(db, "owner", PASSWORD, T0, { previous: first.token });
  assert.equal(findSession(db, first.token, T0), null);
  assert.ok(findSession(db, second.token, T0));
});

test("changing the password ends every other session and replaces the current token", (t) => {
  const db = claimed(t);
  const here = attempt(db, "owner", PASSWORD);
  const there = attempt(db, "owner", PASSWORD);
  const input = { current: PASSWORD, next: NEXT, confirm: NEXT, device: "a" };
  assert.throws(() => changePassword(db, 1, { ...input, confirm: "different one" }, T0), /do not match/);
  assert.throws(() => changePassword(db, 1, { ...input, current: "wrong password" }, T0), /not correct/);
  assert.ok(findSession(db, there.token, T0));
  const fresh = changePassword(db, 1, input, T0);
  assert.equal(findSession(db, here.token, T0), null);
  assert.equal(findSession(db, there.token, T0), null);
  assert.ok(findSession(db, fresh.token, T0));
  assert.equal(sessionList(db, 1, T0).length, 1);
  assert.equal(attempt(db, "owner", PASSWORD), null);
});

test("a session made under an older password is refused even if its row survives", (t) => {
  const db = claimed(t);
  const { token } = createSession(db, 1, "a", T0);
  db.exec("UPDATE users SET session_version = session_version + 1");
  assert.equal(findSession(db, token, T0), null);
  assert.deepEqual(sessionList(db, 1, T0), []);
});

test("guessing the current password from a signed-in device is throttled", (t) => {
  const db = claimed(t);
  const input = { current: "wrong password", next: NEXT, confirm: NEXT, device: "a" };
  for (let i = 0; i < 5; i++) assert.throws(() => changePassword(db, 1, input, T0), /not correct/);
  assert.throws(() => changePassword(db, 1, { ...input, current: PASSWORD }, T0), /Too many attempts/);
  assert.ok(changePassword(db, 1, { ...input, current: PASSWORD }, at(30_000)));
});

test("five failures start a delay that doubles up to 15 minutes, and success resets it", (t) => {
  const db = claimed(t);
  let now = 0;
  for (let i = 0; i < 4; i++) assert.equal(attempt(db, "owner", "wrong password", at(now)), null);
  assert.equal(blocked(db, usernameScope("owner"), at(now)), false);
  const delays = [30, 60, 120, 240, 480, 900, 900];
  for (const seconds of delays) {
    assert.equal(attempt(db, "Owner ", "wrong password", at(now)), null);
    // The right password is refused too until the delay has passed.
    assert.equal(attempt(db, "owner", PASSWORD, at(now + seconds * 1000 - 1)), null);
    assert.equal(blocked(db, usernameScope("owner"), at(now + seconds * 1000)), false, String(seconds));
    now += seconds * 1000;
  }
  assert.ok(attempt(db, "owner", PASSWORD, at(now)));
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM sign_in_throttle WHERE scope = ?", usernameScope("owner")), 0);
});

test("an unknown username is throttled and answered like a known one, and is not stored", (t) => {
  const db = claimed(t);
  for (let i = 0; i < 5; i++) assert.equal(attempt(db, "stranger-name", PASSWORD), null);
  assert.equal(blocked(db, usernameScope("stranger-name"), T0), true);
  const stored = JSON.stringify([rows(db, "SELECT * FROM sign_in_throttle"), rows(db, "SELECT * FROM events")]);
  assert.ok(!stored.includes("stranger-name"));
  assert.deepEqual(rows(db, "SELECT DISTINCT user_id FROM events WHERE type = 'auth.sign_in_failed'"), [{ user_id: null }]);
});

test("a blocked attempt does not extend the delay", (t) => {
  const db = claimed(t);
  for (let i = 0; i < 5; i++) attempt(db, "owner", "wrong password");
  for (let i = 0; i < 50; i++) attempt(db, "owner", "wrong password", at(1000));
  assert.ok(attempt(db, "owner", PASSWORD, at(30_000)));
});

test("failures across many names delay everyone by a minute at most", (t) => {
  const db = claimed(t);
  let now = 0;
  for (let i = 0; i < 40; i++) {
    attempt(db, "guess" + i, "wrong password", at(now));
    now += 60_000;
  }
  attempt(db, "one-more", "wrong password", at(now));
  assert.equal(blocked(db, globalScope, at(now + 59_999)), true);
  assert.equal(attempt(db, "owner", PASSWORD, at(now + 59_999)), null);
  assert.ok(attempt(db, "owner", PASSWORD, at(now + 60_000)));
  // Success does not clear the global count.
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM sign_in_throttle WHERE scope = ?", globalScope), 1);
});

test("a browser that has signed in is not kept out by guesses from elsewhere", (t) => {
  const db = claimed(t), key = Buffer.alloc(32, 1);
  const known = readDevice(key, issueDevice(key, { id: 1, session_version: 1 }, T0), T0);
  for (let i = 0; i < 5; i++) attempt(db, "owner", "wrong password!");
  for (let i = 0; i < 25; i++) attempt(db, "stranger" + i, "wrong password!");
  assert.ok(blocked(db, globalScope, T0) && blocked(db, usernameScope("owner"), T0));
  assert.equal(attempt(db, "owner", PASSWORD), null);
  assert.ok(attempt(db, "owner", PASSWORD, T0, { known }));
  assert.ok(blocked(db, usernameScope("owner"), T0));
});

test("a known browser has its own limit, feeds no other and helps with no other user", (t) => {
  const db = claimed(t), key = Buffer.alloc(32, 1);
  createUser(db, { username: "partner", password: PASSWORD });
  const known = readDevice(key, issueDevice(key, { id: 1, session_version: 1 }, T0), T0);
  for (let i = 0; i < 5; i++) attempt(db, "owner", "wrong password!", T0, { known });
  assert.equal(attempt(db, "owner", PASSWORD, T0, { known }), null);
  assert.equal(count(db, "SELECT count(*) AS n FROM sign_in_throttle"), 1);
  assert.ok(attempt(db, "owner", PASSWORD));
  for (let i = 0; i < 5; i++) attempt(db, "partner", "wrong password!", T0, { known });
  assert.equal(attempt(db, "partner", PASSWORD, T0, { known }), null);
});

test("a device cookie that was altered, cut short or signed with another key is ignored", () => {
  const user = { id: 1, session_version: 1 }, key = Buffer.alloc(32, 1), value = issueDevice(key, user, T0);
  assert.equal(readDevice(key, value, T0).userId, 1);
  for (const bad of [undefined, "", "2" + value.slice(1), value.slice(0, -1), value + "A", issueDevice(Buffer.alloc(32, 2), user, T0)]) {
    assert.equal(readDevice(key, bad, T0), null);
  }
  assert.ok(readDevice(key, value, at(deviceLifetime - 1)));
  assert.equal(readDevice(key, value, at(deviceLifetime)), null);
  assert.equal(readDevice(key, value, at(-1)), null);
});

test("a password change or reset ends what a device cookie allowed", (t) => {
  for (const change of [
    (db) => changePassword(db, 1, { current: PASSWORD, next: NEXT, confirm: NEXT, device: "x" }, T0),
    (db) => resetPassword(db, 1, NEXT),
  ]) {
    const db = claimed(t), key = Buffer.alloc(32, 1);
    const known = readDevice(key, issueDevice(key, { id: 1, session_version: 1 }, T0), T0);
    change(db);
    for (let i = 0; i < 5; i++) attempt(db, "owner", "wrong password!");
    assert.equal(attempt(db, "owner", NEXT, T0, { known }), null);
  }
});

test("old failures are forgotten", (t) => {
  const db = claimed(t);
  for (let i = 0; i < 5; i++) attempt(db, "owner", "wrong password");
  attempt(db, "owner", "wrong password", at(DAY + 1));
  assert.equal(blocked(db, usernameScope("owner"), at(DAY + 1)), false);
  assert.equal(count(db, "SELECT failures AS n FROM sign_in_throttle WHERE scope = ?", usernameScope("owner")), 1);
});

test("the device list and sign-out never cross users", (t) => {
  const db = claimed(t);
  const partner = createUser(db, { username: "partner", password: PASSWORD });
  const mine = createSession(db, 1, "Mine", T0);
  const theirs = createSession(db, partner, "Theirs", T0);
  assert.deepEqual(sessionList(db, 1, T0).map((row) => row.device), ["Mine"]);
  assert.deepEqual(sessionList(db, partner, T0).map((row) => row.device), ["Theirs"]);
  assert.equal(revokeSession(db, 1, theirs.id), false);
  assert.equal(signOutSession(db, 1, theirs.id), false);
  assert.equal(signOutOthers(db, 1, mine.id), 0);
  assert.ok(findSession(db, theirs.token, T0));
  changePassword(db, 1, { current: PASSWORD, next: NEXT, confirm: NEXT, device: "a" }, T0);
  assert.ok(findSession(db, theirs.token, T0));
});

test("sign out other devices keeps only the one asking", (t) => {
  const db = claimed(t);
  const [a, b, c] = ["a", "b", "c"].map((device) => createSession(db, 1, device, T0));
  assert.equal(signOutOthers(db, 1, b.id), 2);
  assert.equal(findSession(db, a.token, T0), null);
  assert.ok(findSession(db, b.token, T0));
  assert.equal(findSession(db, c.token, T0), null);
});

test("a reset ends every session, lifts the delay and needs a user with sign-in", (t) => {
  const db = claimed(t);
  const { token } = createSession(db, 1, "a", T0);
  for (let i = 0; i < 5; i++) attempt(db, "owner", "wrong password");
  resetPassword(db, 1, NEXT);
  assert.equal(findSession(db, token, T0), null);
  assert.ok(attempt(db, "owner", NEXT));
  assert.throws(() => resetPassword(db, 99, NEXT), /not set up/);
  assert.throws(() => resetPassword(db, 1, "short"), /Password/);
});

test("deleting a user removes their sessions", (t) => {
  const db = claimed(t);
  const partner = createUser(db, { username: "partner", password: PASSWORD });
  createSession(db, 1, "a", T0);
  createSession(db, partner, "b", T0);
  deleteUser(db, partner);
  assert.deepEqual(rows(db, "SELECT user_id FROM sessions"), [{ user_id: 1 }]);
});

test("sign-in events stay out of the connection activity", (t) => {
  const db = claimed(t);
  attempt(db, "owner", PASSWORD);
  attempt(db, "owner", "wrong password");
  assert.deepEqual(recentEvents(db, 1), []);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM events WHERE user_id = 1 AND type LIKE 'auth.%'"), 3);
});

test("the sign-in tables are added to a populated database without touching it", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("PRAGMA foreign_keys = OFF");
  for (const migration of migrations.slice(0, 13)) db.exec(migration.sql);
  db.exec("PRAGMA user_version = 13; UPDATE users SET username = 'kept', password_hash = 'h', session_version = 3");
  initialize(db);
  assert.deepEqual(rows(db, "SELECT id, username, session_version FROM users"), [{ id: 1, username: "kept", session_version: 3 }]);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, migrations.length);
  assert.ok(createSession(db, 1, "a", T0).token);
});

test("when a password is required an unclaimed instance has no viewer, and only the first claim wins", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  const input = { username: "owner", password: "correct horse battery", confirm: "correct horse battery", device: "a" };

  assert.equal(resolveViewer(db, undefined, new Date(), true), null);
  assert.deepEqual(resolveViewer(db, undefined, new Date(), false), { id: 1, sessionId: null });
  assert.equal(claimFirstUser(db, input, false), "closed");
  assert.equal(claimFirstUser(db, { ...input, confirm: "something else" }, true), "mismatch");
  assert.equal(claimFirstUser(db, { ...input, username: "a b" }, true), "username");
  assert.equal(claimFirstUser(db, { ...input, password: "short", confirm: "short" }, true), "password");
  assert.equal(claimFirstUser(db, { ...input, username: null, password: null, confirm: null }, true), "mismatch");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 0);

  const claimed = claimFirstUser(db, input, true);
  assert.equal(claimed.userId, 1);
  assert.equal(resolveViewer(db, claimed.token, new Date(), true).id, 1);
  assert.equal(resolveViewer(db, undefined, new Date(), true), null);
  assert.equal(claimFirstUser(db, { ...input, username: "intruder" }, true), "closed");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM users").get().n, 1);
  assert.equal(db.prepare("SELECT username FROM users").get().username, "owner");
});

test("a claim that loses to another between the check and the write changes nothing", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  let first = true;
  // The other claim lands just after this one has seen the instance as unclaimed.
  const racing = new Proxy(db, {
    get(target, name) {
      if (name === "exec") return (sql) => {
        if (first && sql === "BEGIN IMMEDIATE") {
          first = false;
          claimUser(target, 1, { username: "winner", password: "correct horse battery" });
        }
        return target.exec(sql);
      };
      return target[name].bind(target);
    },
  });
  const result = claimFirstUser(racing, { username: "loser", password: "another long password", confirm: "another long password", device: "b" }, true);
  assert.equal(result, "closed");
  assert.equal(db.prepare("SELECT username FROM users").get().username, "winner");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 0);
});
