import { chmodSync, closeSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { initialize, migrations } from "./migrations.ts";

export const kept = 5;
const backupName = /^nestegg-v(\d+)-(\d{8}T\d{9}Z)\.sqlite$/;

const versionOf = (db: DatabaseSync) => Number(db.prepare("PRAGMA user_version").get()?.user_version);

function sync(path: string) {
  const file = openSync(path, "r+");
  try {
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
}

/** Writes a checked copy under a name that only a complete copy ever has. Null if the database stopped being old. */
function copy(db: DatabaseSync, folder: string, version: number, now: Date) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  chmodSync(folder, 0o700);
  const name = `nestegg-v${version}-${now.toISOString().replace(/[-:.]/g, "")}.sqlite`;
  const partial = join(folder, `${name}.${process.pid}.partial`);
  try {
    // VACUUM INTO accepts an empty file, so the copy is private from its first byte.
    closeSync(openSync(partial, "wx", 0o600));
    db.prepare("VACUUM INTO ?").run(partial);
    chmodSync(partial, 0o600);
    sync(partial);
    const written = new DatabaseSync(partial, { readOnly: true });
    let copied: number;
    try {
      copied = versionOf(written);
      if (written.prepare("PRAGMA quick_check").get()?.quick_check !== "ok") throw new Error("The copy did not pass its check");
    } finally {
      written.close();
    }
    // Another process upgraded it between the two reads, after making its own copy.
    if (copied !== version) {
      rmSync(partial);
      return null;
    }
    renameSync(partial, join(folder, name));
    // Windows cannot open a folder to flush it.
    if (process.platform !== "win32") {
      const directory = openSync(folder, "r");
      try {
        fsyncSync(directory);
      } finally {
        closeSync(directory);
      }
    }
    return name;
  } catch (error) {
    rmSync(partial, { force: true });
    throw error;
  }
}

/** Drops copies identical to the newest one, so repeated starts cannot push older versions out, then keeps five. */
function prune(folder: string, newest: string) {
  const version = newest.match(backupName)![1];
  const content = readFileSync(join(folder, newest));
  const others = readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== newest && backupName.test(entry.name))
    .map((entry) => entry.name);
  const same = others.filter((name) => name.match(backupName)![1] === version && readFileSync(join(folder, name)).equals(content));
  const stamp = (name: string) => name.match(backupName)![2];
  const rest = others.filter((name) => !same.includes(name)).sort((a, b) => stamp(b).localeCompare(stamp(a)));
  for (const name of [...same, ...rest.slice(kept - 1)]) rmSync(join(folder, name), { force: true });
}

function upgradeSafely(db: DatabaseSync, directory: string, now: Date) {
  db.exec("PRAGMA busy_timeout = 5000");
  const version = versionOf(db);
  const folder = join(directory, "backups");
  if (version > migrations.length) {
    throw new Error(`This database was made by a newer version of Nestegg. Update the app, or restore a backup from ${folder}. Nothing was changed`);
  }
  if (version < 1 || version === migrations.length) return;
  let name: string | null;
  try {
    name = copy(db, folder, version, now);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown error";
    throw new Error(`Could not back up the database before upgrading it, so it was not upgraded and nothing was changed. Free some space or check that ${folder} can be written to, then try again. ${reason}`);
  }
  if (!name) return;
  console.log(`Backed up the database to ${join(folder, name)} before upgrading it`);
  try {
    prune(folder, name);
  } catch {
    // The copy exists; an old one that cannot be removed does not stop the upgrade.
  }
}

/** The only way the app and its scripts open the database: backed up first if it is behind, then migrated. */
export function openDatabase(directory: string, now = new Date()) {
  mkdirSync(directory, { recursive: true });
  const db = new DatabaseSync(join(directory, "nestegg.sqlite"));
  try {
    upgradeSafely(db, directory, now);
    initialize(db);
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}
