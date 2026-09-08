#!/usr/bin/env bash
# 人工审批台 — 双击这个文件，或 `open` 它，都会弹出一个独立的终端窗口。
#
# 单独开窗是刻意的：审批是人在做的事，不该挤在别的会话里，也不该和正在跑的开发互相打断。
# 队列放在仓库外（~/.aivoya-approvals），所以审批过程不会变成工作区里的未提交文件，
# 也不会因为切分支就换了一批待审内容。
set -uo pipefail

cd "$(dirname "$0")/.." || exit 1
AIVOYA_RUNTIME_WRAPPER="$(cd "$(dirname "$0")" && pwd)/use-node26"
aivoya_runtime_node="$("$AIVOYA_RUNTIME_WRAPPER" node -p 'process.execPath')" || exit $?
export PATH="$(dirname "$aivoya_runtime_node"):$PATH"

QUEUE="${AIVOYA_APPROVAL_QUEUE:-$HOME/.aivoya-approvals}"

printf '\033[1m人工审批台\033[0m\n'
printf '队列目录：%s\n' "$QUEUE"
printf 'Node：%s\n\n' "$(node -v 2>/dev/null || echo '未找到 node')"

if [ ! -d "$QUEUE/pending" ] || [ -z "$(ls -A "$QUEUE/pending" 2>/dev/null)" ]; then
  printf '队列是空的，先放一条示例进去。\n'
  node scripts/approval-console.mjs --dir "$QUEUE" --seed
  printf '\n'
fi

node scripts/approval-console.mjs --dir "$QUEUE"

printf '\n'
printf '已决定的记录在：%s/decisions\n' "$QUEUE"

# Read the keystroke from the terminal itself, not from standard input. The console just finished
# reading standard input to end-of-file, so a plain `read` here returns immediately and the window
# never waits — which is what happened the first time this was used.
if [ -r /dev/tty ]; then
  printf '\n按任意键关闭这个窗口…'
  read -r -n 1 -s < /dev/tty
  printf '\n'
fi
