#!/usr/bin/env bash
set -Eeuo pipefail

SERVICES=(aivoya-web-runtime.service aivoya-api.service aivoya-worker.service)
TEST_MODE="${AIVOYA_DEPLOY_TEST_MODE:-0}"
INTEGRATION_WORKER_HEALTH_BYPASS="${AIVOYA_INTEGRATION_WORKER_HEALTH_BYPASS:-false}"
case "$INTEGRATION_WORKER_HEALTH_BYPASS" in
  true)
    printf '%s\n' 'integration worker health bypass active'
    ;;
  false)
    ;;
  *)
    printf '%s\n' 'invalid integration worker health bypass flag' >&2
    exit 1
    ;;
esac
if [[ "$TEST_MODE" == 1 ]]; then
  DEPLOY_ROOT="${AIVOYA_DEPLOY_ROOT:?AIVOYA_DEPLOY_ROOT is required in test mode}"
  WEBSITE_ROOT="${AIVOYA_WEBSITE_ROOT:?AIVOYA_WEBSITE_ROOT is required in test mode}"
  SYSTEMD_DIR="${AIVOYA_SYSTEMD_DIR:?AIVOYA_SYSTEMD_DIR is required in test mode}"
  PATH="${AIVOYA_DEPLOY_TEST_BIN:?AIVOYA_DEPLOY_TEST_BIN is required in test mode}:$PATH"
  HEALTH_ATTEMPTS="${AIVOYA_HEALTH_ATTEMPTS:-1}"
  HEALTH_INTERVAL="${AIVOYA_HEALTH_INTERVAL:-0}"
  TEST_WORKER_HEALTH="${AIVOYA_DEPLOY_TEST_WORKER_HEALTH:-0}"
else
  [[ $EUID == 0 ]] || { printf '%s\n' 'deployment must run as root' >&2; exit 1; }
  [[ -z "${AIVOYA_DEPLOY_ROOT:-}${AIVOYA_WEBSITE_ROOT:-}${AIVOYA_SYSTEMD_DIR:-}${AIVOYA_DEPLOY_TEST_BIN:-}${AIVOYA_DEPLOY_TEST_WORKER_HEALTH:-}" ]] \
    || { printf '%s\n' 'deployment path overrides are forbidden in production' >&2; exit 1; }
  DEPLOY_ROOT=/opt/aivoya
  WEBSITE_ROOT=/opt/aivoya-website
  SYSTEMD_DIR=/etc/systemd/system
  HEALTH_ATTEMPTS=12
  HEALTH_INTERVAL=5
  TEST_WORKER_HEALTH=0
fi
BACKEND_CURRENT="$DEPLOY_ROOT/current"
WEBSITE_CURRENT="$WEBSITE_ROOT/current"
ENV_FILE="$DEPLOY_ROOT/shared/.env"
WORKER_DROPIN_RELATIVE="aivoya-worker.service.d/10-runtime-contract.conf"
WORKER_DROPIN="$SYSTEMD_DIR/$WORKER_DROPIN_RELATIVE"
WORKER_STANDARD_PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
STAGE=preflight
SWITCHED=0
OLD_BACKEND=
OLD_WEBSITE=
BACKUP_DIR=

fail() {
  printf '%s\n' "$1" >&2
  return 1
}

atomic_link() {
  local target="$1"
  local link="$2"
  local temporary="${link}.next.$$.$RANDOM"

  ln -s "$target" "$temporary" || return 1
  if ! node -e "require('node:fs').renameSync(process.argv[1], process.argv[2])" "$temporary" "$link"; then
    unlink "$temporary" 2>/dev/null || true
    return 1
  fi
}

rollback() {
  local rollback_failed=0

  printf 'deployment rollback stage=%s\n' "$STAGE" >&2
  atomic_link "$OLD_BACKEND" "$BACKEND_CURRENT" >/dev/null 2>&1 || rollback_failed=1
  atomic_link "$OLD_WEBSITE" "$WEBSITE_CURRENT" >/dev/null 2>&1 || rollback_failed=1
  if [[ -n "$BACKUP_DIR" && -f "$BACKUP_DIR/worker-dropin" ]]; then
    install -d -m 755 "$(dirname "$WORKER_DROPIN")" >/dev/null 2>&1 || rollback_failed=1
    install -m 644 "$BACKUP_DIR/worker-dropin" "$WORKER_DROPIN" >/dev/null 2>&1 || rollback_failed=1
  elif [[ -n "$BACKUP_DIR" && -f "$BACKUP_DIR/worker-dropin-absent" ]]; then
    rm -f -- "$WORKER_DROPIN" >/dev/null 2>&1 || rollback_failed=1
  fi
  systemctl daemon-reload >/dev/null 2>&1 || rollback_failed=1
  systemctl reset-failed aivoya-worker.service >/dev/null 2>&1 || rollback_failed=1
  systemctl restart "${SERVICES[@]}" >/dev/null 2>&1 || rollback_failed=1
  if (( rollback_failed )); then
    printf '%s\n' 'rollback failed; operator action required' >&2
  fi
}

on_error() {
  local code=$?
  trap - ERR
  if [[ "$SWITCHED" == 1 ]]; then rollback; fi
  printf 'deployment failed stage=%s code=%s\n' "$STAGE" "$code" >&2
  exit "$code"
}

trap on_error ERR

[[ $# == 2 ]] || fail 'usage: deploy-prebuilt.sh <commit-sha> <archive-path>'
SHA="$1"
ARCHIVE_INPUT="$2"
[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || fail 'invalid commit SHA'
[[ -f "$ARCHIVE_INPUT" && ! -L "$ARCHIVE_INPUT" ]] || fail 'invalid release archive'

for command in tar realpath node diff systemctl nginx curl sudo pg_dump pg_restore install; do
  command -v "$command" >/dev/null || fail "required command unavailable: $command"
done
if [[ "$TEST_MODE" != 1 ]]; then
  WORKER_NODE_VERSION="$(PATH="$WORKER_STANDARD_PATH" node --version 2>/dev/null)" \
    || fail 'worker Node runtime unavailable on standard PATH'
  [[ "$WORKER_NODE_VERSION" =~ ^v24\.[0-9]+\.[0-9]+$ ]] \
    || fail 'worker Node runtime version is unsupported'
fi

[[ "$HEALTH_ATTEMPTS" =~ ^[1-9][0-9]*$ ]] || fail 'invalid health attempt count'
[[ "$HEALTH_INTERVAL" =~ ^[0-9]+$ ]] || fail 'invalid health interval'
[[ "$TEST_WORKER_HEALTH" =~ ^[01]$ ]] || fail 'invalid test worker health flag'

ARCHIVE="$(realpath "$ARCHIVE_INPUT")"
ARCHIVE_ROOT="$(realpath "$DEPLOY_ROOT/incoming")"
[[ "$ARCHIVE" == "$ARCHIVE_ROOT/$SHA-prebuilt.tar.gz" ]] || fail 'archive path does not match commit SHA'
[[ ! -L "$WORKER_DROPIN" ]] || fail 'worker systemd drop-in symlink is not allowed'
[[ -L "$BACKEND_CURRENT" && -L "$WEBSITE_CURRENT" ]] || fail 'current release links are missing'
OLD_BACKEND="$(realpath "$BACKEND_CURRENT")"
OLD_WEBSITE="$(realpath "$WEBSITE_CURRENT")"
[[ -d "$OLD_BACKEND" && -d "$OLD_WEBSITE" ]] || fail 'current release targets are missing'
[[ -f "$ENV_FILE" ]] || fail 'production environment file is missing'
if [[ "$TEST_MODE" != 1 ]]; then
  id aivoya >/dev/null 2>&1 || fail 'application user is missing'
  id www-data >/dev/null 2>&1 || fail 'website user is missing'
fi

RELEASE_ID="${SHA}-$(date -u +%Y%m%dT%H%M%SZ)"
BACKEND_RELEASE="$DEPLOY_ROOT/releases/$RELEASE_ID"
WEBSITE_RELEASE="$WEBSITE_ROOT/releases/$RELEASE_ID"
BACKUP_DIR="$DEPLOY_ROOT/backups/$RELEASE_ID"
[[ ! -e "$BACKEND_RELEASE" && ! -e "$WEBSITE_RELEASE" ]] || fail 'release already exists'

STAGE=extract
install -d -m 755 "$BACKEND_RELEASE" "$WEBSITE_RELEASE"
tar --extract --gzip --no-same-owner --no-same-permissions --file="$ARCHIVE" --directory="$BACKEND_RELEASE"
[[ "$(<"$BACKEND_RELEASE/.release-commit")" == "$SHA" ]] || fail 'release marker mismatch'
[[ -d "$BACKEND_RELEASE/node_modules" ]] || fail 'prebuilt runtime dependencies are missing'
[[ -s "$BACKEND_RELEASE/apps/web/dist/index.html" ]] || fail 'system UI build is missing'
[[ -s "$BACKEND_RELEASE/website/dist/index.html" ]] || fail 'website build is missing'
[[ -f "$BACKEND_RELEASE/apps/worker/dist/main.js" ]] || fail 'canonical worker build is missing'
[[ -f "$BACKEND_RELEASE/scripts/aivoya-worker-launcher.sh" ]] || fail 'worker launcher is missing'
[[ -s "$BACKEND_RELEASE/scripts/systemd/$WORKER_DROPIN_RELATIVE" ]] || fail 'worker systemd drop-in is missing'
[[ ! -L "$BACKEND_RELEASE/apps/worker/dist/main.js" ]] || fail 'canonical worker build must not be a symlink'
[[ ! -L "$BACKEND_RELEASE/scripts/aivoya-worker-launcher.sh" ]] || fail 'worker launcher must not be a symlink'
[[ ! -L "$BACKEND_RELEASE/scripts/systemd/$WORKER_DROPIN_RELATIVE" ]] || fail 'worker systemd drop-in must not be a symlink'
chmod 750 "$BACKEND_RELEASE/scripts/aivoya-worker-launcher.sh"

cp -R "$BACKEND_RELEASE/website/dist/." "$WEBSITE_RELEASE/"
printf '%s\n' "$SHA" >"$WEBSITE_RELEASE/.release-commit"
if [[ "$TEST_MODE" != 1 ]]; then
  chown -R aivoya:aivoya "$BACKEND_RELEASE"
  chown -R www-data:www-data "$WEBSITE_RELEASE"
fi

MIGRATIONS=packages/database/prisma/migrations
MIGRATION_REQUIRED=0
if [[ ! -d "$OLD_BACKEND/$MIGRATIONS" ]] || ! diff -qr "$OLD_BACKEND/$MIGRATIONS" "$BACKEND_RELEASE/$MIGRATIONS" >/dev/null; then
  MIGRATION_REQUIRED=1
fi

STAGE=backup
install -d -m 700 "$BACKUP_DIR"
{
  printf 'backend=%s\n' "$OLD_BACKEND"
  printf 'website=%s\n' "$OLD_WEBSITE"
} >"$BACKUP_DIR/previous-links"
chmod 600 "$BACKUP_DIR/previous-links"
if [[ -f "$WORKER_DROPIN" && ! -L "$WORKER_DROPIN" ]]; then
  install -m 600 "$WORKER_DROPIN" "$BACKUP_DIR/worker-dropin"
else
  : >"$BACKUP_DIR/worker-dropin-absent"
  chmod 600 "$BACKUP_DIR/worker-dropin-absent"
fi

if [[ "$MIGRATION_REQUIRED" == 1 ]]; then
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a
  : "${DATABASE_DIRECT_URL:?DATABASE_DIRECT_URL is required}"
  DATABASE_NAME="$(node -e '
    const url = new URL(process.env.DATABASE_DIRECT_URL)
    const name = decodeURIComponent(url.pathname.replace(/^\/+/, ""))
    if (!/^[A-Za-z0-9_-]+$/.test(name)) process.exit(1)
    process.stdout.write(name)
  ')" || fail 'invalid production database name'
  sudo -u postgres -- pg_dump --format=custom --dbname="$DATABASE_NAME" >"$BACKUP_DIR/database.dump"
  pg_restore --list "$BACKUP_DIR/database.dump" >/dev/null
  chmod 600 "$BACKUP_DIR/database.dump"

  STAGE=migrate
  DATABASE_URL="$DATABASE_DIRECT_URL"
  export DATABASE_URL DATABASE_DIRECT_URL
  (
    cd "$BACKEND_RELEASE"
    sudo -u aivoya --preserve-env=DATABASE_URL,DATABASE_DIRECT_URL -- npm run db:deploy
  )
fi

STAGE=switch
SWITCHED=1
# The worker can need up to its full graceful-shutdown timeout. Keep the old
# API and Web Runtime serving while it drains so deployments do not expose an
# HTML 502 page to browser API clients.
systemctl stop aivoya-worker.service
atomic_link "$BACKEND_RELEASE" "$BACKEND_CURRENT"
atomic_link "$WEBSITE_RELEASE" "$WEBSITE_CURRENT"
install -d -m 755 "$(dirname "$WORKER_DROPIN")"
install -m 644 "$BACKEND_CURRENT/scripts/systemd/$WORKER_DROPIN_RELATIVE" "$WORKER_DROPIN"
systemctl daemon-reload
systemctl reset-failed aivoya-worker.service
systemctl restart aivoya-web-runtime.service aivoya-api.service
systemctl start aivoya-worker.service

worker_runtime_health_check() {
  local result exit_code=0 safe_result
  if result="$(trap - ERR; node "$BACKEND_CURRENT/scripts/worker-runtime-health.mjs" 2>/dev/null)"; then
    :
  else
    exit_code=$?
  fi
  if safe_result="$(trap - ERR; printf '%s' "$result" | node -e '
    let source = ""
    process.stdin.setEncoding("utf8")
    process.stdin.on("data", (chunk) => { source += chunk })
    process.stdin.on("end", () => {
      let value = {}
      let validObject = false
      try {
        const parsed = JSON.parse(source)
        if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
          value = parsed
          validObject = true
        }
      } catch {}
      const rawFailedChecks = Array.isArray(value.failedChecks) ? value.failedChecks : null
      const safeFailedChecks = rawFailedChecks?.filter(
        (item) => typeof item === "string" && /^[A-Za-z][A-Za-z0-9.]{0,63}$/.test(item),
      ) ?? []
      const invalidOutput = !validObject
        || rawFailedChecks === null
        || rawFailedChecks.length > 32
        || safeFailedChecks.length !== rawFailedChecks.length
      const failedChecks = [...new Set([
        ...safeFailedChecks.slice(0, 32),
        ...(invalidOutput ? ["workerHealthOutputInvalid"] : []),
      ])]
      const systemd = value.systemd !== null
        && typeof value.systemd === "object"
        && !Array.isArray(value.systemd) ? value.systemd : {}
      const resultValues = new Set(["success", "protocol", "timeout", "watchdog", "exit-code", "signal", "core-dump", "start-limit-hit", "resources", "oom-kill", "UNKNOWN"])
      process.stdout.write(JSON.stringify({
        ready: value.ready === true,
        failedChecks,
        systemd: {
          nRestarts: Number.isSafeInteger(systemd.nRestarts) && systemd.nRestarts >= 0 ? systemd.nRestarts : null,
          result: resultValues.has(systemd.result) ? systemd.result : "UNKNOWN",
          execMainStatus: Number.isSafeInteger(systemd.execMainStatus) ? systemd.execMainStatus : null,
        },
      }))
    })
  ' 2>/dev/null)"; then
    :
  else
    exit_code=1
    safe_result='{"ready":false,"failedChecks":["workerHealthOutputInvalid"],"systemd":{"nRestarts":null,"result":"UNKNOWN","execMainStatus":null}}'
  fi
  if [[ "$exit_code" == 0 ]] && node -e '
    const value = JSON.parse(process.argv[1])
    const systemd = value.systemd ?? {}
    process.exit(value.ready === true
      && value.failedChecks.length === 0
      && Number.isSafeInteger(systemd.nRestarts)
      && systemd.nRestarts >= 0
      && systemd.result === "success"
      && systemd.execMainStatus === 0 ? 0 : 1)
  ' "$safe_result" 2>/dev/null; then
    return 0
  fi
  printf 'worker health check failed result=%s\n' "$safe_result" >&2
  return 1
}

systemd_unit_health_check() {
  local unit="$1" details active=UNKNOWN sub=UNKNOWN restarts=UNKNOWN name value
  if systemctl is-active --quiet "$unit" 2>/dev/null; then return 0; fi
  details="$(systemctl show --property=ActiveState,SubState,NRestarts "$unit" 2>/dev/null || true)"
  while IFS='=' read -r name value; do
    case "$name" in
      ActiveState) [[ "$value" =~ ^[a-z-]+$ ]] && active="$value" ;;
      SubState) [[ "$value" =~ ^[a-z-]+$ ]] && sub="$value" ;;
      NRestarts) [[ "$value" =~ ^[0-9]+$ ]] && restarts="$value" ;;
    esac
  done <<<"$details"
  printf 'health check failed unit=%s ActiveState=%s SubState=%s NRestarts=%s\n' \
    "$unit" "$active" "$sub" "$restarts" >&2
  return 1
}

http_health_check() {
  local url="$1" http_status curl_exit=0
  if http_status="$(trap - ERR; curl --fail --silent --output /dev/null --write-out '%{http_code}' "$url" 2>/dev/null)"; then
    return 0
  else
    curl_exit=$?
  fi
  [[ "$http_status" =~ ^[0-9]{3}$ ]] || http_status=000
  printf 'health check failed url=%s curlExit=%s httpStatus=%s\n' \
    "$url" "$curl_exit" "$http_status" >&2
  return "$curl_exit"
}

health_check() {
  local status=0
  nginx -t >/dev/null || status=$?
  for unit in "${SERVICES[@]}"; do
    systemd_unit_health_check "$unit" || status=$?
  done
  http_health_check http://127.0.0.1:3355/health/live || status=$?
  http_health_check http://127.0.0.1:3355/health/ready || status=$?
  http_health_check https://aivoya.szyqai.com/system/ || status=$?
  http_health_check https://aivoya.szyqai.com/ || status=$?
  if { [[ "$TEST_MODE" != 1 ]] || [[ "$TEST_WORKER_HEALTH" == 1 ]]; } \
    && [[ "$status" == 0 && "$INTEGRATION_WORKER_HEALTH_BYPASS" == false ]]; then
    worker_runtime_health_check || status=$?
  fi
  return "$status"
}

STAGE=health
for ((attempt = 1; attempt <= HEALTH_ATTEMPTS; attempt += 1)); do
  if health_check; then
    SWITCHED=0
    printf 'deployment succeeded sha=%s release=%s migration=%s\n' "$SHA" "$RELEASE_ID" "$MIGRATION_REQUIRED"
    exit 0
  fi
  if (( attempt < HEALTH_ATTEMPTS )); then sleep "$HEALTH_INTERVAL"; fi
done
fail 'production health checks failed'
