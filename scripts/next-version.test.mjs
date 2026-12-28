import assert from "node:assert/strict";
import { test } from "node:test";
import { imageTags, nextVersion } from "./next-version.mjs";

test("the first releases start from v0.0.0", () => {
  assert.deepEqual(nextVersion([], "minor"), { version: "0.1.0", previous: "" });
  assert.equal(nextVersion([], "patch").version, "0.0.1");
  assert.equal(nextVersion([], "major").version, "1.0.0");
});

test("the highest version wins by number, and the lower parts reset", () => {
  const tags = ["v0.9.0", "v0.10.2", "v0.2.11", "v0.10.10"];
  assert.deepEqual(nextVersion(tags, "patch"), { version: "0.10.11", previous: "v0.10.10" });
  assert.equal(nextVersion(tags, "minor").version, "0.11.0");
  assert.equal(nextVersion(tags, "major").version, "1.0.0");
});

test("tags that are not releases are ignored", () => {
  const tags = ["nightly", "v2", "v3.0", "v4.0.0-rc.1", "v05.0.0", "release-v9.0.0", "9.0.0", "v1.2.3", ""];
  assert.deepEqual(nextVersion(tags, "patch"), { version: "1.2.4", previous: "v1.2.3" });
});

test("an unknown release type is refused", () => {
  for (const bump of [undefined, "", "Patch", "constructor", "1.0.0"]) assert.throws(() => nextVersion([], bump), /patch, minor or major/);
});

test("a release moves its exact, minor, major and latest tags, the major only from 1.0.0", () => {
  assert.deepEqual(imageTags("0.3.1"), ["0.3.1", "0.3", "latest"]);
  assert.deepEqual(imageTags("2.0.0"), ["2.0.0", "2.0", "2", "latest"]);
});
