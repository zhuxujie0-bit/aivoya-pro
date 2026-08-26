#!/bin/sh
# Local dev launcher for Aivoya Pro.
#
# Runs the three processes with the correct split databases:
#   - api + worker  -> canonical DATABASE_URL from .env (schema in packages/database)
#   - web (Vite)    -> its OWN Postgres database `aivoya_web` (schema in apps/web/prisma)
#
# The web app's embedded server (apps/web/src/server, mounted by vite.config.ts) reads
# DATABASE_URL and MUST NOT share the canonical DB (AGENTS.md). VITE_API_BASE_URL must be
# empty so the SPA calls the embedded server via relative /api/v1/* paths (auth/me are
# proxied to the canonical API by vite.config.ts).
#
# First-time setup (run once):
#   docker compose exec postgres psql -U aivoya_bootstrap -d aivoya -c 'CREATE DATABASE aivoya_web;'
#   (cd apps/web && DATABASE_URL="$WEB_DATABASE_URL" ../../scripts/use-node24 npx prisma migrate deploy)
#
set -eu
cd "$(dirname "$0")/.."

# Canonical env for api/worker
set -a
. ./.env
set +a

# Node's global fetch (undici) ignores http_proxy/https_proxy by default; enable Node 24's built-in
# env-proxy support so external calls (OpenAI etc.) honour a proxy when present, and localhost stays
# direct via no_proxy. No-op when no proxy env is set (direct internet).
export NODE_USE_ENV_PROXY=1

# Editable agent policy files for the autonomous inbox reply (执笔/守衡/拾节). The web embedded
# server reads tone/key-nodes/caps/switches from here at request time (hot-reload on edit).
export AGENT_POLICY_DIR="$(pwd)/packages/agent-contracts/agents"

WEB_DATABASE_URL="${WEB_DATABASE_URL:-postgresql://aivoya_bootstrap:dev-only-bootstrap@127.0.0.1:55432/aivoya_web}"
# The worker's outbox dispatcher/reconciler call app_private.list_active_tenant_ids(), granted to
# aivoya_worker (not the least-privilege aivoya_app that DATABASE_URL carries). Give the worker its
# own role URL, or the outbox never drains and background jobs stay ACCEPTED.
WORKER_DATABASE_URL="${WORKER_DATABASE_URL:-postgresql://aivoya_worker:${AIVOYA_WORKER_PASSWORD:-dev-only-worker}@127.0.0.1:55432/aivoya}"

# Build the workspace packages that api/worker import as COMPILED dist (not src): @aivoya/contracts
# and @aivoya/database. `prisma generate` alone writes the client to packages/database/src/generated
# and only reaches dist via tsc — so a schema/contract change without this rebuild leaves stale dist
# and the running api/worker hit a 500 (missing Prisma model) or a SyntaxError (missing export).
echo "[dev-local] building @aivoya/contracts + @aivoya/database (compiled dist api/worker import)…"
DATABASE_URL="postgresql://aivoya_bootstrap:dev-only-bootstrap@127.0.0.1:55432/aivoya" \
  scripts/use-node24 npm run build --workspace @aivoya/contracts --workspace @aivoya/database \
  || { echo "[dev-local] package build failed — fix before starting"; exit 1; }

# api on the least-privilege app DATABASE_URL (from .env); worker on the worker-role URL.
scripts/use-node24 npm run dev:api &
API_PID=$!
DATABASE_URL="$WORKER_DATABASE_URL" scripts/use-node24 npm run dev:worker &
WORKER_PID=$!
APIWORKER_PID="$API_PID $WORKER_PID"

# web on its own database, relative API base
DATABASE_URL="$WEB_DATABASE_URL" VITE_API_BASE_URL="" scripts/use-node24 npm run dev:web &
WEB_PID=$!

trap 'kill $API_PID $WORKER_PID "$WEB_PID" 2>/dev/null || true' INT TERM
wait
