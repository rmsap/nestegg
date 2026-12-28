import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { initialize } from "../db/migrations.ts";
import { createUser } from "../users/users.ts";
import { perType, search } from "./search.ts";

test("search finds the user's records by name, a few of each type, with wildcards taken literally", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  const user = createUser(db, { username: "searcher", password: "correct horse battery" });
  const merchant = db.prepare("INSERT INTO merchants (user_id, name) VALUES (?, ?)");
  for (let at = 1; at <= 8; at++) merchant.run(user, `Corner shop ${at}`);
  merchant.run(user, "The corner");
  merchant.run(user, "Half % Off");
  db.prepare("INSERT INTO accounts (user_id, name, kind, class) VALUES (?, 'Corner savings', 'bank', 'asset')").run(user);
  db.prepare("INSERT INTO tags (user_id, name, color) VALUES (?, 'Cornerstone', '#112233')").run(user);
  db.prepare("INSERT INTO saved_reports (user_id, name, params) VALUES (?, 'Corner spending', 'tab=spending&chart=bars')").run(user);

  const found = search(db, user, "  corner ");
  assert.equal(found.filter((item) => item.group === "Merchants").length, perType);
  assert.deepEqual([...new Set(found.map((item) => item.group))], ["Accounts", "Merchants", "Tags", "Saved reports"]);
  assert.match(found.find((item) => item.group === "Accounts").href, /^\/accounts\/\d+$/);
  assert.match(found.find((item) => item.group === "Saved reports").href, /^\/reports\?.*saved=\d+/);
  assert.match(found.find((item) => item.group === "Merchants").href, /^\/transactions\?merchant=\d+$/);
  assert.deepEqual(search(db, user, "%").map((item) => item.label), ["Half % Off"]);
  assert.deepEqual(search(db, user, "_"), []);
  assert.deepEqual(search(db, user, "   "), []);
  assert.deepEqual(search(db, user, "x' OR 1=1 --"), []);
});
