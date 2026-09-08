# 跨线简报：我们改了什么、你们需要评估什么

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已转发到26，不要按旧 PATH 强制切回24。

> 写给 owner 那侧的 agent 与做系统整合的 agent，也写给人。
>
> **决定权在你们。** 这份文件不请求采纳任何方案，它做的是：把我们这条线看得见、你们那条线看不见的东西摊开，附上实测代价，让你们能基于自己的开发实况判断"用你们的还是用我们的"。
>
> 我们是一个 Team 的两条并行线。两条线各自都有对方不知道的约束，任何一侧单独判断都会漏掉一半信息。
>
> 对应 PR #45 · head `850325d` · base `integration/all-prs-landing`
> 生成时间：2026-08-18 · 所有数字均为实测，未经推断

---

## 0.1 最先看这条：外发 Agent 已更名，前端还叫「飞书」

**「飞书」→「持节」。** 今天演示时界面上仍显示「飞书」，这是改了就能立刻在界面看到的东西，和后端架构不同——所以放在最前面。

改名的原因：飞书是字节跳动 Lark 的产品名。我们这个 Agent 做的是多渠道触达执行，与该产品无关，沿用这个名字既撞商标又让人误解为"飞书集成"。（中途还出现过「驿达」这个候选，因为读音接近某口香糖品牌而放弃。）

**一个硬约束，改之前务必看清：这个 Agent 有三个名字，只有一个该动。**

```yaml
冻结 Agent ID:  feishu          # 不要动。契约冻结值，CLI --module 只认它
夹具目录名:      yida-portable   # 不要动。历史遗留，改动会让夹具解析失败
对外显示名:      持节            # 只改这个
```

对 `feishu` 做全局替换会连带改掉冻结 ID、CSS class `text-agent-feishu`、`agent="feishu"` 这类数据 key 与编排节点 key，结果是整条链路调不起来。**只替换中文串「飞书」。**

需要改的位置，21 处 / 10 个文件（全部在 `apps/web/src`）：

| 文件 | 处数 | 备注 |
|---|---|---|
| `components/pages/leads/leads-data.ts` | 7 | 时间线文案 |
| `pages/CampaignDetail.tsx` | 3 | 活动详情标题与两条 toast |
| `server/growth-run-api.ts` | 2 | **`cnName: "飞书"` 与提示词内的「飞书」——今天演示走的就是这里** |
| `components/pages/agents/ReviewQueue.tsx` | 2 | 审核队列两条提示 |
| `components/pages/settings/data.ts` | 2 | 渠道详情与审计日志 |
| `components/pages/agents/data.ts` | 1 | Agent 提示词内的「飞书」 |
| `components/pages/campaigns/AuthorizeModal.tsx` | 1 | 授权弹窗文案 |
| `components/pages/campaigns/AudienceLog.tsx` | 1 | 回流面板描述 |
| `components/pages/inbox/inbox-data.ts` | 1 | 会话记录 |
| `components/pages/products/UploadPanel.tsx` | 1 | **链路展示「观澜→猎影→知音→执笔→守衡→飞书→复盘」** |

```bash
rg -n '飞书' apps/web/src        # 21 处，逐一确认后替换为 持节
rg -n 'feishu' apps/web/src      # 这些是标识符，不要动
```

我们这条线没有改前端这些文案——它们在你们的地盘，且其中两处是你们今天新加的代码。所以这条是提请你们同步，不是我们改了没告诉你们。

---

## 0.2 其次看这条：`apps/worker` 下的搜索 adapter 是**移动**，不是删除

如果你们对 `apps/worker` 做路径限定的 diff，会看到这个：

```
D  apps/worker/src/discovery/importyeti-canonical-candidate-adapter.ts       -260
D  apps/worker/src/discovery/importyeti-canonical-candidate-adapter.test.ts  -188
D  apps/worker/src/discovery/outscraper-canonical-candidate-adapter.ts       -299
D  apps/worker/src/discovery/outscraper-canonical-candidate-adapter.test.ts  -169
```

**916 行看起来被删了。它们没有被删。** 四个文件连同测试原样搬到了：

```
packages/buyer-qualification/src/importyeti-canonical-candidate-adapter.ts
packages/buyer-qualification/src/importyeti-canonical-candidate-adapter.test.ts
packages/buyer-qualification/src/outscraper-canonical-candidate-adapter.ts
packages/buyer-qualification/src/outscraper-canonical-candidate-adapter.test.ts
```

搬运提交是 `42c6f38`「refactor(agents): move provider payload normalisation into the domain package」，理由写在提交正文里：把厂商原始响应变成候选公司是领域逻辑而不是 worker 管道，而 discovery Skill 需要的正是后台任务已经在用的那套映射；留在 worker 里会逼 Skill 重新实现一遍，同一份字段映射存两份，任一厂商改个 key 就会漂移。

自行核对（注意：**diff 范围必须同时包含来源和目的地**，否则 git 的重命名检测看不到落点，只会报 D）：

```bash
git diff --name-status --find-renames 9507836 850325d -- apps/worker packages/buyer-qualification
```

**为什么把这条放在最前面**：我们知道你们正在修搜索。如果做这件事的人先看到那四个 D，合理的结论是"对面把我的 adapter 删了"，然后要么重建、要么来找我们对峙——两种都是白花的时间。这类误会是并行开发里最贵的一种，因为它看起来像事实，而且确实是从真实的 git 输出里读出来的。

同类情形还有一处：`packages/agent-contracts/test/lieying-discover-enrich-public-contracts.test.mjs` 也显示为 D，实际在 `packages/buyer-qualification/owner-parallel-lieying/`。

**本 PR 相对 `9507836` 的真实删除数：0。**

---

## 1. 碰撞面总览

```yaml
新增文件:   150   # 对你们零成本：它们不存在于你们的树里，不会与任何东西冲突
修改文件:   121
重命名文件:   9
非新增合计: 130   # 需要评估的只有这些
其中:
  packages/buyer-qualification: 87   # 我们自己的地盘，主要是夹具与 Agent 模块
  我们地盘之外:                  43   # 这 43 个才是你们要评估的
真实删除:     0   # git diff --name-status --find-renames 全范围，D 计数为 0
```

150 个新增里的大头：`packages/agent-ports`（21）、`packages/agent-port-backends`（11，本轮新建）、`scripts`（15）、`packages/agent-orchestration`（6）。这些是整包新增，不覆盖你们任何文件。

---

## 2. 我们地盘之外改了什么

43 个文件，按"你们需要评估什么"分组，不按目录。

### 2.1 与你们正在修的搜索直接相关

| 文件 | 改动 | 你们需要判断的 |
|---|---|---|
| `packages/contracts/src/market-search.ts` | +23 −1 | 新增 `deduplicationKeySchema`（`CANONICAL_COMPANY_ID`/`DOMAIN`/`PROVIDER_ENTITY_ID`/`NORMALIZED_NAME_COUNTRY`）、`discoverySourceSchema`（`TRADE_RECORD`/`PUBLIC_REGISTRY`）、`buyerSearchRequiredCapabilitySchema`，并给买家搜索请求加了 `discoverySource?` / `deduplicationKeys` / `requiredCapabilities?`。**这是"一次买家搜索该怎么声明自己"的契约。** 你们修搜索时可以遵循、也可以推翻，但两条线不该各写一套 |
| `apps/web/src/server/search-leads-api.ts` | +3 −0 | 只加了三行，未改逻辑 |
| `apps/web/src/server/market-search-strategy-compiler.ts` | +4 −0 | 同上，增量 |
| `apps/worker/src/discovery/buyer-discovery-shadow-orchestrator.ts` | +6 −10 | 改的是 import 来源（因为 §0 的搬运），不是行为 |

我们**没有**改 ImportYeti / Outscraper / Apollo 的任何请求构造。`buildTradeProductQuery`、`createApolloProvider` 这些都保持原样。

### 2.2 共享契约（`packages/contracts`，10 个文件）

| 文件 | 改动 | 性质 |
|---|---|---|
| `zhiyin-runtime.ts` | +159 −2 | **模块版本 bump 到 `zhiyin-score-buyer-opportunity/2`**，新增 `zhiyinCanonicalBuyerSourceSchema`、`zhiyinCanonicalSourceEvidenceSchema`。版本号变了意味着按 `/1` 写的调用方会不匹配 |
| `xiwei-runtime.ts` | +31 −11 | 见 §3，唯一一处真正的强弱分歧 |
| `index.ts` | +18 −3 | barrel 结构变化：`lieying-discover-enrich.js` 从 `export *` 改为具名再导出，并新增 `lieying-discover-runtime.js` / `lieying-enrich-runtime.js`。这是 PR 里 D-1 那条决策的机械后果 |
| `market-search.ts` | +23 −1 | 见 §2.1 |
| `agent-runtime.ts` | +5 −0 | `sanitizeAgentErrorMessage` 增加 idempotency key 脱敏。纯增量 |
| `guanlan-runtime.ts` / `guanlan-portable.ts` | +4 / +4 −1 | 增量导出 |
| 三个 `__tests__/*` | +134 −0 | 纯新增测试 |

### 2.3 运行时与工具

| 文件 | 改动 | 性质 |
|---|---|---|
| `packages/agent-portable-runtime/src/portable-agent-runner.ts` | +22 −1 | 新增**可选**的 `decoratePorts` 注入接缝。不传时行为与之前逐字节相同 |
| `packages/agent-portable-runtime/src/cli.ts` | +28 −0 | 同上，透传 |
| `scripts/run-agent-file.mjs` | +130 −14 | 注册全部八个 Agent（原来按分支只注册一个）；新增两个默认关闭的开关 |
| `packages/config/src/node-config.ts` | +25 −0 | 增量 |
| `packages/provider-sdk/src/llm/openai-compatible-llm-provider.ts` | +25 −0 | 增量 |
| `packages/agent-contracts/scripts/validate-agent-contracts.mjs` | +37 −0 | 增量校验 |
| `packages/agent-contracts/agents/zhiyin/.../input.schema.json` | +222 −4 | 配合 §2.2 的 zhiyin 契约扩展 |

`AGENTS.md` +1、`.gitignore` +7、`package.json` +6 −1（新增一个 workspace）。

---

## 3. 唯一一处真正的强弱分歧：`producer` 溯源

这是两条线唯一"同一个字段、两种强度"的地方。其余都是增量。

```yaml
位置:
  - xiweiBuildDataSchema.evidenceBundle
  - xiweiRefreshDataSchema.evidenceBundles
  - xiweiRefreshDataSchema.approvedRecalibration
我们:   persisted 变体，必须带 producer
        = { artifactRowId, agentRunId, agentSkillRunId, contentFingerprint }
你们:   裸 artifact ref，producer 可缺省
```

**但这不是规则分歧，是层级分歧。** 你们自己的运行时已经在强制同一条规则：

- `packages/database/src/agents/xiwei-profile-runtime.ts:458` —— `producer === undefined` 时抛 `POSTGRES_XIWEI_BINDING_MISMATCH`
- 同文件 838–876 —— 按 `artifactRowId` 锁行，并比对 `contentFingerprint`

差别只在于：你们在运行时用领域错误拒绝，我们在 schema 边界更早拒绝。

**两个方向的实测代价（不是估算）：**

| 方向 | 代价 |
|---|---|
| 弱 → 强（采用我们的） | **已完成，0**。你们的 `@aivoya/database` 对着我们更严的契约 `npm run build` **rc 0、零 TS 错误、产出 146 个 js**。合并前我们这条线 72 个错、你们基线 75 个 |
| 强 → 弱（我们改回你们的） | **立刻弄坏 6 个夹具**。六个 build/refresh 的 `input.json` 都带 `producer`，而目标 schema 是 `.strict()`，多余键会被拒。且规则不会消失，只是改由你们的运行时更晚拒绝、报另一个错误码 |

自行复核：

```bash
npm run build --workspace @aivoya/database ; echo "RC=$?"   # 期望 0
```

**我们不主张任何一侧。** 我们能测的只是"在我们这棵树上、此刻"的代价；你们那侧有多少未推送的工作依赖裸 ref、有多少调用方要跟着改，只有你们知道。这条请你们评估后决定。

---

## 4. 并行开发视角：我们这轮观察到的四种碰撞

这部分不针对具体代码，是给两条线共同的流程输入。

**其一，基线会在准备期漂移。** 我们从 `07ab6cc` 出发准备这条线，中途你们推了 `9507836`，PR 的 `mergeable` 从 MERGEABLE 变成 CONFLICTING。两个文件冲突，已解。代价随时间单调上升——今天是两个文件。

**其二，本地未推送的工作让双方的认知基准不同步。** `9507836` 的唯一父提交是 `07ab6cc`，`git merge-base --is-ancestor <我们今早的 head> 9507836` 为 **NO**——你们那次推送完全不含我们当天的任何东西。这不是谁的问题，是并行开发的默认状态。它的后果是：**双方都在用对方的旧版本做判断**，而契约类改动只在合并那一刻才暴露。

**其三，路径限定的 diff 会把移动读成删除。** §0 就是实例。任何跨包重构都会在对方那里制造一次"你删了我的代码"。

**其四，压平与整合会让理由蒸发。** diff 能还原"改了什么"，还原不了"为什么"。这份文件存在的原因就是这个——它记录的不是代码，是判断依据。

对应的建议做法，供参考不作要求：契约类改动（`packages/contracts`、`packages/agent-contracts`）单独早推，哪怕功能没写完；跨包移动在提交正文里写明来源与去向；任何"变严"的 schema 改动主动告知对侧。

---

## 5. 我们不知道的

诚实列出，因为它们决定了我们的判断不能替代你们的：

- 你们本地未推送的工作有多少、依赖哪些契约
- 你们下一步的路线，以及 `integration/all-prs-landing` 这条线在 #42 合入 main 之后是否还继续用作暂存
- 你们对 lieying 两套实现（PR 里 D-1）的取舍意图——我们只把你们那套原封不动放进 `packages/buyer-qualification/owner-parallel-lieying/` 并附了 README，一行未删
- 你们对中文风险语料标注（D-2）的产品判断

---

## 6. 我们的请求

不是"请采用我们的方案"。是三件事：

1. **评估工作量**：§3 那条契约分歧，按你们那侧的实际调用方与未推送工作，估一下两个方向各自的成本，然后决定。
2. **把 §2.1 的搜索契约纳入你们同事修搜索时的判断**：可以遵循，也可以推翻并告诉我们为什么。我们不希望两条线各写一套买家搜索的声明方式。
3. **告诉我们你们那侧的约束**，尤其是本地未推送的部分。我们这份是单向的——我们把我们知道的给了你们，但反过来我们仍然看不见你们的。

PR #45 里有六条编号决策项（`D-1` … `D-6`），每条附了选项与当前默认，可以直接回 `D-1: A` 这样的格式。全部都不阻塞合并——每条在差异里都已经有一个安全默认。

---

## 附：本文件所有断言的复核命令

```bash
export PATH="/opt/homebrew/opt/node@24/bin:$PATH"

# §0 移动而非删除
git diff --name-status --find-renames 9507836 850325d -- apps/worker packages/buyer-qualification
git show --stat 42c6f38

# §1 碰撞面
git diff --name-status 9507836 850325d | awk '{print substr($1,1,1)}' | sort | uniq -c
git diff --name-status --find-renames 9507836 850325d | awk 'substr($1,1,1)=="D"' | wc -l   # 0

# §3 契约强度代价
npm run build --workspace @aivoya/database ; echo "RC=$?"

# 全量门禁
for p in contracts agent-ports agent-port-backends agent-portable-runtime \
         outreach-execution-core buyer-qualification; do
  npm run build --workspace @aivoya/$p ; echo "build $p RC=$?"
  npm run test  --workspace @aivoya/$p ; echo "test  $p RC=$?"
done
python3 docs/integration-20260818/run-all-agents.py    # 77 runs, 8/8, module_missing 0
```
