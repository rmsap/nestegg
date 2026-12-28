import assert from "node:assert/strict";
import { test } from "node:test";
import { categoryIconName } from "./category-icons.ts";

test("unknown icon names fall back to the tag", () => {
  assert.equal(categoryIconName("dining"), "dining");
  for (const value of ["", "Dining", "__proto__", "constructor", undefined, 3]) assert.equal(categoryIconName(value), "tag");
});
