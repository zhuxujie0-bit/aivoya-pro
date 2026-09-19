# Aivoya 线索广场与我的线索设计（2026-09-03）

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已于 2026-09-19 移除，不要按旧 PATH 强制切回24。

> 状态：侦察与设计稿，不含业务代码。代码基线 `be23780c4b5dfb1ae5f618c24e5a1827ce0be76b`。本轮未联网、未连接或写入数据库；“现有 985 条线索”采用铭哥给定的迁移基线，实施前仍须用只读盘点复核。

## 0. 结论先行

1. 当前 `/search` 页面展示为 “AI Lead Discovery / 猎影”，但真实前台链路没有走 canonical `apps/api` 的 Lead API。它调用 `POST /api/v1/search-jobs`，由 `apps/web` 的 Vite 内嵌 `search-leads` runtime 写 `apps/web/prisma` 的 PascalCase `Company` / `Contact` / `Lead` 表。
2. 当前 `/api/v1/leads/page` 同样读取上述 Web legacy 表，不读取 canonical `packages/database` 的 `desktop_leads`。`VITE_API_BASE_URL` 若直指 `apps/api`，该路由反而不存在。
3. canonical `apps/api` 已有 `GET /api/v1/leads`、详情和两阶段导入 API，数据源是 `packages/database` 中 Prisma `Lead` 映射的 `desktop_leads`，但没有“线索广场 / 我的线索 / 认领 / 退回”关系模型。
4. 当前 Web legacy 的 `createdByUserId + ownerMemberId` 是单值归属模型；重复搜索可能覆盖 `createdByUserId`，缓存命中又不会为新搜索者补关系，无法表达最新产品语义。
5. 当前 Leads 一级 Tab 中，“线索池”和“全部客户”在 SQL 中没有不同过滤条件；两者返回同一批 Lead，只是 badge 分别显示 leadCount/companyCount。“待验证 / 高风险”才有额外过滤。
6. 当前 `discovery` 搜索自动写入公司级、无联系人的 Lead，而 `/api/v1/leads/page` 强制联系人邮箱非空，因此存在“搜索页显示已入池，但 Leads 页面看不见”的确定性断链。
7. 目标真源必须选 canonical `desktop_leads`；个人归属改为 `user_lead_relations`，广场可见性与用户关系分离。搜索成功时无须认领：同一事务完成 canonical 去重、`SEARCHED/ACTIVE` 关系 upsert 和 `LISTED` 广场状态。

## 1. 产品语义冻结

### 1.1 两个集合，不是两个 Lead 副本

- **线索广场**：租户内 `squareStatus=LISTED` 的 canonical Lead。它是团队共享浏览面，不是 owner 为空的残余集合。
- **我的线索**：当前用户至少存在一条 `ACTIVE` 的 `SEARCHED | CLAIMED | IMPORTED` 关系的 canonical Lead。
- 同一家公司在同一租户只保留一个 canonical Lead；一个用户可因不同来源拥有多种关系，但 UI 只显示一张卡/一行。
- 认领只新增或恢复认领者自己的 `CLAIMED` 关系，不改变搜索者的 `SEARCHED`、导入者的 `IMPORTED`，也不转移 canonical Lead。
- “移出我的线索 / 退回广场”只把当前用户对该 Lead 的全部 active 关系置为 `RELEASED`；不删除 Lead，不删除证据，不影响其他用户关系，并确保 `squareStatus=LISTED`。

### 1.2 非目标

本设计不包含自动超时回收、领取额度、区域公海、轮循分配、CRM 商机阶段重构、活动受众修复、P-02 CSV 导入接线或 P-09 客户 360 联动修复。后二者只冻结接口衔接位置。

## 2. 当前真实链路侦察

### 2.1 `/search` 前台：真实落点是 Web legacy

当前用户操作链如下：

```text
/search 点击“开始搜索”
  → Search.runTask3RealDataSearch()
  → createSearchLeadJob()
  → POST /api/v1/search-jobs
  → Vite buyerIntelligenceApiPlugin middleware
  → searchLeadsRuntime.handle()
  → handleCreateSearchJob()
  → SearchLeadsRepository.upsertCompany/upsertLead
  → apps/web Prisma："Company" / "Lead"（联系人补全时再写 "Contact"）
```

证据：

- `/search` 调用 `createSearchLeadJob`，并把响应结果中带 `lead` 的行视为已自动保存：`apps/web/src/pages/Search.tsx:147`、`apps/web/src/pages/Search.tsx:160`、`apps/web/src/pages/Search.tsx:162`。
- 前台固定发送 `limit=1000, detailLevel='discovery'`：`apps/web/src/components/pages/search/data.ts:47`、`apps/web/src/components/pages/search/data.ts:50`。
- client 目标是 `/api/v1/search-jobs`，手动入池目标才是 `/api/v1/leads`：`apps/web/src/lib/search-leads/client.ts:72`、`apps/web/src/lib/search-leads/client.ts:96`。
- Vite proxy 明确说明 leads/campaigns 留在 Web embedded server，proxy 列表没有 `/api/v1/leads` 或 `/api/v1/search-jobs`：`apps/web/vite.config.ts:155`、`apps/web/vite.config.ts:162`。
- 中间件将 search-leads 路径选到 `searchLeadsRuntime`：`apps/web/vite.config.ts:400`、`apps/web/vite.config.ts:432`。
- runtime 按请求 actor 的 `tenantId` 取 repository：`apps/web/src/server/search-leads-runtime.ts:39`、`apps/web/src/server/search-leads-runtime.ts:53`。
- repository factory 使用 Web `@prisma/client` 和 `DATABASE_URL`：`apps/web/src/server/search-leads-prisma-repository.ts:1`、`apps/web/src/server/search-leads-prisma-repository.ts:39`、`apps/web/src/server/db.ts:19`。
- `discovery` 分支先 upsert Company，再自动 upsert Lead，写 `createdByUserId=context.actor.userId`，不创建 Contact：`apps/web/src/server/search-leads-api.ts:1074`、`apps/web/src/server/search-leads-api.ts:1082`、`apps/web/src/server/search-leads-api.ts:1095`。
- Web schema 的真实字段是 `Company.tenantId/dedupKey`、`Contact.tenantId/dedupKey/companyId`、`Lead.tenantId/createdByUserId/ownerMemberId`：`apps/web/prisma/schema.prisma:145`、`apps/web/prisma/schema.prisma:177`、`apps/web/prisma/schema.prisma:200`。

特别说明：项目说明仍把 `apps/web/prisma` 描述为 legacy SQLite，但当前 checkout 的 schema datasource 已是 `postgresql`，Web DB helper 也明确拒绝非 PostgreSQL URL：`apps/web/prisma/schema.prisma:5`、`apps/web/src/server/db.ts:12`。所以“legacy”表示架构职责与表结构，不表示当前存储引擎仍是 SQLite；实施必须以此代码事实为准。

#### 新语义下必须修复的搜索边界

- **缓存命中也必须建关系。** 客户端幂等键只含 query/location/limit，服务端缓存也按租户共享；命中分支直接返回旧 results，不执行 upsert。第二个用户搜到同一批结果时，必须仍逐条 upsert 自己的 `SEARCHED` 关系，否则“自己搜到自动进我的线索”不成立。现状见 `apps/web/src/lib/search-leads/client.ts:76`、`apps/web/src/server/search-leads-api.ts:1031`、`apps/web/src/server/search-leads-api.ts:1041`。
- **重复发现不得改写发现者。** legacy `upsertLead` 更新分支展开 `leadData(input)`，其中包含 `createdByUserId`；只有 owner 有“NULL 才回填”的保护。因此非缓存的第二次命中可能把首位发现者覆盖成后来的用户。现状见 `apps/web/src/server/search-leads-prisma-repository.ts:152`、`apps/web/src/server/search-leads-prisma-repository.ts:156`、`apps/web/src/server/search-leads-prisma-repository.ts:912`。
- **搜索成功与 canonical 关系写入必须同成败。** 临时跨服务桥接期间，前台不能在 legacy provider 搜索成功、canonical materialization 失败时仍显示“已进入我的线索”；应返回 `SEARCH_MATERIALIZATION_FAILED`，允许按同一 searchExecutionId 重试而不重复 Lead 或关系。

### 2.2 “猎影”还有一条 Agent/worker 链，但它也没有写 canonical Lead

仓库里“猎影”不是一个唯一 runtime：

- Growth Run 在 `WORKER_FIND_CUSTOMERS=true` 时，可将观澜→猎影→知音交给 canonical `POST /api/v1/agent-runs/find-customers`；Web 会转发浏览器 session cookie：`apps/web/src/server/growth-run-worker-bridge.ts:1`、`apps/web/src/server/growth-run-worker-bridge.ts:98`、`apps/web/src/server/find-customers-enqueue.ts:177`。
- canonical controller 只创建/读取 Agent Run，分别要求 `job.create` / `job.read`：`apps/api/src/agent-runs/find-customers.controller.ts:37`、`apps/api/src/agent-runs/find-customers.controller.ts:50`、`apps/api/src/agent-runs/find-customers.controller.ts:76`。
- worker 的 `FindCustomersProcessor` 在猎影阶段又 HTTP 调用 Web embedded `/api/v1/search-jobs`，并发送 `detailLevel='discovery'`：`apps/worker/src/processors/find-customers.processor.ts:132`、`apps/worker/src/processors/find-customers.processor.ts:383`、`apps/worker/src/processors/find-customers.processor.ts:416`。
- 该 worker 请求没有 Cookie 或显式 tenant header；Web production actor resolver 却必须凭 Cookie 调 canonical `/me`：`apps/worker/src/processors/find-customers.processor.ts:416`、`apps/web/src/server/request-actor.ts:27`、`apps/web/vite.config.ts:562`。因此生产是否能走真实搜索取决于部署模式/配置；按代码推断，production 请求会失败并触发 OpenAI fallback，必须在实施前运行时验证。
- processor 最终只返回 `agent.find-customers.v1` job result；没有调用 canonical `LeadStore`：`apps/worker/src/processors/find-customers.processor.ts:266`。真实 Web 搜索若成功，会因上一节的副作用写 legacy Lead；OpenAI fallback 只产出 job result，不落 `desktop_leads`。

所以必须区分：

| 名称/UI 文案 | 当前触发 | 当前持久化 |
|---|---|---|
| `/search` 的 AI Lead Discovery / 猎影 | 浏览器直调 Web `/search-jobs` | Web legacy Company/Contact/Lead |
| Growth Run 中的猎影 worker | canonical Agent Run 入队，worker 再回调 Web `/search-jobs` | Agent Run 在 canonical；Lead 副作用仍在 legacy，fallback 时无 Lead |
| canonical buyer-discovery 数据层 | PostgreSQL discovery candidates/evidence | 候选与证据；不是 `desktop_leads`，也不是当前 `/search` 页读源 |

### 2.3 `/api/v1/leads/page` 的数据源、归属和 Tab

真实链路：

```text
Leads.tsx
  → listTask3LeadPage(query)
  → GET /api/v1/leads/page?...&tab=pool|all|pending|risk
  → Web searchLeadsRuntime
  → PrismaSearchLeadsRepository.listLeadPage()
  → legacy "Lead" JOIN "Company" LEFT JOIN "Contact"
```

- 页面构造分页查询并调用 `listTask3LeadPage`：`apps/web/src/pages/Leads.tsx:198`、`apps/web/src/pages/Leads.tsx:212`。
- client 明确请求 `/api/v1/leads/page`：`apps/web/src/components/pages/leads/lead-page-client.ts:16`、`apps/web/src/components/pages/leads/lead-page-client.ts:20`。
- Web API 在该路径解析 `pool|all|pending|risk`：`apps/web/src/server/search-leads-api.ts:928`、`apps/web/src/server/search-leads-api.ts:1468`。
- repository 用 legacy PascalCase 表做分页 SQL：`apps/web/src/server/search-leads-prisma-repository.ts:232`、`apps/web/src/server/search-leads-prisma-repository.ts:245`。

归属规则：

- admin：租户内全部；非 admin：`createdByUserId=current user OR ownerMemberId` 属于绑定了该 canonical userId 的 WorkspaceMember。规则见 `apps/web/src/server/search-leads-api.ts:488`、`apps/web/src/server/lead-ownership.ts:9`、`apps/web/src/server/lead-ownership.ts:23`。
- `WorkspaceMember.userId` 只是 legacy 成员到 canonical User 的可空链接：`apps/web/prisma/schema.prisma:780`。
- 归属是 service/repository WHERE，不是 DB RLS。Web baseline migration 创建这些表和索引，但未建立 tenant RLS policy；当前安全性依赖每个查询正确带 `tenantId`。表与索引见 `apps/web/prisma/migrations/20260824200000_postgresql_baseline/migration.sql:138`、`apps/web/prisma/migrations/20260824200000_postgresql_baseline/migration.sql:189`、`apps/web/prisma/migrations/20260824200000_postgresql_baseline/migration.sql:928`。
- Web search/leads 路由会解析 session actor，但没有调用 `actorCan(..., 'lead.read'|'lead.manage')`；权限工具虽存在，却未在此 runtime 使用：`apps/web/src/server/request-actor.ts:85`、`apps/web/src/server/search-leads-runtime.ts:53`。这是权限绕过风险，不能复制到 canonical 方案。
- `GET /api/v1/leads/:id`、stage/verify 等 legacy handler 没有复用 list 的 ownership scope，只按租户和 id 读取/修改：`apps/web/src/server/search-leads-api.ts:1515`、`apps/web/src/server/search-leads-api.ts:1756`、`apps/web/src/server/search-leads-api.ts:1773`。即使列表隐藏，知道同租户 ID 的用户仍可能直达。

Tab 绑定：

| UI Tab | query | SQL 含义 | 实际问题 |
|---|---|---|---|
| 线索池 | `tab=pool` | 无额外 tab 条件 | 与“全部客户”相同 |
| 全部客户 | `tab=all` | 无额外 tab 条件 | 仍返回 Lead，不是 Company 列表；badge 却用 companyCount |
| 待验证 | `tab=pending` | `verificationStatus <> verified` | 可保留为二级筛选 |
| 高风险 | `tab=risk` | undeliverable 或 disqualified | 可保留为二级筛选 |

UI 标签与 query 见 `apps/web/src/pages/Leads.tsx:77`、`apps/web/src/pages/Leads.tsx:166`、`apps/web/src/components/pages/leads/pagination.ts:60`；只有 pending/risk 增加 SQL 条件，见 `apps/web/src/server/search-leads-prisma-repository.ts:1188`。

此外，所有 tab 都强制 `Contact.email` 非空：`apps/web/src/server/search-leads-prisma-repository.ts:1189`。搜索 `discovery` 分支创建的 Lead 没有 Contact，故这些自动入池 Lead 不会出现在 `/leads/page`；summary 也 inner join Contact 并要求 email：`apps/web/src/server/search-leads-prisma-repository.ts:333`。

### 2.4 canonical Lead 现状

canonical `apps/api` 提供：

- `GET /api/v1/leads`、`GET /api/v1/leads/:id`，要求 `lead.read`；
- `POST /api/v1/leads/imports/preview`、`POST /api/v1/leads/imports/:batchId/commit`，要求 `lead.manage`；
- 全部通过 session、authenticated context、tenant、permission 四层 guard。

证据：`apps/api/src/leads/leads.controller.ts:18`、`apps/api/src/leads/leads.controller.ts:24`、`apps/api/src/leads/leads.controller.ts:34`、`apps/api/src/leads/leads.controller.ts:49`。

API service 经 `withTenantTransaction` 调 `LeadStore`：`apps/api/src/leads/leads.service.ts:29`、`packages/database/src/tenant-transaction.ts:20`。canonical Prisma `Lead` 映射到 `desktop_leads`，包含 tenant、公司字段、createdById/updatedById，但没有 owner、claim、pool 或 user relation：`packages/database/prisma/schema.prisma:2775`。

现有去重能力：

- DB 对 `(tenant_id, primary_domain)` 有 partial unique index：`packages/database/prisma/migrations/20260812160000_desktop_lead_collector/migration.sql:51`。
- external identity 对 `(tenantId, provider, externalId)` 唯一：`packages/database/prisma/schema.prisma:2836`。
- `LeadStore.findMatch` 顺序为 domain → provider external identity → phone+地理兼容 → normalized name+address：`packages/database/src/leads/lead-store.ts:106`。
- `desktop_leads` 及 contacts/identities/sources/evidence/import tables 已 `ENABLE + FORCE RLS`，policy 只允许当前 tenant：`packages/database/prisma/migrations/20260812160000_desktop_lead_collector/migration.sql:162`。

canonical 当前缺口：

- `GET /api/v1/leads` 只有 cursor/limit，没有 `view=square|mine` 或业务筛选：`packages/contracts/src/lead-import.ts:220`。
- 没有用户—线索关系、广场可见状态、认领/退回端点。
- 现有 `createdById/updatedById` 是审计作者，不应被解释为“我的线索”。
- canonical 与 legacy 都叫 Prisma `Lead`，但实体结构、ID 类型和表名不同，极易误接。

### 2.5 双轨事实与风险表

| 维度 | Web legacy | canonical | 风险 |
|---|---|---|---|
| Prisma schema | `apps/web/prisma/schema.prisma` | `packages/database/prisma/schema.prisma` | 同名 `Lead`、不同结构 |
| DB 表 | `"Company"/"Contact"/"Lead"` | `desktop_leads` + 子表 | 写一边、读另一边 |
| ID | 任意 String/cuid/前缀 id | UUID | P-09/CRM 跳转不能直接互换 |
| tenant | String，默认 `default`，无 canonical Tenant FK | UUID + Tenant FK + FORCE RLS | legacy 靠代码 WHERE，漏写即越权 |
| 用户归属 | `createdByUserId` + 单值 `ownerMemberId` | `createdById/updatedById` 仅审计 | 无法表达多人关系 |
| 列表 | `/leads/page`，offset page | `/leads`，cursor | 前端 contract 不兼容 |
| 导入 | 单次 CSV text endpoint | preview + commit | P-02 前端两套都没接 |
| 权限 | session actor；未强制 lead permission | `lead.read/lead.manage` guard | 迁移前后权限体验不同 |
| RLS | 未发现 Lead 系列表 RLS | tenant FORCE RLS | 不得把 legacy store 当最终真源 |

最终原则：**不在 legacy `Lead` 上新增关系表。新模型只落 canonical `packages/database`；Web legacy 只允许作为短期 provider/search adapter，随后退役。**

## 3. 目标数据模型

### 3.1 canonical Lead

沿用 `packages/database` 的 `Lead @@map("desktop_leads")`，它代表租户内 canonical company/buyer，不复制“我的”和“广场”两份数据。新增：

```prisma
enum LeadSquareStatus {
  LISTED
  HIDDEN
}

model Lead {
  // existing fields...
  squareStatus   LeadSquareStatus @default(HIDDEN) @map("square_status")
  squareListedAt DateTime?        @map("square_listed_at") @db.Timestamptz(6)
  relations      UserLeadRelation[]
  identityKeys   LeadIdentityKey[]

  @@index([tenantId, squareStatus, updatedAt(sort: Desc), id(sort: Desc)])
}
```

`squareStatus` 不由“有没有 owner/claimant”推导：认领后仍可在广场浏览；所有用户释放后也仍在广场。搜索创建/命中设 `LISTED`；CSV 导入默认建议 `HIDDEN`，用户退回时设 `LISTED`。

### 3.2 用户—线索关系

```prisma
enum UserLeadRelationType {
  SEARCHED
  CLAIMED
  IMPORTED
}

enum UserLeadRelationStatus {
  ACTIVE
  RELEASED
}

model UserLeadRelation {
  id           String                 @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  tenantId     String                 @map("tenant_id") @db.Uuid
  userId       String                 @map("user_id") @db.Uuid
  leadId       String                 @map("lead_id") @db.Uuid
  relationType UserLeadRelationType   @map("relation_type")
  status       UserLeadRelationStatus @default(ACTIVE)
  claimedAt    DateTime?              @map("claimed_at") @db.Timestamptz(6)
  releasedAt   DateTime?              @map("released_at") @db.Timestamptz(6)
  createdAt    DateTime               @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt    DateTime               @updatedAt @map("updated_at") @db.Timestamptz(6)
  version      Int                    @default(1)

  @@unique([tenantId, userId, leadId, relationType])
  @@index([tenantId, userId, status, updatedAt(sort: Desc), leadId])
  @@index([tenantId, leadId, status, relationType])
  @@map("user_lead_relations")
}
```

数据库迁移还必须增加 Prisma 难以完整表达的约束：

- `(tenant_id, lead_id) → desktop_leads(tenant_id,id)` composite FK；
- `(tenant_id, user_id) → memberships(tenant_id,user_id)` composite FK，利用现有 Membership 唯一键确保用户属于租户：`packages/database/prisma/schema.prisma:837`、`packages/database/prisma/schema.prisma:855`；
- `status='ACTIVE' → released_at IS NULL`，`status='RELEASED' → released_at IS NOT NULL`；
- `relation_type='CLAIMED' ↔ claimed_at IS NOT NULL`，其他 relationType 的 claimedAt 必须为空；
- 不接受 API body 中的 tenantId/userId；只从 authenticated context 取值。

唯一键允许同一用户对同一 Lead 同时保留不同来源事实，例如先 `SEARCHED` 后又从 CSV 命中同一 canonical Lead。我的线索查询用 `EXISTS ACTIVE relation` 去重，不能按 relation 行直接渲染重复卡片。

重复认领/重新搜索采用“恢复同一关系行”：`status=ACTIVE, releasedAt=NULL, version+1`。历史动作写既有 AuditEvent，而不是无限新增关系行；canonical API 已有审计写法可复用：`apps/api/src/leads/leads.service.ts:105`。

### 3.3 去重键

保留现有 domain 和 provider identity 唯一约束，并补一个可容纳多个别名键的表，避免单一 `dedupKey` 随资料丰富而变化：

```prisma
model LeadIdentityKey {
  id        String   @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  tenantId  String   @map("tenant_id") @db.Uuid
  leadId    String   @map("lead_id") @db.Uuid
  kind      String   @db.VarChar(40) // domain | provider_company_id | email_domain | phone_geo | name_address | legacy_web_id
  valueHash String   @map("value_hash") @db.Char(64)
  createdAt DateTime @default(now()) @map("created_at") @db.Timestamptz(6)

  @@unique([tenantId, kind, valueHash])
  @@index([tenantId, leadId])
  @@map("lead_identity_keys")
}
```

规范化和优先级：

1. `domain`：lowercase、去 `www.`、IDNA/尾点规范化；
2. `provider_company_id`：provider + external ID；
3. `email_domain`：仅企业域名，公共邮箱域不参与公司强合并；
4. `phone_geo`：E.164 phone + country；
5. `name_address`：normalized company name + normalized address；
6. `legacy_web_id`：迁移映射用途，不参与自然实体判断。

materialize 事务先对全部强键排序并取 advisory transaction locks，再查 `lead_identity_keys`；0 个匹配则创建 Lead，1 个匹配则 enrich，多个键指向不同 Lead 时返回 `LEAD_IDENTITY_CONFLICT`，不自动错误合并。创建/补键以 `(tenant,kind,valueHash)` 唯一约束兜底；并发 unique conflict 后 reread canonical Lead，不能返回 500。

### 3.4 并发认领策略

推荐默认：**同一 canonical Lead 同时只允许一个 active `CLAIMED`，但任意数量的 `SEARCHED/IMPORTED` 关系继续有效。** 这避免同一团队多名销售重复触达，同时满足“认领不转移原搜索者关系”。最终需铭哥拍板。

若采用单 active claimant，迁移增加 partial unique index：

```sql
CREATE UNIQUE INDEX user_lead_relations_one_active_claim
ON user_lead_relations (tenant_id, lead_id)
WHERE relation_type = 'CLAIMED' AND status = 'ACTIVE';
```

认领事务：

1. `withTenantTransaction` 设置 tenant/actor；
2. `SELECT desktop_leads ... FOR UPDATE` 锁定目标 Lead；
3. 验证 `square_status=LISTED`、当前用户 Membership ACTIVE；
4. 若用户已有任意 active 关系，返回 `ALREADY_IN_MY_LEADS`，不造冗余 CLAIMED；
5. upsert 当前用户 CLAIMED；相同用户重放为 200；
6. partial unique 冲突映射为 409 `LEAD_ALREADY_CLAIMED`；
7. append audit event；提交后才返回成功。

若允许多人同时 CLAIMED，只删除 partial unique，第 4 步和 per-user unique/事务不变。禁止用“先查后插”而没有 DB unique；并发测试必须真实并行发起至少 20 次 claim。

### 3.5 RLS 与权限

当前 canonical transaction 已设置 `app.tenant_id`、`app.actor_id`、`app.request_id`：`packages/database/src/tenant-transaction.ts:20`；数据库也有 `current_actor_id()`：`packages/database/prisma/migrations/20260721091500_runtime_roles_rls/migration.sql:17`。

目标 policy：

- `desktop_leads`、`lead_identity_keys`：保持 tenant-only FORCE RLS；广场本来就是租户共享。
- `user_lead_relations`：FORCE RLS；SELECT `USING` 只允许当前 tenant；INSERT `WITH CHECK`、UPDATE 的 `USING + WITH CHECK` 必须同时满足当前 tenant 和 `user_id=current_actor_id()`；runtime role 不授 DELETE。普通 API 永远只返回当前用户关系或去标识 aggregate，不返回其他用户 id/name。
- 后台 search materialization 必须使用原始请求用户作为 trusted actor context，不能使用全局 `development-user` 或无来源 system actor。
- cross-tenant GET/claim/release 一律表现为 404，避免泄露 ID 是否存在。

权限映射：

| 操作 | 权限 | 说明 |
|---|---|---|
| 浏览广场、我的线索、详情 | `lead.read` | 所有 read controller 强制 guard |
| 搜索结果 canonical materialize | `lead.manage`，搜索任务本身另需 `job.create` | 不允许 read-only 用户制造关系 |
| 认领、移出/退回 | `lead.manage` | 只操作当前 actor 的关系 |
| CSV preview/commit | `lead.manage` | 现有 method metadata 覆盖 class 的 read metadata；浏览导入结果仍需 `lead.read`。覆盖规则见 `apps/api/src/auth/permission.guard.ts:11` |
| CSV commit + IMPORTED 关系 | `lead.manage` | 与 Lead 写入同事务 |

当前功能映射中 `leads` 同时给 read/manage，而 `discovery` 给 `job.create + job.read + lead.manage`，缺少 `lead.read`：`packages/contracts/src/auth/members.ts:42`。若“只有客户发现功能”的用户也要进入广场/我的线索，Luna 包应把 `lead.read` 加入 discovery；否则需要明确要求同时勾选 leads 功能。

## 4. 写入与状态语义

### 4.1 搜索完成

对 fresh、provider cache hit、idempotency replay 三条成功路径统一执行：

```text
每个搜索结果
  → normalize + resolve canonical Lead
  → create/enrich Lead + sources/evidence/identity keys
  → upsert (tenant,currentUser,lead,SEARCHED) = ACTIVE
  → Lead.squareStatus = LISTED
```

三步必须在 canonical PostgreSQL 同一事务内；searchExecutionId + userId + candidate key 组成幂等范围。cache hit 只免 provider 调用，不能免当前用户关系 materialization。

前台一次可返回 1000 条，而单个 materialization contract 最多 500 条。临时 HTTP bridge 必须稳定拆成 500 + 500：每块在 canonical 单事务完成，全部块成功后搜索请求才返回“已进入我的线索”；中途失败时用同一 searchExecutionId 幂等续跑，不能把跨两个 HTTP 请求伪装成一个数据库事务。

结果响应必须携带 canonical `leadId` 和 `myRelationTypes=['SEARCHED']`。搜索页不再根据 legacy result snapshot 中“有没有 lead 字段”猜测入池状态。

### 4.2 认领

```text
POST claim
  → canonical Lead 不变
  → 其他用户关系不变
  → 当前用户 CLAIMED=ACTIVE，claimedAt=now
  → squareStatus 保持 LISTED
```

自己的 SEARCHED/IMPORTED Lead 不显示“认领”；server 遇到时返回幂等 outcome `ALREADY_IN_MY_LEADS`。若采用单 claimant，别人已 claim 时卡片仍可浏览，但 CTA 显示“已被认领”或点击后得到 409，不暴露认领人身份。

### 4.3 移出我的线索 / 退回广场

```text
POST release
  → 当前用户该 Lead 的全部 ACTIVE relations = RELEASED
  → releasedAt=now, version+1
  → squareStatus=LISTED（即使它原先是 HIDDEN 的 IMPORTED Lead）
  → canonical Lead/证据/其他用户关系不变
```

重复 release 返回 200 `ALREADY_RELEASED`，方便网络重试。若未来需要“只释放 CLAIMED、仍保留 SEARCHED”，另开高级操作；首版 UI 不暴露关系级复杂度。

### 4.4 CSV 导入

推荐默认：commit 成功后创建/恢复 `IMPORTED/ACTIVE`，进入我的线索；为保护客户自有名单，`squareStatus=HIDDEN`，直到用户主动“退回广场”。该默认需铭哥确认。

注意：若 CSV 命中一个已经因搜索而 `LISTED` 的 canonical Lead，不得把它改回 HIDDEN；visibility 只允许 `LISTED` 胜出。

## 5. API 契约

### 5.1 风格约束

新契约放 `packages/contracts`，全部 `z.object(...).strict()`、UUID、带 offset datetime、`z.infer` 导出；分页复用 cursorPage。现有范式见 `packages/contracts/src/lead-import.ts:1`、`packages/contracts/src/lead-import.ts:153`、`packages/contracts/src/lead-import.ts:220`。写操作继续要求 `Idempotency-Key` 并用 `Idempotency-Replayed: true` 表示重放，现有 controller 范式见 `apps/api/src/leads/leads.controller.ts:34`、`apps/api/src/leads/leads.controller.ts:80`。

### 5.2 Zod 形状

以下是冻结形状，字段命名沿 canonical contract 的 camelCase：

```ts
const LeadViewSchema = z.enum(['square', 'mine'])
const LeadSquareStatusSchema = z.enum(['LISTED', 'HIDDEN'])
const UserLeadRelationTypeSchema = z.enum(['SEARCHED', 'CLAIMED', 'IMPORTED'])
const UserLeadRelationStatusSchema = z.enum(['ACTIVE', 'RELEASED'])
const LeadClaimAvailabilitySchema = z.enum([
  'AVAILABLE', 'ALREADY_IN_MY_LEADS', 'CLAIMED_BY_OTHER', 'NOT_LISTED',
])

const LeadSquareListQuerySchema = z.object({
  view: LeadViewSchema.default('mine'),
  cursor: z.string().min(1).max(2048).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  q: z.string().trim().max(200).optional(),
  country: z.string().trim().max(80).optional(),
  relationType: UserLeadRelationTypeSchema.optional(),
  verification: z.enum(['all', 'pending', 'verified', 'risk']).default('all'),
  sort: z.enum(['updatedAt', 'priority', 'discoveredAt']).default('updatedAt'),
}).strict()

const MyLeadRelationSchema = z.object({
  relationType: UserLeadRelationTypeSchema,
  status: UserLeadRelationStatusSchema,
  claimedAt: z.string().datetime({ offset: true }).nullable(),
  releasedAt: z.string().datetime({ offset: true }).nullable(),
  updatedAt: z.string().datetime({ offset: true }),
}).strict()

const LeadSquareListItemSchema = LeadListItemSchema.extend({
  squareStatus: LeadSquareStatusSchema,
  myRelations: z.array(MyLeadRelationSchema).max(3),
  claimAvailability: LeadClaimAvailabilitySchema,
  discoveredAt: z.string().datetime({ offset: true }).nullable(),
}).strict()

const LeadClaimRequestSchema = z.object({}).strict()
const LeadClaimResponseSchema = z.object({
  leadId: z.string().uuid(),
  outcome: z.enum(['CLAIMED', 'REACTIVATED', 'ALREADY_IN_MY_LEADS']),
  relation: MyLeadRelationSchema.nullable(),
  claimAvailability: LeadClaimAvailabilitySchema,
}).strict()

const LeadReleaseRequestSchema = z.object({
  reason: z.string().trim().min(1).max(500).optional(),
}).strict()
const LeadReleaseResponseSchema = z.object({
  leadId: z.string().uuid(),
  outcome: z.enum(['RELEASED', 'ALREADY_RELEASED']),
  releasedRelationTypes: z.array(UserLeadRelationTypeSchema).max(3),
  releasedAt: z.string().datetime({ offset: true }).nullable(),
  squareStatus: z.literal('LISTED'),
}).strict()

const LeadSearchMaterializationRequestSchema = z.object({
  searchExecutionId: z.string().trim().min(1).max(255),
  candidates: z.array(LeadCandidatePayloadSchema).min(1).max(500),
}).strict()
const LeadSearchMaterializationResponseSchema = z.object({
  searchExecutionId: z.string(),
  items: z.array(z.object({
    candidateId: z.string().uuid(),
    leadId: z.string().uuid(),
    disposition: z.enum(['created', 'enriched', 'unchanged']),
    relationOutcome: z.enum(['created', 'reactivated', 'unchanged']),
  }).strict()).min(1).max(500),
}).strict()
```

`LeadSquareListItemSchema` 不返回其他用户的 userId、姓名或关系行；只给当前 actor 的 `myRelations` 和去标识的 claimAvailability。

现有 `LeadSourceProviderSchema` 只覆盖搜索 surface、official website 和 user edit：`packages/contracts/src/lead-import.ts:35`。Luna 包需显式加入当前真实来源（至少 `apollo`、`importyeti`、`outscraper`、`linkedin`、`legacy_web`），或改为有界、版本化的 provider registry；迁移不得把所有来源伪装成 `user_edit`。

### 5.3 端点表

| 端点 | 权限 | 请求 | 成功响应 | 说明 |
|---|---|---|---|---|
| `GET /api/v1/leads?view=square...` | `lead.read` | `LeadSquareListQuerySchema` | cursor page of `LeadSquareListItemSchema` | 仅 LISTED、租户内 |
| `GET /api/v1/leads?view=mine...` | `lead.read` | 同上 | 同上 | `EXISTS` 当前用户 ACTIVE relation |
| `GET /api/v1/leads/:id` | `lead.read` | UUID path | 扩展后的 `LeadDetailSchema` | 返回 myRelations；跨租户 404 |
| `POST /api/v1/leads/:id/claim` | `lead.manage` | `Idempotency-Key` + empty strict body | `LeadClaimResponseSchema` | 新建/恢复 CLAIMED |
| `POST /api/v1/leads/:id/release` | `lead.manage` | `Idempotency-Key` + `LeadReleaseRequestSchema` | `LeadReleaseResponseSchema` | 释放 actor 的全部 active 关系 |
| `POST /api/v1/leads/search-materializations` | `lead.manage` | `Idempotency-Key` + materialization request | materialization response | 临时 bridge；最终由 canonical search service 内部直调 store |
| 既有 import preview/commit | `lead.manage` | 既有 contract | 既有 response 增补 relationOutcome | commit 同事务创建 IMPORTED |

临时 bridge 不接受 tenantId/userId/provider secrets。迁移到 canonical search runtime 后应删除公开 HTTP bridge，改为 service 内部 `materializeSearchResults(context, input)`。

### 5.4 错误码

| HTTP | code | 场景 |
|---|---|---|
| 400 | `VALIDATION_FAILED` | Zod/path/header 不合法 |
| 400 | `IDEMPOTENCY_KEY_REQUIRED` | mutation 无幂等键 |
| 401 | `AUTH_REQUIRED` | 无有效 session |
| 403 | `PERMISSION_DENIED` | 缺 `lead.read` / `lead.manage` |
| 403 | `TENANT_ACCESS_DENIED` | session 的 tenant/membership 已失效 |
| 404 | `LEAD_NOT_FOUND` | 不存在或跨租户 |
| 409 | `LEAD_NOT_LISTED` | 隐藏 Lead 被认领 |
| 409 | `LEAD_ALREADY_CLAIMED` | 单 claimant 模式下已被他人认领 |
| 409 | `LEAD_IDENTITY_CONFLICT` | 多个强去重键指向不同 canonical Lead |
| 409 | `IDEMPOTENCY_CONFLICT` | 同 key 不同 payload |
| 409 | `RELATION_VERSION_CONFLICT` | 乐观并发版本冲突 |
| 503 | `SEARCH_MATERIALIZATION_FAILED` | provider 搜索成功但 canonical 落库未完成；不得显示已入我的线索 |

错误 body 保持 `{ code }`，不回传其他用户、provider payload 或数据库细节；现有 leads error 映射入口为 `apps/api/src/leads/leads.errors.ts:7`。

## 6. UI 信息架构

### 6.1 一级结构

页面标题建议从“线索池”改为“线索”，只有两个一级 Tab：

1. **线索广场**：默认 marketplace/card grid，适合浏览和认领；
2. **我的线索**：默认现有 table 工作台，适合验证、筛选、批量操作和退回。

原 Tab 取舍：

- “线索池”被“我的线索”取代；
- “全部客户”删除，租户全部共享视图由“线索广场”承担；
- “待验证 / 高风险”降为二级状态筛选或 saved filter，不再与 ownership 概念混在一级；
- “我搜到的 / 我认领的 / 我导入的”作为我的线索下的 relationType chips，不是三个数据副本。

### 6.2 线索广场卡片

每张卡只显示足以判断是否值得进入个人工作台的信息：公司名、国家/城市、buyer role、匹配理由、来源与发现时间、可信度/优先级、可用联系方式数量、验证状态。默认按 priority + freshness 排序。

CTA 状态：

- `AVAILABLE`：主按钮“认领”；
- `ALREADY_IN_MY_LEADS`：disabled“已在我的线索”，提供“查看”；
- `CLAIMED_BY_OTHER`（若单 claimant）：disabled“已被认领”，卡片仍可浏览；
- loading：卡片级 single-flight，防双击；
- 409 后按 server response 回滚 optimistic state并刷新该卡。

空状态：

- 租户无 LISTED Lead：“广场还没有线索。运行一次客户搜索，搜索结果会自动出现在这里。”按钮去 `/search`；
- 筛选无结果：“没有符合当前条件的线索”，保留“清除筛选”；
- 无 `lead.manage`：仍可浏览，认领按钮隐藏或 disabled 并说明权限。

### 6.3 我的线索

保留现有表格、分页、验证和批量能力，增加 relationType chips 与每行来源 badge。行菜单把当前演示“删除”改成真实“移出我的线索”。确认文案：

> 只会移除你与该线索的关系；线索仍保留在线索广场，不影响其他成员。以后可以再次认领或通过搜索重新加入。

成功后从当前列表移除，支持 toast 撤销时用新幂等键恢复原 relation types。失败则保留行，不做假删除。现有删除只是本地过滤后立即刷新：`apps/web/src/pages/Leads.tsx:396`。

空状态：

- 真空：“我的线索还是空的。你搜索到的线索会自动加入，也可以去线索广场认领。”提供“开始搜索”“逛线索广场”；
- relationType 筛选为空：说明当前分类无结果，不暗示数据库为空；
- released 后空：显示可从广场重新认领。

### 6.4 搜索完成反馈

搜索结果卡收到 canonical leadId 后直接显示“已在我的线索”，不再出现要求搜索者自己“加入/认领”的主操作。批量“全部加入线索池”应删除；创建活动仍可基于 canonical leadId，但不在本包修复活动关系。

## 7. 985 条线索迁移与切换

### 7.1 迁移口径

“985 条”指 legacy `"Lead"` 输入行数，不等于迁移后 canonical Lead 数。正确验收是：

- 985/985 legacy Lead 都有唯一 `legacy_web_id → canonical leadId` 映射；
- canonical 去重后数量允许小于 985；
- 0 条跨租户映射、0 个悬空关系、0 个静默身份冲突；
- 每条有可映射用户的 legacy Lead 都有正确 active relation；无法映射的条目进入异常报告，不猜用户。

本轮未读库，因此 985 的 tenant/source/contact/owner 分布仍是待实施只读盘点项。

### 7.2 回填规则

1. 冻结迁移窗口内的 legacy 写入，或记录增量水位 `updatedAt + id`。
2. 只读导出 legacy `Lead JOIN Company LEFT JOIN Contact`、source/evidence、WorkspaceMember.userId；按 tenant 分包。
3. 每条转换为 canonical `LeadCandidatePayload`；985 超过 contract 单批 500 上限，至少拆成 500 + 485 两批。上限见 `packages/contracts/src/lead-import.ts:153`。
4. 走 canonical `LeadStore` 的同一去重/materialize 逻辑，不另写一次性“简化去重”。
5. 为每个旧 Lead 写 `LeadIdentityKey(kind='legacy_web_id')`；下游过渡期通过该键解析 canonical ID。
6. legacy 来源分类映射：
   - 搜索来源 + 有效 creator user → `SEARCHED/ACTIVE`、`LISTED`；
   - desktop/CSV/海外导入 + 有效 creator user → `IMPORTED/ACTIVE`；是否 LISTED 按铭哥对 CSV 默认的决策；
   - legacy `ownerMemberId → WorkspaceMember.userId` 可解析 → `CLAIMED/ACTIVE`，不覆盖 creator relation；
   - 同一用户同时命中多种来源 → 多关系、一张我的线索卡；
   - `development-user`、非 UUID、已移除成员或找不到 canonical Membership → 不自动归给管理员；Lead 可 LISTED，关系进入 `unmapped_actor` 报告，等待显式映射。
7. 如果同一 legacy Lead 的强键指向多个 canonical Lead，标记 `LEAD_IDENTITY_CONFLICT` 并停止该 tenant cutover，禁止自动合并。

### 7.3 切换顺序

1. schema/store/RLS 上线，功能 flag 保持旧 UI；
2. dry-run 生成 count、dedup、actor mapping、conflict 报告，不写生产；
3. staging/disposable PG 做 idempotent backfill 两遍，第二遍新增数必须为 0；
4. 生产 backfill + 增量追平；
5. `/search` 每次成功统一 materialize canonical Lead + SEARCHED；
6. `/leads` UI 切到 canonical `/api/v1/leads?view=...`；
7. 观察 legacy/canonical 对账；确认无读流量后停止 legacy Lead 写入；
8. legacy 表只读保留一个回滚窗口，另行审批后才删除。本设计不授权删除。

回滚只切 read/write feature flag，不反删 canonical Lead/relations。关系表和 legacy ID 映射保留，避免来回切换产生第二份身份。

## 8. Winston P-02 / P-09 耦合点

### P-02：CSV 导入未接线

确认耦合，但不在本设计修复：

- Dialog 当前只用浏览器 `FileReader` + `split(',')` 生成临时 Lead：`apps/web/src/components/pages/leads/ImportCsvDialog.tsx:25`、`apps/web/src/components/pages/leads/ImportCsvDialog.tsx:66`。
- `Leads.tsx` 的 onImport 只刷新 GET 并 toast，没有 POST：`apps/web/src/pages/Leads.tsx:1004`。
- legacy 已有单次 `/api/v1/leads/imports`，canonical 已有 preview/commit，两套协议并存：`apps/web/src/server/search-leads-api.ts:939`、`apps/api/src/leads/leads.controller.ts:34`。

接口冻结：P-02 后续必须接 canonical preview/commit；commit 成功时同事务建立 `IMPORTED` 关系并按本设计决定 visibility。不得再接 legacy CSV endpoint。

### P-09：客户 360 未联动

确认耦合，但不在本设计修复：

- Unibox 两个入口都裸跳 `/leads`，未传 leadId：`apps/web/src/pages/Inbox.tsx:433`、`apps/web/src/pages/Inbox.tsx:487`。
- live DTO 映射把 conversation id 填成 `customerId`，没有保留 `dto.leadId`：`apps/web/src/components/pages/inbox/live-data.ts:5`。
- 后端 Email 会话实际上可返回 legacy leadId：`apps/web/src/server/inbound-email-prisma-repository.ts:1231`、`apps/web/src/server/inbound-email-prisma-repository.ts:1296`。
- 已有 `getCustomer360(leadId)` client 和 legacy endpoint：`apps/web/src/lib/crm/client.ts:17`、`apps/web/src/server/crm/crm-api.ts:209`。

接口冻结：目标 URL 使用 `/leads?view=mine&leadId=<canonical UUID>`，Leads 页面可定位并打开 canonical detail；迁移通过 `legacy_web_id` 映射旧 conversation/CRM leadId。P-09 负责保留/传递 leadId 和目标页自动打开，不在 Sonnet 线索广场包顺手修复 Unibox。

在 CRM/Conversation 仍保存 legacy ID 的过渡期，不得把 canonical UUID 直接传给现有 legacy `getCustomer360()`；必须先经 `legacy_web_id` 映射，或把 Customer 360 数据源整体切到 canonical 后再移除映射。

## 9. 分阶段实施包

依赖顺序必须是 **Sol → Luna → Sonnet**。Sol 冻结数据库不变量；Luna 只能在该 store contract 上建 API；Sonnet 只消费已冻结 response，不能自行推导 claim/ownership。

### 9.1 Sol 包：migration / store / RLS / 并发

负责文件：

- `packages/database/prisma/schema.prisma`
- `packages/database/prisma/migrations/<timestamp>_lead_square_relations/migration.sql`
- `packages/database/src/leads/lead-square-store.ts`
- `packages/database/src/leads/lead-square-store.integration.test.ts`
- `packages/database/src/leads/lead-store.ts`
- `packages/database/src/leads/lead-store.integration.test.ts`
- `packages/database/src/leads/legacy-lead-square-backfill.ts`
- `packages/database/src/leads/legacy-lead-square-backfill.test.ts`
- `packages/database/src/index.ts`
- 必要时扩展 `packages/database/src/tenant-rls.integration.test.ts`

交付：枚举/表/FK/check/index/RLS；identity keys；fresh/cache materialization 可复用 store；claim/release 事务；audit hook；985 backfill runner 的 dry-run 与 idempotent 模式。不得改 UI/API response。

机器验收：

```bash
scripts/use-node26 npm run db:generate
scripts/use-node26 npm run db:validate
scripts/use-node26 npm run test:integration --workspace @aivoya/database -- lead-square-store.integration.test.ts lead-store.integration.test.ts tenant-rls.integration.test.ts
scripts/use-node26 npm run typecheck --workspace @aivoya/database
scripts/use-node26 npm run lint --workspace @aivoya/database
git diff --check
```

必须在 disposable PostgreSQL 16 验证：跨租户零可见；用户不能替别人写 relation；20 并发 claim 只有符合决策数量成功；重复幂等不增行；release 不删 Lead/他人关系；search cache replay 为新用户补 SEARCHED；identity conflict fail closed；migration/backfill 第二遍新增 0。

人工验收：审阅 dry-run 报告，确认 input 985、mapped 985、canonical/dedup 数、relation 分类、unmapped actor、conflict 均可解释；未得到铭哥确认不得对生产执行 backfill。

### 9.2 Luna 包：contracts / controller / service / canonical bridge

依赖：Sol store + 铭哥四项产品决策。

负责文件：

- `packages/contracts/src/lead-square.ts`
- `packages/contracts/src/lead-square.test.ts`
- `packages/contracts/src/lead-import.ts`
- `packages/contracts/src/index.ts`
- `packages/contracts/src/auth/members.ts` 及对应测试（若 discovery 补 `lead.read`）
- `apps/api/src/leads/leads.controller.ts`
- `apps/api/src/leads/leads.service.ts`
- `apps/api/src/leads/leads.errors.ts`
- `apps/api/src/leads/leads.module.ts`
- `apps/api/src/leads/leads.e2e.test.ts`
- 临时桥接边界：`apps/api/src/leads/lead-search-materialization.service.ts` 与测试
- `apps/web/src/server/canonical-lead-materialization-client.ts`
- `apps/web/src/server/canonical-lead-materialization-client.test.ts`
- `apps/web/src/server/search-leads-api.ts`（只接入上述 adapter；不要继续向该文件堆 canonical persistence）

交付：本设计全部 Zod schema；square/mine/detail/claim/release/materialize 端点；权限/幂等/error mapping；import commit 建 IMPORTED；搜索 fresh/cache/replay 都触发 canonical materialize。禁止把 legacy owner 字段映射成新 API 的 owner。

机器验收：

```bash
scripts/use-node26 npm test --workspace @aivoya/contracts -- lead-square.test.ts lead-import.test.ts
scripts/use-node26 npm run typecheck --workspace @aivoya/contracts
scripts/use-node26 npm run lint --workspace @aivoya/contracts
scripts/use-node26 npm run test:integration --workspace @aivoya/api -- leads.e2e.test.ts
scripts/use-node26 npm run typecheck --workspace @aivoya/api
scripts/use-node26 npm run lint --workspace @aivoya/api
git diff --check
```

人工验收：用同租户 A/B 两账号验证 A 搜索后 A 的 mine 有记录且 square 可见；B claim 后 A/B mine 都有记录；A/B detail 的 myRelations 不串；release 只移除当前用户；不同租户永远 404；read-only 用户可浏览但不能 claim/release。

### 9.3 Sonnet 包：Tab / 卡片 / 我的线索

依赖：Luna OpenAPI/Zod response 冻结并有可用 staging fixtures。

负责文件：

- `apps/web/src/pages/Leads.tsx`
- `apps/web/src/pages/Leads.test.tsx`
- 新建 `apps/web/src/components/pages/leads/LeadSquareCard.tsx`
- 新建 `apps/web/src/components/pages/leads/LeadSquareCard.test.tsx`
- `apps/web/src/components/pages/leads/LeadsTable.tsx`
- `apps/web/src/components/pages/leads/BatchBar.tsx`
- `apps/web/src/components/pages/leads/lead-page-client.ts`
- `apps/web/src/components/pages/leads/pagination.ts`
- `apps/web/src/pages/Search.tsx`（删除搜索者再入池 CTA，消费 canonical leadId）
- `apps/web/src/components/pages/search/ResultList.tsx`

交付：两个一级 Tab；Square 卡片 grid/筛选/CTA；My 表格 relation chips/真实 release；空状态；permission state；optimistic rollback；搜索完成“已在我的线索”。不得实现 P-02/P-09，不得调用 legacy owner API 表示 claim。

机器验收：

```bash
scripts/use-node26 npm test --workspace @aivoya/web -- Leads.test.tsx LeadSquareCard.test.tsx result-list-actions.test.ts
scripts/use-node26 npm run typecheck --workspace @aivoya/web
scripts/use-node26 npm run lint --workspace @aivoya/web
git diff --check
```

人工验收：桌面与窄屏检查 card/table；键盘可达和 focus；快速双击认领只发一请求；409 回滚；release 确认文案准确；切 tab/筛选/分页不丢状态；真正无数据与筛选无结果文案不同；刷新后状态来自 API 而不是本地 state。

### 9.4 全链收口

三包完成后再跑：

```bash
scripts/use-node26 npm run lint
scripts/use-node26 npm run typecheck
scripts/use-node26 npm test
scripts/use-node26 npm run build
git diff --check
```

必须额外做一次真实浏览器双账号、同租户并发认领验收和一次跨租户 negative test。生产开关、生产 backfill、删除 legacy 表都属于单独审批边界。

## 10. 需要铭哥决策

### 必须在 Sol migration 前决定

1. **命名**：推荐一级 Tab 定名“线索广场 / 我的线索”；是否确认，不再使用“公海 / 线索池 / 全部客户”混搭？
2. **多人认领**：推荐同一 Lead 仅 1 个 active `CLAIMED`，但原搜索者/导入者关系永久不被转移；是否允许多人同时 CLAIMED？这决定 partial unique index，必须在 migration 前定。
3. **CSV 默认**：推荐 CSV commit 自动进入导入者“我的线索”（`IMPORTED/ACTIVE`），且默认不公开到广场，主动退回后才 LISTED；是否确认？
4. **跨租户可见性**：推荐并默认严格租户内；禁止全平台跨租户广场。是否确认？

### 可采用推荐默认、但应留记录

5. “移出我的线索”是否一次释放该用户对该 Lead 的全部 active relation？推荐是，避免一张卡背后多关系导致“怎么删不掉”。
6. 单 claimant 模式下，广场是否显示“已被认领”但隐藏认领人？推荐是；仍允许浏览，不允许第二人 claim。
7. 985 条中无法映射真实 canonical 用户的 legacy creator，是否保持“仅广场、无人关系”并出异常清单？推荐是，禁止猜归管理员。
8. discovery 功能是否自动包含 `lead.read`？推荐是，否则能搜索/写关系却不能打开广场与我的线索。
