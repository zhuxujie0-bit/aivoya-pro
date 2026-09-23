#!/usr/bin/env bash
# 本机的「云端同构」环境：用和云端同一套方式构建、同一种进程形态、同一层边缘路由把 Aivoya 跑起来，
# 让加载、缓存、Cookie、代理路由这类「只有线上才出现」的问题在本机就能复现，不必每次部署。
#
# 与云端逐项对照（同构的部分）：
#   构建    与 CI 相同：干净环境（不读任何 .env）里 npm ci + npm run build，产物是 releases/<id>
#   布局    <state>/releases/<id>、<state>/current -> 当前版本、<state>/shared/.env，镜像 /opt/aivoya
#   进程    api = node apps/api/dist/main.js；web 运行时 = vite preview :3344；
#           worker = 与云端同一个 scripts/aivoya-worker-launcher.sh（其 --test 入口，逻辑一致）
#   边缘    nginx：HTTPS + HTTP/2，/system/ 静态托管，/api/ 先进 web 运行时（与线上一致，见
#           apps/web/vite.config.ts createAuthProxyConfig 的说明），/health/ 直达 API
#   运行    NODE_ENV/APP_ENV=production、TRUST_PROXY、最小权限数据库角色（RLS 生效）、
#           无开发旁路（DEV_AUTH_BYPASS / DEVELOPMENT_* 全部去掉）
#   迁移    每次激活先跑 canonical 与 Web 两套迁移，再切换 current 并重启
#
# 刻意不同的部分（见 docs/prod-local.md）：
#   - 数据是本机开发库的克隆，不是云端数据（云端库在服务器本机，拿不到）
#   - 邮件发到本机 Mailpit，不会真的发出去
#   - 没有 Cloudflare 这一层（Rocket Loader、边缘缓存）；静态资源的 4 小时浏览器缓存由 nginx 模拟
#
# 用法：scripts/prod-local/prod-local.sh <命令>
#   init        一次性准备：证书、数据库克隆、shared/.env、运营账号（可重复执行，已有的不动）
#   build       按 CI 方式构建当前工作区（含未提交改动）为新版本
#   up          迁移 → 切换 current → 启动 api / web / worker / nginx → 健康检查
#   deploy      build + up，相当于本机的一次「部署」
#   down        停止全部进程
#   status      各进程与健康状态
#   logs [svc]  跟踪日志（api | web | worker | nginx）
#   account     显示运营账号凭据文件位置；account --reset 重设密码
#   reset-db    丢弃本机同构库，重新从开发库克隆（需先 down）
set -Eeuo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
STATE="${AIVOYA_PROD_LOCAL_DIR:-$REPO/.prod-local}"
HOST_NAME="aivoya.localhost"
HTTPS_PORT=8443
ORIGIN="https://$HOST_NAME:$HTTPS_PORT"
CANONICAL_DB="aivoya_prodlocal"
WEB_DB="aivoya_prodlocal_web"
WEB_ROLE="aivoya_prodlocal_web"
OPERATOR_EMAIL="admin@szyqai.com"
OPERATOR_TENANT_SLUG="aivoya-demo"
RELEASES_KEEP=3
SERVICES=(api web worker)

log() { printf '[prod-local] %s\n' "$*"; }
die() { printf '[prod-local] 错误：%s\n' "$*" >&2; exit 1; }
elapsed() { printf '%ss' "$(( SECONDS - $1 ))"; }

node26_bin() {
  local candidate
  for candidate in "$(dirname "$(command -v node 2>/dev/null || echo /nonexistent/node)")" \
    /opt/homebrew/opt/node/bin /opt/homebrew/opt/node@26/bin /usr/local/opt/node/bin; do
    if [[ -x "$candidate/node" && "$("$candidate/node" --version 2>/dev/null)" == v26.* ]]; then
      printf '%s' "$candidate"; return 0
    fi
  done
  die '需要 Node 26（云端同样要求 v26）'
}
NODE_BIN="$(node26_bin)"
export PATH="$NODE_BIN:$PATH"

# 本机开发 .env 里的数据库超级用户连接串：只用于克隆库、建角色、跑 Web 迁移。
dev_env() { ( set -a; . "$REPO/.env"; set +a; printf '%s' "${!1:-}" ); }
bootstrap_url() {
  local url; url="$(dev_env DATABASE_BOOTSTRAP_URL)"
  [[ -n "$url" ]] || die '.env 缺少 DATABASE_BOOTSTRAP_URL'
  printf '%s/%s' "${url%/*}" "$1"
}
psql_boot() { local db="$1"; shift; psql "$(bootstrap_url "$db")" -v ON_ERROR_STOP=1 -qAt "$@"; }
random_secret() { openssl rand -base64 "$1" | tr -d '\n/+=' ; }
load_shared_env() { set -a; . "$STATE/shared/.env"; set +a; }

# ---------------------------------------------------------------- init
ensure_tools() {
  local missing=()
  command -v nginx >/dev/null || missing+=(nginx)
  command -v mkcert >/dev/null || missing+=(mkcert)
  command -v psql >/dev/null || missing+=(libpq)
  if (( ${#missing[@]} )); then
    log "安装 ${missing[*]}（Homebrew）"
    brew install "${missing[@]}"
  fi
}

ensure_tls() {
  if [[ -s "$STATE/tls/cert.pem" && -s "$STATE/tls/key.pem" ]]; then return; fi
  log "签发本机证书：$HOST_NAME"
  mkcert -cert-file "$STATE/tls/cert.pem" -key-file "$STATE/tls/key.pem" \
    "$HOST_NAME" localhost 127.0.0.1 ::1 >/dev/null 2>&1
  chmod 600 "$STATE/tls/key.pem"
}

ensure_website() {
  # 线上根路径 / 是官网（独立仓库，本机无权限获取），这里放一个指向工作台的占位页。
  [[ -s "$STATE/website/index.html" ]] && return
  cat >"$STATE/website/index.html" <<'HTML'
<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>Aivoya 本机同构环境</title>
<body style="font-family:system-ui;max-width:40rem;margin:4rem auto;line-height:1.7">
<h1>Aivoya 本机同构环境</h1>
<p>线上此处是官网（独立仓库）。本机只提供工作台与运营后台：</p>
<ul><li><a href="/system/#/login">客户工作台 /system/</a></li>
<li><a href="/system/internal/#/login">运营后台 /system/internal/</a></li></ul>
</body></html>
HTML
}

database_exists() {
  [[ "$(psql_boot postgres -c "select 1 from pg_database where datname = '$1'")" == 1 ]]
}

# 分三段恢复（结构 → 数据 → 约束与索引），在加约束之前清掉开发库里的孤儿行。
# 开发库被历次实验改过，存在违反外键的数据（例如 content_asset_versions 指向已不存在的资产）；
# 云端库不会有这种状态，照搬过来只会让约束建不上、库结构和云端不一致。
restore_clone() {
  local source="$1" target="$2" dump
  dump="$(mktemp "$STATE/run/clone.XXXXXX")"
  pg_dump --format=custom --file="$dump" "$(bootstrap_url "$source")"
  if ! {
    pg_restore --exit-on-error --section=pre-data --dbname="$(bootstrap_url "$target")" "$dump" \
      && pg_restore --exit-on-error --section=data --dbname="$(bootstrap_url "$target")" "$dump" \
      && remove_orphans "$source" "$target" \
      && pg_restore --exit-on-error --section=post-data --dbname="$(bootstrap_url "$target")" "$dump"
  }; then
    rm -f "$dump"
    psql_boot postgres -c "DROP DATABASE IF EXISTS $target WITH (FORCE)"
    die "克隆 $source → $target 失败，已删除半成品库"
  fi
  rm -f "$dump"
}

# 按源库的全部外键逐条删除违约行（MATCH SIMPLE 语义：任一外键列为空即不检查），
# 直到一轮下来再无可删——删掉父行可能让子行变成新的孤儿。
remove_orphans() {
  local source="$1" target="$2" statements round total=0 removed
  statements="$(psql_boot "$source" -c "
    SELECT format(
      'WITH gone AS (DELETE FROM %s c WHERE %s AND NOT EXISTS (SELECT 1 FROM %s p WHERE %s) RETURNING 1) SELECT %L || '' '' || count(*) FROM gone',
      con.conrelid::regclass,
      (SELECT string_agg(format('c.%I IS NOT NULL', a.attname), ' AND ')
         FROM unnest(con.conkey) k JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k),
      con.confrelid::regclass,
      (SELECT string_agg(format('p.%I = c.%I', pa.attname, ca.attname), ' AND ')
         FROM unnest(con.conkey, con.confkey) AS k(child, parent)
         JOIN pg_attribute ca ON ca.attrelid = con.conrelid AND ca.attnum = k.child
         JOIN pg_attribute pa ON pa.attrelid = con.confrelid AND pa.attnum = k.parent),
      con.conrelid::regclass)
    FROM pg_constraint con
    JOIN pg_namespace n ON n.oid = con.connamespace
    WHERE con.contype = 'f' AND n.nspname NOT IN ('pg_catalog', 'information_schema')")"
  [[ -n "$statements" ]] || return 0
  for round in 1 2 3 4 5 6 7 8; do
    removed=0
    while read -r table count; do
      (( count > 0 )) || continue
      log "清理开发库遗留的孤儿行：$table $count 条"
      removed=$(( removed + count ))
    done < <(printf '%s;\n' "$statements" | sed 's/;$//' | while read -r sql; do psql_boot "$target" -c "$sql"; done)
    total=$(( total + removed ))
    (( removed == 0 )) && break
  done
  (( total == 0 )) || log "孤儿行共清理 $total 条（开发库本身不动）"
}

clone_databases() {
  local source_canonical source_web
  source_canonical="$(dev_env DATABASE_BOOTSTRAP_URL)"; source_canonical="${source_canonical##*/}"
  source_web="aivoya_web"
  database_exists "$source_web" || die "开发库 $source_web 不存在，无法克隆"

  if ! database_exists "$CANONICAL_DB"; then
    log "克隆 canonical 库：$source_canonical → $CANONICAL_DB"
    psql_boot postgres -c "CREATE DATABASE $CANONICAL_DB OWNER aivoya_owner"
    # 与 infra/postgres/bootstrap-runtime-roles.sql 对库的授权一致；库内对象的属主与授权随 dump 恢复。
    psql_boot postgres -c "GRANT CONNECT ON DATABASE $CANONICAL_DB TO aivoya_migrator, aivoya_app, aivoya_worker" \
      -c "GRANT CREATE ON DATABASE $CANONICAL_DB TO aivoya_owner"
    restore_clone "$source_canonical" "$CANONICAL_DB"
  fi

  if ! psql_boot postgres -c "select 1 from pg_roles where rolname = '$WEB_ROLE'" | grep -q 1; then
    log "创建 Web 运行时的最小权限角色 $WEB_ROLE"
    psql_boot postgres -c "CREATE ROLE $WEB_ROLE LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE"
  fi

  if ! database_exists "$WEB_DB"; then
    log "克隆 Web 库：$source_web → $WEB_DB"
    psql_boot postgres -c "CREATE DATABASE $WEB_DB OWNER aivoya_owner"
    restore_clone "$source_web" "$WEB_DB"
  fi
  grant_web_role
}

grant_web_role() {
  # Web 迁移以超级用户执行（WEB_DATABASE_DIRECT_URL），新表的属主因此不固定；每次迁移后重新收敛授权，
  # 让运行时角色只有增删改查，没有 DDL。
  psql_boot postgres -c "GRANT CONNECT ON DATABASE $WEB_DB TO $WEB_ROLE"
  psql_boot "$WEB_DB" \
    -c "GRANT USAGE ON SCHEMA public TO $WEB_ROLE" \
    -c "GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO $WEB_ROLE" \
    -c "GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO $WEB_ROLE"
}

write_shared_env() {
  local env_file="$STATE/shared/.env" web_password tmp
  if [[ -s "$env_file" && "${1:-}" != --refresh ]]; then return; fi
  web_password="$(random_secret 24)"
  psql_boot postgres -c "ALTER ROLE $WEB_ROLE PASSWORD '$web_password'"
  tmp="$(mktemp "$STATE/shared/.env.XXXXXX")"
  chmod 600 "$tmp"
  (
    set -a; . "$REPO/.env"; set +a
    host_port="$(printf '%s' "$DATABASE_BOOTSTRAP_URL" | sed -E 's#^postgresql://[^@]+@([^/]+)/.*#\1#')"
    boot_prefix="${DATABASE_BOOTSTRAP_URL%/*}"
    {
      printf '# 由 scripts/prod-local/prod-local.sh 生成。基于本机 .env 的第三方凭据，叠加云端的运行形态。\n'
      printf '# 重新生成：prod-local.sh init --refresh-env（会重设 Web 角色密码）\n\n'
      # 1) 本机 .env 原样继承：第三方服务凭据、存储、Redis 等。开发专用与需要改写的键在下面单独给。
      grep -oE '^[A-Za-z_][A-Za-z0-9_]*=' "$REPO/.env" | tr -d '=' | sort -u | while read -r key; do
        case "$key" in
          NODE_ENV|APP_ENV|APP_VERSION|WEB_ORIGIN|TRUST_PROXY|BULLMQ_PREFIX) continue ;;
          DATABASE_URL|DATABASE_DIRECT_URL|WEB_DATABASE_URL|WEB_DATABASE_DIRECT_URL|WORKER_DATABASE_URL) continue ;;
          DEV_AUTH_BYPASS|DEV_LOGIN_ENABLED|DEV_USER_ID|DEV_SEED_PASSWORD|DEVELOPMENT_*) continue ;;
          USERS_JSON|SMS_DEV_CODE|SMS_DEV_LOG|PAY_MOCK|MAILPIT_HEALTH_URL|AUTH_LOGIN_HMAC_SECRET) continue ;;
        esac
        printf '%s=%q\n' "$key" "${!key-}"
      done
      printf '\n# 2) 云端运行形态\n'
      printf 'NODE_ENV=production\nAPP_ENV=production\nAPP_VERSION=prod-local\n'
      printf 'WEB_ORIGIN=%s\n' "$ORIGIN"
      # 云端 Cookie 是 __Host- 前缀（桌面端设计文档要求只认它），说明 API 看到的是 https，即 TRUST_PROXY 开启。
      printf 'TRUST_PROXY=true\nDEV_LOGIN_ENABLED=false\n'
      printf 'BULLMQ_PREFIX=aivoya:production\n'
      printf 'AUTH_LOGIN_HMAC_SECRET=%q\n' "$(random_secret 48)"
      printf 'AGENT_POLICY_DIR=%q\n' "$STATE/current/packages/agent-contracts/agents"
      # 生产模式强制要求邮箱凭据加密密钥。本机 .env 没配时，开发环境一直用的是代码里的开发回退密钥，
      # 克隆过来的邮箱账号密码就是用它加密的；沿用它，已绑定的邮箱在同构环境里才能照常收发。
      if [[ -z "${EMAIL_CREDENTIAL_KEY:-}" ]]; then printf 'EMAIL_CREDENTIAL_KEY=development-email-credential-key\n'; fi
      printf '\n# 3) 数据库：与云端同样的最小权限拆分（运行时不拿迁移权限）\n'
      printf 'DATABASE_URL=%q\n' "postgresql://aivoya_app:${AIVOYA_APP_PASSWORD}@${host_port}/${CANONICAL_DB}"
      printf 'DATABASE_DIRECT_URL=%q\n' "postgresql://aivoya_migrator:${AIVOYA_MIGRATOR_PASSWORD}@${host_port}/${CANONICAL_DB}"
      printf 'WEB_DATABASE_URL=%q\n' "postgresql://${WEB_ROLE}:${web_password}@${host_port}/${WEB_DB}"
      printf 'WEB_DATABASE_DIRECT_URL=%q\n' "${boot_prefix}/${WEB_DB}"
    } >"$tmp"
  )
  mv -f "$tmp" "$env_file"
  log "已生成 $env_file"
}

ensure_operator_account() {
  local creds="$STATE/shared/operator-account.txt" password tenant_id
  if [[ -s "$creds" && "${1:-}" != --reset ]]; then return; fi
  tenant_id="$(psql_boot "$CANONICAL_DB" -c "select id from tenants where slug = '$OPERATOR_TENANT_SLUG'")"
  [[ -n "$tenant_id" ]] || die "本机库里没有租户 $OPERATOR_TENANT_SLUG"
  password="$(random_secret 18)"
  log "开通运营账号 ${OPERATOR_EMAIL}（租户 ${OPERATOR_TENANT_SLUG}，原有数据保留）"
  (
    load_shared_env
    cd "$REPO"
    DATABASE_URL="$DATABASE_DIRECT_URL" OPERATOR_PASSWORD="$password" OPERATOR_TENANT_ID="$tenant_id" \
      npm run --silent db:create-operator --workspace @aivoya/database -- "$OPERATOR_EMAIL" >/dev/null
  )
  umask 077
  printf '运营后台：%s/system/internal/#/login\n客户工作台：%s/system/#/login（同一账号）\n邮箱：%s\n密码：%s\n' \
    "$ORIGIN" "$ORIGIN" "$OPERATOR_EMAIL" "$password" >"$creds"
  log "凭据已写入 ${creds}（仅本人可读）"
}

cmd_init() {
  mkdir -p "$STATE"/{releases,shared,tls,nginx/temp,logs,run,website}
  chmod 700 "$STATE/shared"
  ensure_tools
  ensure_tls
  ensure_website
  clone_databases
  write_shared_env "$([[ "${1:-}" == --refresh-env ]] && echo --refresh || true)"
  migrate "$REPO"
  ensure_operator_account
  log "init 完成。下一步：prod-local.sh deploy"
  if ! mkcert -CAROOT >/dev/null 2>&1 || ! security find-certificate -c mkcert >/dev/null 2>&1; then
    log "提示：浏览器要信任本机证书，请执行一次 mkcert -install（会弹出系统授权）"
  fi
}

# ---------------------------------------------------------------- build
node_modules_dirs() {
  (cd "$1" && find . -maxdepth 3 -type d -name node_modules -prune -not -path '*/node_modules/*' | sed 's#^\./##')
}

cmd_build() {
  [[ -s "$STATE/shared/.env" ]] || die '请先执行 init'
  local started=$SECONDS stage sha dirty release previous
  sha="$(git -C "$REPO" rev-parse --short=8 HEAD)"
  dirty=""
  [[ -n "$(git -C "$REPO" status --porcelain)" ]] && dirty="-dirty"
  release="$STATE/releases/$(date +%Y%m%dT%H%M%S)-$sha$dirty"
  previous="$(ls -1d "$STATE"/releases/*/ 2>/dev/null | sed 's#/$##' | tail -1 || true)"
  mkdir -p "$release"
  log "构建版本 $(basename "$release")（工作区${dirty:+，含未提交改动}）"

  # 1) 源码快照：已跟踪 + 未忽略的新文件，与 CI 的 checkout 同口径；排除项与 CI 打包一致。
  stage=$SECONDS
  # macOS 自带的 openrsync 没有 --ignore-missing-args，已删除但仍在索引里的文件先在这里滤掉。
  (cd "$REPO" && git ls-files -z --cached --others --exclude-standard \
    | perl -0 -ne 'chomp; print "$_\n" if (-e $_ || -l $_) && !m{^(\.env($|\.)|docs/|\.worktrees/)}') \
    | rsync -a --files-from=- "$REPO/" "$release/"
  printf '%s\n' "$(git -C "$REPO" rev-parse HEAD)$dirty" >"$release/.release-commit"
  log "源码快照 $(elapsed $stage)"

  # 2) 依赖：锁文件没变就用 APFS 克隆（写时复制，秒级、互不影响）复用上一版；变了才 npm ci，与 CI 相同。
  stage=$SECONDS
  local ci_env=(PUPPETEER_SKIP_DOWNLOAD=1 ELECTRON_SKIP_BINARY_DOWNLOAD=1 PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
    DATABASE_URL=postgresql://ci:ci@127.0.0.1:5432/ci_offline DATABASE_DIRECT_URL=postgresql://ci:ci@127.0.0.1:5432/ci_offline)
  if [[ -n "$previous" && -d "$previous/node_modules" ]] && cmp -s "$previous/package-lock.json" "$release/package-lock.json"; then
    local dir
    while read -r dir; do
      mkdir -p "$release/$(dirname "$dir")"
      cp -cR "$previous/$dir" "$release/$dir"
    done < <(node_modules_dirs "$previous")
    log "依赖复用上一版（锁文件未变）$(elapsed $stage)"
  else
    (cd "$release" && env "${ci_env[@]}" npm ci --include=dev --no-audit --no-fund --prefer-offline >"$STATE/logs/build-npm-ci.log" 2>&1) \
      || die "npm ci 失败，见 $STATE/logs/build-npm-ci.log"
    log "npm ci $(elapsed $stage)"
  fi

  # 3) 构建：干净环境，只给 CI 给的那几个变量。本机 .env 不在快照里，Vite 的 loadEnv 读不到它——与 CI 一致。
  stage=$SECONDS
  (cd "$release" && env -i HOME="$HOME" PATH="$NODE_BIN:/usr/bin:/bin:/usr/sbin:/sbin" LANG=en_US.UTF-8 \
    "${ci_env[@]}" npm run build >"$STATE/logs/build.log" 2>&1) \
    || die "构建失败，见 $STATE/logs/build.log"
  log "npm run build $(elapsed $stage)"

  [[ -s "$release/apps/web/dist/index.html" && -s "$release/apps/web/dist/internal/index.html" \
    && -f "$release/apps/api/dist/main.js" && -f "$release/apps/worker/dist/main.js" ]] \
    || die '构建产物不完整'
  log "构建完成，共 $(elapsed $started)：$release"
  prune_releases
}

prune_releases() {
  local current_target keep
  current_target="$(readlink "$STATE/current" 2>/dev/null || true)"
  keep="$(ls -1d "$STATE"/releases/*/ 2>/dev/null | sed 's#/$##' | tail -n "$RELEASES_KEEP")"
  ls -1d "$STATE"/releases/*/ 2>/dev/null | sed 's#/$##' | while read -r dir; do
    grep -qxF "$dir" <<<"$keep" && continue
    [[ "$dir" == "$current_target" ]] && continue
    rm -rf "$dir"
  done
}

latest_release() { ls -1d "$STATE"/releases/*/ 2>/dev/null | sed 's#/$##' | tail -1; }

# ---------------------------------------------------------------- run
migrate() {
  local tree="$1"
  (
    load_shared_env
    cd "$tree"
    # canonical：迁移角色，与云端相同。
    DATABASE_URL="$DATABASE_DIRECT_URL" npm run --silent db:deploy:canonical >"$STATE/logs/migrate-canonical.log" 2>&1 \
      || { echo "canonical 迁移失败，见 $STATE/logs/migrate-canonical.log" >&2; exit 1; }
    # Web：迁到 Web 库本身。（云端部署脚本此处用的是 canonical 的连接串，见 docs/prod-local.md「已知差异」。）
    env -u DATABASE_DIRECT_URL DATABASE_URL="$WEB_DATABASE_DIRECT_URL" npm run --silent db:deploy:web >"$STATE/logs/migrate-web.log" 2>&1 \
      || { echo "Web 迁移失败，见 $STATE/logs/migrate-web.log" >&2; exit 1; }
  ) || die '迁移失败'
  grant_web_role
}

port_owner() { { lsof -nP -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null || true; } | head -1; }

pid_alive() { [[ -s "$STATE/run/$1.pid" ]] && kill -0 "$(cat "$STATE/run/$1.pid")" 2>/dev/null; }

check_ports_free() {
  local port pid parent cmdline busy=0
  # 边缘端口由 nginx 自己处理：是本环境的 nginx 就 reload，是别人占用则启动时报错。
  for port in 3344 3355; do
    pid="$(port_owner "$port")"
    [[ -z "$pid" ]] && continue
    cmdline="$(ps -o command= -p "$pid" 2>/dev/null || true)"
    if [[ "${1:-}" == --takeover && "$cmdline" == *"$REPO"* && ( "$cmdline" == *vite* || "$cmdline" == *tsx* ) ]]; then
      log "停止占用 :$port 的开发进程（${pid}）"
      # tsx watch / npm run dev 这类父进程一并停掉，免得它们留在后台或把子进程再拉起来。
      parent="$(ps -o ppid= -p "$pid" 2>/dev/null | tr -d ' ' || true)"
      if [[ -n "$parent" && "$(ps -o command= -p "$parent" 2>/dev/null || true)" =~ (tsx\ watch|npm\ run\ dev) ]]; then
        kill "$parent" 2>/dev/null || true
      fi
      kill "$pid" 2>/dev/null || true
      sleep 1
      continue
    fi
    printf '[prod-local] 端口 :%s 被占用：%s\n' "$port" "${cmdline:0:140}" >&2
    busy=1
  done
  (( busy == 0 )) || die '端口被占用。API 端口被代码固定为 3355，本机开发环境与同构环境不能同时运行；加 --takeover 可自动停掉本仓库的开发进程'
}

start_service() {
  local name="$1"; shift
  pid_alive "$name" && { log "$name 已在运行"; return; }
  (
    load_shared_env
    export NODE_USE_ENV_PROXY=1
    export NO_PROXY="${NO_PROXY:+$NO_PROXY,}$HOST_NAME,localhost,127.0.0.1,::1"
    export no_proxy="$NO_PROXY"
    "$@" >>"$STATE/logs/$name.log" 2>&1 &
    echo $! >"$STATE/run/$name.pid"
  )
  log "启动 ${name}（pid $(cat "$STATE/run/$name.pid")）"
}

render_nginx_conf() {
  local current="$STATE/current" mime
  mime="$(dirname "$(nginx -V 2>&1 | sed -nE 's/.*--conf-path=([^ ]+).*/\1/p')")/mime.types"
  sed -e "s#__STATE__#$STATE#g" -e "s#__CURRENT__#$current#g" -e "s#__HOST__#$HOST_NAME#g" -e "s#__PORT__#$HTTPS_PORT#g" -e "s#__MIME__#$mime#g" \
    "$REPO/scripts/prod-local/nginx.conf.template" >"$STATE/nginx/nginx.conf"
  nginx -t -q -p "$STATE/nginx" -c "$STATE/nginx/nginx.conf" 2>"$STATE/logs/nginx-test.log" \
    || die "nginx 配置检查失败，见 $STATE/logs/nginx-test.log"
}

start_nginx() {
  render_nginx_conf
  if [[ -s "$STATE/nginx/nginx.pid" ]] && kill -0 "$(cat "$STATE/nginx/nginx.pid")" 2>/dev/null; then
    nginx -p "$STATE/nginx" -c "$STATE/nginx/nginx.conf" -s reload
    log 'nginx 已重载'
  else
    nginx -p "$STATE/nginx" -c "$STATE/nginx/nginx.conf"
    log "nginx 已启动（:${HTTPS_PORT}，HTTPS + HTTP/2）"
  fi
}

wait_healthy() {
  local deadline=$(( SECONDS + 120 )) ca
  ca="$(mkcert -CAROOT)/rootCA.pem"
  until curl -fsS --noproxy '*' -m 5 -o /dev/null http://127.0.0.1:3355/health/ready 2>/dev/null; do
    (( SECONDS < deadline )) || die "API 未就绪，见 $STATE/logs/api.log"
    pid_alive api || die "API 进程已退出，见 $STATE/logs/api.log"
    sleep 2
  done
  until curl -fsS --noproxy '*' -m 5 -o /dev/null --cacert "$ca" "$ORIGIN/system/"; do
    (( SECONDS < deadline )) || die "$ORIGIN/system/ 不可达，见 $STATE/logs/nginx-error.log"
    sleep 2
  done
  until [[ "$(curl -sS --noproxy '*' -m 5 -o /dev/null -w '%{http_code}' --cacert "$ca" "$ORIGIN/api/v1/me")" == 401 ]]; do
    (( SECONDS < deadline )) || die "/api/ 经 web 运行时到 API 的链路不通，见 $STATE/logs/web.log"
    pid_alive web || die "web 运行时已退出，见 $STATE/logs/web.log"
    sleep 2
  done
  sleep 3
  pid_alive worker || die "worker 已退出，见 $STATE/logs/worker.log"
}

cmd_up() {
  [[ -s "$STATE/shared/.env" ]] || die '请先执行 init'
  local release="${AIVOYA_RELEASE:-$(latest_release)}" takeover=""
  [[ "${1:-}" == --takeover ]] && takeover=--takeover
  [[ -n "$release" && -d "$release" ]] || die '还没有构建产物，请先执行 build'
  local started=$SECONDS

  migrate "$release"
  log "迁移完成"

  # 与云端一样：每次激活都重启全部服务（nginx 用 reload）。
  stop_services
  check_ports_free "$takeover"
  ln -sfn "$release" "$STATE/current.next" && mv -fh "$STATE/current.next" "$STATE/current"
  log "current → $(basename "$release")"

  start_service api bash -c "cd '$STATE/current' && exec node apps/api/dist/main.js"
  start_service web bash -c "cd '$STATE/current/apps/web' && DATABASE_URL=\"\$WEB_DATABASE_URL\" exec node ../../node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 3344 --strictPort"
  start_service worker "$STATE/current/scripts/aivoya-worker-launcher.sh" --test "$STATE/shared/.env" "$STATE/current"
  start_nginx
  wait_healthy
  log "全部就绪，用时 $(elapsed $started)"
  log "客户工作台  $ORIGIN/system/#/login"
  log "运营后台    $ORIGIN/system/internal/#/login"
  log "账号凭据    $STATE/shared/operator-account.txt"
}

stop_services() {
  local name pid i
  for name in "${SERVICES[@]}"; do
    pid_alive "$name" || { rm -f "$STATE/run/$name.pid"; continue; }
    pid="$(cat "$STATE/run/$name.pid")"
    pkill -TERM -P "$pid" 2>/dev/null || true
    kill -TERM "$pid" 2>/dev/null || true
    for i in $(seq 1 20); do kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done
    kill -KILL "$pid" 2>/dev/null || true
    rm -f "$STATE/run/$name.pid"
    log "已停止 $name"
  done
}

cmd_down() {
  stop_services
  if [[ -s "$STATE/nginx/nginx.pid" ]] && kill -0 "$(cat "$STATE/nginx/nginx.pid")" 2>/dev/null; then
    nginx -p "$STATE/nginx" -c "$STATE/nginx/nginx.conf" -s quit && log '已停止 nginx'
  fi
}

cmd_status() {
  local name ca
  printf '当前版本：%s\n' "$(basename "$(readlink "$STATE/current" 2>/dev/null || echo 无)")"
  for name in "${SERVICES[@]}"; do
    if pid_alive "$name"; then printf '  %-7s 运行中 pid %s\n' "$name" "$(cat "$STATE/run/$name.pid")"
    else printf '  %-7s 未运行\n' "$name"; fi
  done
  if [[ -s "$STATE/nginx/nginx.pid" ]] && kill -0 "$(cat "$STATE/nginx/nginx.pid")" 2>/dev/null; then
    printf '  %-7s 运行中\n' nginx; else printf '  %-7s 未运行\n' nginx; fi
  ca="$(mkcert -CAROOT)/rootCA.pem"
  printf '健康：%s\n' "$(curl -sS --noproxy '*' -m 5 --cacert "$ca" "$ORIGIN/health/ready" 2>&1 | head -c 300)"
}

cmd_logs() {
  local name="${1:-api}"
  case "$name" in
    api|web|worker) tail -n 100 -f "$STATE/logs/$name.log" ;;
    nginx) tail -n 100 -f "$STATE/logs/nginx-access.log" "$STATE/logs/nginx-error.log" ;;
    *) die "未知服务 $name" ;;
  esac
}

cmd_reset_db() {
  pid_alive api || pid_alive web || pid_alive worker && die '请先 down'
  log "删除 $CANONICAL_DB 与 $WEB_DB 并重新克隆"
  psql_boot postgres -c "DROP DATABASE IF EXISTS $CANONICAL_DB WITH (FORCE)" -c "DROP DATABASE IF EXISTS $WEB_DB WITH (FORCE)"
  clone_databases
  migrate "$REPO"
  ensure_operator_account --reset
}

main() {
  local command="${1:-}"; shift || true
  case "$command" in
    init) cmd_init "$@" ;;
    build) cmd_build "$@" ;;
    up) cmd_up "$@" ;;
    deploy) cmd_build && cmd_up "$@" ;;
    down) cmd_down ;;
    restart) cmd_down && cmd_up "$@" ;;
    status) cmd_status ;;
    logs) cmd_logs "$@" ;;
    account)
      if [[ "${1:-}" == --reset ]]; then ensure_operator_account --reset; fi
      log "凭据文件：$STATE/shared/operator-account.txt" ;;
    reset-db) cmd_reset_db ;;
    *) sed -n '2,/^set -Eeuo/p' "${BASH_SOURCE[0]}" | sed '$d' | sed 's/^# \{0,1\}//'; exit 2 ;;
  esac
}

main "$@"
