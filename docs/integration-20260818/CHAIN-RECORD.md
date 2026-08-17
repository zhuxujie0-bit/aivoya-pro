# 整链记录 — 2026-08-18

每一段喂了什么、吐了什么、断在哪、为什么。数据来自实测，不是推理。

- 环境：node **v24.16.0**，分支 `local/integration-20260817`
- 复现命令：`python3 docs/integration-20260818/run-all-agents.py`
- 原始读数：`docs/integration-20260818/agent-cli-measurements.json`（77 次运行）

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

| # | Skill | 喂进去的用例 | 退出码 | 结果 | 产出 | 判定 |
|---|---|---|---|---|---|---|
| 1 | `xiwei/extract-product-evidence` | `extract-completed` | 0 | completed | artifacts,evidence,result,run | 走通 |
| 2 | `xiwei/build-product-profile` | `build-completed` | 0 | completed | artifacts,domain,evidence,result,run | 走通 |
| 3 | `guanlan/research-target-market` | `research-completed` | 0 | completed | artifacts,domain,evidence,result,run | 走通 |
| 4 | `guanlan/design-buyer-search` | `design-completed` | 0 | completed | artifacts,domain,evidence,result,run | 走通 |
| 5 | `lieying/discover-buyers` | `discover-buyers/discover-completed` | 0 | completed | artifacts,evidence,result,run | 走通 |
| 6 | `lieying/verify-company-identity` | `verify-company-identity/verify-completed` | 0 | completed | artifacts,evidence,result,run | 走通 |
| 7 | `lieying/enrich-buyer-contacts` | `enrich-buyer-contacts/enrich-completed` | 0 | completed | artifacts,evidence,result,run | 走通 |
| 8 | `zhiyin/score-buyer-opportunity` | `score-priority` | 0 | completed | artifacts,evidence,result,run | 走通 |
| 9 | `zhiyin/qualify-buyer` | `qualify-priority` | 0 | completed | artifacts,evidence,result,run | 走通 |
| 10 | `zhiyin/form-value-hypothesis` | `value-priority` | 0 | completed | artifacts,evidence,result,run | 走通 |
| 11 | `zhibi/draft-outreach-message` | `outreach-completed` | 0 | stopped / `TEMPLATE_NOT_APPROVED` | result,run | **断** |
| 12 | `shouheng/validate-claims` | `claims-completed` | 0 | completed | artifacts,evidence,result,run | 走通 |
| 13 | `shouheng/preflight-action` | `preflight-completed` | 0 | completed | artifacts,evidence,result,run | 走通 |
| 14 | `shouheng/open-review-gate` | `review-completed` | 0 | completed | artifacts,evidence,result,run | 走通 |
| 15 | `feishu/schedule-approved-outreach` | `schedule-approved-outreach/completed` | 0 | completed | artifacts,domain,evidence,result,run | 走通 |
| 16 | `feishu/execute-channel-send` | `execute-channel-send/completed` | 0 | completed | artifacts,evidence,result,run | 走通 |
| 17 | `feishu/monitor-channel-risk` | `monitor-channel-risk/completed` | 0 | completed / `no_material_risk_change` | artifacts,evidence,result,run | 走通 |
| 18 | `fupan/classify-outcome` | `classify-outcome/completed` | 0 | completed | artifacts,evidence,result,run | 走通 |
| 19 | `zhibi/draft-inbox-reply` | `inbox-completed` | 0 | stopped / `TEMPLATE_NOT_APPROVED` | result,run | **断** |
| 20 | `fupan/attribute-outcomes` | `attribute-outcomes/completed` | 0 | completed | artifacts,evidence,result,run | 走通 |
| 21 | `fupan/propose-recalibration` | `propose-recalibration/insufficient-sample` | 0 | completed | artifacts,evidence,result,run | 走通 |
| 22 | `guanlan/monitor-market-signals` | `monitor-completed` | 0 | completed | evidence,result,run | 走通 |
| 23 | `xiwei/refresh-product-profile` | `refresh-completed` | 0 | completed | artifacts,domain,evidence,result,run | 走通 |
| 24 | `shouheng/validate-claims`（回环） | `claims-completed` | 0 | completed | artifacts,evidence,result,run | 走通 |

**22 段走通，2 段断，都是执笔，都是同一个原因。**

---

## 断点一：执笔的三个 Skill 一律停在 `TEMPLATE_NOT_APPROVED`

执笔的 12 个用例里，9 个非 failed 的**全部**停在这里：

```
{"reasonCode":"TEMPLATE_NOT_APPROVED",
 "summary":"Zhibi content preparation was stopped without side effects."}
```

原因不是代码错。执笔的分支给它加了审批绑定 —— 内容必须来自一个已批准的模板才允许生成，
这是对的。但它的夹具只提供了一个 `upstream-qualification` 产物，
**没有任何「已批准模板」产物**。绑定加上去了，夹具没跟上。

行为本身合规：是带 reasonCode 的正常停止，不是抛异常，也没有任何副作用。

**没有去修。** 修它需要伪造一份批准产物，而这个项目里「批准」是有真实密钥对和真人签名的东西，
在夹具里造一个假的，就是把审批变成装饰。

**代价**：执笔到持节这一段，在文件夹具这条路上现在走不通。持节自己那三个 Skill 用自己的
夹具都是 rc 0 completed（第 15–17 行），所以断的是交接，不是发送。

---

## 顺带照出来的三件事

### 1. 夹具里没有「期望状态」这个字段

`case.json` 的顶层只有 `schemaVersion / caseId / agentId / skillId / moduleVersion /
contractVersion / context / input / artifacts / evidence / sources / providerFixtures / output`，
而 `output` 里只有 `identity` 和 `idempotencyFingerprint`。

也就是说：**一个叫 `outreach-completed` 的用例跑出 `stopped`，夹具体系本身照不出来。**
用例名是这个用例唯一的意图声明，而没有任何东西校验它。

上面那 9 条断点是靠「用例名 vs 实际 runStatus」对照出来的，不是靠夹具报出来的。

### 2. 持节这一个 Agent 有三个名字

| 场合 | 名字 |
|---|---|
| 冻结的 Agent ID（CLI 只认这个） | `feishu` |
| 夹具目录 | `yida-portable` |
| 对外称呼 | 持节 |

`--module yida` 会被拒（`invalid_arguments`：module must be one of the frozen Agent IDs），
必须写 `--module feishu`。改名只改到了表层。

### 3. 猎影有两套夹具，其中一套属于已被搁置的那个实现

`lieying-portable/` 下同时有两种布局：

- 扁平的 `discover-completed` / `enrich-completed` 等 8 个 —— 属于 owner 那套
  `lieying-discover-enrich-*` 实现。喂给我们的模块一律 `invalid_module_output`（退出码 5）。
- 嵌套的 `discover-buyers/*` / `enrich-buyer-contacts/*` / `verify-company-identity/*`
  —— 属于我们这套，全部 rc 0。

那 8 个退出码 5 **不是缺陷**，是拿 A 的夹具去测 B 的实现。夹具没有一起搬走，
是因为 owner 那套的测试文件用相对路径引用它们，搬了会一起断。详见
`packages/buyer-qualification/owner-parallel-lieying/README.md`。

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

**但发的内容是脚本里的字面量**，不是从执笔接过来的 —— 因为执笔在第 11 段就停了。
这条通道是真的，喂给它的东西是假的。
