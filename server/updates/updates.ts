import type { DatabaseSync } from "node:sqlite";

const releases = "https://github.com/rmsap/nestegg/releases";
const latestUrl = "https://api.github.com/repos/rmsap/nestegg/releases/latest";
const bodyLimit = 1_000_000;
const day = 24 * 3_600_000;
const number = "(0|[1-9]\\d{0,8})";
const release = new RegExp(`^${number}\\.${number}\\.${number}$`);

const parts = (version: unknown) => typeof version === "string" ? release.exec(version)?.slice(1).map(Number) : undefined;

export function newer(candidate: string, current: string) {
  const a = parts(candidate), b = parts(current);
  if (!a || !b) return false;
  return (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) > 0;
}

export const releaseUrl = (version: string) => `${releases}/tag/v${version}`;

async function latestRelease(request: typeof fetch) {
  const response = await request(latestUrl, { headers: { "User-Agent": "nestegg" }, redirect: "error", signal: AbortSignal.timeout(10_000) });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error("No release to read");
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body.getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    size += part.value.byteLength;
    if (size > bodyLimit) {
      await reader.cancel();
      throw new Error("Answer too large");
    }
    chunks.push(part.value);
  }
  const { tag_name: tag, draft, prerelease } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const version = typeof tag === "string" && tag.startsWith("v") ? tag.slice(1) : "";
  if (draft || prerelease || !parts(version)) throw new Error("Not a release");
  return version;
}

/** At most one request a day, and none for a development build or when every user has the check off. */
export async function checkForUpdate(db: DatabaseSync, running: string | undefined, now: Date, request: typeof fetch = fetch) {
  if (!parts(running) || !db.prepare("SELECT 1 FROM users WHERE check_updates = 1 LIMIT 1").get()) return;
  const last = db.prepare("SELECT checked_at FROM update_check").get();
  const age = last ? now.getTime() - Date.parse(String(last.checked_at)) : day;
  if (age >= 0 && age < day) return;
  let latest: string | null = null;
  try {
    latest = await latestRelease(request);
  } catch {
    // Offline, rate limited or nothing released yet: asked again tomorrow.
  }
  db.prepare(`INSERT INTO update_check (id, latest_version, checked_at, ok) VALUES (1, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET latest_version = COALESCE(excluded.latest_version, latest_version), checked_at = excluded.checked_at, ok = excluded.ok`)
    .run(latest, now.toISOString(), Number(latest !== null));
}

export function updateStatus(db: DatabaseSync, userId: number, running: string | undefined) {
  const user = db.prepare("SELECT check_updates, dismissed_version FROM users WHERE id = ?").get(userId);
  const check = db.prepare("SELECT latest_version, checked_at, ok FROM update_check").get();
  const version = parts(running) ? running! : null;
  const enabled = user?.check_updates !== 0;
  const latest = typeof check?.latest_version === "string" ? check.latest_version : null;
  const available = version && enabled && latest && newer(latest, version) ? latest : null;
  return {
    version,
    enabled,
    latest,
    available,
    notice: available === user?.dismissed_version ? null : available,
    checkedAt: check ? String(check.checked_at) : null,
    failed: check?.ok === 0,
  };
}

export function setCheckUpdates(db: DatabaseSync, userId: number, enabled: boolean) {
  db.prepare("UPDATE users SET check_updates = ? WHERE id = ?").run(Number(enabled), userId);
}

export function dismissVersion(db: DatabaseSync, userId: number, version: unknown) {
  if (parts(version)) db.prepare("UPDATE users SET dismissed_version = ? WHERE id = ?").run(String(version), userId);
}
