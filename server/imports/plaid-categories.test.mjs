import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultByKey } from "../categories/defaults.ts";
import { detailedKeys, plaidCategory, primaryKeys } from "./plaid-categories.ts";
import { v1, v2 } from "./plaid-taxonomy.fixture.mjs";

const bank = { accountKind: "bank", amountCents: -100 };

test("every published detailed and primary value has a mapping to a default category", () => {
  for (const taxonomy of [v1, v2]) {
    for (const [primary, detailed] of Object.entries(taxonomy)) {
      assert.ok(primaryKeys[primary], primary);
      for (const name of detailed) assert.ok(detailedKeys[name], name);
    }
  }
  for (const key of [...Object.values(detailedKeys), ...Object.values(primaryKeys)]) assert.ok(defaultByKey.has(key), key);
});

test("kind agrees with the type of the mapped category", () => {
  for (const name of Object.keys(detailedKeys)) {
    const { kind, categoryKey } = plaidCategory(name, bank);
    assert.equal(kind, defaultByKey.get(categoryKey).type, name);
  }
});

test("an unknown detailed value falls back to its primary and an unknown value maps to nothing", () => {
  assert.equal(plaidCategory("FOOD_AND_DRINK_SOMETHING_NEW", bank).categoryKey, "restaurants");
  assert.equal(plaidCategory("LOAN_PAYMENTS", bank).categoryKey, "loan_repayment");
  assert.deepEqual(plaidCategory("MYSTERY", bank), { kind: "expense" });
  assert.deepEqual(plaidCategory(undefined, { accountKind: "bank", amountCents: 100 }), { kind: "income" });
});

test("card payments are transfers, loan payments are spending and disbursements are transfers", () => {
  assert.deepEqual(plaidCategory("LOAN_PAYMENTS_CREDIT_CARD_PAYMENT", bank), { kind: "transfer", categoryKey: "credit_card_payment" });
  for (const [name, key] of [
    ["MORTGAGE_PAYMENT", "mortgage"], ["CAR_PAYMENT", "auto_payment"], ["STUDENT_LOAN_PAYMENT", "student_loans"], ["PERSONAL_LOAN_PAYMENT", "loan_repayment"],
  ]) {
    assert.deepEqual(plaidCategory("LOAN_PAYMENTS_" + name, bank), { kind: "expense", categoryKey: key });
    assert.deepEqual(plaidCategory("LOAN_PAYMENTS_" + name, { accountKind: "loan", amountCents: 100 }), { kind: "transfer", categoryKey: "transfer" });
  }
  assert.equal(plaidCategory("LOAN_DISBURSEMENTS_AUTO", { accountKind: "bank", amountCents: 100 }).kind, "transfer");
});
