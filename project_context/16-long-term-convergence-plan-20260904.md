# 长期收敛：canonical Lead、完整 CRM、邮箱自动化与技术债 Implementation Plan

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已转发到26，不要按旧 PATH 强制切回24。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在不做一次性大迁移的前提下，把 Aivoya 从「Web legacy 为事实数据面」收敛到「canonical 为真源」，并在其上建立完整 CRM、受控邮箱自动化与可持续的工程债治理。

**Architecture:** 拆成四个独立 program（L canonical Lead、C CRM、M 邮箱自动化、D 技术债），共享租户、权限、幂等、审计和 Worker 基础设施，但各自有独立 lane、独立灰度和独立回滚。跨库没有分布式事务，一律用 durable outbox + 幂等 projector 做影子双写，再按租户 feature flag 逐项切写切读，legacy 只降级为兼容投影而不在本阶段物理删除。

**Tech Stack:** Node.js 24、TypeScript、NestJS canonical API、BullMQ Worker、Prisma 7、PostgreSQL 16（RLS）、React/Vite legacy runtime、Vitest/Node test、GitHub Actions。

**Spec:** `project_context/12-lead-square-design-20260903.md`（旧 canonical 收敛设计，其“本轮即切 canonical”部分已被最小改动裁决覆盖）、`project_context/05-unify-decisions-20260903.md`、阶段一 `project_context/14-demo-release-plan-20260904.md`、阶段二 `project_context/15-managed-mail-hosting-plan-20260904.md`。

## Global Constraints（全局约束）

- 本阶段在阶段一发布验收、阶段二托管邮箱基础能力形成结论之后启动；不得回头阻塞演示或邮箱基础设施。
- 四个 program 使用四条独立 lane：`lead-canonical`、`crm`、`mail-automation`、`tech-debt`；每条 lane 同时只有一个活动 stage。
- 不做大爆炸迁移。任何切换按租户 feature flag 灰度，并始终保留可验证的回滚读源。
- 两个数据库之间没有分布式事务。禁止在文档、代码注释或验收里声称「原子双写」；只能是 legacy 事务内写 outbox，projector 幂等投影到 canonical。
- 影子阶段用户仍只读 legacy；canonical 写失败进入重试与死信，不得伪装成 canonical 成功。
- 对外 Lead ID 冻结为 canonical UUID；legacy cuid 只允许存在于服务端映射层。
- 本阶段不物理删除 legacy 表。最多做到只读退役与撤写权限，物理删除进入后续数据保留项目。
- 身份错误合并按数据安全事故处理：立即关闭对应租户 mutation，不自动拆分、不继续投影。
- CRM 语义必须分离：`SEARCHED/IMPORTED/CLAIMED` 是用户与线索关系；CRM `owner` 是当前负责销售；Lead 与 Opportunity 是两个对象。
- 邮箱自动化不得成为规避投诉、退订、suppression、供应商封禁或发信限额的机制；自动化只能自动降级，不能自动扩大发送能力。
- 邮箱 MCP 必须等 REST 合同、权限、审计和防滥用稳定后再做；首版不暴露通用 `send_email` 或 `bulk_send`。
- 所有 Node/npm 命令通过 `scripts/use-node24`；任何报告不得输出 secret、DSN、完整邮件地址或邮件正文。
- 本地 canonical `aivoya` 中误入的三条 Web migration 仍属删除性清理，需要单独授权和恢复方案，不在本计划任务内顺手处理。

---

## 1. 现状、目标与不可回避的裁决点

### 1.1 现状

| 价值流 | 现状 |
|---|---|
| Lead | Web legacy 已有广场、我的线索、claim/release、关系表和过滤；canonical `desktop_leads` 只覆盖导入/列表/详情 |
| CRM | legacy 有 `ownerMemberId`、AssignmentHistory、QuoteTask、评分和粗粒度 `stage`；无独立 Opportunity、审批和自动分配 |
| 邮箱 | 阶段二后具备托管邮箱、投递事件与 suppression；无自动暂停/替换/预热，无邮箱 MCP |
| 权限 | Web search/leads 路由解析 session actor，但未调用 `actorCan('lead.read'/'lead.manage')`；详情/stage/verify handler 未复用列表 ownership scope |
| 隔离 | Web legacy 表无 RLS，隔离依赖每条查询正确带 `tenantId`；canonical 有 RLS 与 tenant transaction context |
| 债务 | Web lint 17 errors/8 warnings、Worker 4 errors；`providers.test` 12 项、`ProductFolders.test.tsx` 2 项历史失败需重新确认；Worker SIGTERM 未优雅退出 |

已知的工作树污染物：`apps/web/src/components/pages/content/ProductFolders 2.tsx` 与 `ProductFolders.test 2.tsx` 为未跟踪副本，实测 test 副本与正式文件内容完全相同、组件副本不同。禁止任何 Agent 顺手提交或删除；来源确认由主控处理。

### 1.2 预期

- canonical 成为 Lead 的唯一对外真源，legacy 降级为兼容投影且只读。
- CRM owner、活动、商机、分配、回收、额度和审批形成可审计状态机。
- 托管邮箱具备健康驱动的自动降级与人工可控的替换流程。
- 工程债作为持续门禁归零，而不是留到最后一次性清理。
- 每一次切换都有租户级开关、对账证据和可执行回滚。

### 1.3 生产与本地的数据库形态差异（2026-09-04 实测）

生产只读诊断（GitHub run 33835606741）证实：

| 环境 | canonical | Web legacy |
|---|---|---|
| 本地 | `aivoya` | `aivoya_web`（独立库） |
| 生产 | `aivoya` | **`aivoya`（与 canonical 同库）** |

生产 Web 运行时连的就是 canonical 的 `aivoya`，Web 基线表建在其中，两套 schema 的迁移记录
写在**同一张 `_prisma_migrations` 表**里。阶段一已按此现实调整部署合同（接受共库、改表级验收），
但那只是让发布走得通，不是目标形态。

由此产生一个本阶段必须处理的工作项，归入 program L：

- [ ] **L0：把生产 Web schema 从共享的 `aivoya` 拆到独立数据库。**
  这是不可逆的数据迁移（Company、Contact、Lead、Conversation、Message 等业务表），
  必须停写、完整备份、在脱敏副本上完整演练、并准备可执行回滚后才能做。
  它同时消除了共享 `_prisma_migrations` 带来的迁移互扰，是 L1 之后 canonical 收敛的前置清理。
  在它完成前，任何"整库 schema 零 drift"的断言对生产都不成立——不要在别处依赖该断言。

#### 1.3.1 运行时角色差异（2026-09-05 实测，与库形态是两件事）

上表记录的是**数据库形态**差异。另有一项**角色**差异，此前未被任何计划记录，
而它才是让缺陷在本地完全不可见的原因：

| 环境 | Web 运行时连接角色 | 对 Web legacy 表的权限 |
|---|---|---|
| 本地 | `aivoya_migrator` | 全权限（它就是建表者） |
| 生产 | `aivoya_app` | **无** → `42501 permission denied for table` |

成因：`a0b01974` 引入的 RLS + 最小权限角色是为 canonical 设计的，
而生产 Web legacy 表与 canonical 共库、由 Web migrator 创建，落在那套授权范围之外。
Web legacy **没有 RLS**，所以这是纯表级 GRANT 缺失，不是隔离策略拦截。

后果：任何在本地跑通的运行时权限验证，对生产都**没有证明力**——本地用的是建表角色，
天然拥有一切权限。详见 `project_context/14` §1.1.1 与 §4.9 T8。

由此产生两个本阶段工作项：

- [ ] **D-ROLE-1：把本地 Web 运行时连接角色改为 `aivoya_app`**，与生产一致，
  使运行时权限问题在本地即可复现。改动前需确认本地 `aivoya_app` 已获等价授权。
- [ ] **D-ROLE-2：把角色能力验证纳入常规发布验收**——验“能不能读写”，不是验“在用哪个角色”。
  T8 已在部署链加入幂等 `grant-runtime` 修复与 `ALTER DEFAULT PRIVILEGES`，但那是修复，不是验证。
- [ ] **D-ROLE-3：决定最小权限层是否还要保留。** T8 之后 `aivoya_app` 拥有 public schema 全量
  读写，最小权限已名存实亡。要么补齐它（按表授权、区分读写角色），要么正式取消并简化角色体系。
  当前状态是“形式保留、实质取消”，不应长期停留在这里。

注意：`AIVOYA-STATUS-20260903-LOCAL-CANONICAL-WEB-MIGRATION-POLLUTION-001` 记录的
"本地 canonical 库被误写入三条 Web migration"在本地属于污染，但在生产恰恰是既有正常形态。
处理本地污染时不要把生产当作同一类问题。

### 1.3 必须先裁决的产品冲突

CSV 导入的广场可见性存在明确冲突：旧设计要求导入默认 `HIDDEN`，当前 B2 实现写入 `LISTED`。这是产品语义分歧，不是实现细节。

- [ ] **裁决点 P1：CSV 导入的 Lead 默认是否进入线索广场。** 由用户裁决，写入 ADR 后才允许开始 L1；在此之前 canonical 模型不得预设任一默认值。

其它需要在 F 阶段冻结的裁决：一条 Lead 是否只允许一个 active CRM owner（默认是）、legacy tenant/user 到 canonical UUID 的映射来源、以及未知 owner/区域的处置方式（默认进 quarantine，不猜测）。

## 2. Program 结构

```mermaid
flowchart LR
    F["F 共同基础与合同冻结"] --> L1["L1 canonical Lead 扩展"]
    L1 --> L2["L2 回填与影子双写"]
    L2 --> L3["L3 逐租户切写切读"]
    L3 --> L4["L4 legacy 兼容投影与只读退役"]

    L1 --> C1["C1 owner/活动/任务模型"]
    L3 --> C2["C2 生命周期与商机"]
    C2 --> C3["C3 分配/回收/公海/额度"]
    C3 --> C4["C4 审批与经营报表"]

    F --> M1["M1 邮箱健康信号"]
    M1 --> M2["M2 自动暂停"]
    M2 --> M3["M3 替换申请与预热"]
    M3 --> X["X 受控邮箱 MCP"]

    D["D 技术债持续门禁"] --> F
    D --> L3
    D --> C3
    D --> M3
```

并行与串行规则：

- F 阻塞所有 program 的生产激活。
- M 系列可与 L2 并行；C 数据模型可在 Lead 身份合同冻结后开展，但 CRM 写入激活必须等 canonical Lead 稳定。
- X（MCP）永远最后，且只等 M 的 REST 稳定，不与 L/C 抢窗口。
- D 是横向门禁：lint/test 未归零时，禁止 L3 切读、C3 自动化和 M3 自动替换进入生产。
- **T1（成员管理 UI，§8.5）无依赖，可随时并行**——后端合同已完整，只补前端。
  **T2（租户自助注册）依赖 F 冻结的租户/用户映射合同**，不得在 F 之前开工；
  T2 一旦上线，跨租户越权测试从"无对象可测"变为必测项。

## 3. 价值流边界

| 价值流 | 目标范围 | 非范围 | 暂停条件 |
|---|---|---|---|
| canonical Lead | tenant 内统一 Lead、身份键、用户关系、来源与证据，对外 canonical UUID | CRM 商机、邮件投递、全量 Campaign 重写 | 身份冲突需自动合并、跨租户泄露、对账不稳定 |
| CRM | owner 与个人关系分离、Opportunity 独立建模、分配/转移/回收/额度/审批状态机 | 报价 ERP、合同、回款、客服工单、营销自动化、预测模型、复杂佣金 | canonical Lead 未切稳时只建模型不激活；未知 owner/区域不得猜测 |
| 邮箱自动化 | 健康检查、自动暂停、替换申请、预热、受控 MCP 转发 | 第三方邮箱批量注册、绕过供应商限制、通用 MTA 产品、LLM 自主群发 | 无健康证据不得自动换箱；REST/审计未稳定不得开 MCP |
| 技术债 | 根因修复、lint/test 基线归零、进程优雅退出、密钥版本化 | 借机重构 LinkedIn sidecar、全仓格式化 | 债务 PR 夹带功能变更 |

术语纠正：当前 `spam_phishing` 是**入站内容分类**，不能当作外发邮件的垃圾箱落点或域名声誉信号。后者只能来自受控 seed inbox、MTA feedback loop、Bounce/Complaint 和真实投递反馈。

## 4. F：共同基础与合同冻结

**Files:**
- Create: `docs/architecture/lead-canonical-convergence-adr.md`
- Create: `docs/architecture/crm-domain-contract-adr.md`
- Create: `packages/contracts/src/leads/lead-convergence-flags.ts`

**Produces:** 冻结的语义合同、租户/用户映射策略、ID 策略、feature flag 定义和消费者清单。

- [ ] **Step 1：冻结三项业务语义。** 关系与 owner 不再混用；一条 Lead 只允许一个 active CRM owner；搜索/导入关系允许多人共存。
- [ ] **Step 2：完成裁决点 P1 并写入 ADR。** 未裁决不得进入 L1。
- [ ] **Step 3：定义按租户的四个 flag：** `leadShadowWrite`、`leadCanonicalRead`、`leadCanonicalMutation`、`legacyProjection`。
- [ ] **Step 4：冻结 canonical UUID 为对外 Lead ID。** legacy cuid 仅存在于服务端映射层。
- [ ] **Step 5：盘点全部 Lead ID 消费者。** 至少包括 CampaignAudience、SendJob、Conversation、CRM 360、QuoteTask、AssignmentHistory 和 URL deep link。
- [ ] **Step 6：建立数据对账与切换仪表。** 不允许仅靠人工 SQL 判断切换是否安全。
- [ ] **Step 7：确认迁移流水线同时理解 canonical 与 `aivoya_web`，且不会把 Web migration 应用到 canonical DB。**
- [ ] **Step 8：独立审查后提交 ADR 与 flag 合同。**

**退出条件：** 合同、租户映射、用户映射、ID 策略、CSV 可见性和回滚开关均已成 ADR，无待定字段语义。

**暂停条件：** 找不到 legacy tenant/user 到 canonical UUID 的无歧义映射；下游仍把 Lead ID 当任意字符串且无法增加兼容字段。

## 5. L：canonical Lead 收敛

### 5.1 L1 扩展 canonical 模型

**Files:** `packages/database/prisma/schema.prisma`、新 migration、`packages/database/src/leads/*`、`packages/contracts/src/lead-*`。

新增结构（不复制 legacy `Company+Contact+Lead` 三表形态；canonical Lead 已是公司主体，联系人进 `lead_contact_points`）：

- `desktop_leads` 增加 `square_status`、`square_listed_at`。
- `user_lead_relations`：用户与线索的 SEARCHED/IMPORTED/CLAIMED 关系。
- `lead_identity_keys`：domain/provider 强键与名称+地址候选键分离。
- `legacy_entity_mappings`：`tenant_id, source_system, entity_type, legacy_id, canonical_id, source_fingerprint, mapping_status, mapped_at`。
- 可选 `lead_merge_cases`：冲突隔离与人工决策。

- [ ] **Step 1：先写 strict contract 与 PostgreSQL integration 失败测试。** 覆盖 active CLAIMED 唯一、多 legacy→单 canonical 允许、单 legacy→多 canonical 禁止、跨租户 0 行。
- [ ] **Step 2：实现 schema 与 additive migration。** 所有新表 `ENABLE`+`FORCE ROW LEVEL SECURITY`。
- [ ] **Step 3：实现 RLS 策略。** Lead/身份键/映射表用 tenant-only；用户关系普通写入要求 `user_id = current_actor_id()`；管理员转移与 Worker 回收走专用服务合同或受控 SECURITY DEFINER，不给应用角色任意跨用户更新权。
- [ ] **Step 4：跨租户详情、claim、release 和 legacy ID 解析统一返回 404。**
- [ ] **Step 5：运行 `db:validate`、database 包 unit/integration、typecheck 后提交。**

### 5.2 L2 回填与影子双写

- [ ] **Step 1：对两库做同一时刻只读盘点。** 每租户 Company/Contact/Lead/active relation/owner/CampaignAudience/Conversation 引用数。用户给定的 985 条只能作迁移基线，实施前必须重新只读计数。
- [ ] **Step 2：生成脱敏 manifest。** 计数、最大更新时间、规范化投影 hash、迁移版本。
- [ ] **Step 3：先回填 tenant/user mapping，再回填主体、联系人、来源、证据和用户关系。** legacy `tenantId` 未必是 UUID，必须走显式 map，禁止回退到 `default`。
- [ ] **Step 4：身份匹配规则。** domain/provider identity 为强键；名称+地址只做候选；多个强键指向不同 Lead 进 quarantine。
- [ ] **Step 5：`createdByUserId` 只形成 SEARCHED/IMPORTED 关系，不自动成为 CRM owner。** legacy owner 仅在 WorkspaceMember 能无歧义映射到 ACTIVE Membership 时回填，否则进 `unresolved_owner` 报告。
- [ ] **Step 6：实现 durable outbox。** legacy mutation 与 outbox 在 `aivoya_web` 同事务提交。
- [ ] **Step 7：实现幂等 projector。** 按 `(tenant, operationId, entityType, legacyId, sourceVersion)` 幂等写 canonical；失败进重试与死信。
- [ ] **Step 8：影子期约束。** 用户仍只读 legacy；claim/release 只验证 canonical 结果；搜索 fresh/cache hit/idempotency replay 都必须产生当前用户的 materialization 事件。
- [ ] **Step 9：回填可重复运行。** 相同输入不得生成新 canonical ID 或重复来源行。

### 5.3 L2 对账门禁

按 tenant 运行，必须全部成立：

- 100% legacy Lead 被分类为 mapped、merged 或 quarantined。
- 0 个未知 tenant、0 个跨租户 mapping、0 个 orphan contact/source/relation。
- active CLAIMED 唯一约束无冲突。
- 每条 mapped Lead 的规范化名称、domain、联系人集合、来源集合、关系集合 hash 一致。
- canonical 聚合数量的减少必须对应明确 merge group。
- 重跑回填后行数与 hash 不变。
- RLS 集成测试证明其他 tenant 读取为 0/404、写入被拒。
- shadow projector 无未解释死信，且至少覆盖一个完整业务周期，默认连续 7 天。

### 5.4 L3 切写切读

严格按顺序，每步单独设生产激活门：

1. canonical 列表与详情影子比较。
2. 只读灰度：内部 tenant → 体验 tenant → 小比例生产 tenant → 全量。
3. claim/release 的 canonical 写读同时切换（避免读己之写延迟）。
4. 搜索 materialization。
5. CSV/桌面导入。
6. CampaignAudience、Conversation、CRM 360 等下游逐个改用 canonical UUID。
7. legacy Lead 转只读。

- [ ] **Step 1：每个切换项先在影子模式比较公开 DTO 差异并归零。**
- [ ] **Step 2：切换后立即观察错误率、投影积压、读差异和审计完整性。**
- [ ] **Step 3：任一租户出现差异或积压，先切回 legacy 读源再定位。**

### 5.5 L4 legacy 退役

- [ ] **Step 1：切换完成后反向生成 legacy compatibility projection，供尚未迁移的 Campaign/Conversation 使用。**
- [ ] **Step 2：两个稳定 release 后撤销 legacy 写权限。**
- [ ] **Step 3：最后删除相关代码路径；表保留更长审计窗口，本阶段不物理删除。**

### 5.6 L 回滚策略

- 切读失败：租户 flag 切回 legacy。
- canonical 写已激活：只能在 legacy compatibility projection 无积压后回切；否则先暂停 mutation、补齐投影、再切读源。
- 不回滚已执行的扩展性 migration，使用 forward fix。
- 不删除 canonical 数据，不重新使用 legacy ID 作为公开 ID。

## 6. C：完整 CRM

| 切片 | 内容 | 关键约束 |
|---|---|---|
| C1 基础活动模型 | canonical owner、assignment event、note、task、activity timeline | 复用 canonical `Membership` 与 `AuditEvent`；搜索/导入关系仍只控制「我的线索」视图 |
| C2 生命周期与商机 | Lead lifecycle `NEW → QUALIFIED/DISQUALIFIED → CONVERTED`；Opportunity 独立于 Lead，支持一对多；Pipeline/Stage/StageHistory | 阶段变更要求版本或 `If-Match`；现有 `Lead.stage` 降为兼容投影，不再同时表示验证、活动和商机阶段 |
| C3 负责人 | 管理员分配、销售认领、负责人转移 | claim 成功可创建 owner assignment；SEARCHED/IMPORTED 不自动获得 owner；转移记录 before/after、原因、actor、requestId、版本；下线/休假/无权限成员不可成为 owner |
| C4 公海与自动分配 | PoolPolicy、RegionPool、AssignmentRule、ClaimQuota、HoldingLimit | 规则先做确定性优先级和 round-robin，不引入模型决策；超时基于最后有效活动而非页面浏览；Worker 用 lease、幂等 operation key 和 dry-run |
| C5 审批 | 跨区域转移、延期不回收、额度例外、批量回收 | 请求、决定、执行三者分离；批准不等于执行成功；拒绝与失败均可审计 |
| C6 报表 | stage conversion、owner workload、pool age、SLA breach | 只读事件与快照，不反向修改业务记录 |

CRM owner 引用 `membership_id`（天然含租户成员语义），审计 actor 继续引用 canonical user ID。legacy `WorkspaceMember` 不搬入 canonical，只作行为参考。

## 7. M：邮箱自动化与受控 MCP

### 7.1 责任边界

Aivoya 负责：已验证客户域名或自有邮件子域、mailbox provisioning/凭据托管/配额/暂停/退役/备份、PTR/SPF/DKIM/DMARC/TLS、SMTP/IMAP 健康与 Bounce/Complaint 分类、tenant/user 绑定与密钥版本轮换。

Aivoya 不负责：绕过第三方平台注册限制、未授权域名注册或养号、通过自动换箱绕开投诉/封禁/退订/日限额、用新邮箱继续发送已被 suppression 的收件人。

### 7.2 自动更换状态机

```text
ACTIVE → DEGRADED → PAUSED → REPLACEMENT_REQUESTED → PROVISIONING → WARMING → ACTIVE
```

- [ ] **Step 1：自动化只允许自动进入 `DEGRADED` 与 `PAUSED`。**
- [ ] **Step 2：创建替换邮箱可自动排队，但正式接管发送需要六项同时成立：** 原因证据、域名/DNS 就绪、预热完成、审批或预先批准的租户 policy、thread/from identity 兼容判断、suppression 与投诉与额度继承。
- [ ] **Step 3：任何自动化动作写审计事件，且不得提升发送能力上限。**

### 7.3 X：受控邮箱 MCP

首版只暴露：`mailbox.list`、`mailbox.get_health`、`mailbox.request_provision`、`mailbox.pause`、`mailbox.request_replacement`、`mailbox.get_request_status`。

- 不提供通用 `send_email` 或 `bulk_send`。
- MCP server 不保存凭据、不访问 Prisma、不判断是否更换；验证身份与 tool schema 后调用 canonical REST/service。
- 所有 mutation 要求 tenant、actor、permission、idempotency key、approval receipt 和 audit event。
- 现有 `apps/web/src/server/mcp-streamable-http-client.ts` 只是 Web 侧通用 client，不是邮箱 MCP，不要复用为服务端实现。

## 8. D：技术债治理

- [ ] **Step 1：重新实测债务基线。** Web lint 17 errors/8 warnings、Worker 4 errors 需重跑确认；`providers.test` 12 项与 `ProductFolders.test.tsx` 2 项历史失败需重新验证是否仍存在。
- [ ] **Step 2：修 Worker 优雅退出。** 目标序列：readiness=false → pause intake → stop dispatcher/reconciler → 有期限 drain → close connections → flush → exit 0；超时记录安全错误并 exit 1。当前实现虽监听 SIGTERM/SIGINT，但不显式 `exit(0)`、不处理 `drain()` 返回 false、无总 deadline、不移除 listener、第二次信号直接 `exit(1)`。
- [ ] **Step 3：用真实 child process 发 SIGTERM 验证，并检查在跑 job 的 lease/retry 语义。**
- [ ] **Step 4：密钥治理。** 覆盖 `.env.shared` 历史 key、`admin@szyqai.com` 密码、root SSH、`EMAIL_CREDENTIAL_KEY`；邮箱凭据必须支持带 `keyVersion` 的重加密，避免轮换主密钥后旧密文全部不可读。
- [ ] **Step 5：确认两个 `ProductFolders 2` 未跟踪副本的来源与处置。** 由主控决定保留或删除，Agent 不得自行提交或删除。
- [ ] **Step 6：技术债 PR 不夹带功能变更。** 每个 program 只修自身触达文件；跨域债务单独 PR。

## 8.5 T：租户自助开通与团队管理

> 2026-09-05 由 Owner 提出并归档。触发场景：阶段一 T7 需要第二、第三个测试账号做
> 认领冲突与跨租户隔离验证时，发现当前既没有成员管理 UI，也没有任何创建租户的入口。

### 8.5.1 现状（2026-09-05 实测）

| 能力 | 后端 | 前端 | 结论 |
|---|---|---|---|
| 同租户创建成员 | ✅ `POST /api/v1/members`，`@requirePermission('member.manage')`，功能位与 admin 专属功能已隔离（`ADMIN_ONLY_FUNCTION_IDS`） | ❌ 无页面 | **只缺 UI** |
| 修改成员功能位/状态 | ✅ `PATCH /api/v1/members/:id` | ❌ 无页面 | **只缺 UI** |
| 创建租户 | ❌ 无任何 controller 端点（仅测试文件中存在） | ❌ | **完全缺失** |
| 预置账号运维 | ✅ `db:preset-accounts`（provision/rotate/decommission，argon2，写 audit） | — | 需要 `DATABASE_DIRECT_URL`，仅限运维通道 |

生产当前只有一个租户（SZYQAI，即研发团队自用）。Owner 明确未来需要多租户。

### 8.5.2 目标形态（Owner 描述）

```
公司/团队自助注册 → 第一个账号自动成为该租户的 Admin
                  → Admin 在 UI 中创建、停用、调整团队成员
                  → 租户之间数据完全隔离
```

### 8.5.3 拆分：两块成本差一个量级，不要捆绑

- [ ] **T1：成员管理 UI（小）。** 后端合同已完整，只需前端页面接 `GET/POST/PATCH /api/v1/members`。
  必须遵守既有约束：`integrations`/`billing`/`compliance`/`team` 四个功能位是 admin 专属
  （`ADMIN_ONLY_FUNCTION_IDS`），不得授予普通成员；密码最短 12 位。
  完成后阶段一 T7 的认领冲突验证不再依赖控制台手工调 API。
- [ ] **T2：租户自助注册（大）。** 需要新建租户 provisioning、首个 Admin 授予、
  邮箱验证或邀请码、租户级配额与计费边界、以及注册入口的滥用防护。
  **依赖 F 阶段冻结的租户/用户映射合同**，不得在 F 之前开工。

### 8.5.4 边界与风险

- canonical 的租户 RLS 是真实隔离边界。T2 引入自助注册后，
  **每新增一个租户就新增一次越权面**，跨租户测试从"当前无对象可测"变成必测项。
- 在 T2 完成前，阶段一 §6.2 的"跨租户不可见"只能用**不存在的资源 ID**做部分验证
  （验证返回 404 而非 500 或数据泄露），并在验收记录中标注为部分覆盖。
- T1 不改变任何权限语义，只是把已有后端能力暴露到 UI；T2 改变产品边界，需要产品裁决。

## 9. 建议合同

| 域 | 端点 |
|---|---|
| Lead | `GET /api/v1/leads?view=square\|mine`、`GET /api/v1/leads/:id`、`POST /api/v1/leads/:id/claim`、`POST /api/v1/leads/:id/release`、`POST /api/v1/leads/search-materializations`；既有 import preview/commit 增加 relation outcome |
| CRM | `POST /api/v1/leads/:id/assignments`、`POST /api/v1/leads/:id/transfers`、`POST /api/v1/opportunities`、`PATCH /api/v1/opportunities/:id/stage`、`GET/PUT /api/v1/crm/pool-policies`、`POST /api/v1/approval-requests/:id/decision` |
| 邮箱 | `POST /api/v1/mailbox-provisioning-requests`、`GET /api/v1/mailboxes`、`POST /api/v1/mailboxes/:id/verify`、`POST /api/v1/mailboxes/:id/pause`、`POST /api/v1/mailboxes/:id/replacement-requests` |

统一要求：mutation 带 `Idempotency-Key`；并发更新用版本字段或 `If-Match`；响应不得包含其他用户身份、凭据、provider 原始错误和内部 host。

## 10. 测试梯度

1. 合同/静态：strict Zod、permission mapping、公开 DTO 密钥扫描。
2. 纯单元：归一化、身份匹配、状态机、分配规则、额度、邮件健康决策。
3. 真实 PostgreSQL 集成：约束、partial unique、FK、RLS、审计原子性、20 路并发 claim/transfer。
4. API E2E：session、权限、幂等重放、跨租户 404、版本冲突。
5. 迁移验收：恢复生产脱敏快照，回填两次，对账 hash 与 quarantine 清单。
6. 双轨测试：同一业务操作分别投影 legacy/canonical，比较公开 DTO。
7. 浏览器流程：搜索→我的线索→认领/退回→CRM owner→商机阶段；邮箱 provisioning→健康→暂停。
8. 故障注入：Projector 中断、Redis 重启、Worker SIGTERM、MTA 超时、Bounce webhook 重放。
9. 灰度观察：按 tenant 切换，核对错误率、投影积压、读差异和审计完整性。

最低合并门：相关 workspace unit/integration、`db:validate`、typecheck、lint、build、`git diff --check`。

## 11. Sol/Luna 调度与评审门

| 波次 | 可并行工作 | 文件所有权 | 串行边界 |
|---|---|---|---|
| 0 | Sol 做身份/RLS/迁移设计；Luna 做消费者与合同盘点 | Sol 独占 `schema.prisma`、migration、database store；Luna 独占 contracts 清单与测试矩阵 | ADR 通过后才能写 migration |
| 1 | Sol 实现 Lead schema/RLS/mapping；Luna 实现 strict contracts/api-client | 不允许两者同时改 `lead-import.ts` 或 `schema.prisma` | generate 后 store 才能开始 |
| 2 | Sol 做回填/对账/projector；Luna 做 canonical API 与影子比较 adapter | Web search repository 只能有一个 owner | 回填通过后才启用双写 |
| 3 | Luna 做 Leads UI/client；Sol 做 RLS、并发和迁移独立审查 | `Leads.tsx` 与 lead client 归 Luna；DB/API 安全归 Sol | API 合同 PASS 后才改 UI |
| 4 | Sol 做 CRM domain/automation；Luna 做 CRM API/UI | CRM schema 单写者；Worker automation 单写者 | owner 模型通过后才做自动分配 |
| 5 | 邮箱自动化与 CRM 可并行 | 邮箱 canonical schema/API/Worker 与 CRM 目录完全分开 | MCP 串行等待邮箱 REST 稳定 |
| 持续 | Luna 修局部 lint/test；Sol 处理 shutdown、密钥和发布门禁 | 技术债 PR 不夹带功能变更 | 全绿后才能过生产激活门 |

独立评审规则：

- migration/RLS/tenant/credential 变更由未参与实现的 Sol 复审。
- 合同兼容、UI 行为和错误文案由未参与实现的 Luna 复审。
- 每个切读、自动分配、自动换箱和 MCP mutation 单独设生产激活门。
- 作者不得自签 `PASS`；评审必须包含 exact diff、测试证据、迁移 dry-run、回滚演练和 secrets scan。

## 12. 继续归档，防止本阶段膨胀

以下继续留在 deferred archive，不进入本阶段关键路径：

- 数字人生成侧白边、形象/脚本/时长打磨及 UI 开放。
- 工厂巡礼 Aivo 分支部署、真实 Fal e2e、UI 开放和 Fal request reconciler。
- 中文海报、手册视觉衔接、无生成图占位文案。
- 内容资产同名产品检测、原因级错误码、独立额度监控。
- Aivo Media MCP（与邮箱 MCP 是两个项目）。
- Gmail/Microsoft OAuth、Graph/Gmail API，除非推翻「自建托管邮箱优先」的产品裁决。
- CRM 自定义对象、合同/回款、客服工单、营销自动化、预测模型、复杂佣金。
- 基于 AI 的自动分配或自动商机阶段变更。
- LinkedIn sidecar 重构。
- 本地 canonical DB 的历史 Web migration 污染清理。
- 删除 legacy 表。

### 12.1 明确排除在三个阶段之外的待办

与上面的 deferred archive 不同：这些是**已确认要做、但铭哥明确说不在阶段一/二/三内**的事项。
记在这里是为了不丢，**不是为了排进当前任何一个阶段**。

- **线索入池的邮箱筛选（2026-09-05 记录）。**
  当前入池**不做任何邮箱筛选**，所以线索池中大量记录显示「暂无邮箱」——
  这是正常数据，不是缺陷，不要当异常去排查。
  铭哥确认该筛选后续要做，但**明确不在这三个阶段内**。
  关联背景见 `project_context/14-demo-release-plan-20260904.md` §4.12 T11。
  真要做时需先回答：筛选是入池时拦截，还是入池后打标可过滤？
  已入池的 22,836 条历史数据怎么处理？——这两个都会改变既有数据的可见性，
  不是加个条件那么简单。

- **外部数据商用量的单价与上限规则（2026-09-06 记录）。**
  → **完整记录在 issue https://github.com/hackcrr/aivoya-pro/issues/164，不要关闭它。**

  一句话概括：侧边栏「额度用量」是 provider credit 的求和，
  **系统里没有单价、没有货币、没有任何上限拦截**，
  且它与设置页账单读的 canonical `QuotaBucket` 是**两套互不相干的系统**——
  侧边栏的消耗不扣减账单额度，账单额度耗尽也不阻止继续消耗。

  **铭哥 2026-09-06 明确：不进阶段一/二/三。** 该模块不是本轮引入的，
  排进阶段只会增加工作量、拖慢进度（阶段一已延期两天）。
  现阶段**不定单价规则、不定上限规则**。

  **与 T12 的区别，不要混淆：** T12 修的是「同一份数据反复买」，已完成；
  本条是「买了多少、还能买多少、值多少钱」，**未做**。
  修好前者不代表后者被解决。

#### 12.1.1 全仓扣费路径审计结论（2026-09-06）

**背景。** T12 只审了公司抽屉一个角落。铭哥问「其他会扣费的有没有同类问题潜在发生」，
遂做了一次全仓只读审计（Web / API / Worker / Desktop / 旧版兼容路由），
未启动服务、未调用任何 provider。

**答案：有，而且抽屉不是最危险的地方。** 共 16 处会产生外部费用的路径，
按「无人看管时能烧多少」排，前三条远超抽屉：

| # | 路径 | 触发方式 | 单次最坏调用量 | 主要缺陷 |
|---|---|---|---|---|
| 1 | 线索池「批量验证 / 运行三级验证」 | 用户批量点击 | 约 706 次外部调用（100 条 × 最多 7 次海关核验 + 邮箱/电话核验） | 无新鲜度闸门、无幂等；空结果与失败不记录「已尝试」 |
| 2 | 产品资料视觉解析 | **上传后自动入队** | 约 1500 次视觉调用（500 页上限 × 主模型 2 次重试 + 1 次备用模型） | 任务级重试最多 5 次，若在结果落盘前崩溃可放大到约 7500 次 |
| 3 | Worker 找客户链 | 用户启动工作流后**后台执行** | 15 次嵌套海关搜索，按结果数放大计费 | 失败重试会整链重跑；空结果不进缓存 |
| 12 | 仪表盘「增长建议」 | **打开页面即自动调用模型** | 1 次 | 6 小时闸门只存在进程内存，**每次部署后首次打开就重新花钱**；多标签页/多进程可并发重复 |

**我逐条核实过的（不是转述）：** 第 1 条的 100 条上限确实在前后端都存在，
但前端每次点击生成一个新的幂等键、服务端根本不读它——所以重复点击必然重复付费；
第 2 条 500 页上限属实；第 12 条「打开即调用」属实。
其余条目为审计报告所述，**未逐条复核**，采信前请自行核对。

**共性缺陷，与 T12 修的是同一类：**

1. **打开页面就自动触发**——用户没有意识到在花钱（第 2、12 条，以及邮件后台同步）。
2. **空结果与失败不落状态**——于是每次都当成「没试过」重买（几乎所有条目）。
3. **闸门只在进程内存**——重启即失效（第 12 条、网站补全）。
4. **旧版路由仍挂载**（`aivo-media-api`、`product-analysis-api`），
   当前 UI 不再调用，但接口仍可直接 POST 且结果只存内存，是重复付费后门。

**两个不属于费用、但需要单独知道的：**

- **领英 sidecar** 不消耗 Aivoya 额度，但是非官方接口，有账号被限制/封禁的风险；
  且审批前没有原子占用，并发审批同一条可能重复发送。
- **数字人 / 工厂巡礼** 的 UI 入口确实是 `enabled:false`，当前产品界面不可达；
  **但后端仍接受这两种类型**，只是配置不满足才不继续。
  因此不能对外宣称「接口绝对不可达」——只能说当前 UI 不可达。**不要开启它们。**

**处置：全部只记录，不排进阶段一/二/三**，与本节 §12.1 的裁决一致
（铭哥 2026-09-06：不定单价、不定上限，先把已排的阶段做完）。
本条只回答「哪里可能失控」，**不设计计费体系，也不加上限**——
加上限就是在定规则，而规则铭哥明确说了后面再定。

真要动手时的建议顺序：批量验证 → 产品资料视觉解析 → 后台找客户链 →
搜索主链的失败重买 → 仪表盘自动调用 → 旧版路由下线。

## 13. 阶段入口与交接

### 13.1 进入本阶段的前提

- 阶段一 release 已验收，四处 SHA 对齐。
- 阶段二托管邮箱已形成明确结论（PASS 或已记录 fallback），managed scope 可被三级暂停。
- 裁决点 P1（CSV 导入可见性）已由用户裁决。
- 四条 lane 分别建立独立 stage，不共用一个全局 stage。

### 13.2 本阶段交付

- F 的 ADR 与 feature flag 合同。
- L 的 canonical schema、回填 manifest、对账报告、灰度记录与 legacy 只读证明。
- C 的 owner/商机/分配/审批状态机与报表。
- M 的健康信号、自动降级、替换审批与受控 MCP（若已达门槛）。
- D 的债务归零证据、Worker 优雅退出验证与密钥版本化方案。
