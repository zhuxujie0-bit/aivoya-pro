#!/usr/bin/env bash
# Double-click for the hourly stock-take.
AIVOYA_RUNTIME_WRAPPER="$(cd "$(dirname "$0")" && pwd)/use-node26"
aivoya_runtime_node="$("$AIVOYA_RUNTIME_WRAPPER" node -p 'process.execPath')" || exit $?
export PATH="$(dirname "$aivoya_runtime_node"):$PATH"
cd "$(dirname "$0")/.." || exit 1
node scripts/agent-status.mjs
status=$?
echo
[ "$status" -ne 0 ] && echo "盘点中断，退出码 $status。"
echo "按任意键关闭。"
# Read from the terminal rather than stdin: node has already consumed stdin, and a plain read would
# return immediately and close the window before anything could be read.
read -r -n 1 -s < /dev/tty
