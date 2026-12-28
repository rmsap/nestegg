import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { initialize } from "../db/migrations.ts";
import { runDueJobs } from "../schedule/jobs.ts";
import { checkForUpdate, dismissVersion, newer, releaseUrl, setCheckUpdates, updateStatus } from "./updates.ts";

const T0 = new Date("2026-11-10T12:00:00.000Z");
const later = (hours) => new Date(T0.getTime() + hours * 3_600_000);

function setup(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  return db;
}

function github(body = { tag_name: "v0.10.0" }, status = 200) {
  const request = async (url, init) => {
    request.calls.push({ url, init });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  };
  request.calls = [];
  return request;
}

const offline = async () => { throw new TypeError("fetch failed"); };
const stored = (db) => db.prepare("SELECT latest_version, checked_at, ok FROM update_check").all().map((row) => ({ ...row }));

test("versions compare by number", () => {
  assert.ok(newer("0.10.0", "0.9.0"));
  assert.ok(newer("1.0.0", "0.99.99"));
  assert.ok(newer("0.1.1", "0.1.0"));
  assert.ok(!newer("0.9.0", "0.10.0"));
  assert.ok(!newer("1.2.3", "1.2.3"));
  for (const bad of ["v1.0.0", "1.0", "01.0.0", "1.0.0-rc.1", "", "9".repeat(30) + ".0.0"]) {
    assert.ok(!newer(bad, "0.1.0"), bad);
    assert.ok(!newer("2.0.0", bad), bad);
  }
});

test("the request is a plain GET that says nothing about the instance", async (t) => {
  const db = setup(t), request = github();
  await checkForUpdate(db, "0.9.0", T0, request);
  const [{ url, init }] = request.calls;
  assert.equal(url, "https://api.github.com/repos/rmsap/nestegg/releases/latest");
  assert.deepEqual(init.headers, { "User-Agent": "nestegg" });
  assert.equal(init.redirect, "error");
  assert.ok(init.signal instanceof AbortSignal);
  assert.equal(init.body, undefined);
  assert.deepEqual(stored(db), [{ latest_version: "0.10.0", checked_at: T0.toISOString(), ok: 1 }]);
  assert.equal(updateStatus(db, 1, "0.9.0").available, "0.10.0");
  assert.equal(releaseUrl("0.10.0"), "https://github.com/rmsap/nestegg/releases/tag/v0.10.0");
});

test("nothing is requested in development or when everyone has the check off", async (t) => {
  const db = setup(t), request = github();
  for (const running of [undefined, "", "dev", "v1.0.0"]) await checkForUpdate(db, running, T0, request);
  db.exec("INSERT INTO users (id) VALUES (2)");
  setCheckUpdates(db, 1, false);
  setCheckUpdates(db, 2, false);
  await checkForUpdate(db, "0.1.0", T0, request);
  assert.equal(request.calls.length, 0);
  assert.deepEqual(stored(db), []);
  setCheckUpdates(db, 2, true);
  await checkForUpdate(db, "0.1.0", T0, request);
  await checkForUpdate(db, "0.1.0", later(23), request);
  assert.equal(request.calls.length, 1);
});

test("the job asks at the first tick and then once a day, failed or not", async (t) => {
  const db = setup(t);
  db.exec("DELETE FROM jobs WHERE key = 'sync-connections'");
  let calls = 0;
  const handlers = { "check-updates": ({ now }) => checkForUpdate(db, "0.1.0", now, async () => { calls++; return offline(); }) };
  await runDueJobs(db, handlers, T0);
  assert.equal(calls, 1);
  for (const hours of [0.01, 1, 2, 12, 23]) await runDueJobs(db, handlers, later(hours));
  assert.equal(calls, 1);
  await runDueJobs(db, handlers, later(25));
  assert.equal(calls, 2);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM events WHERE type = 'job.failed'").get().n, 0);
});

test("a check that hangs does not hold back bank sync", async (t) => {
  const db = setup(t);
  let release, synced = false;
  const hung = new Promise((resolve) => { release = resolve; });
  const run = runDueJobs(db, { "check-updates": () => hung, "sync-connections": async () => { synced = true; } }, T0);
  assert.ok(synced);
  release();
  assert.deepEqual(await run, ["check-updates", "sync-connections"]);
});

test("hostile or missing answers are not stored and keep the last one", async (t) => {
  const db = setup(t);
  await checkForUpdate(db, "0.1.0", T0, github({ tag_name: "v0.2.0", html_url: "https://evil.example", body: "<script>" }));
  const bad = [
    github("not json"), github("null"), github([]), github({}), github({ tag_name: 3 }), github({ tag_name: "0.3.0" }),
    github({ tag_name: "v0.3.0<script>" }), github({ tag_name: "v0.3.0\n" }), github({ tag_name: "v0.3.0", draft: true }),
    github({ tag_name: "v0.3.0", prerelease: true }), github({ tag_name: "v0.3.0", body: "x".repeat(1_000_001) }),
    github({ message: "Not Found" }, 404), github({ message: "rate limit" }, 403), offline,
    async () => new Response(null, { status: 302, headers: { location: "https://evil.example" } }),
  ];
  for (const [index, request] of bad.entries()) {
    await checkForUpdate(db, "0.1.0", later((index + 1) * 24), request);
    assert.deepEqual(stored(db), [{ latest_version: "0.2.0", checked_at: later((index + 1) * 24).toISOString(), ok: 0 }], String(index));
  }
  assert.equal(updateStatus(db, 1, "0.1.0").available, "0.2.0");
});

test("dismissing and turning off are each user's own, and an upgrade ends the notice", async (t) => {
  const db = setup(t);
  db.exec("INSERT INTO users (id) VALUES (2)");
  await checkForUpdate(db, "0.1.0", T0, github({ tag_name: "v0.2.0" }));
  dismissVersion(db, 1, "0.2.0");
  assert.equal(updateStatus(db, 1, "0.1.0").notice, null);
  assert.equal(updateStatus(db, 1, "0.1.0").available, "0.2.0");
  assert.equal(updateStatus(db, 2, "0.1.0").notice, "0.2.0");
  dismissVersion(db, 1, "<script>");
  assert.equal(db.prepare("SELECT dismissed_version AS v FROM users WHERE id = 1").get().v, "0.2.0");

  await checkForUpdate(db, "0.1.0", later(24), github({ tag_name: "v0.3.0" }));
  assert.equal(updateStatus(db, 1, "0.1.0").notice, "0.3.0");
  setCheckUpdates(db, 2, false);
  assert.equal(updateStatus(db, 2, "0.1.0").notice, null);
  assert.equal(updateStatus(db, 1, "0.1.0").notice, "0.3.0");
  assert.equal(updateStatus(db, 1, "0.3.0").notice, null);
  assert.equal(updateStatus(db, 1, undefined).notice, null);
});
