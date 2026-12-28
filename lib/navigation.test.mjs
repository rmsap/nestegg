import assert from "node:assert/strict";
import { test } from "node:test";
import { footerPages, isCurrentPage, mainPages, sidebarPinned } from "./navigation.ts";

test("pages keep their order, with connections and settings in the footer", () => {
  assert.deepEqual(mainPages.map((page) => page.label), ["Overview", "Accounts", "Transactions", "Cash flow", "Reports", "Budget", "Recurring", "Goals", "Investments", "Forecast"]);
  assert.deepEqual(footerPages.map((page) => page.label), ["Connections", "Settings"]);
});

test("the current page covers child routes but not lookalikes", () => {
  assert.ok(isCurrentPage("/accounts", "/accounts"));
  assert.ok(isCurrentPage("/accounts/12", "/accounts"));
  assert.ok(!isCurrentPage("/accounts-old", "/accounts"));
  assert.ok(isCurrentPage("/", "/"));
  assert.ok(!isCurrentPage("/accounts", "/"));
});

test("only the pinned cookie value pins the sidebar", () => {
  assert.ok(sidebarPinned("pinned"));
  for (const value of [undefined, "", "open"]) assert.ok(!sidebarPinned(value));
});
