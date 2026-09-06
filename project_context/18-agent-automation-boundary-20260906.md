# 八个 Agent 的运行现状与自动化边界（2026-09-06）

> 起因：铭哥问「这 8 个智能体是不是都没跑起来？是不是都在休眠或停止？」
> 随后追问能否「注册登录上传资料后对应 Agent 自动启动、后续全自动跑」。
> 本文记录现状分析、已落地的两项改动、以及被明确判定为「暂时不做」的部分及其理由。

---

## 1. 结论：不是「都在休眠」，是三种不同状态

进程层先排除：worker 与 web runtime 都由 systemd 托管，当日三次 push 触发的部署
健康检查全部通过（workflow 对 `push` 事件禁用 worker 健康检查旁路），没有服务是停的。

| 类别 | Agent | 状态 | 证据 |
|---|---|---|---|
| 空闲待触发 | 析微、观澜、猎影、知音 | 有作业链路、写 `agent_runs`，但没人触发 | `RUNNING: 0`、近 24h 完成 0、今日 0；析微最近 9 条在 2026-09-02 03:26–03:36（8 成功 1 失败），观澜/猎影/知音 各 2 条在 2026-08-26 |
| 待命等事件 | 执笔、守衡、拾节 | 开关已开，等入站邮件触发 | 生产 `/api/v1/settings/automation` 返回 `inboxAutonomousReply: true`；三份策略文件 `enabled` 均为 true |
| 最近真跑过 | 复盘 | 按需生成 + 6 小时缓存 | 生产 `/api/v1/growth-suggestions` 缓存 `generatedAt: 2026-09-05T20:50:45Z`，`stale: false`，3 条建议基于近 30 天 40 条真实会话 |

## 2. 观测口径问题：`0/8` 不代表没跑

Agent 中心的「运行中 Agent 0/8」「今日任务 0」「任务成功率 —」与顶栏「0 Agent 运行中」
**全部只读 `agent_runs` 表**。而只有两条链路写这张表：`product-parse`（析微）与
`find-customers`（观澜/猎影/知音）。执笔、守衡、拾节、复盘 **从设计上就不写**。

后果：复盘 2026-09-05 20:50 刚跑完，页面照样显示 0/8。**这是看不见，不是没跑。**

**这一条在灰度测试语境下是阻塞级的，不是观感问题。** 灰度要回答的是「哪些步骤有毛刺、
哪些被客户投诉、哪些处理得比人好」，而这四个 Agent 的每一次运行目前完全不落痕迹——
没有耗时、没有成败、没有输入输出。**没有观测就没有灰度**：切了流量也读不出结论，
只能靠人肉翻邮件。

编排画布右上角另挂着「演示数据」标签，与 0/8 叠加会让人误判成「一个都没动」。

## 3. 原有产品与权限设计：四层，三层已落地

| 层 | 管什么 | 状态 |
|---|---|---|
| 租户隔离 | DB 层 RLS 强制 `app.tenant_id`，业务代码漏写 WHERE 也穿不透 | 完整 |
| 权限位 | 22 个，其中 `job.create` 即「能否启动 Agent」；功能勾选制 10 位，`integrations`/`billing`/`compliance`/`team` 仅管理员 | 后端完整，成员管理 UI 未做（长期计划 T1） |
| 额度 entitlement | `product.parse`、`content.generate-text`、`buyer.discovery.runs` + `provider_requests`（小时级速率） | 机制已落地，**但只在 canonical API 那条路上生效** |
| 运行开关 | 租户 feature flag + 三份策略文件 + 一行硬名单 | 部分 |

**不需要新造「autopilot 三档」这类开关**——「全部待命、条件满足自动启动」是这四层的
自然结果，不是新机制。上一轮提出的三档设计是自造概念，已废弃。

### 3.1 一处需要纠正的判断

曾从 `/api/v1/me` 只返回 5 项额度就断定 `content.generate-text` 未开通。**这是量错了对象**：
`/me` 返回的是**套餐 planEntitlements 清单**，不是 quota bucket 是否存在。`product.parse`
不在清单里，但产品解析 2026-09-02 实际跑成功过 8 次，说明其 bucket 存在。

真正查清的事实：**`find-customers` 复用 `phase0.test.jobs` 这个开发桶**
（`production-find-customers-workflow.ts:23`，注释写明「Reuse the dev entitlement seeded by
db:seed」），period key 为 `development`。`/me` 显示该桶 limit 1000、used 13。
即生产上所有作业类额度**挤在同一个共用桶里，不是分项计费**。

## 4. 「注册即自动跑」的第一环现在是断的

- `/register` 是 **localStorage 原型，未接后端**，开不出真账号
- 无租户创建 API/UI，首个租户与管理员需跑脚本
- 长期计划已裁定：自助注册是 **T2，标为「大」，且「依赖 F 阶段冻结的租户/用户映射合同，
  不得在 F 之前开工」**（`16-long-term-convergence-plan-20260904.md` §8.5.3）

理由文档里写明：每新增一个租户就新增一次越权面，跨租户测试从「当前无对象可测」变成必测项。

**这条不是没做，是按既定顺序现在不该做。** 本次不动。

## 5. 本次已落地

### 5.1 `bf3c80cc` — 八个 Agent 全链跑通

`growth-run-api.ts` 里的 `UNAVAILABLE_AGENT_KEYS = {zhibi, shouheng, feishu, fupan}`
已删除。它的注释理由是「没有生产 worker processor」，但**这条链路本来就是 in-process
直调 OpenAI，不依赖 worker**；真正走 worker 的只有观澜/猎影/知音，由 `workerAgentKeys`
单独处理。四个 Agent 的 prompt、schemaHint、以及前端 `GrowthRunPanel` 的结果渲染分支
早已写好，一直没机会触发。

`AgentRunStatus` 的 `unavailable` 成员与前端渲染**保留**（将来某个 Agent 真下线时还要用），
只是计数为 0 时不再显示「未上线 0」。

顺带修复一条既有失败断言：猎影的真实买家来源早已从 outscraper 换成 apollo，测试断言
`source: "outscraper-live"` 一直挂着。已把断言改回旧值独立复现，确认改前即为
`1 failed | 2 passed`，非本次引入。

### 5.2 `e44b1d9c` — 增长运行按租户隔离

`GrowthRunContext` 原本只有 env/fetch/now 与一个进程级全局 `runs` Map，
既无 tenantId 也无 actor。`GET /jobs/{runId}` 只按 runId 查表返回，不校验租户。
路由确实在 `requiresAuthenticatedSession` 内，但**登录不等于租户校验**——任一已登录
用户拿到别租户的 runId，即可读到该次运行的完整输出：买家名单、价值假设、以及执笔
生成的邮件正文。runId 形如 `gr-<Date.now().toString(36)>-<6位随机>`，时间戳可推，
随机部分只有 6 位。

处置：创建时解析不出租户返回 401；轮询时租户不匹配返回**与「不存在」完全相同的 404**，
由同一个构造函数产生（两处各写一遍会随时间漂移，而漂移本身就泄露该 runId 存在）。
测试比较两次响应 body 相等，不只是状态码。`actorResolver` 设为必填，漏传是编译错误。

## 6. 明确暂时不做

### 6.1 「析微完成 → 自动继续」的租户级 flag — 未做

这一步才真正改变产品意图（从人工确认改为自动外发链路）。本次未做，未新增任何开关。
「资料已解析。该操作会调用增长工作流的外部服务，请确认后启动」那个人工确认按钮
保持原样。

## 6bis. 额度已接入（`1837bab3`）

> 曾一度记为「暂缓」，理由是「闸门还在、单独做没收益」。铭哥指出授权的边界是
> **查不到才不做**，而前提已经查到，所以应当接。已改正并落地。

**技术前提查实方式**：`POST /api/v1/desktop-leads/sync` 传一个不存在的租户 UUID。
该函数第一行即「未配置则直接返回」，在任何读写之前，两种情况都不写数据。
实际返回 `200 {"ok":true, scanned:0, created:0, merged:0}`——真的连上 canonical
并扫到 0 条，即生产 web 进程配了 `CANONICAL_DATABASE_URL` 且连接可用。

**实现**：复用 `phase0.test.jobs` 桶、period `development`，与 find-customers 完全一致，
未新建 entitlement key。web 进程 `DATABASE_URL` 指向 legacy 库、
`withTenantTransaction` 绑进程单例不能用，故照 `desktop-lead-syncer.ts` 用
`CANONICAL_DATABASE_URL` 显式开 client 并自发三个 `set_config`。
创建 run 前 reserve 1，`done` → commit，`failed` → release。
未配置时 reserve 抛错、拒绝创建——fail-closed。

**拒绝分三档**（用户要做的动作不同，不能吞成一句「启动失败」）：
额度用尽 429、租户未开通 403、服务不可用 503。响应体不含数据库错误原文或内部主机名。

**过程中修正的两处判定**：

1. 整体状态判据保持「一个都没跑成才算 failed」，不是「有人失败就 failed」。
   单步失败不阻断链路——按后者判，八步里挂一步会整单退额度，而其余几步的模型调用
   已经真实发生。
2. 判定时必须排除析微：它是调用方传进来的、预置为 `done` 的第 0 步，不是这条链路
   跑出来的产出。不排除则 `every(!== "done")` 恒为 false，`run.status` 永远不可能是
   `failed`，**release 那条路原本就不可达**。该缺陷是补「全失败该 release」的测试时
   暴露出来的。

**记账失败不倒灌运行状态**：commit/release 自身出错只记日志，不把已经跑完的运行报成失败。

## 6ter. 额度路径的线上验证 — 未做，且本会话无法做

发布 `34004106660` 已上线。线上**已验**：租户上下文是活的（拿不存在的 runId 查，
返回 404「未找到该增长工作流任务。」；若租户解析失败会是 401，所以 404 证明解析成功
并走到了归属校验）；五页冒烟正常，产品资料库与 Agent 中心主内容完整（构建配置有改动，
这一项必须确认）。

**未验**：额度预留那条路。顺序上卡死——预留发生在创建运行之前，预留失败则返回
403/503、链路不启动、零成本；预留成功即意味着链路已经跑起来。**没有办法只验预留
不启动链路。**

而跑一次的代价是猎影那步要调真实买家数据源（ImportYeti / OutScraper）加八次模型调用。
铭哥的处置：**外部数据源账户不归他负责，无法进行，跳过。**

因此以下两件事同为未验证状态，需要有该账户的人来做：

1. 额度接入在生产上是否放行（若接错，症状是增长运行直接启动不了）
2. 八 Agent 全链在生产上是否真的跑得通（`bf3c80cc` 之后从未真实跑过）

**验证方式**：在产品资料库上传一份资料，解析完成后点「启动增长工作流」，
观察是否出现 403/503 额度文案；若正常启动，看八个 Agent 是否依次出结果。

## 7. 记录在案的既有问题（未处理）

1. **`POST /api/v1/desktop-leads/sync` 接受请求体里的任意 `canonicalTenantId` 与
   `webTenantId`**，任一登录用户可触发跨库同步。`vite.config.ts` 注释已承认此类洞
   （"Same class of hole, worse blast radius"）并已加登录门槛缓解。与 §5.2 是同一类问题。
2. **`Agents.tsx:87` 的按活动 N+1**：20 个活动 = 20 次 `/reviews` 请求，实测合计 20.3s。
3. **创建增长运行没有服务端幂等**：前端传了 `Idempotency-Key` 头，`handleRunCreate`
   不读它。网络超时导致的重试会创建第二个 run 并扣第二次额度。额度侧的 operationKey
   按 runId 生成，同一 run 内重复调用是幂等的，跨重试则不是。
4. **工作区 22 个未跟踪的 macOS 重复文件**（形如 `X.test 2.ts`）导致本机 `npm run typecheck`
   报错。`tsconfig.app.json` 的 `exclude: ["**/*.test.ts"]` 不匹配带空格的变体。
   跟踪源文件干净。未删除（批量删除需确认）。

## 8. 下一步入口（灰度测试语境）

当前阶段是**正式测试 / 灰度测试**，不是演示准备。判据相应变成「真实链路跑不跑得通、
异常边界在哪」，而不是「界面好不好看」。据此排序：

1. **给执笔/守衡/拾节/复盘 接 `agent_runs` 写入 —— 阻塞项。**
   这四个的运行目前完全不落痕迹，灰度期读不出任何结论。集中在一处，不改业务逻辑，
   无外部副作用。
2. **跑通一次真实的八 Agent 全链 —— 阻塞项，但缺外部数据源账户**（见 §6ter）。
   在此之前，「全链跑得通」只有单元测试的证据，没有生产证据。
3. `lijianpeng@szyqai.com` 邮箱认证失败未修。执笔/守衡/拾节 这条链路目前只有
   `2973896519@qq.com` 一个入口在进料——**灰度期单入口等于单点**。
4. 灰度切分方式建议按**时间窗全量**而不是按流量比例：低谷时段先全量跑一段验稳定性，
   再切高峰时段全量摸异常边界。按流量抽样看不出边界在哪。
