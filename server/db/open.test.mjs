import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { migrations } from "./migrations.ts";
import { kept, openDatabase } from "./open.ts";

const latest = migrations.length;

function directory(t) {
  const path = mkdtempSync(join(tmpdir(), "nestegg-open-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

/** A database one version behind, holding a row that no migration knows about. */
function older(path, behind = 1) {
  const db = new DatabaseSync(join(path, "nestegg.sqlite"));
  db.exec("PRAGMA foreign_keys = OFF");
  for (const migration of migrations.slice(0, latest - behind)) db.exec(migration.sql);
  db.exec(`PRAGMA user_version = ${latest - behind}; CREATE TABLE marker (value TEXT); INSERT INTO marker VALUES ('before')`);
  return db;
}

const backups = (path) => existsSync(join(path, "backups")) ? readdirSync(join(path, "backups")).sort() : [];
const version = (db) => Number(db.prepare("PRAGMA user_version").get().user_version);
const read = (file, work) => {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return work(db);
  } finally {
    db.close();
  }
};
const dump = (db) => db.prepare("SELECT name, sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY name").all().map(({ name }) => [
  name, db.prepare("SELECT type FROM sqlite_schema WHERE name = ?").get(name).type === "table"
    ? db.prepare(`SELECT * FROM "${name}"`).all() : null,
]);
const at = (second) => new Date(Date.UTC(2026, 11, 28, 10, 0, second));

test("a database behind the app is copied as it was, privately, and then upgraded", (t) => {
  const path = directory(t);
  const source = older(path);
  const before = dump(source);
  source.close();

  const db = openDatabase(path, at(5));
  t.after(() => db.close());
  assert.equal(version(db), latest);
  assert.deepEqual(backups(path), [`nestegg-v${latest - 1}-20261228T100005000Z.sqlite`]);
  const file = join(path, "backups", backups(path)[0]);
  read(file, (copy) => {
    assert.equal(version(copy), latest - 1);
    assert.deepEqual(dump(copy), before);
  });
  if (process.platform !== "win32") {
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(statSync(join(path, "backups")).mode & 0o777, 0o700);
  }
});

test("rows still in the write-ahead log are in the copy", (t) => {
  const path = directory(t);
  const writer = new DatabaseSync(join(path, "nestegg.sqlite"));
  writer.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0");
  writer.close();
  const source = older(path);
  t.after(() => source.close());
  source.exec("PRAGMA wal_autocheckpoint = 0; INSERT INTO marker VALUES ('only in the log')");
  assert.ok(statSync(join(path, "nestegg.sqlite-wal")).size > 0);

  const db = openDatabase(path);
  t.after(() => db.close());
  read(join(path, "backups", backups(path)[0]), (copy) =>
    assert.deepEqual(copy.prepare("SELECT value FROM marker").all().map((row) => row.value), ["before", "only in the log"]));
});

test("a new database and a current one are not copied", (t) => {
  const path = directory(t);
  openDatabase(path).close();
  openDatabase(path).close();
  assert.deepEqual(backups(path), []);
});

test("the newest five copies are kept and nothing else is touched", (t) => {
  const path = directory(t);
  const folder = join(path, "backups");
  mkdirSync(folder);
  const old = Array.from({ length: 6 }, (_, index) => `nestegg-v3-2026010${index + 1}T000000000Z.sqlite`);
  const others = ["notes.txt", "nestegg-v3.sqlite", "nestegg-v3-20200101T000000000Z.sqlite.bak", "my-nestegg-v3-20200101T000000000Z.sqlite"];
  for (const name of [...old, ...others]) writeFileSync(join(folder, name), name);
  older(path).close();

  openDatabase(path, at(0)).close();
  const made = `nestegg-v${latest - 1}-20261228T100000000Z.sqlite`;
  assert.deepEqual(backups(path), [...old.slice(2), ...others, made].sort());
  assert.equal(old.slice(2).length + 1, kept);
});

test("starting again after a failed upgrade keeps one copy and leaves older versions alone", (t) => {
  const path = directory(t);
  const folder = join(path, "backups");
  mkdirSync(folder);
  writeFileSync(join(folder, "nestegg-v3-20260101T000000000Z.sqlite"), "older version");
  const source = older(path);
  // Something in the way of the last migration.
  const name = /CREATE (?:TABLE|INDEX|UNIQUE INDEX) (\w+)|ADD COLUMN (\w+)/.exec(migrations.at(-1).sql);
  assert.ok(name, "extend this test for the newest migration");
  if (name[1]) source.exec(`CREATE TABLE ${name[1]} (x)`);
  else source.exec(`ALTER TABLE ${/ALTER TABLE (\w+) ADD COLUMN/.exec(migrations.at(-1).sql)[1]} ADD COLUMN ${name[2]} TEXT`);
  source.close();

  for (let second = 0; second < 7; second++) assert.throws(() => openDatabase(path, at(second)));
  assert.deepEqual(backups(path), ["nestegg-v3-20260101T000000000Z.sqlite", `nestegg-v${latest - 1}-20261228T100006000Z.sqlite`].sort());
});

test("if the copy cannot be made the database is not upgraded", (t) => {
  const path = directory(t);
  older(path).close();
  writeFileSync(join(path, "backups"), "a file where the folder goes");

  assert.throws(() => openDatabase(path), /not upgraded and nothing was changed.*backups/s);
  read(join(path, "nestegg.sqlite"), (db) => {
    assert.equal(version(db), latest - 1);
    assert.equal(db.prepare("SELECT value FROM marker").get().value, "before");
  });
});

test("a folder that cannot be written leaves the database alone", { skip: process.platform === "win32" || process.getuid?.() === 0 }, (t) => {
  const path = directory(t);
  older(path).close();
  mkdirSync(join(path, "backups"));
  // The open sets the folder's mode itself, so take away the parent's write bit instead.
  rmSync(join(path, "backups"), { recursive: true });
  chmodSync(path, 0o500);
  try {
    assert.throws(() => openDatabase(path), /nothing was changed/);
  } finally {
    chmodSync(path, 0o700);
  }
  read(join(path, "nestegg.sqlite"), (db) => assert.equal(version(db), latest - 1));
});

test("a database newer than the app is left alone and says what to do", (t) => {
  const path = directory(t);
  const source = new DatabaseSync(join(path, "nestegg.sqlite"));
  source.exec(`PRAGMA user_version = ${latest + 1}`);
  source.close();

  assert.throws(() => openDatabase(path), (error) =>
    /newer version of Nestegg. Update the app, or restore a backup from /.test(error.message) && error.message.includes(join(path, "backups")));
  assert.deepEqual(backups(path), []);
});
