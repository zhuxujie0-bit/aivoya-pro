#!/usr/bin/env bash
# Collect the MiniMax API key from the person who owns it, and prove it works.
#
# The key is typed into the keychain's own hidden prompt, so it never appears in a shell history, a
# command line, a log, or this repository. The probe reads it back from the keychain and passes it to
# the request through the environment rather than as an argument, because arguments are visible to
# anything that can list processes.
set -u
AIVOYA_RUNTIME_WRAPPER="$(cd "$(dirname "$0")" && pwd)/use-node26"
aivoya_runtime_node="$("$AIVOYA_RUNTIME_WRAPPER" node -p 'process.execPath')" || exit $?
export PATH="$(dirname "$aivoya_runtime_node"):$PATH"

SERVICE="aivoya-minimax"
ACCOUNT="${USER}"

echo "════════════════════════════════════════════════════════════"
echo " MiniMax M3 接入 — 密钥录入"
echo "════════════════════════════════════════════════════════════"
echo
echo "接下来钥匙串会弹出一个隐藏输入提示，把 API Key 粘进去。"
echo "它不会显示在屏幕上，也不会进入命令历史或这个仓库。"
echo

if security find-generic-password -a "$ACCOUNT" -s "$SERVICE" >/dev/null 2>&1; then
  echo "钥匙串里已经有一条了。"
  printf "覆盖它吗？[y/N] "
  read -r answer < /dev/tty
  if [ "$answer" != "y" ] && [ "$answer" != "Y" ]; then
    echo "保留原有密钥，直接进入连通性验证。"
  else
    security add-generic-password -a "$ACCOUNT" -s "$SERVICE" -U -w
  fi
else
  security add-generic-password -a "$ACCOUNT" -s "$SERVICE" -w
fi

echo
echo "── 连通性验证 ──────────────────────────────────────────────"
echo "两个区域、两种协议都试一遍，用哪个由实测结果决定，不靠猜。"
echo

MINIMAX_API_KEY="$(security find-generic-password -a "$ACCOUNT" -s "$SERVICE" -w 2>/dev/null)"
if [ -z "${MINIMAX_API_KEY:-}" ]; then
  echo "没能从钥匙串读回密钥。没有存成功，或者刚才取消了授权。"
  echo
  echo "按任意键关闭。"
  read -r -n 1 -s < /dev/tty
  exit 1
fi
export MINIMAX_API_KEY

node "$(dirname "$0")/probe-minimax.mjs"
status=$?

echo
if [ "$status" -eq 0 ]; then
  echo "可以了。演示脚本会自己从钥匙串取密钥，不需要再输。"
else
  echo "验证没过，退出码 $status。密钥仍在钥匙串里。"
  echo "要删掉重来：security delete-generic-password -a \"$ACCOUNT\" -s \"$SERVICE\""
fi
echo
echo "按任意键关闭。"
read -r -n 1 -s < /dev/tty
