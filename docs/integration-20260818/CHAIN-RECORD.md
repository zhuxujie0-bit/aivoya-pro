# 整链记录 — 2026-08-18

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已转发到26，不要按旧 PATH 强制切回24。

每一段喂了什么、吐了什么、断在哪、为什么。数据来自实测，不是推理。

- 环境：node **v24.16.0**，分支 `local/integration-20260817`
- 复现命令：`python3 docs/integration-20260818/run-all-agents.py`
- 原始读数：`docs/integration-20260818/runs/_measurements.json`（77 次运行）

---

## 先读这一句，否则整张表会被读过头

**每一段用的是它自己的夹具，不是上一段的产物。**

这 24 行是 24 次独立运行，按 SKILL.md 声明的 handoff 顺序排列而已。它证明的是
「每一段各自能跑，且产出形状对得上」，**不证明数据能从第 1 段流到第 24 段**。
真正的端到端要求前一段的 `artifacts/` 成为后一段的输入，那需要一个编排器，
仓库里现在没有。

之所以要把这句话写在最前面：上一轮「24/24 通过」就是这么被读成「整条链跑通了」的。

---

## 逐段记录

| # | Skill | 喂进去的用例 | 退出码 | 结果 | 产出 |
|---|---|---|---|---|---|
| 1 | `xiwei/extract-product-evidence` | `extract-completed` | 0 | completed | artifacts,evidence,result,run |
| 2 | `xiwei/build-product-profile` | `build-completed` | 0 | completed | artifacts,domain,evidence,result,run |
| 3 | `guanlan/research-target-market` | `research-completed` | 0 | completed | artifacts,domain,evidence,result,run |
| 4 | `guanlan/design-buyer-search` | `design-completed` | 0 | completed | artifacts,domain,evidence,result,run |
| 5 | `lieying/discover-buyers` | `discover-buyers/discover-completed` | 0 | completed | artifacts,evidence,result,run |
| 6 | `lieying/verify-company-identity` | `verify-company-identity/verify-completed` | 0 | completed | artifacts,evidence,result,run |
| 7 | `lieying/enrich-buyer-contacts` | `enrich-buyer-contacts/enrich-completed` | 0 | completed | artifacts,evidence,result,run |
| 8 | `zhiyin/score-buyer-opportunity` | `score-priority` | 0 | completed | artifacts,evidence,result,run |
| 9 | `zhiyin/qualify-buyer` | `qualify-priority` | 0 | completed | artifacts,evidence,result,run |
| 10 | `zhiyin/form-value-hypothesis` | `value-priority` | 0 | completed | artifacts,evidence,result,run |
| 11 | `zhibi/draft-outreach-message` | `outreach-completed` | 0 | completed | artifacts,domain,evidence,result,run |
| 12 | `shouheng/validate-claims` | `claims-completed` | 0 | completed | artifacts,evidence,result,run |
| 13 | `shouheng/preflight-action` | `preflight-completed` | 0 | completed | artifacts,evidence,result,run |
| 14 | `shouheng/open-review-gate` | `review-completed` | 0 | completed | artifacts,evidence,result,run |
| 15 | `feishu/schedule-approved-outreach` | `schedule-approved-outreach/completed` | 0 | completed | artifacts,domain,evidence,result,run |
| 16 | `feishu/execute-channel-send` | `execute-channel-send/completed` | 0 | completed | artifacts,evidence,result,run |
| 17 | `feishu/monitor-channel-risk` | `monitor-channel-risk/completed` | 0 | completed / `no_material_risk_change` | artifacts,evidence,result,run |
| 18 | `fupan/classify-outcome` | `classify-outcome/completed` | 0 | completed | artifacts,evidence,result,run |
| 19 | `zhibi/draft-inbox-reply` | `inbox-completed` | 0 | completed | artifacts,domain,evidence,result,run |
| 20 | `fupan/attribute-outcomes` | `attribute-outcomes/completed` | 0 | completed | artifacts,evidence,result,run |
| 21 | `fupan/propose-recalibration` | `propose-recalibration/insufficient-sample` | 0 | completed | artifacts,evidence,result,run |
| 22 | `guanlan/monitor-market-signals` | `monitor-completed` | 0 | completed | evidence,result,run |
| 23 | `xiwei/refresh-product-profile` | `refresh-completed` | 0 | completed | artifacts,domain,evidence,result,run |
| 24 | `shouheng/validate-claims`（回环） | `claims-completed` | 0 | completed | artifacts,evidence,result,run |

**24 段全部走通。** 全量 77 次运行里 `module_missing` 0 次，
每个用例的实际 `runStatus` 与用例名声明的意图**全部一致**（此前不一致 6 条）。

---

## 走到这一步之前，先卡住的两件事

两件都不是"哪个 Agent 写错了"，都是**两条分支各自合理的改动撞在一起**。
记下来是因为这一类问题不会在构建里出现，只会在跑的时候出现。

### 一：执笔曾在每个用例停在 `TEMPLATE_NOT_APPROVED`

第一次测量时，执笔 12 个用例里 9 个非 failed 的全部停在这里。看上去像"夹具缺一份
已批准的模板"，实际不是——**夹具里的批准是完整且签过名的，是装配点不信任任何密钥**。

`createZhibiPortableModule()` 不带参数时信任库为空，于是任何签名都过不了。
执笔自己的单元测试传了 `approvalTrust` 所以一直是绿的，只有装配点没传。

处理方式是给 `scripts/run-agent-file.mjs` 加一个**默认关闭**的开关：

```bash
node scripts/run-agent-file.mjs --case ... --module zhibi
#   → stopped / TEMPLATE_NOT_APPROVED     ← 默认，一个密钥都不信

AIVOYA_PORTABLE_FIXTURE_APPROVALS=1 node scripts/run-agent-file.mjs --case ... --module zhibi
#   → completed                            ← 显式打开夹具信任根
```

那个密钥的私钥可以从仓库里的一个字符串推出来，所以它作为信任根一文不值，
**绝不能进生产**。默认不开、必须显式打开，就是为了让这件事没法被顺手带过去。

### 二：`ZHIBI_PORTABLE_PREDECESSOR_CONTENT_MISMATCH`

打开信任根之后冒出来的第二个。执笔的修订路径会把前驱产物读回来，
和输入里声明的前驱做 `isDeepStrictEqual`。

一条分支把便携读取器换成了严格 JSON 解析器，用 `Object.create(null)` 造对象——
这是有意的，为的是让案例文件里的 `__proto__` 键不会变成原型。另一条分支（执笔）
用的是 `isDeepStrictEqual`，而它**比较原型**。于是读回来的对象和经 Zod 解析出来的
普通对象永远不相等，无论内容是否相同，每一次修订都会报"前驱内容被改过"。

两边各自都对。改的是比较那一侧：先 `structuredClone` 让两边原型一致再比。
原型不是内容。

---

## 顺带照出来的两件事

### 1. 夹具里没有「期望状态」这个字段

`case.json` 的 `output` 只有 `identity` 和 `idempotencyFingerprint`，
没有任何地方声明这个用例应该跑出什么状态。

上面那 6 条名实不符是靠「用例名 vs 实际 runStatus」比对出来的，
**不是夹具报出来的**——夹具体系自己照不出这类偏移。
建议给 `case.json` 加一个 `expectedRunStatus`，否则这一类问题永远只能靠人眼。

### 2. 持节这一个 Agent 有三个名字

| 场合 | 名字 |
|---|---|
| 冻结的 Agent ID（CLI 只认这个） | `feishu` |
| 夹具目录 | `yida-portable` |
| 对外称呼 | 持节 |

`--module yida` 会被拒（`invalid_arguments`：module must be one of the frozen Agent IDs），
必须写 `--module feishu`。改名只改到了表层。

### 3. 猎影有两套夹具，其中一套属于已被搁置的那个实现

`lieying-portable/` 下同时有两种布局：扁平的 8 个属于 owner 那套
`lieying-discover-enrich-*` 实现，嵌套的属于我们这套。测量脚本按「含 case.json」
递归发现用例，两套都会跑到；扁平那 8 个喂给我们的模块会返回
`invalid_module_output`（退出码 5），那不是缺陷，是拿 A 的夹具测 B 的实现。
详见 `packages/buyer-qualification/owner-parallel-lieying/README.md`。

---

## 这一轮唯一一条真实的外部通道

持节 → Mailpit，走**真实 SMTP 协议**：

```
npm run outreach:send-mailpit          # SEND_RC=0
curl -fsS http://127.0.0.1:8025/api/v1/messages
```

我自己跑了一次，Mailpit 的消息数从 2 变 3，投出去那封的 MessageID
（`79558a78-cd48-e72b-e4bf-a21abbe1da40@aivoya.local`）与适配器返回的
`providerMessageId` 一致。零外发：非环回主机在适配器里被硬拦，
`127.0.0.1.attacker.example` 这类前缀伪装也被拒，2 毫秒内返回且不开 socket。

**但发的内容是脚本里的字面量**，不是从执笔接过来的——因为没有编排器把第 11 段的产物
喂给第 16 段。这条通道是真的，喂给它的东西是假的。
