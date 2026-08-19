#!/usr/bin/env bash
set -Eeuo pipefail

SERVICES=(aivoya-web-runtime.service aivoya-api.service aivoya-worker.service)
STAGE=preflight
SWITCHED=0
OLD_BACKEND=
OLD_WEBSITE=

fail() {
  printf '%s\n' "$1" >&2
  return 1
}

atomic_link() {
  local target="$1"
  local link="$2"
  local temporary="${link}.next.$$.$RANDOM"

  if ! ln -s "$target" "$temporary"; then
    return 1
  fi
  if ! node -e "require('node:fs').renameSync(process.argv[1], process.argv[2])" "$temporary" "$link"; then
    rm -f -- "$temporary"
    return 1
  fi
}

rollback_links() {
  local rollback_failed=0

  printf 'deployment rollback stage=%s\n' "$STAGE" >&2
  if [[ -n "$OLD_BACKEND" ]]; then
    atomic_link "$OLD_BACKEND" "$BACKEND_CURRENT" || rollback_failed=1
  fi
  if [[ -n "$OLD_WEBSITE" ]]; then
    atomic_link "$OLD_WEBSITE" "$WEBSITE_CURRENT" || rollback_failed=1
  fi
  systemctl restart "${SERVICES[@]}" || rollback_failed=1
  return "$rollback_failed"
}

on_error() {
  local code=$?
  trap - ERR

  if [[ "$SWITCHED" == 1 ]]; then
    rollback_links || printf 'deployment rollback failed; operator action required\n' >&2
  fi
  printf 'deployment failed stage=%s code=%s\n' "$STAGE" "$code" >&2
  exit "$code"
}

trap on_error ERR

[[ $# == 2 ]] || fail 'usage: deploy-production.sh <commit-sha> <archive-path>'
SHA="$1"
ARCHIVE_INPUT="$2"
[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || fail 'invalid commit SHA'

TEST_MODE="${AIVOYA_DEPLOY_TEST_MODE:-0}"
if [[ "$TEST_MODE" == 1 ]]; then
  DEPLOY_ROOT="${AIVOYA_DEPLOY_ROOT:?AIVOYA_DEPLOY_ROOT is required in test mode}"
  WEBSITE_ROOT="${AIVOYA_WEBSITE_ROOT:?AIVOYA_WEBSITE_ROOT is required in test mode}"
  SYSTEMD_DIR="${AIVOYA_SYSTEMD_DIR:?AIVOYA_SYSTEMD_DIR is required in test mode}"
  NGINX_CONFIG="${AIVOYA_NGINX_CONFIG:?AIVOYA_NGINX_CONFIG is required in test mode}"
  PATH="${AIVOYA_DEPLOY_TEST_BIN:?AIVOYA_DEPLOY_TEST_BIN is required in test mode}:$PATH"
  HEALTH_ATTEMPTS="${AIVOYA_HEALTH_ATTEMPTS:-1}"
  HEALTH_INTERVAL="${AIVOYA_HEALTH_INTERVAL:-0}"
else
  [[ $EUID == 0 ]] || fail 'production deployment must run as root'
  [[ -z "${AIVOYA_DEPLOY_ROOT:-}${AIVOYA_WEBSITE_ROOT:-}${AIVOYA_SYSTEMD_DIR:-}${AIVOYA_NGINX_CONFIG:-}${AIVOYA_DEPLOY_TEST_BIN:-}" ]] \
    || fail 'deployment path overrides are forbidden in production'
  DEPLOY_ROOT=/opt/aivoya
  WEBSITE_ROOT=/opt/aivoya-website
  SYSTEMD_DIR=/etc/systemd/system
  NGINX_CONFIG=/etc/nginx
  HEALTH_ATTEMPTS=12
  HEALTH_INTERVAL=5
fi

BACKEND_RELEASES="$DEPLOY_ROOT/releases"
WEBSITE_RELEASES="$WEBSITE_ROOT/releases"
BACKEND_CURRENT="$DEPLOY_ROOT/current"
WEBSITE_CURRENT="$WEBSITE_ROOT/current"
SHARED_DIR="$DEPLOY_ROOT/shared"
ENV_FILE="$SHARED_DIR/.env"
BACKUP_ROOT="$DEPLOY_ROOT/backups"
INCOMING_DIR="$DEPLOY_ROOT/incoming"

for command in tar realpath node npm pg_dump pg_dumpall pg_restore systemctl nginx curl install; do
  command -v "$command" >/dev/null || fail "required command unavailable: $command"
done

[[ "$HEALTH_ATTEMPTS" =~ ^[1-9][0-9]*$ ]] || fail 'invalid health attempt count'
[[ "$HEALTH_INTERVAL" =~ ^[0-9]+$ ]] || fail 'invalid health interval'
[[ ! -L "$ARCHIVE_INPUT" ]] || fail 'archive must not be a symlink'
[[ -f "$ARCHIVE_INPUT" ]] || fail 'archive does not exist'
ARCHIVE="$(realpath "$ARCHIVE_INPUT")"
[[ "$(basename "$ARCHIVE")" == "$SHA.tar.gz" ]] || fail 'archive name does not match commit SHA'
if [[ "$TEST_MODE" != 1 ]]; then
  [[ "$ARCHIVE" == "$INCOMING_DIR/$SHA.tar.gz" ]] || fail 'archive is outside the incoming directory'
  id aivoya >/dev/null 2>&1 || fail 'application user aivoya does not exist'
  id www-data >/dev/null 2>&1 || fail 'website user www-data does not exist'
  for service in "${SERVICES[@]}"; do
    systemctl cat "$service" >/dev/null || fail "required service unavailable: $service"
  done
fi

[[ -f "$ENV_FILE" ]] || fail 'production environment file is missing'
[[ -L "$BACKEND_CURRENT" ]] || fail 'backend current link is missing'
[[ -L "$WEBSITE_CURRENT" ]] || fail 'website current link is missing'
OLD_BACKEND="$(readlink "$BACKEND_CURRENT")"
OLD_WEBSITE="$(readlink "$WEBSITE_CURRENT")"
[[ -d "$OLD_BACKEND" ]] || fail 'backend current target is unavailable'
[[ -d "$OLD_WEBSITE" ]] || fail 'website current target is unavailable'

RELEASE_ID="${SHA}-$(date -u +%Y%m%dT%H%M%SZ)"
BACKEND_RELEASE="$BACKEND_RELEASES/$RELEASE_ID"
WEBSITE_RELEASE="$WEBSITE_RELEASES/$RELEASE_ID"
BACKUP_DIR="$BACKUP_ROOT/$RELEASE_ID"
[[ ! -e "$BACKEND_RELEASE" && ! -e "$WEBSITE_RELEASE" && ! -e "$BACKUP_DIR" ]] \
  || fail 'release identifier already exists'

STAGE=extract
install -d -m 755 "$BACKEND_RELEASES" "$WEBSITE_RELEASES"
install -d -m 700 "$BACKUP_ROOT"
install -d -m 755 "$BACKEND_RELEASE"
tar --extract --gzip --no-same-owner --no-same-permissions --file="$ARCHIVE" --directory="$BACKEND_RELEASE"
printf '%s\n' "$SHA" >"$BACKEND_RELEASE/.release-commit"
[[ "$(<"$BACKEND_RELEASE/.release-commit")" == "$SHA" ]] || fail 'release commit marker mismatch'

if [[ "$TEST_MODE" != 1 ]]; then
  chown -R aivoya:aivoya "$BACKEND_RELEASE"
fi

run_as_application() {
  if [[ "$TEST_MODE" == 1 ]]; then
    "$@"
  else
    sudo -u aivoya -- "$@"
  fi
}

STAGE=build
(
  cd "$BACKEND_RELEASE"
  run_as_application env PUPPETEER_SKIP_DOWNLOAD=1 npm ci --include=dev
  run_as_application env PUPPETEER_SKIP_DOWNLOAD=1 npm run verify:runtime
  run_as_application env PUPPETEER_SKIP_DOWNLOAD=1 npm run verify:web
  run_as_application env PUPPETEER_SKIP_DOWNLOAD=1 npm run verify:memory-boundary
  run_as_application env PUPPETEER_SKIP_DOWNLOAD=1 npm run build --workspace @aivoya/contracts
  run_as_application env PUPPETEER_SKIP_DOWNLOAD=1 npm run build --workspace @aivoya/agent-portable-runtime
  run_as_application env PUPPETEER_SKIP_DOWNLOAD=1 npm run build --workspace @aivoya/outreach-execution-core
  run_as_application env PUPPETEER_SKIP_DOWNLOAD=1 npm run build --workspace @aivoya/buyer-qualification
  run_as_application env PUPPETEER_SKIP_DOWNLOAD=1 npm run db:validate
  run_as_application env PUPPETEER_SKIP_DOWNLOAD=1 npm run build
  run_as_application env PUPPETEER_SKIP_DOWNLOAD=1 npm run verify:phase-one:production
  run_as_application env PUPPETEER_SKIP_DOWNLOAD=1 npm --prefix website ci --include=dev
  run_as_application env PUPPETEER_SKIP_DOWNLOAD=1 npm --prefix website run build
)

[[ -d "$BACKEND_RELEASE/apps/web/dist" ]] || fail 'application build output is missing'
[[ -d "$BACKEND_RELEASE/website/dist" ]] || fail 'website build output is missing'
install -d -m 755 "$WEBSITE_RELEASE"
cp -R "$BACKEND_RELEASE/website/dist/." "$WEBSITE_RELEASE/"
printf '%s\n' "$SHA" >"$WEBSITE_RELEASE/.release-commit"
if [[ "$TEST_MODE" != 1 ]]; then
  chown -R www-data:www-data "$WEBSITE_RELEASE"
fi

STAGE=backup
install -d -m 700 "$BACKUP_DIR"
install -m 600 "$ENV_FILE" "$BACKUP_DIR/production.env"
{
  printf 'backend=%s\n' "$OLD_BACKEND"
  printf 'website=%s\n' "$OLD_WEBSITE"
} >"$BACKUP_DIR/previous-links"
chmod 600 "$BACKUP_DIR/previous-links"

install -d -m 700 "$BACKUP_DIR/systemd"
for service in "${SERVICES[@]}"; do
  install -m 600 "$SYSTEMD_DIR/$service" "$BACKUP_DIR/systemd/$service"
done

if [[ "$TEST_MODE" == 1 ]]; then
  install -m 600 "$NGINX_CONFIG" "$BACKUP_DIR/nginx.conf"
else
  tar --create --gzip --file="$BACKUP_DIR/nginx-config.tar.gz" \
    --directory="$NGINX_CONFIG" nginx.conf conf.d sites-available sites-enabled
  chmod 600 "$BACKUP_DIR/nginx-config.tar.gz"
fi

install -d -m 700 "$BACKUP_DIR/sqlite"
while IFS= read -r -d '' database; do
  install -m 600 "$database" "$BACKUP_DIR/sqlite/$(basename "$database")"
done < <(find "$SHARED_DIR" -maxdepth 1 -type f \( -name '*.db' -o -name '*.db-wal' -o -name '*.db-shm' \) -print0)

set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a
: "${DATABASE_DIRECT_URL:?DATABASE_DIRECT_URL is required}"
if [[ "$TEST_MODE" == 1 ]]; then
  pg_dump --format=custom --file="$BACKUP_DIR/database.dump" "$DATABASE_DIRECT_URL"
  pg_dumpall --roles-only --database="$DATABASE_DIRECT_URL" >"$BACKUP_DIR/roles.sql"
else
  DATABASE_NAME="$(node -e '
    const url = new URL(process.env.DATABASE_DIRECT_URL)
    const name = decodeURIComponent(url.pathname.replace(/^\/+/, ""))
    if (!/^[A-Za-z0-9_-]+$/.test(name)) process.exit(1)
    process.stdout.write(name)
  ')" || fail 'invalid production database name'
  sudo -u postgres -- pg_dump --format=custom --dbname="$DATABASE_NAME" >"$BACKUP_DIR/database.dump"
  sudo -u postgres -- pg_dumpall --roles-only >"$BACKUP_DIR/roles.sql"
fi
pg_restore --list "$BACKUP_DIR/database.dump" >/dev/null
chmod 600 "$BACKUP_DIR/database.dump" "$BACKUP_DIR/roles.sql"

STAGE=migrate
export DATABASE_DIRECT_URL
DATABASE_URL="$DATABASE_DIRECT_URL"
export DATABASE_URL
(
  cd "$BACKEND_RELEASE"
  if [[ "$TEST_MODE" == 1 ]]; then
    npm run db:deploy
  else
    sudo -u aivoya --preserve-env=DATABASE_URL,DATABASE_DIRECT_URL -- npm run db:deploy
  fi
)

STAGE=switch
SWITCHED=1
systemctl stop "${SERVICES[@]}"
atomic_link "$BACKEND_RELEASE" "$BACKEND_CURRENT"
atomic_link "$WEBSITE_RELEASE" "$WEBSITE_CURRENT"
systemctl start "${SERVICES[@]}"

health_check() {
  nginx -t >/dev/null
  systemctl is-active --quiet "${SERVICES[@]}"
  curl --fail --silent --show-error http://127.0.0.1:3355/health/live >/dev/null
  curl --fail --silent --show-error http://127.0.0.1:3355/health/ready >/dev/null
  curl --fail --silent --show-error https://aivoya.szyqai.com/system/ >/dev/null
  curl --fail --silent --show-error https://aivoya.szyqai.com/ >/dev/null
}

STAGE=health
healthy=0
for ((attempt = 1; attempt <= HEALTH_ATTEMPTS; attempt += 1)); do
  if health_check; then
    healthy=1
    break
  fi
  if (( attempt < HEALTH_ATTEMPTS )); then
    sleep "$HEALTH_INTERVAL"
  fi
done
[[ "$healthy" == 1 ]] || fail 'production health checks failed'

SWITCHED=0
STAGE=complete
printf 'deployment succeeded sha=%s release=%s\n' "$SHA" "$RELEASE_ID"
