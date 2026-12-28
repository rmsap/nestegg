import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanMerchant, matchKey } from "./clean.ts";

test("statement noise is stripped from a merchant name", () => {
  for (const [input, output] of [
    ["SQ *BLUE LANTERN COFFEE", "Blue Lantern Coffee"],
    ["TST* Noodle Lantern", "Noodle Lantern"],
    ["PAYPAL *PAPERKITE", "Paperkite"],
    ["POS DEBIT GREENLEAF MARKET #0423 SPRINGFIELD IL", "Greenleaf Market"],
    ["ACH DEBIT Harborline Insurance", "Harborline Insurance"],
    ["CHECKCARD 0412 RIDGELINE FUEL 99887766", "Ridgeline Fuel"],
    ["Corner Pantry XXXX1234", "Corner Pantry"],
    ["Birchwood Goods STORE 118", "Birchwood Goods"],
    ["QUARRY ATM 11/04", "Quarry ATM"],
    ["UNION PIZZA CO", "Union Pizza Co"],
    ["Acme Corp Payroll", "Acme Corp Payroll"],
    ["O'NEILL'S DINER", "O'neill's Diner"],
    ["#1234", "#1234"],
  ]) assert.equal(cleanMerchant(input), output, input);
});

test("the match key prefers the provider's id, then its name, then the cleaned line", () => {
  assert.equal(matchKey({ description: "X", counterparty: "Y", providerMerchantId: "m-1" }), "id:m-1");
  assert.equal(matchKey({ description: "SQ *Other", counterparty: "Blue  Lantern!" }), "name:blue lantern");
  assert.equal(matchKey({ description: "SQ *BLUE LANTERN #12" }), "name:blue lantern");
});
