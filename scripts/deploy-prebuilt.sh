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
  NGINX_SNIPPET="$DEPLOY_ROOT/nginx/aivoya-unibox.conf"
  PATH="${AIVOYA_DEPLOY_TEST_BIN:?AIVOYA_DEPLOY_TEST_BIN is required in test mode}:$PATH"
  export PATH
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
  NGINX_SNIPPET=/etc/nginx/snippets/aivoya-unibox.conf
  PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
  export PATH
  HEALTH_ATTEMPTS=12
  HEALTH_INTERVAL=5
  TEST_WORKER_HEALTH=0
fi
BACKEND_CURRENT="$DEPLOY_ROOT/current"
WEBSITE_CURRENT="$WEBSITE_ROOT/current"
ENV_FILE="$DEPLOY_ROOT/shared/.env"
WORKER_DROPIN_RELATIVE="aivoya-worker.service.d/10-runtime-contract.conf"
WORKER_DROPIN="$SYSTEMD_DIR/$WORKER_DROPIN_RELATIVE"
NGINX_SNIPPET_SOURCE=website/deploy/aivoya-unibox.nginx.conf
STAGE=preflight
SWITCHED=0
OLD_BACKEND=
OLD_WEBSITE=
BACKUP_DIR=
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
  if [[ -n "$BACKUP_DIR" && -f "$BACKUP_DIR/nginx-snippet" ]]; then
    install -d -m 755 "$(dirname "$NGINX_SNIPPET")" >/dev/null 2>&1 || rollback_failed=1
    install -m 644 "$BACKUP_DIR/nginx-snippet" "$NGINX_SNIPPET" >/dev/null 2>&1 || rollback_failed=1
  elif [[ -n "$BACKUP_DIR" && -f "$BACKUP_DIR/nginx-snippet-absent" ]]; then
    rm -f -- "$NGINX_SNIPPET" >/dev/null 2>&1 || rollback_failed=1
  fi
  nginx -t >/dev/null 2>&1 || rollback_failed=1
  systemctl reload nginx.service >/dev/null 2>&1 || rollback_failed=1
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

for command in tar realpath node diff systemctl nginx curl sudo pg_dump pg_restore psql install; do
  command -v "$command" >/dev/null || fail "required command unavailable: $command"
done
WORKER_NODE_VERSION="$(node --version 2>/dev/null)" \
  || fail 'worker Node runtime unavailable on standard PATH'
[[ "$WORKER_NODE_VERSION" =~ ^v26\.[0-9]+\.[0-9]+$ ]] \
  || fail 'worker Node runtime version is unsupported; install Node 26 on the standard PATH before deploying'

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
# 内部运营后台是独立构建产物（apps/web/vite.internal.config.ts）。缺了它不会让客户端报错，
# 只会让 /internal/ 静默 404 —— 发布方要到有人去登后台时才发现，所以在这里就拦住。
[[ -s "$BACKEND_RELEASE/apps/web/dist-internal/internal.html" ]] || fail 'internal console build is missing'
[[ -s "$BACKEND_RELEASE/website/dist/index.html" ]] || fail 'website build is missing'
[[ -f "$BACKEND_RELEASE/apps/worker/dist/main.js" ]] || fail 'canonical worker build is missing'
[[ -f "$BACKEND_RELEASE/scripts/aivoya-worker-launcher.sh" ]] || fail 'worker launcher is missing'
[[ -s "$BACKEND_RELEASE/scripts/systemd/$WORKER_DROPIN_RELATIVE" ]] || fail 'worker systemd drop-in is missing'
[[ -s "$BACKEND_RELEASE/$NGINX_SNIPPET_SOURCE" ]] || fail 'managed nginx snippet is missing'
[[ ! -L "$BACKEND_RELEASE/$NGINX_SNIPPET_SOURCE" ]] || fail 'managed nginx snippet must not be a symlink'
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
if [[ -f "$NGINX_SNIPPET" && ! -L "$NGINX_SNIPPET" ]]; then
  install -m 600 "$NGINX_SNIPPET" "$BACKUP_DIR/nginx-snippet"
else
  : >"$BACKUP_DIR/nginx-snippet-absent"
  chmod 600 "$BACKUP_DIR/nginx-snippet-absent"
fi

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

  run_as_application() {
    if [[ "$TEST_MODE" == 1 ]]; then
      "$@"
    else
      sudo -u aivoya --preserve-env=DATABASE_URL,DATABASE_DIRECT_URL -- "$@"
    fi
  }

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
    printf 'deployment canonicalMigration=%s webMigration=%s stage=%s sha=%s\n' \
      "$CANONICAL_MIGRATION_REQUIRED" "$WEB_MIGRATION_REQUIRED" "$STAGE" "$SHA"
    run_database_command canonical "$DATABASE_DIRECT_URL" run db:deploy:canonical
  fi

  if [[ "$WEB_MIGRATION_REQUIRED" == 1 ]]; then
    STAGE=migrate-web
    printf 'deployment canonicalMigration=%s webMigration=%s stage=%s sha=%s\n' \
      "$CANONICAL_MIGRATION_REQUIRED" "$WEB_MIGRATION_REQUIRED" "$STAGE" "$SHA"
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
# The worker can need up to its full graceful-shutdown timeout. Keep the old
# API and Web Runtime serving while it drains so deployments do not expose an
# HTML 502 page to browser API clients.
systemctl stop aivoya-worker.service
atomic_link "$BACKEND_RELEASE" "$BACKEND_CURRENT"
atomic_link "$WEBSITE_RELEASE" "$WEBSITE_CURRENT"
install -d -m 755 "$(dirname "$WORKER_DROPIN")"
install -m 644 "$BACKEND_CURRENT/scripts/systemd/$WORKER_DROPIN_RELATIVE" "$WORKER_DROPIN"
# The live server includes this exact snippet. Merely shipping a changed copy in the release has no
# effect, which made the CSV routing PR pass its file-level test while production kept the old route.
# Install, validate and reload it inside the same rollback boundary as the application switch.
install -d -m 755 "$(dirname "$NGINX_SNIPPET")"
install -m 644 "$BACKEND_CURRENT/$NGINX_SNIPPET_SOURCE" "$NGINX_SNIPPET"
nginx -t >/dev/null
systemctl reload nginx.service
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
    # 先报成功。清理要删掉积压的 release，可能耗时数分钟且没有输出，
    # 曾经因此让 SSH 通道超时断开，把一次已经健康的部署报成失败。
    printf 'deployment succeeded canonicalMigration=%s webMigration=%s stage=complete sha=%s\n' \
      "$CANONICAL_MIGRATION_REQUIRED" "$WEB_MIGRATION_REQUIRED" "$SHA"
    # 清理在此之后：旧 release 到这一刻才不再是 rollback 的目标。
    # 中断也无妨，下次部署会补上；失败同样不能影响已成功的部署结论。
    STAGE=prune
    {
      prune_releases "$DEPLOY_ROOT" "$RELEASES_KEEP"
      prune_releases "$WEBSITE_ROOT" "$RELEASES_KEEP"
      rm -f -- "$DEPLOY_ROOT"/incoming/*-prebuilt.tar.gz
      for stale in $(ls -1dt "$DEPLOY_ROOT"/backups/*/ 2>/dev/null | tail -n +6); do rm -rf -- "$stale"; done
    } >/dev/null 2>&1 || true
    printf 'deployment pruned sha=%s\n' "$SHA"
    exit 0
  fi
  if (( attempt < HEALTH_ATTEMPTS )); then sleep "$HEALTH_INTERVAL"; fi
done
fail 'production health checks failed'
