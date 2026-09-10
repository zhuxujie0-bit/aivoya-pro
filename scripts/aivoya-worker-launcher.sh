#!/bin/bash
set -Eeuo pipefail

# systemd keeps these paths fixed in production. Test-only overrides make the
# launcher contract executable without ever weakening the production unit.
if [[ $# == 0 ]]; then
  SHARED_ENV_FILE=/opt/aivoya/shared/.env
  CURRENT_RELEASE=/opt/aivoya/current
  PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
  export PATH
elif [[ $# == 3 && "$1" == --test ]]; then
  SHARED_ENV_FILE="$2"
  CURRENT_RELEASE="$3"
  [[ -f "$SHARED_ENV_FILE" && ! -L "$SHARED_ENV_FILE" ]] || {
    printf '%s\n' 'worker launcher shared environment is unavailable' >&2
    exit 1
  }
  set -a
  # shellcheck disable=SC1090
  source "$SHARED_ENV_FILE"
  set +a
else
  printf '%s\n' 'worker launcher accepts no production arguments or exactly --test <env> <release>' >&2
  exit 1
fi

[[ -d "$CURRENT_RELEASE" ]] || {
  printf '%s\n' 'worker launcher current release is unavailable' >&2
  exit 1
}

NODE_RUNTIME_VERSION="$(node --version 2>/dev/null)" || {
  printf '%s\n' 'worker Node runtime unavailable on standard PATH' >&2
  exit 1
}
[[ "$NODE_RUNTIME_VERSION" =~ ^v26\.[0-9]+\.[0-9]+$ ]] || {
  printf '%s\n' 'worker Node runtime version is unsupported; install Node 26 on the standard PATH before starting the worker' >&2
  exit 1
}

# Production gets this invariant from the deployment contract even when the
# shared file deliberately leaves the setting false for the web runtime.
CONTENT_ASSET_REQUIRE_PROVIDER=true
export CONTENT_ASSET_REQUIRE_PROVIDER

worker_database_url="${WORKER_DATABASE_URL:-}"
if [[ -n "$worker_database_url" ]]; then
  if ! DATABASE_URL="$worker_database_url" node --input-type=module -e '
    try {
      const url = new URL(process.env.DATABASE_URL)
      if (url.protocol !== "postgresql:" || url.username !== "aivoya_worker" || !url.hostname || !url.pathname) process.exit(1)
    } catch {
      process.exit(1)
    }
  '; then
    printf '%s\n' 'worker launcher WORKER_DATABASE_URL is invalid' >&2
    exit 1
  fi
  DATABASE_URL="$worker_database_url"
  export DATABASE_URL
else
  : "${DATABASE_URL:?DATABASE_URL is required when WORKER_DATABASE_URL is absent}"
  : "${AIVOYA_WORKER_PASSWORD:?AIVOYA_WORKER_PASSWORD is required when WORKER_DATABASE_URL is absent}"
  DATABASE_URL="$(node --input-type=module -e '
    const source = process.env.DATABASE_URL
    const password = process.env.AIVOYA_WORKER_PASSWORD
    try {
      const url = new URL(source)
      if (url.protocol !== "postgresql:" || !url.hostname || !url.pathname || !password) process.exit(1)
      url.username = "aivoya_worker"
      url.password = password
      process.stdout.write(url.toString())
    } catch {
      process.exit(1)
    }
  ')" || {
    printf '%s\n' 'worker launcher could not derive worker database target' >&2
    exit 1
  }
  export DATABASE_URL
fi

[[ -n "${REDIS_URL:-}" && -n "${BULLMQ_PREFIX:-}" ]] || {
  printf '%s\n' 'worker launcher Redis configuration is incomplete' >&2
  exit 1
}

cd "$CURRENT_RELEASE"
exec "$(command -v node)" "$CURRENT_RELEASE/apps/worker/dist/main.js"
