import assert from "node:assert/strict";
import { test } from "node:test";
import { deviceLabel, safeNext, secureRequest, signInPath } from "./auth.ts";

test("a same-origin path is kept with its query", () => {
  for (const path of ["/", "/budget", "/transactions?month=2026-11&q=a%20b", "/settings#devices"]) assert.equal(safeNext(path), path);
});

test("anything that could leave the app becomes the overview", () => {
  const hostile = [
    "//evil.example", "///evil.example", "/\\evil.example", "\\\\evil.example", "https://evil.example", "http:/evil.example",
    "javascript:alert(1)", "evil.example", "", " /budget", "/\t/evil.example", "/\n/evil.example", "/budget\r\nSet-Cookie: a=b",
    "/\u0000", "/..//evil.example", "/.//evil.example", "/%2e%2e//evil.example", "/a/..//evil.example",
    "/" + "a".repeat(2000), "/sign-in", "/sign-in?next=/budget", null, undefined, 4, ["/budget"],
  ];
  for (const input of hostile) assert.equal(safeNext(input), "/", JSON.stringify(input));
});

test("an encoded slash stays inside the app", () => {
  assert.equal(safeNext("/%2F%2Fevil.example"), "/%2F%2Fevil.example");
});

test("the sign-in address carries only a safe destination", () => {
  assert.equal(signInPath("/budget?month=2026-11"), "/sign-in?next=%2Fbudget%3Fmonth%3D2026-11");
  assert.equal(signInPath("//evil.example"), "/sign-in");
  assert.equal(signInPath(null), "/sign-in");
  assert.equal(signInPath("/", true), "/sign-in?failed=1");
});

test("the cookie is Secure only when the request arrived over HTTPS", () => {
  assert.equal(secureRequest("https"), true);
  assert.equal(secureRequest("HTTPS, http"), true);
  for (const value of ["http", "http, https", "", null]) assert.equal(secureRequest(value), false);
});

test("devices get a short readable name and nothing else of the user agent is kept", () => {
  assert.equal(deviceLabel("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36"), "Chrome on macOS");
  assert.equal(deviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1"), "Safari on iPhone");
  assert.equal(deviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0"), "Firefox on Windows");
  assert.equal(deviceLabel("Mozilla/5.0 (Windows NT 10.0) Chrome/140.0 Safari/537.36 Edg/140.0"), "Edge on Windows");
  assert.equal(deviceLabel("<script>".repeat(100)), "Unknown device");
  assert.equal(deviceLabel(null), "Unknown device");
});
