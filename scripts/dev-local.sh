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

WEB_DATABASE_URL="${WEB_DATABASE_URL:-postgresql://aivoya_bootstrap:dev-only-bootstrap@127.0.0.1:55432/aivoya_web}"

# api + worker on the canonical DATABASE_URL
scripts/use-node24 npx concurrently -k -n api,worker "npm:dev:api" "npm:dev:worker" &
APIWORKER_PID=$!

# web on its own database, relative API base
DATABASE_URL="$WEB_DATABASE_URL" VITE_API_BASE_URL="" scripts/use-node24 npm run dev:web &
WEB_PID=$!

trap 'kill "$APIWORKER_PID" "$WEB_PID" 2>/dev/null || true' INT TERM
wait
