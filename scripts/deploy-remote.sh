#!/usr/bin/env bash
# Lean activation step. Runs ON the target server (dev or prod — identical layout)
# after the runner has rsynced the freshly built release into <release-dir>.
#
# Build once, deploy many: dev and prod activate the byte-identical artifact.
# No per-deploy database backup (git is the rollback source of truth); every
# blocking call is bounded by a timeout so a sick server fails fast instead of
# hanging. A best-effort symlink flip-back keeps the box serving if the new
# release will not come up.
set -Eeuo pipefail

DEPLOY_ROOT=/opt/aivoya
ENV_FILE="$DEPLOY_ROOT/shared/.env"
CURRENT="$DEPLOY_ROOT/current"
SYSTEMD_DIR=/etc/systemd/system
WORKER_DROPIN_RELATIVE="aivoya-worker.service.d/10-runtime-contract.conf"
WORKER_DROPIN="$SYSTEMD_DIR/$WORKER_DROPIN_RELATIVE"
NGINX_SNIPPET=/etc/nginx/snippets/aivoya-unibox.conf
NGINX_SNIPPET_SOURCE=deploy/nginx/aivoya-unibox.nginx.conf
SERVICES=(aivoya-web-runtime.service aivoya-api.service aivoya-worker.service)
RELEASES_KEEP="${AIVOYA_RELEASES_KEEP:-3}"
HEALTH_ATTEMPTS="${AIVOYA_HEALTH_ATTEMPTS:-12}"
HEALTH_INTERVAL="${AIVOYA_HEALTH_INTERVAL:-5}"
STAGE=preflight

log() { printf 'deploy: %s (stage=%s)\n' "$*" "$STAGE"; }
fail() { printf 'deploy: FAILED stage=%s: %s\n' "$STAGE" "$*" >&2; exit 1; }

[[ $EUID == 0 ]] || fail 'must run as root'
[[ $# == 2 ]] || fail 'usage: deploy-remote.sh <sha> <release-dir>'
SHA="$1"
RELEASE_DIR="$(realpath -m "$2")"
[[ "$SHA" =~ ^[0-9a-f]{7,40}$ ]] || fail 'invalid commit sha'
[[ "$RELEASE_DIR" == "$DEPLOY_ROOT/releases/"*/ || "$RELEASE_DIR" == "$DEPLOY_ROOT/releases/"* ]] || fail 'release dir must live under releases/'
[[ -d "$RELEASE_DIR" ]] || fail 'release dir does not exist'

STAGE=verify
[[ -f "$ENV_FILE" ]] || fail 'server env file is missing'
[[ -s "$RELEASE_DIR/apps/web/dist/index.html" ]] || fail 'web build is missing'
[[ -s "$RELEASE_DIR/apps/web/dist/internal/index.html" ]] || fail 'internal console build is missing'
[[ -f "$RELEASE_DIR/apps/worker/dist/main.js" ]] || fail 'worker build is missing'
[[ -f "$RELEASE_DIR/scripts/aivoya-worker-launcher.sh" ]] || fail 'worker launcher is missing'
[[ -s "$RELEASE_DIR/scripts/systemd/$WORKER_DROPIN_RELATIVE" ]] || fail 'worker systemd drop-in is missing'
[[ -s "$RELEASE_DIR/$NGINX_SNIPPET_SOURCE" ]] || fail 'managed nginx snippet is missing'
[[ -d "$RELEASE_DIR/node_modules" ]] || fail 'prebuilt node_modules are missing'
node --version 2>/dev/null | grep -qE '^v26\.' || fail 'server needs Node 26 on the standard PATH'

id aivoya >/dev/null 2>&1 && chown -R aivoya:aivoya "$RELEASE_DIR"
chmod 750 "$RELEASE_DIR/scripts/aivoya-worker-launcher.sh"

OLD="$(realpath "$CURRENT" 2>/dev/null || true)"

# --- migrations: only when the migration folders actually changed. No backup. ---
STAGE=migrate
set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a

migrations_changed() {
  local sub="$1"
  [[ -n "$OLD" && -d "$OLD/$sub" ]] || return 0
  ! diff -qr "$OLD/$sub" "$RELEASE_DIR/$sub" >/dev/null 2>&1
}

if [[ -n "${DATABASE_DIRECT_URL:-}" ]]; then
  if migrations_changed packages/database/prisma/migrations; then
    log 'applying canonical migrations'
    ( cd "$RELEASE_DIR" \
        && DATABASE_URL="$DATABASE_DIRECT_URL" \
           sudo -u aivoya --preserve-env=DATABASE_URL,DATABASE_DIRECT_URL -- \
           npm run db:deploy:canonical )
  fi
  if migrations_changed apps/web/prisma/migrations; then
    log 'applying web migrations'
    # apps/web prisma reads only DATABASE_URL; a lingering DATABASE_DIRECT_URL points it elsewhere.
    ( cd "$RELEASE_DIR" \
        && env -u DATABASE_DIRECT_URL DATABASE_URL="$DATABASE_DIRECT_URL" \
           sudo -u aivoya --preserve-env=DATABASE_URL -- \
           npm run db:deploy:web )
  fi
fi

# --- activate: install managed units, atomically flip the symlink, restart ---
STAGE=activate
install -d -m 755 "$(dirname "$WORKER_DROPIN")"
install -m 644 "$RELEASE_DIR/scripts/systemd/$WORKER_DROPIN_RELATIVE" "$WORKER_DROPIN"
install -d -m 755 "$(dirname "$NGINX_SNIPPET")"
install -m 644 "$RELEASE_DIR/$NGINX_SNIPPET_SOURCE" "$NGINX_SNIPPET"
nginx -t >/dev/null || fail 'nginx configuration test failed'

switch_to() {
  local target="$1" tmp="$CURRENT.next.$$.$RANDOM"
  ln -s "$target" "$tmp"
  mv -Tf "$tmp" "$CURRENT"
}

SWITCHED=0
rollback() {
  [[ "$SWITCHED" == 1 && -n "$OLD" && "$OLD" != "$RELEASE_DIR" && -d "$OLD" ]] || return 0
  log "rolling back to previous release $OLD"
  switch_to "$OLD"
  timeout 120 systemctl restart "${SERVICES[@]}" >/dev/null 2>&1 || true
}
die() { printf 'deploy: FAILED stage=%s: %s\n' "$STAGE" "$1" >&2; rollback; exit 1; }

switch_to "$RELEASE_DIR"
SWITCHED=1
systemctl daemon-reload
systemctl reload nginx.service || true

STAGE=restart
# Web/API are Type=simple and restart fast.
timeout 90 systemctl restart aivoya-web-runtime.service aivoya-api.service \
  || die 'web/api restart failed'
# The worker honours a long graceful-drain stop (TimeoutStopSec=90s). On dev we
# do not wait it out — try a short stop, then force-kill — so a draining worker
# never stalls the deploy (this is what tripped the old single-restart timeout).
timeout 30 systemctl stop aivoya-worker.service \
  || systemctl kill -s SIGKILL aivoya-worker.service 2>/dev/null || true
systemctl reset-failed aivoya-worker.service 2>/dev/null || true
timeout 60 systemctl start aivoya-worker.service || die 'worker start failed'

# --- health: bounded, local, fail-fast ---
STAGE=health
health_ok() {
  local unit
  for unit in "${SERVICES[@]}"; do
    systemctl is-active --quiet "$unit" || return 1
  done
  curl -fsS -m 5 -o /dev/null http://127.0.0.1:3355/health/live || return 1
  curl -fsS -m 5 -o /dev/null http://127.0.0.1:3355/health/ready || return 1
}

healthy=0
for (( attempt = 1; attempt <= HEALTH_ATTEMPTS; attempt += 1 )); do
  if health_ok; then healthy=1; break; fi
  (( attempt < HEALTH_ATTEMPTS )) && sleep "$HEALTH_INTERVAL"
done

(( healthy )) || die 'health checks failed after restart'

log "deployment succeeded sha=$SHA release=$RELEASE_DIR"

# --- prune old releases, keeping the newest RELEASES_KEEP (never the current one) ---
STAGE=prune
current_real="$(realpath "$CURRENT" 2>/dev/null || true)"
while IFS= read -r dir; do
  [[ "$(realpath "$dir" 2>/dev/null)" == "$current_real" ]] && continue
  rm -rf -- "$dir"
done < <(ls -1dt "$DEPLOY_ROOT"/releases/*/ 2>/dev/null | tail -n +$((RELEASES_KEEP + 1)))

exit 0
