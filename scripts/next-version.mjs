import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const release = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const bumps = {
  major: ([major]) => [major + 1, 0, 0],
  minor: ([major, minor]) => [major, minor + 1, 0],
  patch: ([major, minor, patch]) => [major, minor, patch + 1],
};

/** The highest vX.Y.Z tag, raised by the bump, starting from v0.0.0. Other tags are ignored. */
export function nextVersion(tags, bump) {
  if (!Object.hasOwn(bumps, bump)) throw new Error("The release type must be patch, minor or major");
  const [highest] = tags.map((tag) => release.exec(tag.trim())?.slice(1).map(Number)).filter(Boolean)
    .sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2]);
  return { version: bumps[bump](highest ?? [0, 0, 0]).join("."), previous: highest ? "v" + highest.join(".") : "" };
}

/** The image tags a release moves. A bare major number says nothing before 1.0.0. */
export function imageTags(version) {
  const [major, minor] = version.split(".");
  return [version, `${major}.${minor}`, ...(major === "0" ? [] : [major]), "latest"];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const git = (...args) => execFileSync("git", ["tag", ...args], { encoding: "utf8" }).split("\n").filter(Boolean);
    const released = git("--points-at", "HEAD").filter((tag) => release.test(tag));
    if (released.length) throw new Error(`This commit is already released as ${released.join(", ")}`);
    const { version, previous } = nextVersion(git("--list"), process.env.BUMP);
    const output = `version=${version}\nprevious=${previous}\ntags=${imageTags(version).join(" ")}\n`;
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, output);
    process.stdout.write(output);
  } catch (error) {
    console.error("::error::" + error.message);
    process.exitCode = 1;
  }
}
