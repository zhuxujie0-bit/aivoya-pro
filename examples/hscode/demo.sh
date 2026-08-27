#!/usr/bin/env bash
# HS 编码判定演示。
#
#   ./examples/hscode/demo.sh
#
# 三个案例都预置了判定缓存，所以**不需要 API Key 也能看到完整结果**。
# 想看真实调用，先配好 .env 里的 OPENAI_API_KEY，再加 --no-cache 参数重跑单个案例。
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
CACHE_DST="$ROOT/data/hscode-multisource/cache"

echo "准备预置缓存 …"
mkdir -p "$CACHE_DST"
cp -n "$HERE/cache/"*.json "$CACHE_DST/" 2>/dev/null || true

OUT_DIR="$ROOT/data/hscode-multisource/demo"
mkdir -p "$OUT_DIR"

# 每个案例写各自的输出文件：共用一个文件名会让后跑的覆盖先跑的，
# 下游再去读就拿到别的产品的结论。
run() {
  echo
  echo "────────────────────────────────────────────"
  echo "案例：$2"
  echo "────────────────────────────────────────────"
  "$ROOT/scripts/use-node24" npx tsx "$ROOT/scripts/hscode-resolve.mts" \
    --text "$3" --out "$OUT_DIR/$1.json" || true
}

run sleeving "PET 编织套管 —— 预期 CONFIRMED 580810，八条同物裁定支持" \
  "PET tubular braided protective sleeve for wire harness, braided from polyester filaments into an expandable tube"

run sleeving-vague "同一产品但描述含糊 —— 结果变成 580632，说明描述精度直接影响归类" \
  "PET braided expandable cable sleeving for wire harness protection"

run cooler "360 一体式水冷 —— 预期 NEEDS_REVIEW 847330，仅一条同物裁定支持，须人工确认" \
  "360mm all-in-one liquid CPU cooler with aluminium radiator, three fans, copper cold plate pump block and braided tubing, mounted on a desktop computer CPU socket"

run toothplate "精冲齿板 —— 预期 NO_BASIS，裁定库中无同类先例，不硬凑" \
  "Fine-blanked carbon steel toothed plate with precision-cut teeth along one edge, used as a transmission element inside an automotive seat height adjuster"

echo
echo "────────────────────────────────────────────"
echo "接入析微画像 —— 编织套管（有依据，产出观察）"
echo "────────────────────────────────────────────"
"$ROOT/scripts/use-node24" npx tsx "$ROOT/scripts/hscode-to-xiwei.mts" "$OUT_DIR/sleeving.json" || true

echo
echo "────────────────────────────────────────────"
echo "接入析微画像 —— 精冲齿板（无依据，拒绝产出）"
echo "────────────────────────────────────────────"
"$ROOT/scripts/use-node24" npx tsx "$ROOT/scripts/hscode-to-xiwei.mts" "$OUT_DIR/toothplate.json" || true

echo
echo "演示结束。说明见 examples/hscode/README.md"
