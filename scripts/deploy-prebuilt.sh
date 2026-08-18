#!/usr/bin/env bash
set -Eeuo pipefail

SERVICES=(aivoya-web-runtime.service aivoya-api.service aivoya-worker.service)
DEPLOY_ROOT=/opt/aivoya
WEBSITE_ROOT=/opt/aivoya-website
BACKEND_CURRENT="$DEPLOY_ROOT/current"
WEBSITE_CURRENT="$WEBSITE_ROOT/current"
ENV_FILE="$DEPLOY_ROOT/shared/.env"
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

  ln -s "$target" "$temporary" || return 1
  if ! node -e "require('node:fs').renameSync(process.argv[1], process.argv[2])" "$temporary" "$link"; then
    unlink "$temporary" 2>/dev/null || true
    return 1
  fi
}

rollback() {
  printf 'deployment rollback stage=%s\n' "$STAGE" >&2
  atomic_link "$OLD_BACKEND" "$BACKEND_CURRENT" || true
  atomic_link "$OLD_WEBSITE" "$WEBSITE_CURRENT" || true
  systemctl restart "${SERVICES[@]}" || true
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
[[ $EUID == 0 ]] || fail 'deployment must run as root'
[[ -f "$ARCHIVE_INPUT" && ! -L "$ARCHIVE_INPUT" ]] || fail 'invalid release archive'

for command in tar realpath node diff systemctl nginx curl sudo pg_dump pg_restore; do
  command -v "$command" >/dev/null || fail "required command unavailable: $command"
done

ARCHIVE="$(realpath "$ARCHIVE_INPUT")"
[[ "$ARCHIVE" == "$DEPLOY_ROOT/incoming/$SHA-prebuilt.tar.gz" ]] || fail 'archive path does not match commit SHA'
[[ -L "$BACKEND_CURRENT" && -L "$WEBSITE_CURRENT" ]] || fail 'current release links are missing'
OLD_BACKEND="$(realpath "$BACKEND_CURRENT")"
OLD_WEBSITE="$(realpath "$WEBSITE_CURRENT")"
[[ -d "$OLD_BACKEND" && -d "$OLD_WEBSITE" ]] || fail 'current release targets are missing'
[[ -f "$ENV_FILE" ]] || fail 'production environment file is missing'
id aivoya >/dev/null 2>&1 || fail 'application user is missing'
id www-data >/dev/null 2>&1 || fail 'website user is missing'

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

cp -R "$BACKEND_RELEASE/website/dist/." "$WEBSITE_RELEASE/"
printf '%s\n' "$SHA" >"$WEBSITE_RELEASE/.release-commit"
chown -R aivoya:aivoya "$BACKEND_RELEASE"
chown -R www-data:www-data "$WEBSITE_RELEASE"

MIGRATIONS=packages/database/prisma/migrations
MIGRATION_REQUIRED=0
if [[ ! -d "$OLD_BACKEND/$MIGRATIONS" ]] || ! diff -qr "$OLD_BACKEND/$MIGRATIONS" "$BACKEND_RELEASE/$MIGRATIONS" >/dev/null; then
  MIGRATION_REQUIRED=1
fi

if [[ "$MIGRATION_REQUIRED" == 1 ]]; then
  STAGE=backup
  install -d -m 700 "$BACKUP_DIR"
  {
    printf 'backend=%s\n' "$OLD_BACKEND"
    printf 'website=%s\n' "$OLD_WEBSITE"
  } >"$BACKUP_DIR/previous-links"
  chmod 600 "$BACKUP_DIR/previous-links"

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
systemctl restart aivoya-web-runtime.service aivoya-api.service
systemctl start aivoya-worker.service

health_check() {
  nginx -t >/dev/null
  systemctl is-active --quiet "${SERVICES[@]}"
  curl --fail --silent --show-error http://127.0.0.1:3355/health/live >/dev/null
  curl --fail --silent --show-error http://127.0.0.1:3355/health/ready >/dev/null
  curl --fail --silent --show-error https://aivoya.szyqai.com/system/ >/dev/null
  curl --fail --silent --show-error https://aivoya.szyqai.com/ >/dev/null
}

STAGE=health
for attempt in {1..12}; do
  if health_check; then
    SWITCHED=0
    printf 'deployment succeeded sha=%s release=%s migration=%s\n' "$SHA" "$RELEASE_ID" "$MIGRATION_REQUIRED"
    exit 0
  fi
  if [[ "$attempt" != 12 ]]; then sleep 5; fi
done
fail 'production health checks failed'
