#!/usr/bin/env bash
# Double-click to walk the delivery chain on preset data.
# Node 24 is pinned because the workspace is, and a demo that runs on a different runtime than the
# product proves nothing about the product.
export PATH="/opt/homebrew/opt/node@24/bin:$PATH"
cd "$(dirname "$0")/.." || exit 1
node scripts/demo-chain.mjs
status=$?
echo
if [ "$status" -ne 0 ]; then
  echo "演示中断，退出码 $status。"
fi
echo "按任意键关闭。"
# Read from the terminal rather than stdin: node has already consumed stdin, and a plain read would
# return immediately and close the window before anything could be read.
read -r -n 1 -s < /dev/tty
