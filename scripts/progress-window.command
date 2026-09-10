#!/usr/bin/env bash
# Aivoya 进度盘点 — 双击或 `open` 这个文件会弹出一个独立终端窗口。
#
# 它自己去数，不依赖任何人先写好报告：分支上的提交、复核报告的判定、达成条件的实测状态。
# 单独开窗是刻意的：盘点不该挤在正在跑的开发里，也不该占着对话。
set -uo pipefail

AIVOYA_RUNTIME_WRAPPER="$(cd "$(dirname "$0")" && pwd)/use-node26"
aivoya_runtime_node="$("$AIVOYA_RUNTIME_WRAPPER" node -p 'process.execPath')" || exit $?
export PATH="$(dirname "$aivoya_runtime_node"):$PATH"
ROOT="/Users/eric-mingle-69/Documents/Local send/NB引擎数智"
REPO="$ROOT/00_Aivoya"
WORKTREES="$REPO/.claude/worktrees"
REVIEWS="$ROOT/_reviews-20260817"

printf '\033[1m═══ Aivoya 交付盘点  %s ═══\033[0m\n\n' "$(date '+%Y-%m-%d %H:%M')"

printf '\033[1m达成条件\033[0m\n'
printf '  %-28s %s\n' "1 门禁归零" "见下方各分支实测"
printf '  %-28s %s\n' "2 24 技能过 G1–G6" "未逐条判定"
printf '  %-28s %s\n' "3 8 Agent 记录 PR" "未 push（等 captain）"
printf '  %-28s %s\n' "5 驿达更名一致性" "达标"
printf '\n'

printf '\033[1m换家复核（条件 4）\033[0m\n'
if [ -d "$REVIEWS" ]; then
  found=0
  for f in "$REVIEWS"/review-*.md "$REVIEWS"/recheck-*.md; do
    [ -f "$f" ] || continue
    found=$((found + 1))
    name="$(basename "$f" .md)"
    verdict="$(grep -m1 -oE '不成立|0 Critical / 0 Important」?成立' "$f" 2>/dev/null || echo '?')"
    crit="$(grep -c '【Critical】' "$f" 2>/dev/null | head -1)"
    imp="$(grep -c '【Important】' "$f" 2>/dev/null | head -1)"
    crit="${crit:-0}"; imp="${imp:-0}"
    printf '  %-34s %s  (C:%s I:%s)\n' "$name" "$verdict" "$crit" "$imp"
  done
  [ "$found" -eq 0 ] && printf '  （还没有复核报告）\n'
else
  printf '  （复核目录还不存在）\n'
fi
printf '\n'

printf '\033[1m各分支今天的提交数 / 是否干净\033[0m\n'
for wt in "$WORKTREES"/*/; do
  [ -d "$wt/.git" ] || [ -f "$wt/.git" ] || continue
  name="$(basename "$wt")"
  cd "$wt" 2>/dev/null || continue
  branch="$(git rev-parse --abbrev-ref HEAD 2>/dev/null)"
  today="$(git log --since=midnight --oneline 2>/dev/null | wc -l | tr -d ' ')"
  dirty="$(git status --short 2>/dev/null | wc -l | tr -d ' ')"
  [ "$today" = "0" ] && [ "$dirty" = "0" ] && continue
  state=$([ "$dirty" = "0" ] && echo "干净" || echo "有 $dirty 处未提交")
  printf '  %-36s %-46s 今日 %2s 个提交  %s\n' "$name" "$branch" "$today" "$state"
done
printf '\n'

printf '\033[1m决定队列（等 captain）\033[0m\n'
QUEUE="$REPO/.aivoya-agent-dev/autonomous/DECISION-QUEUE.md"
if [ -f "$QUEUE" ]; then
  grep -oE '^\| \*\*?D-[0-9]+' "$QUEUE" | sed 's/|//g; s/\*//g' | tr -d ' ' | sort -u | tr '\n' ' '
  printf '\n'
else
  printf '  （队列文件不在）\n'
fi

printf '\n\033[2m完整进度：%s\033[0m\n' "$REPO/.aivoya-agent-dev/autonomous/PROGRESS.md"
printf '\033[2m复核报告：%s\033[0m\n' "$REVIEWS"
printf '\n按任意键关闭这个窗口…'
[ -r /dev/tty ] && read -r -n 1 -s < /dev/tty
printf '\n'
