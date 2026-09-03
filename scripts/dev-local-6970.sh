#!/usr/bin/env bash
# 一条命令拉起 localhost 三服务（api:3355 / worker / web:6970），tmux 会话 aivoya-local-6970。
# 前提：仓库根（或本 worktree 根）有 .env（软链亦可）；docker compose 基础设施已在跑（postgres/redis/minio/mailpit）。
# web 内嵌 legacy 层需要独立的 aivoya_web 库，本脚本自动从 DATABASE_DIRECT_URL 推导。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SESSION="aivoya-local-6970"

[[ -f "$ROOT/.env" ]] || { echo "缺 $ROOT/.env（可软链仓库根 .env）" >&2; exit 1; }
set -a; source "$ROOT/.env"; set +a
: "${DATABASE_DIRECT_URL:?需要 DATABASE_DIRECT_URL}"
: "${AIVOYA_APP_PASSWORD:?需要 AIVOYA_APP_PASSWORD}"
# 安全硬前置：API/worker 运行时必须用受限的 aivoya_app 账号——提权账号（DIRECT/owner）会绕过
# RLS 造成跨租户数据泄漏（2026-09-03 实测）。DIRECT 只留给 migrate 与成员开通。
APP_DB_URL="postgresql://aivoya_app:${AIVOYA_APP_PASSWORD}@127.0.0.1:5432/aivoya"
# worker 用 aivoya_worker（有 app_private.list_active_tenant_ids() 等 SECURITY DEFINER 函数的
# EXECUTE 授权）；用 aivoya_app 跑 worker 会让 outbox dispatcher 静默死亡，任务停在 ACCEPTED。
WORKER_DB_URL="postgresql://aivoya_worker:${AIVOYA_WORKER_PASSWORD}@127.0.0.1:5432/aivoya"
WEB_DB_URL="${DATABASE_DIRECT_URL%/aivoya}/aivoya_web"

tmux kill-session -t "$SESSION" 2>/dev/null || true
tmux new-session -d -s "$SESSION" -n api
tmux new-window -t "$SESSION" -n worker
tmux new-window -t "$SESSION" -n web

common="set -a; source '$ROOT/.env'; set +a; export DATABASE_URL='$APP_DB_URL'"
tmux send-keys -t "$SESSION:api"    "$common; cd '$ROOT/apps/api' && ../../scripts/use-node24 npm run dev" Enter
tmux send-keys -t "$SESSION:worker" "set -a; source '$ROOT/.env'; set +a; export DATABASE_URL='$WORKER_DB_URL'; cd '$ROOT/apps/worker' && ../../scripts/use-node24 npm run dev" Enter
tmux send-keys -t "$SESSION:web"    "set -a; source '$ROOT/.env'; set +a; export DATABASE_URL='$WEB_DB_URL'; cd '$ROOT/apps/web' && ../../scripts/use-node24 npm run dev -- --port 6970" Enter

echo "已拉起 tmux 会话 ${SESSION}（api/worker/web 三窗口）"
echo "  Web:  http://127.0.0.1:6970"
echo "  API:  http://127.0.0.1:3355/health/ready"
echo "  附加查看: tmux attach -t $SESSION"
