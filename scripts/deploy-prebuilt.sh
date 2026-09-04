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

  ln -s "$target" "$temporary" || return 1
  if ! node -e "require('node:fs').renameSync(process.argv[1], process.argv[2])" "$temporary" "$link"; then
    unlink "$temporary" 2>/dev/null || true
    return 1
  fi
}

prune_releases() {
  local root="$1" keep="$2" current dir resolved retained
  [[ -d "$root/releases" ]] || return 0
  current="$(realpath "$root/current" 2>/dev/null)" || return 0

  # 先把当前版本排除在候选之外，再按新旧保留 keep-1 个。这样默认的 keep=1
  # 完全不依赖排序：两个 release 在同一秒创建时 mtime 相同，`ls -t` 的顺序不确定，
  # 曾导致旧版本被误判为最新而一个都删不掉。
  local -a candidates=()
  for dir in $(ls -1dt "$root"/releases/*/ 2>/dev/null); do
    resolved="$(realpath "$dir" 2>/dev/null)" || continue
    [[ "$resolved" == "$current" ]] && continue
    candidates+=("$dir")
  done

  retained=0
  for dir in "${candidates[@]}"; do
    if (( retained < keep - 1 )); then
      retained=$((retained + 1))
      continue
    fi
    rm -rf -- "$dir"
  done
}

rollback() {
  local rollback_failed=0

  printf 'deployment rollback stage=%s canonicalMigration=%s webMigration=%s sha=%s\n' \
    "$STAGE" "$CANONICAL_MIGRATION_REQUIRED" "$WEB_MIGRATION_REQUIRED" "${SHA:-unknown}" >&2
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
    printf 'deployment rollback failed; operator action required canonicalMigration=%s webMigration=%s stage=%s sha=%s\n' \
      "$CANONICAL_MIGRATION_REQUIRED" "$WEB_MIGRATION_REQUIRED" "$STAGE" "${SHA:-unknown}" >&2
  fi
}

on_error() {
  local code=$?
  trap - ERR
  if [[ "$SWITCHED" == 1 ]]; then rollback; fi
  printf 'deployment failed canonicalMigration=%s webMigration=%s stage=%s sha=%s\n' \
    "$CANONICAL_MIGRATION_REQUIRED" "$WEB_MIGRATION_REQUIRED" "$STAGE" "${SHA:-unknown}" >&2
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
# 健康检查的公开地址必须随环境变化，否则第二个环境会去验证第一个环境。
# 未配置时回落到历史硬编码值，保证既有部署不因这次改动而中断。
PUBLIC_BASE_URL="$(sed -n 's/^PUBLIC_BASE_URL=//p' "$ENV_FILE" | tail -1 | tr -d '\042\047')"
if [[ -z "$PUBLIC_BASE_URL" ]]; then
  PUBLIC_BASE_URL=https://aivoya.szyqai.com
  printf '%s\n' 'PUBLIC_BASE_URL is unset; falling back to the historical production host' >&2
fi
[[ "$PUBLIC_BASE_URL" =~ ^https?://[A-Za-z0-9.-]+(:[0-9]+)?$ ]] || fail 'invalid PUBLIC_BASE_URL'
RELEASES_KEEP="${AIVOYA_RELEASES_KEEP:-1}"
[[ "$RELEASES_KEEP" =~ ^[1-9][0-9]*$ ]] || fail 'invalid release retention count'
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

CANONICAL_MIGRATIONS=packages/database/prisma/migrations
WEB_MIGRATIONS=apps/web/prisma/migrations
if [[ ! -d "$OLD_BACKEND/$CANONICAL_MIGRATIONS" ]] || ! diff -qr "$OLD_BACKEND/$CANONICAL_MIGRATIONS" "$BACKEND_RELEASE/$CANONICAL_MIGRATIONS" >/dev/null; then
  CANONICAL_MIGRATION_REQUIRED=1
fi
if [[ ! -d "$OLD_BACKEND/$WEB_MIGRATIONS" ]] || ! diff -qr "$OLD_BACKEND/$WEB_MIGRATIONS" "$BACKEND_RELEASE/$WEB_MIGRATIONS" >/dev/null; then
  WEB_MIGRATION_REQUIRED=1
fi

printf 'deployment canonicalMigration=%s webMigration=%s stage=%s sha=%s\n' \
  "$CANONICAL_MIGRATION_REQUIRED" "$WEB_MIGRATION_REQUIRED" "$STAGE" "$SHA"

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

if [[ "$CANONICAL_MIGRATION_REQUIRED" == 1 || "$WEB_MIGRATION_REQUIRED" == 1 ]]; then
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a
  run_as_application() {
    if [[ "$TEST_MODE" == 1 ]]; then
      "$@"
    else
      sudo -u aivoya --preserve-env=DATABASE_URL,DATABASE_DIRECT_URL,WEB_DATABASE_DIRECT_URL -- "$@"
    fi
  }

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
    else
      sudo -u postgres -- pg_dump --format=custom --dbname="$DATABASE_NAME" >"$BACKUP_DIR/canonical-database.dump"
    fi
    pg_restore --list "$BACKUP_DIR/canonical-database.dump" >/dev/null \
      || fail 'canonical database backup verification failed'
    chmod 600 "$BACKUP_DIR/canonical-database.dump"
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
  printf 'health check failed curlExit=%s httpStatus=%s\n' "$curl_exit" "$http_status" >&2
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
  http_health_check "$PUBLIC_BASE_URL/system/" || status=$?
  http_health_check "$PUBLIC_BASE_URL/" || status=$?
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
    # 只在健康检查通过后清理：在此之前旧 release 仍是 rollback 的目标。
    # 清理失败不能让一次健康的部署以非零码退出，因此整段吞掉错误。
    STAGE=prune
    {
      prune_releases "$DEPLOY_ROOT" "$RELEASES_KEEP"
      prune_releases "$WEBSITE_ROOT" "$RELEASES_KEEP"
      rm -f -- "$DEPLOY_ROOT"/incoming/*-prebuilt.tar.gz
      for stale in $(ls -1dt "$DEPLOY_ROOT"/backups/*/ 2>/dev/null | tail -n +6); do rm -rf -- "$stale"; done
    } >/dev/null 2>&1 || true
    printf 'deployment succeeded canonicalMigration=%s webMigration=%s stage=complete sha=%s\n' \
      "$CANONICAL_MIGRATION_REQUIRED" "$WEB_MIGRATION_REQUIRED" "$SHA"
    exit 0
  fi
  if (( attempt < HEALTH_ATTEMPTS )); then sleep "$HEALTH_INTERVAL"; fi
done
fail 'production health checks failed'
