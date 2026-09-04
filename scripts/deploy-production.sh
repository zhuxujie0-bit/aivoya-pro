#!/usr/bin/env bash
set -Eeuo pipefail

SERVICES=(aivoya-web-runtime.service aivoya-api.service aivoya-worker.service)
STAGE=preflight
SWITCHED=0
OLD_BACKEND=
OLD_WEBSITE=
CANONICAL_MIGRATION_REQUIRED=0
WEB_MIGRATION_REQUIRED=0
WEB_SHARES_CANONICAL_DATABASE=0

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

for command in tar realpath node npm diff pg_dump pg_dumpall pg_restore systemctl nginx curl install; do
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
    sudo -u aivoya --preserve-env=DATABASE_URL,DATABASE_DIRECT_URL,WEB_DATABASE_DIRECT_URL -- "$@"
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
  run_build npm run build --workspace @aivoya/agent-portable-runtime
  run_build npm run build --workspace @aivoya/outreach-execution-core
  run_build npm run build --workspace @aivoya/buyer-qualification
  run_build npm run db:validate
  run_build npm run build
  run_build npm run verify:phase-one:production
  run_build npm --prefix website ci --include=dev
  run_build npm --prefix website run build
)

[[ -d "$BACKEND_RELEASE/apps/web/dist" ]] || fail 'application build output is missing'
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

if [[ "$CANONICAL_MIGRATION_REQUIRED" == 1 || "$WEB_MIGRATION_REQUIRED" == 1 ]]; then
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a
  target_fingerprint() {
    local target_url="$1" diagnostic_script="$2"
    DIAGNOSTIC_SCRIPT="$diagnostic_script" TARGET_URL="$target_url" node --input-type=module -e '
      const { parseWebTargetUrl } = await import(process.env.DIAGNOSTIC_SCRIPT)
      const target = parseWebTargetUrl(process.env.TARGET_URL)
      if (target === null) process.exit(1)
      process.stdout.write(target.targetFingerprint)
    '
  }

  database_name() {
    local target_url="$1" diagnostic_script="$2"
    DIAGNOSTIC_SCRIPT="$diagnostic_script" TARGET_URL="$target_url" node --input-type=module -e '
      const { parseWebTargetUrl } = await import(process.env.DIAGNOSTIC_SCRIPT)
      const target = parseWebTargetUrl(process.env.TARGET_URL)
      if (target === null) process.exit(1)
      process.stdout.write(target.databaseName)
    '
  }

  verify_web_migration_state() {
    local database_url="$1" diagnostic_script="$2" migration_root="$3"
    (cd "$BACKEND_RELEASE" && run_as_application env \
      DATABASE_URL="$database_url" \
      DIAGNOSTIC_SCRIPT="$diagnostic_script" \
      WEB_MIGRATIONS_ROOT="$migration_root" \
      node --input-type=module -e '
        import { readdirSync } from "node:fs"
        import { createRequire } from "node:module"
        import { join } from "node:path"
        const { readWebMigrationStatusWithClient } = await import(process.env.DIAGNOSTIC_SCRIPT)
        const expectedMigrations = readdirSync(process.env.WEB_MIGRATIONS_ROOT, { withFileTypes: true })
          .filter((entry) => entry.isDirectory() && /^[0-9]{14}_[A-Za-z0-9][A-Za-z0-9_-]*$/.test(entry.name))
          .map((entry) => entry.name)
          .sort()
        if (expectedMigrations.length === 0) process.exit(1)
        const { Client } = createRequire(join(process.cwd(), "package.json"))("pg")
        const client = new Client({ connectionString: process.env.DATABASE_URL })
        let connected = false
        let transactionStarted = false
        let statusClean = false
        try {
          await client.connect()
          connected = true
          await client.query("BEGIN READ ONLY")
          transactionStarted = true
          const status = await readWebMigrationStatusWithClient(client, expectedMigrations)
          statusClean = status.pendingMigrationCount === 0 && status.failedMigrationCount === 0
        } finally {
          if (transactionStarted) await client.query("ROLLBACK").catch(() => undefined)
          if (connected) await client.end().catch(() => undefined)
        }
        if (!statusClean) process.exit(1)
      ' 2>/dev/null)
  }

  run_web_runtime_target() {
    if [[ "$TEST_MODE" == 1 && -n "${AIVOYA_TEST_WEB_RUNTIME_URL:-}" ]]; then
      target_fingerprint "$AIVOYA_TEST_WEB_RUNTIME_URL" "$BACKEND_RELEASE/scripts/diagnose-web-runtime.mjs"
      return
    fi
    DIAGNOSTIC_SCRIPT="$BACKEND_RELEASE/scripts/diagnose-web-runtime.mjs" node --input-type=module -e '
      import { execFileSync } from "node:child_process"
      import { readFileSync } from "node:fs"
      const { parseWebProcessEnvironment, parseWebTargetUrl } = await import(process.env.DIAGNOSTIC_SCRIPT)
      execFileSync("systemctl", ["is-active", "--quiet", "aivoya-web-runtime.service"], { stdio: "ignore" })
      const pid = execFileSync("systemctl", ["show", "--property", "MainPID", "--value", "aivoya-web-runtime.service"], { encoding: "utf8" }).trim()
      if (!/^[1-9][0-9]*$/.test(pid)) process.exit(1)
      const env = parseWebProcessEnvironment(readFileSync(`/proc/${pid}/environ`))
      const target = parseWebTargetUrl(env.DATABASE_URL)
      if (target === null) process.exit(1)
      process.stdout.write(target.targetFingerprint)
    '
  }

  if [[ "$WEB_MIGRATION_REQUIRED" == 1 ]]; then
    WEB_DIRECT_URL_SOURCE=explicit
    if [[ -z "${WEB_DATABASE_DIRECT_URL+x}" ]]; then
      WEB_DIRECT_URL_SOURCE=derived-from-canonical
    fi
    printf 'deployment webDirectUrlSource=%s stage=%s sha=%s\n' \
      "$WEB_DIRECT_URL_SOURCE" "$STAGE" "$SHA"

    web_direct_failure() {
      local message="$1"
      if [[ "$WEB_DIRECT_URL_SOURCE" == derived-from-canonical ]]; then
        fail "$message; set WEB_DATABASE_DIRECT_URL explicitly"
      else
        fail "$message"
      fi
    }

    if [[ "$WEB_DIRECT_URL_SOURCE" == derived-from-canonical ]]; then
      [[ -n "${DATABASE_DIRECT_URL+x}" && -n "$DATABASE_DIRECT_URL" ]] \
        || web_direct_failure 'DATABASE_DIRECT_URL is required to derive Web database direct URL'
      WEB_DATABASE_DIRECT_URL="$DATABASE_DIRECT_URL"
      export WEB_DATABASE_DIRECT_URL
    fi
    : "${WEB_DATABASE_DIRECT_URL:?WEB_DATABASE_DIRECT_URL is required}"
    [[ -f "$BACKEND_RELEASE/scripts/diagnose-web-runtime.mjs" ]] \
      || web_direct_failure 'Web runtime diagnostic is unavailable'
    WEB_RUNTIME_FINGERPRINT="$(run_web_runtime_target)" \
      || web_direct_failure 'unable to determine running Web database target'
    WEB_DIRECT_FINGERPRINT="$(target_fingerprint "$WEB_DATABASE_DIRECT_URL" "$BACKEND_RELEASE/scripts/diagnose-web-runtime.mjs")" \
      || web_direct_failure 'invalid Web database direct URL'
    [[ "$WEB_RUNTIME_FINGERPRINT" == "$WEB_DIRECT_FINGERPRINT" ]] \
      || web_direct_failure 'Web database target mismatch'
    CANONICAL_REFERENCE_URL="${DATABASE_DIRECT_URL:-${DATABASE_URL:-}}"
    [[ -n "$CANONICAL_REFERENCE_URL" ]] || fail 'canonical database runtime URL is required'
    CANONICAL_FINGERPRINT="$(target_fingerprint "$CANONICAL_REFERENCE_URL" "$BACKEND_RELEASE/scripts/diagnose-web-runtime.mjs")" \
      || fail 'invalid canonical database URL'
    if [[ "$WEB_DIRECT_FINGERPRINT" == "$CANONICAL_FINGERPRINT" ]]; then
      WEB_SHARES_CANONICAL_DATABASE=1
    fi
    printf 'deployment webSharesCanonicalDatabase=%s stage=%s sha=%s\n' \
      "$WEB_SHARES_CANONICAL_DATABASE" "$STAGE" "$SHA"
  fi

  if [[ "$CANONICAL_MIGRATION_REQUIRED" == 1 ]]; then
    : "${DATABASE_DIRECT_URL:?DATABASE_DIRECT_URL is required}"
    DATABASE_NAME="$(database_name "$DATABASE_DIRECT_URL" "$BACKEND_RELEASE/scripts/diagnose-web-runtime.mjs")" \
      || fail 'invalid canonical database URL'
    if [[ "$TEST_MODE" == 1 ]]; then
      pg_dump --format=custom --file="$BACKUP_DIR/canonical-database.dump" "$DATABASE_DIRECT_URL"
      pg_dumpall --roles-only --database="$DATABASE_DIRECT_URL" >"$BACKUP_DIR/canonical-roles.sql"
    else
      sudo -u postgres -- pg_dump --format=custom --dbname="$DATABASE_NAME" >"$BACKUP_DIR/canonical-database.dump"
      sudo -u postgres -- pg_dumpall --roles-only >"$BACKUP_DIR/canonical-roles.sql"
    fi
    pg_restore --list "$BACKUP_DIR/canonical-database.dump" >/dev/null \
      || fail 'canonical database backup verification failed'
    chmod 600 "$BACKUP_DIR/canonical-database.dump" "$BACKUP_DIR/canonical-roles.sql"
  fi

  if [[ "$WEB_MIGRATION_REQUIRED" == 1 ]]; then
    if [[ "$WEB_SHARES_CANONICAL_DATABASE" == 1 && "$CANONICAL_MIGRATION_REQUIRED" == 1 ]]; then
      printf 'deployment databaseBackup=shared canonicalAndWeb=1 stage=%s sha=%s\n' \
        "$STAGE" "$SHA"
    else
      if [[ "$TEST_MODE" == 1 ]]; then
        pg_dump --format=custom --file="$BACKUP_DIR/web-database.dump" "$WEB_DATABASE_DIRECT_URL"
      else
        # 备份必须读到每一张表，而迁移角色只对其中一部分有 SELECT。改用 bootstrap
        # 凭据，它是这套角色里唯一具备全库读取权限的登录角色。
        WEB_BACKUP_URL="${WEB_DATABASE_BOOTSTRAP_URL:-}"
        if [[ -z "$WEB_BACKUP_URL" && "$WEB_SHARES_CANONICAL_DATABASE" == 1 ]]; then
          WEB_BACKUP_URL="${DATABASE_BOOTSTRAP_URL:-}"
        fi
        [[ -n "$WEB_BACKUP_URL" ]] \
          || fail 'Web database backup credentials are unavailable; set WEB_DATABASE_BOOTSTRAP_URL'
        # 凭据可能指向另一个库，备份错库比不备份更危险，所以按指纹核对。
        WEB_BACKUP_FINGERPRINT="$(target_fingerprint "$WEB_BACKUP_URL" "$BACKEND_RELEASE/scripts/diagnose-web-runtime.mjs")" \
          || fail 'invalid Web database backup URL'
        [[ "$WEB_BACKUP_FINGERPRINT" == "$WEB_DIRECT_FINGERPRINT" ]] \
          || fail 'Web database backup credentials target a different database'
        sudo -u postgres -- pg_dump --format=custom --dbname="$WEB_BACKUP_URL" >"$BACKUP_DIR/web-database.dump"
      fi
      pg_restore --list "$BACKUP_DIR/web-database.dump" >/dev/null \
        || fail 'Web database backup verification failed'
      chmod 600 "$BACKUP_DIR/web-database.dump"
    fi
  fi

  run_database_command() {
    local database_kind="$1" database_url="$2"
    shift 2
    if [[ "$database_kind" == web ]]; then
      (cd "$BACKEND_RELEASE" && unset DATABASE_DIRECT_URL && DATABASE_URL="$database_url" run_as_application npm "$@")
    else
      (cd "$BACKEND_RELEASE" && DATABASE_URL="$database_url" run_as_application npm "$@")
    fi
  }

  if [[ "$CANONICAL_MIGRATION_REQUIRED" == 1 ]]; then
    STAGE=migrate-canonical
    printf 'deployment canonicalMigration=%s webMigration=%s stage=%s sha=%s\n' \
      "$CANONICAL_MIGRATION_REQUIRED" "$WEB_MIGRATION_REQUIRED" "$STAGE" "$SHA"
    run_database_command canonical "$DATABASE_DIRECT_URL" run db:deploy:canonical
    STAGE=status-canonical
    printf 'deployment canonicalMigration=%s webMigration=%s stage=%s sha=%s\n' \
      "$CANONICAL_MIGRATION_REQUIRED" "$WEB_MIGRATION_REQUIRED" "$STAGE" "$SHA"
    run_database_command canonical "$DATABASE_DIRECT_URL" exec -- prisma migrate status --schema packages/database/prisma/schema.prisma
  fi

  if [[ "$WEB_MIGRATION_REQUIRED" == 1 ]]; then
    STAGE=migrate-web
    printf 'deployment canonicalMigration=%s webMigration=%s stage=%s sha=%s\n' \
      "$CANONICAL_MIGRATION_REQUIRED" "$WEB_MIGRATION_REQUIRED" "$STAGE" "$SHA"
    run_database_command web "$WEB_DATABASE_DIRECT_URL" run db:deploy:web
    STAGE=status-web
    printf 'deployment canonicalMigration=%s webMigration=%s stage=%s sha=%s\n' \
      "$CANONICAL_MIGRATION_REQUIRED" "$WEB_MIGRATION_REQUIRED" "$STAGE" "$SHA"
    run_database_command web "$WEB_DATABASE_DIRECT_URL" exec -- prisma migrate status --config apps/web/prisma.config.ts
    if [[ "$WEB_SHARES_CANONICAL_DATABASE" == 1 ]]; then
      verify_web_migration_state "$WEB_DATABASE_DIRECT_URL" "$BACKEND_RELEASE/scripts/diagnose-web-runtime.mjs" \
        "$BACKEND_RELEASE/$WEB_MIGRATIONS" \
        || fail 'Web migration table state verification failed'
      printf 'deployment webMigrationVerification=table pending=0 failed=0 stage=%s sha=%s\n' \
        "$STAGE" "$SHA"
    else
      run_database_command web "$WEB_DATABASE_DIRECT_URL" exec -- prisma migrate diff --config apps/web/prisma.config.ts --from-config-datasource --to-schema apps/web/prisma/schema.prisma --exit-code
    fi
  fi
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
