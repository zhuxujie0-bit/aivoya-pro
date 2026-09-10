#!/usr/bin/env python3
"""八个 Agent x 每个用例，逐个用真 CLI 调起来，记录真实读数。

不改任何源码，只测量。输出一张表和一份 JSON，供整链记录与交接文档使用。
"""
import json
import os
import pathlib
import shutil
import subprocess

ROOT = pathlib.Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "packages/buyer-qualification/test/fixtures"
OUTBASE = pathlib.Path(__file__).resolve().parent / "runs"

# 持节这个 Agent 有三个名字：冻结的 Agent ID 是 feishu，夹具目录叫 yida-portable，
# 对外叫持节。CLI 只认第一个，所以 --module 传 yida 会被拒。
MODULES = [("xiwei", "xiwei"), ("guanlan", "guanlan"), ("lieying", "lieying"),
           ("zhiyin", "zhiyin"), ("zhibi", "zhibi"), ("shouheng", "shouheng"),
           ("feishu", "yida"), ("fupan", "fupan")]

env = dict(os.environ)
runtime = subprocess.run(
    [str(ROOT / "scripts/use-node26"), "node", "-p", "process.execPath"],
    env=env, text=True, capture_output=True, check=True,
).stdout.strip()
env["PATH"] = str(pathlib.Path(runtime).parent) + os.pathsep + env["PATH"]
# 打开夹具审批信任根。默认关闭时执笔会在每个用例停在 TEMPLATE_NOT_APPROVED ——
# 那不是夹具缺批准，是装配点不信任任何签名密钥。这里打开是为了让整链能被量到。
env["AIVOYA_PORTABLE_FIXTURE_APPROVALS"] = "1"

if OUTBASE.exists():
    shutil.rmtree(OUTBASE)
OUTBASE.mkdir(parents=True)

rows = []
for module, fixture_prefix in MODULES:
    case_root = FIXTURES / f"{fixture_prefix}-portable"
    if not case_root.is_dir():
        rows.append({"module": module, "case": "(no fixture dir)", "rc": None, "status": "no_fixture_dir"})
        continue
    # 用例目录的判据是「含 case.json」，不是「在第一层」—— 复盘与持节把用例放在
    # <agent>-portable/<skill>/<case>/，猎影两种布局都有。按第一层枚举会漏掉一半。
    for case_dir in sorted(p.parent for p in case_root.rglob("case.json")):
        label = str(case_dir.relative_to(case_root))
        out_dir = OUTBASE / module / label.replace("/", "__")
        cmd = ["node", "scripts/run-agent-file.mjs",
               "--case", str(case_dir.relative_to(ROOT)),
               "--out", str(out_dir),
               "--module", module]
        proc = subprocess.run(cmd, cwd=ROOT, env=env, capture_output=True, text=True)
        line = proc.stdout.strip().split("\n")[0] if proc.stdout.strip() else ""
        try:
            payload = json.loads(line)
        except Exception:
            payload = {"raw": line[:200] or proc.stderr.strip()[:200]}
        produced = sorted(p.name for p in out_dir.iterdir()) if out_dir.is_dir() else []
        rows.append({
            "module": module,
            "case": label,
            "rc": proc.returncode,
            "status": payload.get("status"),
            "code": payload.get("code"),
            "runStatus": payload.get("runStatus"),
            "skillId": payload.get("skillId"),
            "produced": produced,
            "message": payload.get("message"),
            "command": " ".join(cmd),
        })

(OUTBASE / "_measurements.json").write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding="utf-8")

print(f"{'module':10} {'case':40} {'rc':>3}  {'status':8} {'runStatus':12} 产物")
print("-" * 100)
for r in rows:
    print(f"{r['module']:10} {r['case'][:40]:40} {str(r['rc']):>3}  "
          f"{str(r.get('status')):8} {str(r.get('runStatus')):12} {','.join(r.get('produced') or []) or (r.get('code') or '')}")

missing = [r for r in rows if r.get("code") == "module_missing"]
by_mod = {}
for r in rows:
    by_mod.setdefault(r["module"], []).append(r)
print()
print(f"总计 {len(rows)} 次运行；module_missing {len(missing)} 次")
ok_mods = [m for m, rs in by_mod.items() if any(r.get("code") != "module_missing" and r["rc"] is not None for r in rs)]
print(f"能被调起的 module：{len(ok_mods)}/8 —— {sorted(ok_mods)}")

# 用例名声明的意图 vs 实际 runStatus
INTENT = {"completed": "completed", "failed": "failed", "stopped": "stopped",
          "needs-review": "needs_review", "review": "needs_review", "conflict": "failed"}
print("\n用例名所声明的意图与实际 runStatus 不一致的：")
bad = []
for r in rows:
    if r.get("runStatus") is None:
        continue
    name = r["case"]
    intent = None
    for key, val in INTENT.items():
        if name.endswith(key):
            intent = val
            break
    if intent and intent != r["runStatus"]:
        bad.append((r["module"], name, intent, r["runStatus"]))
if bad:
    for m, n, i, a in bad:
        print(f"  {m:10} {n:40} 名字说 {i:12} 实际 {a}")
else:
    print("  （无）")
print(f"\n不一致 {len(bad)} 条。注意：case.json 里没有任何期望状态字段，")
print("所以这些不一致是夹具体系本身照不出来的 —— 用例名是唯一的意图声明。")
