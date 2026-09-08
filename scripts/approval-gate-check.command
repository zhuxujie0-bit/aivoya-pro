#!/usr/bin/env bash
# 审批闸门验收 — 双击或 `open` 会弹出一个独立终端窗口。
#
# 这一步没法在沙箱里做完。闸门的两个缺陷都是在全套测试通过的情况下送到人手上的，
# 因为每个测试都把出问题的那一件事换成了替身。只有真人签一次、验签通过，才算数。
#
# 窗口里需要你做两件事：
#   1. 如果钥匙串里是坏掉的旧密钥，确认删除（审批台按设计永不覆盖已有条目）
#   2. 像平常一样审一条示例请求
set -uo pipefail

cd "$(dirname "$0")/.." || exit 1
AIVOYA_RUNTIME_WRAPPER="$(cd "$(dirname "$0")" && pwd)/use-node26"
aivoya_runtime_node="$("$AIVOYA_RUNTIME_WRAPPER" node -p 'process.execPath')" || exit $?
export PATH="$(dirname "$aivoya_runtime_node"):$PATH"

SERVICE=com.aivoya.approval-console
QUEUE="$HOME/.aivoya-approvals-gatecheck/$(date +%Y%m%d-%H%M%S)"

printf '\033[1m审批闸门验收\033[0m\n\n'
printf '  分支    %s\n' "$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo '?')"
printf '  提交    %s\n' "$(git rev-parse --short HEAD 2>/dev/null || echo '?')"
printf '  Node    %s\n' "$(node -v 2>/dev/null || echo '未找到')"
printf '  队列    %s\n\n' "$QUEUE"

printf '\033[1m第一步：看钥匙串现在是什么状态\033[0m\n\n'
node scripts/approval-gate-check.mjs --status
STATUS_RC=$?
printf '\n'

if [ "$STATUS_RC" -eq 2 ]; then
  printf '\033[33m钥匙串里的条目不可用。审批台按设计不覆盖已有条目，所以要先删掉这两条：\033[0m\n'
  printf '  %s / ed25519-private-key\n' "$SERVICE"
  printf '  %s / ed25519-public-key\n\n' "$SERVICE"
  printf '这是你的钥匙串，删除由你按下。删掉它们吗？[y/N] '
  ANSWER=n
  if [ -r /dev/tty ]; then read -r ANSWER < /dev/tty; fi
  printf '\n'
  case "$ANSWER" in
    y|Y)
      security delete-generic-password -s "$SERVICE" -a ed25519-private-key >/dev/null 2>&1
      printf '  删除私钥条目  退出码 %s\n' "$?"
      security delete-generic-password -s "$SERVICE" -a ed25519-public-key >/dev/null 2>&1
      printf '  删除公钥条目  退出码 %s\n\n' "$?"
      node scripts/approval-gate-check.mjs --status
      printf '\n'
      ;;
    *)
      printf '\033[31m没有删除，闸门无法生成新密钥，验收到此为止。\033[0m\n'
      if [ -r /dev/tty ]; then printf '\n按任意键关闭…'; read -r -n 1 -s < /dev/tty; printf '\n'; fi
      exit 1
      ;;
  esac
elif [ "$STATUS_RC" -ne 0 ]; then
  printf '\033[31m状态检查没通过，先解决上面的问题。\033[0m\n'
  if [ -r /dev/tty ]; then printf '\n按任意键关闭…'; read -r -n 1 -s < /dev/tty; printf '\n'; fi
  exit "$STATUS_RC"
fi

printf '\033[1m第二步：放一条示例请求，然后由你来审\033[0m\n\n'
mkdir -p "$QUEUE"
node scripts/approval-console.mjs --dir "$QUEUE" --seed || exit 1
printf '\n'

# 审批台自己从终端读输入；这里不喂任何东西给它。
node scripts/approval-console.mjs --dir "$QUEUE"
printf '\n'

printf '\033[1m第三步：验签——这才是判据\033[0m\n\n'
node scripts/approval-gate-check.mjs --verify --dir "$QUEUE"
VERIFY_RC=$?
printf '\n判据退出码：%s\n' "$VERIFY_RC"
printf '\033[2m把这一屏截图或读给 controller 即可。\033[0m\n'

if [ -r /dev/tty ]; then
  printf '\n按任意键关闭这个窗口…'
  read -r -n 1 -s < /dev/tty
  printf '\n'
fi
exit "$VERIFY_RC"
