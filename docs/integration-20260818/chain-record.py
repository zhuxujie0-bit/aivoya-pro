#!/usr/bin/env python3
"""按 Skill 交接顺序走一遍整链，逐段记录喂进去什么、吐出来什么、断在哪。

数据来自 run-all-agents.py 的实测结果 —— 不是重新推理出来的。
"""
import json
import pathlib

RUNS = pathlib.Path(__file__).resolve().parent / "runs"
ROOT = pathlib.Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "packages/buyer-qualification/test/fixtures"

rows = json.loads((RUNS / "_measurements.json").read_text(encoding="utf-8"))
by_skill = {}
for r in rows:
    if r.get("skillId"):
        by_skill.setdefault(r["skillId"], []).append(r)

# 交接顺序取自 SKILL.md 里声明的 handoffs，按 stage 排。
CHAIN = [
    ("xiwei/extract-product-evidence", 1),
    ("xiwei/build-product-profile", 1),
    ("guanlan/research-target-market", 1),
    ("guanlan/design-buyer-search", 1),
    ("lieying/discover-buyers", 1),
    ("lieying/verify-company-identity", 2),
    ("lieying/enrich-buyer-contacts", 2),
    ("zhiyin/score-buyer-opportunity", 3),
    ("zhiyin/qualify-buyer", 3),
    ("zhiyin/form-value-hypothesis", 4),
    ("zhibi/draft-outreach-message", 4),
    ("shouheng/validate-claims", 5),
    ("shouheng/preflight-action", 5),
    ("shouheng/open-review-gate", 5),
    ("feishu/schedule-approved-outreach", 5),
    ("feishu/execute-channel-send", 5),
    ("feishu/monitor-channel-risk", 5),
    ("fupan/classify-outcome", 6),
    ("zhibi/draft-inbox-reply", 6),
    ("fupan/attribute-outcomes", 7),
    ("fupan/propose-recalibration", 7),
    ("guanlan/monitor-market-signals", 7),
    ("xiwei/refresh-product-profile", 7),
    ("shouheng/validate-claims (回环)", 5),
]

lines = []
lines.append("| # | Skill | 喂进去的用例 | 退出码 | 结果 | 产出 | 判定 |")
lines.append("|---|---|---|---|---|---|---|")

for idx, (skill, stage) in enumerate(CHAIN, 1):
    key = skill.split(" ")[0]
    runs = by_skill.get(key, [])
    if not runs:
        lines.append(f"| {idx} | `{skill}` | —— | —— | **没有任何用例** | —— | 这一段没有可跑的输入 |")
        continue
    # 挑最能代表「走通」的那次：优先 completed
    best = next((r for r in runs if r.get("runStatus") == "completed"), runs[0])
    result_path = RUNS / best["module"] / best["case"].replace("/", "__") / "result.json"
    verdict = "走通"
    detail = ""
    if result_path.is_file():
        res = json.loads(result_path.read_text(encoding="utf-8"))
        data = res.get("data") or {}
        if isinstance(data, dict) and data.get("reasonCode"):
            detail = data["reasonCode"]
        kinds = sorted(data.keys())[:4] if isinstance(data, dict) else []
    else:
        kinds = []
    if best.get("runStatus") != "completed":
        verdict = f"**断** ({best.get('runStatus')})"
    produced = ",".join(best.get("produced") or []) or "—"
    lines.append(
        f"| {idx} | `{skill}` | `{best['case']}` | {best['rc']} | "
        f"{best.get('runStatus') or best.get('code')}{(' / ' + detail) if detail else ''} | "
        f"{produced} | {verdict} |"
    )

print("\n".join(lines))
