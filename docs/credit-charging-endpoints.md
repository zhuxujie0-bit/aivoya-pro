# Credit 扣费接口清单（供本地客户端接入）

> 整理时间：2026-09-23。来源是代码本身，不是设计文档——每一条都标了出处文件与行号，能自己核。
> 口径：只列**真正扣减 credit** 的接口。读余额的、充值的单列在最后。
>
> **2026-09-23 08:00 状态**：下表全部端点均已对生产实测可达。桌面端专用扣费端点
> `POST /api/v1/credits/spend` 已上线，契约见第九节。

## 实测结果（2026-09-23 08:00 生产，未认证请求）

判据：**401 且带 `x-request-id` = 端点存在并已到达应用**（在认证层被拒）。

| 端点 | 实测 |
|---|---|
| `POST /api/v1/search-jobs` | 401 ✅ |
| `POST /api/v1/leads/{id}/verify` | 401 ✅ |
| `POST /api/v1/leads/batch-verify` | 401 ✅ |
| `POST /api/v1/leads/{id}/contacts/refresh` | 401 ✅ |
| `POST /api/v1/leads/{id}/buyer-report` | 401 ✅ |
| `POST /api/v1/products/{id}/files/{fid}/parse` | 401 ✅ |
| `GET /api/v1/assets/{id}/download` | 401 ✅ |
| `POST /api/v1/content-assets/generations` | 401 ✅ |
| `POST /api/v1/content/generate-text` | 401 ✅ |
| `POST /api/v1/agent-runs/find-customers` | 401 ✅ |
| `POST /api/v1/digital-humans/train` | 401 ✅ |
| `GET/POST /api/v1/composer-assets` | 401 ✅ |
| **`POST /api/v1/credits/spend`**（桌面端专用，见第九节） | 401 ✅ |

### 两类扣费入口

- **业务端点（上表前 12 条）**：扣费**内嵌在业务动作里**——搜一次客户扣一次搜索额度，
  扣费与业务成败绑定，业务失败自动退回（见第七节）。web 端的新功能都应走这种方式。
- **`/credits/spend`（第 13 条，见第九节）**：只给桌面端用。桌面端的解锁动作发生在服务端之外、
  线索也还没有 web lead id，没法把扣费嵌进业务，所以单独提供一个直接扣费的入口。

`/api/v1/quota/spend`、`/credits/charge`、`/entitlements/spend` 这些路径不存在。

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
| | ↑ **必须带 `{"force": true}` 才会扣**，否则 7 天内命中新鲜期直接 200 返回、不扣费 | | | | `routes.ts:1121,1161` |
| 5 | `/api/v1/leads/{id}/buyer-report` | **POST**（GET 不扣） | `lead.verify` ×2 + `phase0.test.jobs` ×1 | 见下 | `routes.ts:1071,1094` + `lead-buyer-report.ts:187` |

**第 4 条 `contacts/refresh` 有一个 7 天新鲜期短路，不带 `force` 会静默不扣费**
（`routes.ts:1161`）：

```ts
if (!force && (isFreshTimestamp(latestContactEnrichment, now, 7天) || recentRefresh)) {
  return jsonResponse({ ok: true, ... })   // 200，但一分没扣
}
```

`force` 取自请求体：`readJsonBody(request).force === true`（`routes.ts:1121`）。
**实测现象就是「调用返回 200、`used` 纹丝不动」**——这不是扣费坏了，是命中了缓存。
客户端要真实扣费必须发 `POST {"force": true}`。

另外同一进程内有一把并发锁（`routes.ts:1127-1135`）：两个请求同时到达时，后到的那个会被
强制置 `forceThisAttempt = false`，注释写明「两次同时的显式刷新在现实里是一个用户动作，
不要买两次」。所以**并发重试也不会重复扣**。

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

| 额度键 | 含义 | 被哪些接口扣 | 有月度桶？ | 能加购？ |
|---|---|---|---|---|
| `lead.search` | 客户搜索 | 1 | ✅ | ✅ 搜索包 100/¥149 |
| `lead.verify` | 线索验证 | 2、3、5 | ✅ | ✅ 验证包 1000/¥99 |
| `lead.enrich` | 联系人补全 | 4 | ✅ | ✅ 联系人挖掘包 100/¥199 |
| `lead.outreach` | 触达发送 | 6、7、8 | ✅ | ✅ 触达包 100/¥99 |
| `phase0.test.jobs` | AI 任务通用桶 | 5、9（回退）、11、12 | ✅ | ✅ AI 任务包 5000/¥149 |
| `digital_human.avatars` | 数字人形象 | 13 | ✅ | ✅ 数字人形象 1/¥99 |
| `product.parse` | 产品资料解析 | 9 | ❌ | ❌ |
| `content.generate-text` | 文案生成 | 10 | ❌ | ❌ |

### 两个关键结论

**一、`phase0.test.jobs` 是个被四处复用的共享桶**：内容资产生成、找客户、买家报告分析、
产品解析回退全都扣它。任何一个跑多了都会影响其他三个。做余额预警时要考虑进去。

**二、最后两个键既没有月度桶、也没有加购包。**
`monthly-quota-reset.ts:128` 的注释写死了：*"Only the six customer-facing credit meters get a
monthly plan bucket"*，而 `packages/contracts/src/pricing/catalog.ts:13-20` 的 `CREDIT_KEYS`
正是上表前六个。套餐定义（`catalog.ts` 的 PLANS）里也搜不到这两个键。

后果分两种，**不一样**：

- **`product.parse`（接口 9）没事**：它用的是候选列表 `[product.parse, phase0.test.jobs]`，
  桶不存在会自动落到下一个候选，**实际扣的是 `phase0.test.jobs`**。
  所以产品解析消耗的是「AI 任务包」，不要在界面上写「产品解析额度」。

- **`content.generate-text`（接口 10）有风险**：它用的是单桶 `reserve`，
  桶不存在会抛 `QUOTA_BUCKET_NOT_FOUND`，而 `content-generation.errors.ts:31` **只映射了
  `QUOTA_EXCEEDED`**，没有处理 `QUOTA_BUCKET_NOT_FOUND`——异常会落到末尾的 `throw error`，
  很可能变成 **500** 而不是友好的 409。
  对照组：`products.errors.ts:23` 明确把它转成了 `PRODUCT_PARSE_NOT_ENTITLED`（409）。

  **这一条我只做了代码推断，没有实测。** 接入 `/api/v1/content/generate-text` 之前建议先拿测试
  租户打一发看真实状态码；如果确实是 500，这是服务端要补的一个映射，不该由客户端兜。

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

## 七、扣费机制详解（实现在 `packages/database/src/quota/quota.service.ts`）

这一节是给要写重试、要做余额展示、要排查「为什么扣了/没扣」的人看的。

### 7.1 数据模型：两张表

**`quota_buckets`（额度桶）** —— 唯一键 `(tenant_id, entitlement_key, period_key)`

| 字段 | 含义 |
|---|---|
| `limit_value` | 总额度 |
| `used_value` | 已确认消耗 |
| `reserved_value` | 已预留、尚未结算 |

**可用余额 ＝ `limit − used − reserved`**。这三个值都在 `/me` 的 entitlements 里返回
（字符串形式，因为是 BigInt）。客户端算余额必须**同时减掉 reserved**，
只看 `limit − used` 会把正在处理中的任务算成可用额度，导致按钮该禁用时没禁用。

**`usage_ledger`（不可变台账）** —— 唯一键 `(tenant_id, operation_key)`

每笔操作写一行，`action` ∈ `RESERVE` / `COMMIT` / `RELEASE` / `ADJUST`，
记录 `amount`、`balance_after_used`、`balance_after_reserved`、`actor_id`、`request_id`。
**只追加，不更新不删除**——这是整套幂等与对账的基础。

### 7.2 生命周期：reserve → commit / release

```
用户点按钮
   │
   ├─ reserve(amount)        写 RESERVE 台账；reserved += amount
   │     └─ 余额判据: used + reserved + amount > limit  →  QUOTA_EXCEEDED（拒绝，不写台账）
   │
   ├─ 执行真实业务（调供应商 / 发邮件 / 跑 LLM）
   │
   ├─ 成功 → commit()        写 COMMIT 台账；used += amount, reserved -= amount
   └─ 失败 → release()       写 RELEASE 台账；reserved -= amount（used 不变）
```

**业务失败不扣钱**，这是设计保证，客户端不需要自己做补偿冲正。

对**同步接口**（客户搜索、验证、触达发送），reserve 和 commit 在同一次 HTTP 请求内完成，
拿到 2xx 就意味着已经 commit。

对**异步任务**（产品解析、内容生成、内容资产、找客户），HTTP 请求只做 reserve 就返回 202，
真正的 commit/release 由 worker 在任务结束时执行（`apps/worker/src/processors/job-runner.ts:378,859,894,951`）。
**所以 202 之后余额里 `reserved` 会先涨，任务成功才转成 `used`。** 客户端轮询任务状态期间，
这笔额度已经被占住、不能再用于别的动作。

### 7.3 幂等：同一个 operationKey 永远只生效一次

`operation_key` 上有唯一索引，重复调用直接返回上一次的结果，不会二次扣减。各处的 key 构造：

| 场景 | operationKey 构造 | 出处 |
|---|---|---|
| web 运行时 | `{entitlementKey}:{randomUUID}:{periodKey}:reserve` | `quota-gate.ts:108,122` |
| 后台任务 | `job:{jobId}:g{generation}:reserve` / `:commit` / `:release` | `job-quota.ts:33-40` |

**后台任务这个构造很关键**：key 里带 `jobId` 和 `generation`，所以**同一 generation 的重试
复用同一个 key，不会重复扣费**。worker 重试多少次都只扣一次。

但 web 运行时的 key 里是 `randomUUID()`，**每次 HTTP 调用都是新 key**。
也就是说：**客户端重试一次同步接口＝真的再扣一次**。想要安全重试，
必须依赖各接口自己的 `Idempotency-Key` 头（触达类接口支持），而不是指望额度层去重。

### 7.4 并发控制：两层锁 + 双重检查

`quota.service.ts:99-122` 的顺序是：

1. `pg_advisory_xact_lock(hash(tenantId:operationKey))` —— 操作级咨询锁，同一 operationKey 串行化；
2. 查一次台账，命中就走重放；
3. `SELECT ... FOR UPDATE` 锁住桶行；
4. **再查一次台账**（`raced`），防止在拿桶锁期间别的事务刚写入；
5. 判余额、更新桶、写台账。

结算侧额外有一道 `QUOTA_RESERVATION_SETTLED`：同一个 `reserveOperationKey` 只能被结算一次，
重复 commit 或「先 commit 再 release」都会被拒（`quota.service.ts:275-279`）。

### 7.5 双桶路由：**两套后端语义不一样，这是最容易踩的一个坑**

| | web 运行时（`quota-gate.ts:135-150`） | canonical API（`reserveFromCandidates`） |
|---|---|---|
| 实现 | 两次**独立** reserve 调用 | 一次调用、一个 operationKey |
| 顺序 | 当月套餐桶 → `wallet` 加购桶 | 调用方给的候选数组顺序 |
| 月桶**用尽**时 | **继续尝试 wallet 桶** | **直接失败，不再看后面的候选** |
| 月桶**不存在**时 | 尝试 wallet 桶 | 找下一个候选 |

`reserveFromCandidates` 的注释写得很明确：
> Once a bucket is found, quota exhaustion is terminal and never falls through to a later candidate.

它只在 `QUOTA_BUCKET_NOT_FOUND` 时继续找下一个候选；**一旦找到桶，用尽就是终局**。

实际后果：产品解析（候选 `product.parse` → `phase0.test.jobs`）在 `product.parse` 桶**用尽**时
**不会**自动回退去扣 `phase0.test.jobs`，直接 409。而客户搜索在当月桶用尽时**会**自动去扣 wallet 加购额度。
给用户提示「购买额度包即可继续」时，这个差别决定了提示是否成立。

### 7.6 三种「不扣费」的放行（fail-open）

`quota-gate.ts` 只在**桶存在且已用尽**时拦截。以下一律放行、不扣：

1. 服务端没配 `CANONICAL_DATABASE_URL`（第 55-61 行，只告警一次）；
2. `tenantId` 或 `actorId` 不是合法 UUID（第 103 行，dev 占位符 `"default"` 会命中）；
3. 该租户**两个桶都不存在**（第 143-145 行，未开通该额度项的租户不拦）。

这是有意的设计：宁可漏扣，不能因为计费层把产品搞挂。
**但也意味着本地联调时「调用成功、余额不变」大概率是正常的，不是 bug。**

### 7.7 额度何时归零：月度重置

`packages/database/src/admin/monthly-quota-reset.ts`：

- 对每个 ACTIVE 订阅，按套餐的 `PlanEntitlement` 限额**重建当月桶**，`used`/`reserved` 归零；
- **`period_key = 'wallet'` 的加购桶永不重置**，不过期；
- 需要 BYPASSRLS 的特权连接（跨租户读），生产上是专用的 `aivoya_admin` 角色。

所以给用户解释额度时：套餐额度按月清零，加购的额度包不过期。

### 7.8 调额度（运营/充值）：`adjust`

`quota.service.ts:172-216`，正 delta 是充值、负 delta 是扣减：

- **只改 `limit_value`，绝不碰 `used`/`reserved`**，所以不会把进行中的预留搞坏；
- 想把 limit 降到低于 `used + reserved` 会被拒：`QUOTA_ADJUST_BELOW_USAGE`；
- 同样按 `operationKey` 幂等，写 `ADJUST` 台账并记 `reason`。

### 7.9 错误码全集（额度层抛出，供客户端映射）

| 错误码 | 含义 | 客户端该怎么办 |
|---|---|---|
| `QUOTA_EXCEEDED` | 桶存在但余额不足 | 提示额度不足、引导购买（web 侧 402 / API 侧 409） |
| `QUOTA_BUCKET_NOT_FOUND` | 租户没有这个额度桶 | web 侧放行不报错；API 侧产品解析会转成 `PRODUCT_PARSE_NOT_ENTITLED`（409），提示「未开通该功能」 |
| `QUOTA_INVALID_AMOUNT` | amount ≤ 0 或 delta = 0 | 参数 bug，不该出现在正常调用里 |
| `QUOTA_ROUTING_INVALID` | 候选为空/有空字符串/有重复 | 同上 |
| `QUOTA_OPERATION_CONFLICT` | 同一 operationKey 被用于不同的操作 | 说明 key 复用错了，不要自动重试 |
| `QUOTA_RESERVATION_NOT_FOUND` | commit/release 找不到对应的 RESERVE | 不要自动重试 |
| `QUOTA_RESERVATION_SETTLED` | 该预留已结算过 | 幂等保护，视为已完成 |
| `QUOTA_ADJUST_BELOW_USAGE` | 调额度会低于已用量 | 运营侧提示 |

### 7.10 给客户端的重试守则（从上面几条直接推出来）

- **同步扣费接口不要盲目重试**：web 侧 operationKey 每次都是新 UUID，重试＝再扣一次。
  要重试就带 `Idempotency-Key`（触达类支持）。
- **异步任务可以安全轮询**：worker 的 key 带 `jobId:generation`，重试不重复扣。
- **网络超时时不要假设没扣**：请求可能已经在服务端完成 reserve+commit。
  正确做法是重新拉 `/me` 看余额，而不是直接重发。
- **`QUOTA_OPERATION_CONFLICT` / `QUOTA_RESERVATION_*` 一律不重试**，这些是逻辑错误不是瞬时故障。

---

## 八、充值入口（增加额度，不在本次接入范围但列出来对照）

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
6. **余额要用 `limit − used − reserved`**，不能只减 used。异步任务在 202 之后会先占住 reserved，
   漏减会让按钮在没额度时仍然可点。
7. **同步接口不要盲目重试**——web 侧 operationKey 每次都是新 UUID，重试就是再扣一次。
   触达类接口带 `Idempotency-Key` 才是安全的重试方式。
8. **超时不要当成没扣**：请求可能已在服务端 reserve+commit 完成。重新拉 `/me` 对余额，别直接重发。
9. **第 12、13 两条接入前先和 Winston 确认口径**（find-customers 的 `development` periodKey、
   数字人扣费但无真实训练）——这两条看起来是未完成状态，不像最终计费设计。

## 九、桌面端专用扣费：`POST /api/v1/credits/spend`（已上线）

其余扣费端点都绑 web 侧的 lead id，而桌面端解锁的是还没导入 web 的 MCP 线索，
所以单独提供这个不绑业务实体的入口。内部走的是同一套额度机制（第七节）。

### 契约

```
POST /api/v1/credits/spend
Headers: Idempotency-Key: <动作>:<域名或公司名>      必填
         Cookie: 会话（与其余接口相同）
Body:    { "key": "lead.enrich" | "lead.verify" | …, "amount": 1, "reason": "desktop:unlock-email" }
         amount 可省略，默认 1；reason 可省略，写入台账备注
```

| 结果 | 状态码 | 响应体 |
|---|---|---|
| 扣费成功 | 200 | `{ "ok": true, "remaining": 79, "replayed": false }` |
| 同一幂等键本月已扣过 | 200 | `{ "ok": true, "remaining": 79, "replayed": true }`（不再扣） |
| 额度不足 | **409** | `{ "code": "QUOTA_EXCEEDED" }` |
| 缺 `Idempotency-Key` | 400 | `{ "code": "IDEMPOTENCY_KEY_REQUIRED" }` |
| `key` 不在可购买清单 / `amount` 非 1–100 的整数 | 400 | `{ "code": "VALIDATION_FAILED" }` |
| 未登录 | 401 | `{ "code": "AUTH_REQUIRED" }` |

`key` 限定在六个可购买计量器内：`lead.search` / `lead.enrich` / `lead.outreach` /
`lead.verify` / `phase0.test.jobs` / `digital_human.avatars`。

### 语义（调用方需要知道的）

1. **幂等按自然月分片。** 服务端把幂等键落成 `desktop:<键>:<YYYY-MM>`：
   同月内重试、双击、断网重发都只扣一次；**下个月再解锁同一个域名会重新计费**。
   这与额度按月重置一致。调用方不需要自己在键里加时间。
2. **幂等键可以带空格和中文。** 公司名这类键（`unlock-customs:Hayes Pest Control`）
   会被服务端取哈希后使用，不会被拒；同一输入永远对应同一笔扣费。
3. **扣费即确认，不可撤回。** 这个端点在一次请求内完成预留与确认，没有「业务失败自动退回」——
   因为解锁动作发生在服务端之外，服务端等不到成败信号。建议调用方**扣费成功后再执行解锁**；
   万一解锁失败，这 1 个额度需要运营侧手动调回。
4. **`remaining` = 本计量器当前可用量**（limit − used − reserved，已含当月套餐与加购包）。
   先扣当月套餐桶，不足再扣加购包，与 web 侧同一口径。
5. **租户没有开通该计量器时放行、不扣费**，返回 `{ ok: true, remaining: 0, replayed: false }`。
   此时 `remaining: 0` 不代表余额用尽——只有 409 才表示额度不足，请以状态码为准。
6. **额度不足回 409，不是 402**。与 canonical API 其余接口一致；
   web 运行时的业务端点回 402，所以客户端两个都要处理（见文首第 1 条）。

### 实现位置

- `apps/api/src/credits/credits.controller.ts` — 入参校验与错误映射
- `apps/api/src/credits/credit-spend.service.ts` — 一个事务内 reserve + commit，重放先查台账
- `apps/api/src/credits/credit-spend-operation-key.ts` — 月份分片与键归一化
- `packages/contracts/src/billing/credit-spend.ts` — 请求/响应契约

---

## 尚未验证的部分

- 所有端点的**可达性**已对生产实测（见文首表格）；**扣费效果**尚未用真实账号跑通一次
  并观察 `used` 变化——未认证请求都停在 401。首次联调时建议在测试租户上：
  调一次 `/credits/spend` → 读 `/me` 确认 `used` +1 → 同键再调一次确认 `replayed: true` 且 `used` 不变。
- 生产上各租户实际开通了哪些计量器的桶，未核对。
- 第 7、8 条（send-now / approve）的扣费按 `sendCampaignEmail → executeSend` 调用链确认，未实际发信验证。
- 第五节提到的 `content.generate-text`：该键没有月度桶，而 `content-generation.errors.ts`
  只映射了 `QUOTA_EXCEEDED`，桶不存在时的返回码未实测，接入前建议先确认。
