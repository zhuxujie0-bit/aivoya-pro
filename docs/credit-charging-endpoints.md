# Credit 扣费接口清单（供本地客户端接入）

> 整理时间：2026-09-23。来源是代码本身，不是设计文档——每一条都标了出处文件与行号，能自己核。
> 口径：只列**真正扣减 credit** 的接口。读余额的、充值的单列在最后。

## 先读这三条，不然会接错

### 1. 额度不足的状态码，两套后端不一样

| 后端 | 额度不足时 | 错误体 |
|---|---|---|
| **web 运行时**（`/api/v1/leads/*`、`/api/v1/search-jobs`、`/api/v1/conversations/*/reply`、`/api/v1/digital-humans/train`） | **402** | `{ ok: false, error: { code: "credit_exhausted" \| "QUOTA_EXCEEDED", message: "额度不足，请购买额度或升级套餐" } }` |
| **canonical API**（`/api/v1/products/*`、`/api/v1/content/*`、`/api/v1/content-assets/*`、`/api/v1/agent-runs/*`） | **409** | `{ code: "QUOTA_EXCEEDED" }` |

客户端两个都要处理。只判 402 会漏掉产品解析和内容生成；只判 409 会漏掉客户搜索和触达。
出处：`apps/web/src/server/search-leads/routes.ts:349`、`apps/api/src/products/products.errors.ts:20`、
`apps/api/src/content-generation/content-generation.errors.ts:31`。

### 2. 扣费是 reserve → commit/release 三段式，不是一次性扣

`apps/web/src/server/quota-gate.ts`：

- 动作执行**前** `reserve`（预留），成功后 `commit`（落成已用），失败 `release`（退回）。
- 先扣**当月套餐桶**（`periodKey = 'YYYY-MM'`），不足再扣**不过期的加购钱包桶**（`periodKey = 'wallet'`）。
- 所以「点了按钮但业务失败」不会扣钱。客户端不需要自己做补偿。

### 3. 有两种情况**不会扣费**，别把它当成扣费成功

`quota-gate.ts:96-103, 143-149` 明确 fail-open：

- 服务端没配 `CANONICAL_DATABASE_URL` → 全部放行，一分不扣（开发环境常见）；
- 租户**根本没有这个额度桶**（没开通对应套餐项）→ 放行，不拦截。

**只有「桶存在且已用尽」才拦。** 所以本地联调时看到「调用成功但余额没变」，先确认是不是这两种情况，不要当成 bug 查。
另外 tenantId/actorId 不是合法 UUID 时也直接放行（dev 占位符 `"default"` 会命中这条）。

---

## 一、客户搜索与线索（web 运行时，额度不足回 **402**）

| # | 端点 | 方法 | 额度键 | 每次扣 | 出处 |
|---|---|---|---|---|---|
| 1 | `/api/v1/search-jobs` | POST | `lead.search` | 1 | `search-leads/routes.ts:346` |
| 2 | `/api/v1/leads/{id}/verify` | POST | `lead.verify` | 1 | `routes.ts:1414`（经 `verifyLeadsThreeLevel`） |
| 3 | `/api/v1/leads/batch-verify` | POST | `lead.verify` | **N＝leads 数量** | `routes.ts:1414` |
| 4 | `/api/v1/leads/{id}/contacts/refresh` | POST | `lead.enrich` | 1 | `routes.ts:1176` |
| 5 | `/api/v1/leads/{id}/buyer-report` | **POST**（GET 不扣） | `lead.verify` ×2 + `phase0.test.jobs` ×1 | 见下 | `routes.ts:1071,1094` + `lead-buyer-report.ts:187` |

**第 3 条要特别注意**：`batch-verify` 是**按条数一次性预留 N 个**额度，不是一条条扣。
传 50 个 lead 就一次性要 50 个额度，不够就整批 402、一个都不验。客户端在发起前最好先看余额。

**第 5 条 buyer-report 的扣费条件最绕，单独说清楚**（`lead-buyer-report.ts:23-49`）：

- **GET = 纯读缓存，一分不扣**（第 28 行直接返回 cached）。客户端展示已有报告一律用 GET。
- **POST 才可能扣费**，但有三道短路，命中任意一道都不扣：
  1. 同一 lead 已有 in-flight 请求 → 复用那次结果（第 33 行）；
  2. 请求体带 `onlyIfMissing: true` 且已有报告 → 直接返回（第 34 行）；
  3. 已有报告且 `status === 'ready'`、未过期、且**没带** `refresh: true` → 直接返回（第 34 行）。
- 真正重新生成时是**复合扣费**，一次最多三笔、分属两个键：
  `lead.verify` ×1（公司）+ `lead.verify` ×1（组织）+ `phase0.test.jobs` ×1（LLM 分析）。
  后两步是 `.catch(() => null)` 容错的，失败不阻断流程，但**前面已扣掉的不会退**。

所以客户端的「刷新报告」按钮＝`POST { refresh: true }`，这是唯一会稳定扣费的调用方式；
「打开报告」应该用 GET，别用 POST，否则报告过期时会静默触发一次三笔扣费。

---

## 二、触达发送（web 运行时，额度不足回 **402**）

| # | 端点 | 方法 | 额度键 | 每次扣 | 出处 |
|---|---|---|---|---|---|
| 6 | `/api/v1/conversations/{id}/reply` | POST | `lead.outreach` | **每封实际发出的邮件 1** | `email-api.ts:995` |
| 7 | `/api/v1/campaigns/{id}/send-now` | POST | `lead.outreach` | 每封 1 | 同上（共用 `executeSend`） |
| 8 | `/api/v1/campaigns/reviews/{id}/approve` | POST | `lead.outreach` | 每封 1 | 同上（审批后入队发送） |

计费点在 `executeUnpacedSend`（`email-api.ts:908`），注释写得很清楚：
**在调用发送通道前一刻 reserve，发送成功 commit，失败 release**。
三个端点最终都汇到它：reply 走 `EmailConversationTransport`（`email-api.ts:273`），
send-now 与 approve 走 `sendCampaignEmail`（`vite.config.ts:396,433`）→ `dispatchCampaignQueueItem`。

以下情况**不扣费**（重要，别在客户端重复计数）：
- 命中抑制名单（退订/硬退信）的收件人；
- 幂等重放（`Idempotency-Key` 命中已有记录）；
- LinkedIn 渠道的回复（走 `options.linkedinReply` 分支，不经过这条邮件链路）；
- approve 返回 `{ ok: true, sent: false, reason: ... }` 的三种情况——发送通道未启用、
  解析不出收件人、线索没有可发送邮箱（`campaign-api.ts:642-654`）。
  **注意这几种响应是 `ok: true`**，客户端不能只看 ok 就当成「已发送并已扣费」，要看 `sent`。

批量发送时一旦某封 402，会 `break` 中断后续发送（`email-api.ts` 的 `quotaBlocked`），
已发出的不回滚。客户端要能展示「发了 X 封、因额度不足中断」这种部分成功。

---

## 三、产品与内容生成（canonical API，额度不足回 **409**）

| # | 端点 | 方法 | 额度键 | 每次扣 | 出处 |
|---|---|---|---|---|---|
| 9 | `/api/v1/products/{id}/files/{fileId}/parse` | POST | `product.parse`，回退 `phase0.test.jobs` | 1 | `products.service.ts:253` |
| 10 | `/api/v1/content/generate-text` | POST | `content.generate-text` | 1 | `content-generation.service.ts:110` |
| 11 | `/api/v1/content-assets/generations` | POST | `phase0.test.jobs` | 1 | `production-content-asset-workflow.ts:590` |
| 12 | `/api/v1/agent-runs/find-customers` | POST | `phase0.test.jobs`（periodKey `development`） | 1 | `production-find-customers-workflow.ts:98` |

第 9 和第 11 用的是 `reserveFromCandidates`：**按候选顺序找第一个有余额的桶**。
产品解析先试 `product.parse` 当月桶，没有再试 `phase0.test.jobs`。所以同一个动作可能扣在不同的键上，
客户端不要硬编码「解析一定扣 product.parse」。

第 12 的 `find-customers` 目前额度键是 `phase0.test.jobs`、periodKey 写死 `development`
（`production-find-customers-workflow.ts:24-25`）——**这看起来是阶段零留下的占位，不是最终计费口径**，
接入前建议找 Winston 或坚鹏确认它是否要换成独立的 `buyer.discovery.runs`。
注意 `buyer.discovery.runs` / `buyer.discovery.provider_requests` 两个键**已在
`packages/database/src/jobs/job-quota.ts:8-9` 定义但当前没有任何调用点在用**。

---

## 四、数字人（web 运行时，额度不足回 **402**）

| # | 端点 | 方法 | 额度键 | 每次扣 | 出处 |
|---|---|---|---|---|---|
| 13 | `/api/v1/digital-humans/train` | POST | `digital_human.avatars` | 1 | `digital-human-runtime.ts:52` |

`digital-human-runtime.ts:9-12` 的注释说明：目前**没有真实的 HeyGen 训练流水线**，
扣费后只写服务端日志就 commit。也就是说这条接口现在会真实扣额度，但不产生真实训练。
接入前需要确认这是不是预期行为。

---

## 五、额度键全集（13 个接口共用 8 个键）

| 额度键 | 含义 | 被哪些接口扣 |
|---|---|---|
| `lead.search` | 客户搜索 | 1 |
| `lead.verify` | 线索验证 | 2、3、5 |
| `lead.enrich` | 联系人补全 | 4 |
| `lead.outreach` | 触达发送 | 6、7、8 |
| `product.parse` | 产品资料解析 | 9 |
| `content.generate-text` | 文案生成 | 10 |
| `digital_human.avatars` | 数字人形象 | 13 |
| `phase0.test.jobs` | 阶段零通用桶 | 5、9（回退）、11、12 |

`phase0.test.jobs` 被四处复用，是个**共享桶**：内容资产生成、找客户、买家报告分析、
产品解析回退全都扣它。任何一个跑多了都会影响其他三个。这一点在做余额预警时要考虑进去。

---

## 六、只读：查余额（不扣费）

| 端点 | 方法 | 说明 |
|---|---|---|
| `/api/v1/me` | GET | **推荐用这个**。返回 `entitlements: [{ key, kind: 'QUOTA'\|'FEATURE', enabled, limit, used, reserved }]`，limit/used/reserved 是**字符串**（BigInt 序列化）。出处 `apps/api/src/auth/me.service.ts:80-95` |
| `/api/v1/provider-credits` | GET | 供应商侧用量台账，**不是租户额度**。代码注释明确写了「Provider-side balances are account-scoped and cannot be truthfully displayed as a tenant quota」，别拿它当余额显示 |
| `/api/v1/provider-usage` | GET | 同上，原始用量流水 |

`/me` 的 `entitlements` 只包含**当前套餐里声明过的**条目；wallet 加购桶的量会被合并进
对应 key 的 `limit/used` 总计（`me.service.ts:56-72` 按 key 汇总所有 period）。

---

## 七、充值入口（增加额度，不在本次接入范围但列出来对照）

- 用户侧支付完成 → `apps/api/src/billing/fulfillment.ts:24-32`，往 `periodKey: 'wallet'` 桶加 `pack.quantity × quantity`
- 运营后台审批 → `apps/api/src/admin/billing-admin.service.ts:187`，同一套映射
- 套餐变更 → `assignPlanToTenant`，**重建当月配额桶**

---

## 接入建议（给坚鹏）

1. **先做 402 和 409 的统一映射**，两个都要，映射到同一个「额度不足」提示。
2. **按钮点击前先读 `/me` 的 entitlements 做预判**，但不要依赖它做最终拦截——
   真正的裁决在服务端，且 fail-open 规则会让预判和实际不一致。
3. **`batch-verify` 要单独处理**：它按条数一次性预留，部分成功语义和其他接口不同。
4. **触达类接口要支持部分成功**：额度中断时已发的不回滚；且 `ok: true` 不等于扣了费，要看 `sent`。
5. **buyer-report 的读写要分开**：展示用 GET（不扣），刷新用 `POST { refresh: true }`（扣三笔）。
   这是全清单里最容易误接成「每次打开都扣费」的一条。
6. **第 12、13 两条接入前先和 Winston 确认口径**（find-customers 的 `development` periodKey、
   数字人扣费但无真实训练）——这两条看起来是未完成状态，不像最终计费设计。

## 我没有验证到的部分（如实说明）

- 全部结论来自**读代码**，没有用真实账号跑通任何一条扣费链路做端到端验证。
- 生产库我没有访问权限，`/me` 返回的 entitlements 实际长什么样、哪些 key 真的有桶，没实测过。
- 第 7、8 条（send-now / approve）的扣费是顺着 `sendCampaignEmail → executeSend` 的调用链推出来的，
  代码路径清楚，但没有实际发信验证。
