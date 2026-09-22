#!/usr/bin/env bash
set -Eeuo pipefail

SERVICES=(aivoya-web-runtime.service aivoya-api.service aivoya-worker.service)
STAGE=preflight
SWITCHED=0
OLD_BACKEND=
OLD_WEBSITE=
CANONICAL_MIGRATION_REQUIRED=0
WEB_MIGRATION_REQUIRED=0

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

  printf 'deployment rollback stage=%s canonicalMigration=%s webMigration=%s sha=%s\n' \
    "$STAGE" "$CANONICAL_MIGRATION_REQUIRED" "$WEB_MIGRATION_REQUIRED" "${SHA:-unknown}" >&2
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
    rollback_links || printf 'deployment rollback failed; operator action required canonicalMigration=%s webMigration=%s stage=%s sha=%s\n' \
      "$CANONICAL_MIGRATION_REQUIRED" "$WEB_MIGRATION_REQUIRED" "$STAGE" "${SHA:-unknown}" >&2
  fi
  printf 'deployment failed canonicalMigration=%s webMigration=%s stage=%s sha=%s\n' \
    "$CANONICAL_MIGRATION_REQUIRED" "$WEB_MIGRATION_REQUIRED" "$STAGE" "${SHA:-unknown}" >&2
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
  export PATH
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
  PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
  export PATH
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

for command in tar realpath node npm diff pg_dump pg_dumpall pg_restore psql sudo systemctl nginx curl install; do
  command -v "$command" >/dev/null || fail "required command unavailable: $command"
done
NODE_RUNTIME_VERSION="$(node --version 2>/dev/null)" \
  || fail 'Node runtime unavailable on standard PATH'
[[ "$NODE_RUNTIME_VERSION" =~ ^v26\.[0-9]+\.[0-9]+$ ]] \
  || fail 'Node runtime version is unsupported; install Node 26 on the standard PATH before deploying'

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
    sudo -u aivoya --preserve-env=DATABASE_URL,DATABASE_DIRECT_URL -- "$@"
  fi
}

BUILD_DATABASE_URL=postgresql://build:build@127.0.0.1:5432/aivoya_build_offline
run_build() {
  run_as_application env \
    PUPPETEER_SKIP_DOWNLOAD=1 \
    DATABASE_URL="$BUILD_DATABASE_URL" \
    DATABASE_DIRECT_URL="$BUILD_DATABASE_URL" \
    "$@"
}

STAGE=build
(
  cd "$BACKEND_RELEASE"
  run_build npm ci --include=dev
  run_build npm run verify:runtime
  run_build npm run verify:web
  run_build npm run verify:memory-boundary
  run_build npm run build --workspace @aivoya/contracts
  run_build npm run build --workspace @aivoya/outreach-execution-core
  run_build npm run build --workspace @aivoya/buyer-qualification
  run_build npm run db:validate
  run_build npm run build
  run_build npm run verify:phase-one:production
  run_build npm --prefix website ci --include=dev
  run_build npm --prefix website run build
)

[[ -d "$BACKEND_RELEASE/apps/web/dist" ]] || fail 'application build output is missing'
# 同上：内部后台独立构建，缺失只会表现为 /internal/ 静默 404。
[[ -d "$BACKEND_RELEASE/apps/web/dist/internal" ]] || fail 'internal console build output is missing'
[[ -d "$BACKEND_RELEASE/website/dist" ]] || fail 'website build output is missing'
install -d -m 755 "$WEBSITE_RELEASE"
cp -R "$BACKEND_RELEASE/website/dist/." "$WEBSITE_RELEASE/"
printf '%s\n' "$SHA" >"$WEBSITE_RELEASE/.release-commit"
if [[ "$TEST_MODE" != 1 ]]; then
  chown -R www-data:www-data "$WEBSITE_RELEASE"
fi

CANONICAL_MIGRATIONS=packages/database/prisma/migrations
WEB_MIGRATIONS=apps/web/prisma/migrations
if [[ ! -d "$OLD_BACKEND/$CANONICAL_MIGRATIONS" ]] || ! diff -qr "$OLD_BACKEND/$CANONICAL_MIGRATIONS" "$BACKEND_RELEASE/$CANONICAL_MIGRATIONS" >/dev/null; then
  CANONICAL_MIGRATION_REQUIRED=1
fi
if [[ ! -d "$OLD_BACKEND/$WEB_MIGRATIONS" ]] || ! diff -qr "$OLD_BACKEND/$WEB_MIGRATIONS" "$BACKEND_RELEASE/$WEB_MIGRATIONS" >/dev/null; then
  WEB_MIGRATION_REQUIRED=1
fi

printf 'deployment canonicalMigration=%s webMigration=%s stage=%s sha=%s\n' \
  "$CANONICAL_MIGRATION_REQUIRED" "$WEB_MIGRATION_REQUIRED" "build" "$SHA"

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

DATABASE_NAME=
if [[ -n "${DATABASE_DIRECT_URL:-}" ]]; then
  if DATABASE_NAME="$(node -e '
    const url = new URL(process.argv[1])
    const name = decodeURIComponent(url.pathname.replace(/^\/+/, ""))
    if (!/^[A-Za-z0-9_-]+$/.test(name)) process.exit(1)
    process.stdout.write(name)
  ' "$DATABASE_DIRECT_URL")"; then
    :
  else
    DATABASE_NAME=
  fi
fi

if [[ "$CANONICAL_MIGRATION_REQUIRED" == 1 || "$WEB_MIGRATION_REQUIRED" == 1 ]]; then
  : "${DATABASE_DIRECT_URL:?DATABASE_DIRECT_URL is required}"
  [[ -n "$DATABASE_NAME" ]] || fail 'invalid production database name'

  run_database_command() {
    local database_kind="$1" database_url="$2"
    shift 2
    if [[ "$database_kind" == web ]]; then
      # apps/web 的 prisma 配置只读 DATABASE_URL，留着 DATABASE_DIRECT_URL 会让它连错目标。
      (cd "$BACKEND_RELEASE" && unset DATABASE_DIRECT_URL && DATABASE_URL="$database_url" run_as_application npm "$@")
    else
      (cd "$BACKEND_RELEASE" && DATABASE_URL="$database_url" run_as_application npm "$@")
    fi
  }

  # 迁移前备份一次。Web 与 canonical 用的是同一个库，dump 一次就够。
  # 只传库名让 pg_dump 走 peer 认证以 postgres 身份连接 —— 连接串里的迁移角色
  # 没有全库 SELECT，用它备份会在第一张读不到的表上中止。
  if [[ "$TEST_MODE" == 1 ]]; then
    pg_dump --format=custom --file="$BACKUP_DIR/database.dump" "$DATABASE_DIRECT_URL"
  else
    sudo -u postgres -- pg_dump --format=custom --dbname="$DATABASE_NAME" >"$BACKUP_DIR/database.dump"
  fi
  pg_restore --list "$BACKUP_DIR/database.dump" >/dev/null \
    || fail 'database backup verification failed'
  chmod 600 "$BACKUP_DIR/database.dump"

  if [[ "$CANONICAL_MIGRATION_REQUIRED" == 1 ]]; then
    STAGE=migrate-canonical
    run_database_command canonical "$DATABASE_DIRECT_URL" run db:deploy:canonical
  fi

  if [[ "$WEB_MIGRATION_REQUIRED" == 1 ]]; then
    STAGE=migrate-web
    run_database_command web "$DATABASE_DIRECT_URL" run db:deploy:web
  fi
fi

STAGE=grant-runtime
printf 'deployment canonicalMigration=%s webMigration=%s stage=%s sha=%s\n' \
  "$CANONICAL_MIGRATION_REQUIRED" "$WEB_MIGRATION_REQUIRED" "$STAGE" "$SHA"

database_role() {
  node -e '
    const url = new URL(process.argv[1])
    const role = decodeURIComponent(url.username)
    if (!/^[A-Za-z0-9_]+$/.test(role)) process.exit(1)
    process.stdout.write(role)
  ' "$1"
}

if [[ -n "$DATABASE_NAME" ]]; then
  runtime_roles=()
  for runtime_url in "${DATABASE_URL:-}" "${WEB_DATABASE_URL:-}" "${WORKER_DATABASE_URL:-}"; do
    [[ -n "$runtime_url" ]] || continue
    if runtime_role="$(database_role "$runtime_url")"; then
      already_present=0
      for existing_role in "${runtime_roles[@]:-}"; do
        if [[ "$existing_role" == "$runtime_role" ]]; then
          already_present=1
          break
        fi
      done
      (( already_present == 0 )) && runtime_roles+=("$runtime_role")
    fi
  done

  migrator_role=
  if [[ -n "${DATABASE_DIRECT_URL:-}" ]]; then
    migrator_role="$(database_role "$DATABASE_DIRECT_URL" 2>/dev/null || true)"
  fi

  for runtime_role in "${runtime_roles[@]:-}"; do
    [[ -n "$runtime_role" ]] || continue
    grant_sql=$(cat <<'SQL'
DO $grant_runtime$
DECLARE
  runtime_role text := '__RUNTIME_ROLE__';
  migrator_role text := '__MIGRATOR_ROLE__';
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = runtime_role) THEN
    EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', runtime_role);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO %I', runtime_role);
    EXECUTE format('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO %I', runtime_role);
    IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON TABLE public._prisma_migrations FROM %I', runtime_role);
    END IF;
    IF migrator_role <> '' AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = migrator_role) THEN
      EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO %I', migrator_role, runtime_role);
      EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO %I', migrator_role, runtime_role);
    END IF;
  END IF;
END
$grant_runtime$;
SQL
)
    grant_sql=${grant_sql//__RUNTIME_ROLE__/$runtime_role}
    grant_sql=${grant_sql//__MIGRATOR_ROLE__/$migrator_role}
    if [[ "$TEST_MODE" == 1 ]]; then
      psql "$DATABASE_DIRECT_URL" --command "$grant_sql"
    else
      sudo -u postgres -- psql --dbname="$DATABASE_NAME" --command "$grant_sql"
    fi
  done
fi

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
printf 'deployment succeeded canonicalMigration=%s webMigration=%s stage=complete sha=%s\n' \
  "$CANONICAL_MIGRATION_REQUIRED" "$WEB_MIGRATION_REQUIRED" "$SHA"
