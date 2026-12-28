#!/usr/bin/env bash
# Starts a built image as compose.yaml does and checks the first run, restarts, upgrades and shutdown.
# usage: scripts/smoke-image.sh <image>
set -euo pipefail

image=${1:?usage: scripts/smoke-image.sh <image>}
name="nestegg-test-smoke-$$"
volume="$name-data"
upgrade="$name-upgrade"
work=$(mktemp -d)

cleanup() {
  status=$?
  if [ "$status" != 0 ]; then docker logs --tail 40 "$name" 2>&1 || true; fi
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker volume rm "$volume" "$upgrade" >/dev/null 2>&1 || true
  rm -rf "$work"
  exit "$status"
}
trap cleanup EXIT

fail() { echo "FAILED: $1" >&2; exit 1; }
pass() { echo "ok: $1"; }

start() {
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker run -d --name "$name" -p 127.0.0.1::3000 -v "$1:/data" --read-only --tmpfs /tmp --tmpfs /app/.next/cache \
    --security-opt no-new-privileges:true --cap-drop ALL "$image" >/dev/null
  local began=$SECONDS state=""
  while [ $((SECONDS - began)) -lt 120 ]; do
    state=$(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$name")
    case "$state" in
      "running healthy") break ;;
      exited*) fail "the container stopped while starting" ;;
    esac
    sleep 1
  done
  [ "$state" = "running healthy" ] || fail "not healthy after 120 seconds"
  url="http://$(docker port "$name" 3000/tcp | head -n 1)"
  pass "healthy in $((SECONDS - began)) seconds"
}

# Status and redirect target of one request, without following it.
status() { curl -sS -o /dev/null -w '%{http_code} %{redirect_url}' "$@"; }

signed_out_shows_nothing() {
  local path answer
  for path in / /accounts /transactions /settings/data /settings/data/export/archive; do
    answer=$(status "$url$path")
    case "$answer" in
      "307 $url/sign-in"*) ;;
      *) fail "$path answered '$answer' to a visitor who is not signed in" ;;
    esac
  done
}

docker volume create "$volume" >/dev/null
start "$volume"

signed_out_shows_nothing
curl -sS "$url/sign-in" > "$work/form.html"
grep -q "Create your sign-in" "$work/form.html" || fail "a new instance does not offer to create a sign-in"
if grep -q "Main navigation" "$work/form.html"; then fail "the create form shows the app around it"; fi
pass "a new instance shows only the create form"

# Submits the form as a browser without JavaScript would, hidden fields included.
action=$(grep -o 'name="\$ACTION_ID_[^"]*"' "$work/form.html" | head -n 1 | cut -d '"' -f 2)
[ -n "$action" ] || fail "the create form has no action field"
answer=$(status -c "$work/cookies" -H "Origin: $url" -F "$action=" -F next=/ -F username=smoke \
  -F "password=smoke test password" -F "confirm=smoke test password" "$url/sign-in")
case "$answer" in
  303*) ;;
  *) fail "creating the sign-in answered '$answer'" ;;
esac
grep -q nestegg-session "$work/cookies" || fail "no session after creating the sign-in"
[ "$(status -b "$work/cookies" "$url/accounts")" = "200 " ] || fail "the new sign-in does not open the app"
pass "the sign-in was created through the form"
signed_out_shows_nothing

[ "$(docker exec "$name" id -u)" != 0 ] || fail "running as root"
pass "runs as a user that is not root"
docker exec "$name" sh -c 'test "$(stat -c %a /data/secret.key)" = 600' || fail "the secret key is readable by others"
leaked=$(docker exec "$name" sh -c 'find /app \( -name "*.test.mjs" -o -name ".env*" -o -name "*.sqlite*" -o -name "*.key" -o -name .git -o -name tests -o -name "*.png" \) -not -path "/app/node_modules/*"; ls -d /app/data 2>/dev/null || true')
[ -z "$leaked" ] || fail "files that should not be in the image: $leaked"
pass "no data, tests or secrets files in the image"

docker exec "$name" npm run --silent sync > "$work/sync.log" 2>&1 || { cat "$work/sync.log"; fail "npm run sync failed"; }
grep -q "No enabled connections" "$work/sync.log" || fail "unexpected output from npm run sync"
pass "npm run sync works"

version=$(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.version"}}' "$image")
curl -sS -b "$work/cookies" "$url/settings" | sed 's/<!-- -->//g' | grep -qF "${version:+Version }${version:-Development}" ||
  fail "Settings does not show the version"
pass "Settings shows ${version:-Development}"

stop_quickly() {
  local began=$SECONDS code
  docker stop -t 30 "$name" >/dev/null
  [ $((SECONDS - began)) -le 10 ] || fail "took more than 10 seconds to stop"
  code=$(docker inspect -f '{{.State.ExitCode}}' "$name")
  [ "$code" != 137 ] || fail "had to be killed"
  pass "stopped in $((SECONDS - began)) seconds with code $code"
}

# A new container on the same volume, as an update does.
stop_quickly
start "$volume"
[ "$(status -b "$work/cookies" "$url/accounts")" = "200 " ] || fail "the sign-in did not survive a new container"
curl -sS "$url/sign-in" > "$work/again.html"
if grep -q "Create your sign-in" "$work/again.html"; then fail "offered to create a sign-in again"; fi
signed_out_shows_nothing
pass "data survived a new container"

printf 'a second smoke password\na second smoke password\n' | docker exec -i "$name" npm run --silent reset-password > "$work/reset.log" 2>&1 ||
  { cat "$work/reset.log"; fail "npm run reset-password failed"; }
grep -q "Password changed for smoke" "$work/reset.log" || fail "the password was not reset"
pass "npm run reset-password works"
stop_quickly

# A database one schema version behind, made with the image's own migrations.
docker volume create "$upgrade" >/dev/null
old=$(docker run --rm -v "$upgrade:/data" --entrypoint node "$image" --experimental-strip-types --input-type=module -e '
  import { DatabaseSync } from "node:sqlite";
  import { migrations } from "/app/server/db/migrations.ts";
  const db = new DatabaseSync("/data/nestegg.sqlite");
  db.exec("PRAGMA foreign_keys = OFF");
  const before = migrations.slice(0, -1);
  for (const migration of before) db.exec(migration.sql);
  db.exec("PRAGMA user_version = " + before.at(-1).version);
  db.exec("CREATE TABLE smoke_marker (value TEXT); INSERT INTO smoke_marker VALUES (1)");
  console.log(before.at(-1).version);
')
start "$upgrade"
docker exec "$name" sh -c "ls /data/backups/nestegg-v$old-*.sqlite" >/dev/null 2>&1 || fail "no backup of the version $old database"
docker exec "$name" sh -c 'test "$(stat -c %a /data/backups)" = 700 && test "$(stat -c %a /data/backups/*.sqlite)" = 600' ||
  fail "the backup is readable by others"
docker exec "$name" node -e '
  const { DatabaseSync } = require("node:sqlite");
  const { readdirSync } = require("node:fs");
  const [old] = process.argv.slice(1).map(Number);
  const open = (file) => new DatabaseSync(file, { readOnly: true });
  const version = (db) => db.prepare("PRAGMA user_version").get().user_version;
  const marker = (db) => db.prepare("SELECT COUNT(*) AS n FROM smoke_marker").get().n;
  const live = open("/data/nestegg.sqlite");
  const copy = open("/data/backups/" + readdirSync("/data/backups")[0]);
  if (version(live) <= old || version(copy) !== old || marker(live) !== 1 || marker(copy) !== 1) process.exit(1);
' "$old" || fail "the upgrade or its backup is wrong"
pass "a version $old database was backed up and upgraded"
stop_quickly

echo "Smoke test passed for $image"
