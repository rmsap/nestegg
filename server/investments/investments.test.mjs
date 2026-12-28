import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createAccount, deleteAccount } from "../accounts/mutations.ts";
import { findAccount } from "../accounts/queries.ts";
import { initialize } from "../db/migrations.ts";
import { removeManualHolding, saveManualHolding } from "./manual.ts";
import { holdings, movers, portfolio } from "./queries.ts";

const fund = { ticker: "tmf", name: "Total Market Fund", type: "etf", quantity: "10", price: "100", costCents: 90000 };

function setup(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  initialize(db);
  const id = createAccount(db, 1, { name: "Invest", kind: "investment", valueCents: 500000 }, "2026-11-01");
  const save = (extra = {}, today = "2026-11-02") => saveManualHolding(db, 1, { ...fund, accountId: id, ...extra }, today);
  const balance = () => findAccount(db, 1, id).balance_cents;
  return { db, id, save, balance };
}

test("the first holding sets the value, and later changes move it by what the holdings moved", (t) => {
  const { db, id, save, balance } = setup(t);
  save();
  assert.equal(balance(), 100000);
  const [first] = holdings(db, 1);
  assert.deepEqual([first.ticker, first.value_cents, first.cost_basis_cents, first.manual], ["TMF", 100000, 90000, true]);
  db.prepare("UPDATE accounts SET balance_cents = 120000 WHERE id = ?").run(id);
  save({ securityId: first.security_id, price: "110" }, "2026-11-03");
  assert.equal(balance(), 130000);
  assert.equal(portfolio(db, 1, { today: "2026-11-03", start: null }).accounts[0].remainder, 20000);
  assert.deepEqual(movers(db, 1, [id]).map((item) => [item.percent, item.since]), [[10, "2026-11-02"]]);
  save({ ticker: "", name: "Cash", type: "cash", quantity: "50", price: "1", costCents: null }, "2026-11-04");
  assert.equal(balance(), 135000);
  removeManualHolding(db, 1, id, first.security_id, "2026-11-05");
  assert.equal(balance(), 25000);
  assert.deepEqual(holdings(db, 1).map((row) => row.name), ["Cash"]);
});

test("a ticker can be renamed but not doubled, and bad input changes nothing", (t) => {
  const { db, id, save, balance } = setup(t);
  save();
  const [first] = holdings(db, 1);
  assert.throws(() => save(), /already has that holding/);
  save({ securityId: first.security_id, ticker: "NEW" });
  assert.deepEqual(holdings(db, 1).map((row) => row.ticker), ["NEW"]);
  for (const bad of [{ quantity: "0" }, { quantity: "-1" }, { quantity: "x" }, { price: "" }, { name: " " }, { type: "nope" },
    { quantity: "999999999", price: "999999" }, { costCents: -1 }]) {
    assert.throws(() => save({ ticker: "Z", ...bad }), { name: "Error" }, JSON.stringify(bad));
  }
  assert.equal(balance(), 100000);
  assert.equal(holdings(db, 1).length, 1);
  deleteAccount(db, 1, id, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM holdings").get().n + db.prepare("SELECT COUNT(*) AS n FROM holding_snapshots").get().n, 0);
});

test("connected, closed and other kinds of account take no holdings by hand", (t) => {
  const { db, id, save } = setup(t);
  const bank = createAccount(db, 1, { name: "Bank", kind: "bank", valueCents: 1 }, "2026-11-01");
  assert.throws(() => save({ accountId: bank }), /investment account/);
  db.prepare("UPDATE accounts SET closed_at = '2026-11-02' WHERE id = ?").run(id);
  assert.throws(() => save(), /Reopen/);
});
