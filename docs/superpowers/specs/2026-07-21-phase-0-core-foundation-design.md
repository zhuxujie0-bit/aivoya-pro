# Aivoya 阶段 0：工程与核心底座设计

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已于 2026-09-19 移除，不要按旧 PATH 强制切回24。

> 状态：待产品负责人审阅
>
> 日期：2026-07-21
>
> 分支：`feat/phase-0-core-foundation`
>
> 上位计划：`docs/backend/implementation-plan.md`

## 1. 目标与边界

阶段 0 建立后续所有业务模块共同依赖的工程、数据、队列、租户与安全骨架。完成后，团队应能在不改动底层约定的前提下继续开发产品知识、媒体生成、搜索线索、邮件活动、分析 Agent 与企业管理能力。

本阶段交付：

- 将现有 Vite/React 前端迁入 npm workspace，保持页面、样式、单文件构建和 HashRouter 行为不变。
- 创建 NestJS API、BullMQ Worker、共享契约、配置、数据库、可观测性和 API 客户端包。
- 建立 PostgreSQL、Redis、MinIO、Mailpit 本地开发环境。
- 建立最小用户、租户、成员、会话、权限、套餐、配额、审计、幂等、任务、Outbox 与系统事件模型。
- 建立租户守卫、权限守卫和 PostgreSQL RLS 双重隔离。
- 提供仅限开发环境的内部登录，生成真实数据库会话。
- 建立健康检查、结构化日志、请求追踪、错误上报、SSE 与可靠任务基线。
- 建立类型检查、Lint、单元测试、集成测试、迁移验证、构建和浏览器冒烟测试 CI。

本阶段不交付：

- 手机验证码、微信扫码、邀请和完整后台企业管理界面；它们在阶段 7 实现。
- 产品知识、媒体生成、搜索、线索、活动、邮箱、分析和 Agent 业务功能。
- 生产环境基础设施编排、Kubernetes、云厂商专用服务和在线支付。
- 将 MinIO 或 Mailpit 当作生产供应商。
- 复用 Voya 的 SQLite/单租户模型、`cookie=valid` 登录方式或静默 Mock 降级。

## 2. 已比较的方案

### 2.1 工程组织

#### 方案 A：保留前端根目录，后端放子目录

优点是迁移少；缺点是根目录职责混杂、锁文件和 TypeScript 配置容易分叉，后续共享契约边界不清晰。

#### 方案 B：npm workspaces 单仓库（采用）

前端、API、Worker 和共享包处于同一仓库、同一根锁文件和统一 CI。它能保持现有前端技术栈，同时让契约、数据库和可观测性成为明确的共享边界。

#### 方案 C：拆分前后端仓库

部署边界清晰，但会引入跨仓库契约发布、版本同步和额外 CI 运维，不适合当前由一个团队快速建立底座的阶段。

### 2.2 租户隔离

#### 方案 A：只在应用层添加 `tenant_id`

实现简单，但漏写过滤条件即可造成跨租户读取，无法满足阶段 0 验收标准。

#### 方案 B：NestJS Guard + PostgreSQL RLS（采用）

应用层验证会话、成员和权限；数据库层在事务中设置租户与执行者上下文，并强制 RLS。两层分别防止 API 越权和查询漏过滤。

#### 方案 C：每租户独立数据库

隔离最强，但迁移、连接池、报表和租户生命周期成本过高，不适合当前规模。

### 2.3 队列可靠性

#### 方案 A：API 直接调用 `queue.add`

实现最快，但数据库已提交而 Redis 投递失败时会丢任务。

#### 方案 B：事务 Outbox + BullMQ + 对账器（采用）

业务数据、后台任务和 Outbox 在同一 PostgreSQL 事务提交；Dispatcher 投递到 BullMQ；Reconciler 从数据库重建丢失队列项。PostgreSQL 是唯一事实源，Redis 可以恢复。

#### 方案 C：纯 PostgreSQL 队列

一致性简单，但会自行承担延迟、重试、并发和 Worker 运维能力，且偏离已锁定的 Redis/BullMQ 技术方案。

### 2.4 运行时基线

采用：

- Node.js 24 LTS；仓库声明 `>=24 <25`。
- npm 11；唯一根 `package-lock.json`。
- TypeScript 5.9。
- NestJS Express adapter。
- Prisma 7 + PostgreSQL adapter。
- PostgreSQL 16、Redis 7。

Node 20 已结束维护；Node 26 尚处 Current 阶段，因此不作为团队基线。开发者可以安装更新版本做本地验证，但 CI 和可重复构建以 Node 24 为准。

## 3. 总体架构

```text
Browser
  ├── HashRouter Web :3344
  ├── REST ─────────────> NestJS API :3355 ──────> PostgreSQL 16
  └── SSE /api/v1/events ─────┘                       │
                                                     ├── business rows
                                                     ├── idempotency
                                                     ├── background jobs
                                                     ├── outbox
                                                     └── system events
                                                                │
                                                Outbox Dispatcher│
                                                                ▼
                                                        Redis 7 / BullMQ
                                                                │
                                                                ▼
                                                             Worker
                                                        ┌───────┴───────┐
                                                        ▼               ▼
                                                     MinIO           Mailpit
```

核心原则：

- PostgreSQL 是业务状态、任务状态、Outbox、死信和 SSE 事件的唯一事实源。
- Redis/BullMQ 是可重建的执行队列，不保存唯一业务事实。
- API 不直接把任务投递到 Redis，只在事务内写 Outbox。
- Worker 从数据库读取真实输入；BullMQ payload 只携带稳定标识和契约版本。
- 所有租户业务操作都在设置了事务级租户上下文的数据库事务中运行。
- 前端只能通过生成的类型化 API client 访问后端。
- 生产环境未配置依赖时明确失败，不返回演示数据。

## 4. 仓库结构

```text
.
├── apps/
│   ├── web/                    # 现有 Vite/React 前端
│   ├── api/                    # NestJS REST、SSE、鉴权和 Guard
│   └── worker/                 # BullMQ processor、dispatcher、reconciler
├── packages/
│   ├── contracts/              # 浏览器安全的 Zod DTO、事件和任务契约
│   ├── config/                 # 环境配置解析与启动校验
│   ├── observability/          # 日志、请求上下文、错误上报接口
│   ├── provider-sdk/           # 阶段 0 只定义供应商接口
│   ├── database/               # Prisma schema、生成客户端和事务助手
│   └── api-client/             # 前端 fetch/SSE 类型化客户端
├── prisma.config.ts
├── docker-compose.yml
├── package.json
├── package-lock.json
└── tsconfig.base.json
```

workspace 按依赖顺序声明：`contracts`、`config`、`observability`、`provider-sdk`、`database`、`api-client`、`web`、`api`、`worker`。

约束：

- 根目录只负责工作区、统一工具和编排，不承载应用代码。
- 只允许一个根锁文件，不在 workspace 内生成独立 lockfile。
- Node 包使用 ESM、`NodeNext` 和 ES2023；Web 使用 bundler resolution 和 ESNext。
- workspace 之间通过包名引用，不允许跨包相对导入源码。
- 构建先生成 Prisma client 和共享包，再构建应用。

## 5. 前端迁移与兼容性

现有前端文件使用 `git mv` 迁入 `apps/web`，避免丢失历史。

必须保持：

- 3344 是 Aivoya 前端唯一开发端口，并开启 `strictPort`。
- `base: './'` 不变。
- `inspectAttr()`、`react()`、`viteSingleFile()` 插件及顺序不变。
- HashRouter 路径、页面组件、样式、字体和静态资源行为不变。
- 生产单 HTML 文件构建能力不变。
- 现有 13 个页面路径均可直接访问、刷新和返回。

新增：

- `VITE_API_BASE_URL`，本地默认指向 `http://localhost:3355/api/v1`。
- `@aivoya/api-client` 负责请求、Zod 响应校验、统一错误、`Idempotency-Key` 和 SSE 续传。
- `@aivoya/contracts` 只能包含浏览器安全代码，不导出 Node、Prisma 或密钥相关内容。

阶段 0 不强制把现有 Mock 页面改成真实业务页面，但新的后端调用不得静默回退到 Mock。

## 6. API 与 Worker 边界

### 6.1 API

`apps/api` 使用 NestJS Express，监听 3355：

- 全局前缀 `/api/v1`，精确排除 `/health/live` 与 `/health/ready`。
- 开发 CORS 只允许 3344，支持凭据 Cookie。
- 负责认证、会话、租户/权限守卫、幂等命令、查询、SSE 和业务事务。
- 不执行长任务，不直接调用 BullMQ `queue.add`。
- 不直接依赖 Mailpit；MinIO/Mailpit 失败不阻断阶段 0 API readiness。

阶段 0 路由：

- `GET /health/live`
- `GET /health/ready`
- `POST /api/v1/dev/login`
- `POST /api/v1/auth/logout`
- `GET /api/v1/me`
- `GET /api/v1/events`
- 仅测试环境使用的测试任务提交/查询路由

`/api/v1/dev/login` 和测试任务路由在生产模块图中完全不注册，生产请求得到 404；不能仅依靠运行时返回 403。

### 6.2 Worker

`apps/worker` 是普通 TypeScript/BullMQ 进程，不创建 Nest HTTP 应用。一个构建产物通过 `WORKER_ROLES` 启用：

- `processors`：消费 BullMQ 任务。
- `outbox`：领取并发布 Outbox。
- `reconciler`：修复 PostgreSQL 与 Redis 状态分叉。

Worker 不导入 API 模块，只依赖共享包。每个处理器必须：

- 接受带版本的 Zod 任务契约。
- 从 PostgreSQL 加载真实输入。
- 在租户事务中执行。
- 支持 `AbortSignal` 和软超时。
- 使用业务唯一键防止重复副作用。
- 持久化开始、心跳、结束、错误分类和尝试次数。

阶段 0 提供 `system.test.echo.v1` 测试任务，结果表以 `job_id UNIQUE` 证明重复执行不会产生重复结果。

## 7. 身份、会话与权限

### 7.1 最小身份模型

阶段 0 的用户是全局主体，成员和权限属于租户：

- `users`：规范化邮箱、显示名、状态、开发凭据哈希、区域设置和版本。
- `tenants`：slug、名称、状态、时区、区域设置、创建人和版本。
- `memberships`：租户、用户、成员状态和版本；`tenant_id + user_id` 唯一。
- `sessions`：用户、活动租户、活动成员、token digest、过期/撤销、IP/UA 哈希。
- `permissions`：全局稳定权限字典。
- `roles`：租户级角色定义。
- `role_permissions`：角色到权限。
- `membership_roles`：成员到角色。

预置角色为 `tenant_admin`、`sales`、`reviewer`。业务代码只检查权限 key，不检查角色名，以便阶段 7 自定义角色。

### 7.2 会话

- 登录生成 256-bit 随机 opaque token。
- Cookie 保存原 token；数据库只保存 SHA-256 digest。
- HTTP 开发 Cookie 名 `aivoya_session`；HTTPS 使用 `__Host-aivoya_session`。
- Cookie 为 `HttpOnly`、`SameSite=Lax`、`Path=/`；HTTPS 增加 `Secure`，不设置 Domain。
- 每个 session 固定一个活动 tenant/membership；将来切换租户时必须轮换 token。
- 每次请求重新验证用户、租户和成员状态；`last_seen_at` 最多每五分钟更新一次。

### 7.3 开发登录

请求体：`email`、`password`、可选 `tenantSlug`、可选 `remember`。

启用条件同时满足：

- `APP_ENV=development`
- `DEV_LOGIN_ENABLED=true`

生产环境若设置 `DEV_LOGIN_ENABLED=true`，应用拒绝启动。开发凭据使用 Argon2id 哈希；错误响应不区分用户不存在或密码错误。有多个成员关系而未指定租户时返回 409。成功后设置 Cookie 并返回 204。

### 7.4 请求上下文和守卫顺序

AsyncLocalStorage 的 `RequestContext` 包含：

- `requestId`
- `traceId`
- `source`
- `actorId`
- `tenantId`
- `membershipId`
- `sessionId`
- `permissions`

执行顺序：请求上下文 → session/auth → tenant → permission → tenant transaction → audit/outbox。

## 8. PostgreSQL RLS

### 8.1 范围

全局表不带 `tenant_id`：`users`、`sessions`、`permissions`、权益定义、套餐版本和安全事件。

租户表必须带 `tenant_id`：成员、角色映射、订阅、配额、用量流水、审计、幂等、后台任务、Outbox、系统事件和后续全部业务表。

`tenants` 是全局根表，但租户面向查询按 `id` 应用 RLS。

### 8.2 规则

- 所有租户表执行 `ENABLE ROW LEVEL SECURITY` 与 `FORCE ROW LEVEL SECURITY`。
- Runtime 数据库角色不是表 owner，且无 `BYPASSRLS`。
- 租户索引以 `tenant_id` 为首列。
- 父子表使用包含 `tenant_id` 的复合外键，阻止跨租户引用。
- 原始 SQL 必须参数化，并同时显式带 `tenant_id` 条件；RLS 是最后防线，不代替清晰查询。

### 8.3 事务上下文

每个租户数据库操作必须位于 Prisma interactive transaction 内，并使用事务级设置：

```sql
SELECT set_config('app.tenant_id', $1, true);
SELECT set_config('app.actor_id', $2, true);
SELECT set_config('app.request_id', $3, true);
```

第三个参数必须为 `true`，使配置只在当前事务有效，防止连接池复用造成上下文泄漏。

数据库角色：

- `aivoya_owner`：NOLOGIN，对象所有者。
- `aivoya_migrator`：执行迁移。
- `aivoya_app`：API runtime，无 `BYPASSRLS`。
- `aivoya_worker`：Worker runtime，无 `BYPASSRLS`。
- 管理/BYPASS 角色不提供给普通 API 或 Worker。

RLS 策略、触发器和角色授权使用 Prisma migration 中的显式 SQL，并在真实 runtime role 下集成测试。

## 9. 套餐、权益与配额

模型：

- `entitlement_definitions`：全局功能/配额定义。
- `plans`：不可变套餐版本。
- `plan_entitlements`：套餐版本中的权益和限制。
- `tenant_subscriptions`：租户当前合同套餐及有效期。
- `quota_buckets`：租户、权益、周期、限制快照、已用和预留。
- `usage_ledger`：不可变用量流水。

用量流水动作：`RESERVE`、`COMMIT`、`RELEASE`、`ADJUST`。

约束：

- `tenant_id + operation_key` 唯一，防止重复扣量。
- 更新配额前对 bucket 执行 `FOR UPDATE`。
- 套餐版本发布后不可修改；租户订阅保存当时版本。
- 限制值写入 bucket 快照，历史结算不受新套餐影响。
- 流水不可更新或删除；纠错通过新的 `ADJUST` 行完成。
- 配额变更、业务对象和审计/Outbox 必须位于同一事务。

阶段 0 只建立通用模型和测试用权益，不实现合同后台页面。

## 10. 审计、安全事件与不可变数据

`audit_events` 是租户级合规审计，包含 actor、操作、资源、请求、前后摘要、结果和时间。敏感变更必须在同一业务事务中写审计；审计写入失败则业务事务失败。

`security_events` 是全局认证安全事件，通过受控 security-definer 函数写入，用于无法获得租户上下文的登录失败等事件。

不可变表包括：

- `usage_ledger`
- `audit_events`
- `job_attempts`
- `dead_letter_entries`

数据库触发器阻止 UPDATE/DELETE；应用修正通过追加新事件完成。

## 11. 幂等请求

幂等能力只应用于创建任务、扣配额、发送消息等显式命令，不做无法掌控事务边界的全局透明拦截器。

`idempotency_requests` 字段：租户、scope、key、actor、请求哈希、状态码、安全响应体、白名单响应头、原始请求 ID、创建和过期时间。

唯一约束：`tenant_id + scope + idempotency_key`。

语义：

1. `Idempotency-Key` 为 1–128 个可打印 ASCII 字符。
2. 认证和 Zod 校验后，对 method、route template、canonical JSON body 和 content type 计算 SHA-256。
3. 幂等行、业务修改、任务、Outbox 和成功响应在同一事务提交。
4. 相同 actor 和相同请求重放原 status/body，并返回 `Idempotency-Replayed: true`。
5. 相同 key 但 actor 或请求哈希不同，返回 `409 IDEMPOTENCY_KEY_REUSED`。
6. 并发相同请求通过唯一索引串行；等待超过 5 秒返回 `409 IDEMPOTENCY_IN_PROGRESS` 和 `Retry-After: 1`。
7. 回滚和未处理 5xx 不保存结果，可安全重试。
8. 默认保留 7 天；永久副作用同时使用业务唯一键。
9. 不记录 Authorization、Cookie、原始 key 或敏感正文。

响应体最多保存 64 KiB，只回放 `Location`、`ETag` 等明确白名单响应头。

## 12. 后台任务、Outbox 与死信

### 12.1 持久任务

`background_jobs` 保存：租户、类型、业务 key、状态、generation、resource version、请求人、关联 ID、尝试次数、进度、安全结果/错误、心跳和时间。

状态：`ACCEPTED`、`QUEUED`、`RUNNING`、`SUCCEEDED`、`DEAD`、`CANCELLED`、`BLOCKED`。

唯一约束：`tenant_id + type + business_key`。

`job_attempts` 保存每次执行；重试耗尽后追加 `dead_letter_entries`。BullMQ failed set 只是运维缓存，不是唯一死信源。

### 12.2 Outbox

`outbox_events` 保存：

- destination：`QUEUE`、`SYSTEM_EVENT`、`BOTH`
- event type、schema version、aggregate、dedupe key
- internal payload 与显式脱敏的 public payload
- `PENDING`、`CLAIMED`、`DISPATCHED`、`DEAD`
- available time、attempts、lease owner/until、last error、dispatch time

Dispatcher 使用 `FOR UPDATE SKIP LOCKED` 每批领取 100 条，租约 30 秒。BullMQ job ID 为 `{backgroundJobId}-{generation}`。

正常流程：

1. API 事务创建 `background_jobs(ACCEPTED)`、Outbox 和幂等响应。
2. Dispatcher 投递 BullMQ；成功后把 Outbox 标为 `DISPATCHED`、Job 标为 `QUEUED`，并追加系统事件。
3. Worker 读取 PostgreSQL 输入，条件更新为 `RUNNING`；终态重复投递 no-op。
4. 状态变更和后续 Outbox 在同一事务提交。
5. Reconciler 每 60 秒修复缺失队列、过期心跳和失效租约。

### 12.3 重试与恢复

- 默认最多 5 次，指数退避 1/2/4/8 秒并带 jitter。
- 429、超时、网络和 provider 5xx 可重试。
- 校验、权限、配置和明确业务拒绝不可重试。
- 软超时 30 秒；处理器接受 `AbortSignal`。
- Worker 本地并发默认 4，部署级上限 16。
- Outbox 失败指数退避，最高 5 分钟；20 次或 24 小时后进入 `DEAD/BLOCKED` 并告警，不删除数据。
- 人工重试必须授权并审计，增加 generation，保留旧 attempts。

必须覆盖的崩溃窗口：

- DB 提交前崩溃：全部回滚。
- DB 提交后、入 Redis 前崩溃：租约到期重投。
- 入 Redis 后、标记 Outbox 前崩溃：确定性 job ID 去重。
- Redis 数据丢失：Reconciler 从 PostgreSQL 重建非终态任务。
- Worker 崩溃：BullMQ 锁和 DB 心跳恢复，业务唯一键防止重复结果。

## 13. 系统事件与 SSE

`system_events` 是面向客户端的安全事件流，不等同于内部 Outbox、合规审计或阶段 5 的分析事件。

字段：递增 `stream_id`、event UUID、tenant、visibility、target actor、name、schema version、aggregate、resource version、public payload、request/correlation/causation/actor、发生/发布/过期时间。

写入必须经过 `EventStore.append()`。它在分配 stream ID 前取得固定 PostgreSQL advisory transaction lock，保证游标顺序与提交发布顺序一致，避免并发事务造成断线续传漏事件。

`GET /api/v1/events`：

- 使用会话 Cookie，不允许 query token。
- 支持 `Last-Event-ID`；页面刷新可使用 `?cursor=`。
- 两种 cursor 同时存在且不同则返回 400。
- 先建立专用 PostgreSQL `LISTEN`，再读取 cursor 后事件，避免订阅窗口漏事件。
- `NOTIFY` 只负责唤醒，事件正文始终从表查询。
- 每批 100，单次最多重放 10,000 条。
- cursor 过期返回 `409 EVENT_CURSOR_EXPIRED`；积压过大返回 `409 EVENT_BACKLOG_TOO_LARGE`。
- 默认保留 7 天；15 秒 heartbeat；55 分钟主动重连。
- 每 60 秒重新验证 session/membership。
- 每用户最多 5、每租户 100、每实例 500 个连接。
- 慢客户端超过 10 秒或积压超过 256 帧/1 MiB 时断开，并从 cursor 恢复。
- 语义为至少一次；客户端按 `eventId` 去重、按 `resourceVersion` 防止状态倒退。
- RLS 之外再显式过滤 tenant/actor；internal payload 永不进入 SSE。

## 14. Docker Compose

Compose 只包含本地依赖，不把 Web、API 和 Worker 镜像混入基础设施文件。

| 服务 | 版本 | 本机端口 | 关键配置 |
|---|---|---:|---|
| PostgreSQL | 16 alpine | 127.0.0.1:5432 | named volume、UTF-8、角色分离 |
| Redis | 7 alpine | 127.0.0.1:6379 | AOF everysec、noeviction |
| MinIO | 稳定 release | 127.0.0.1:9000/9001 | 私有 bucket、path style |
| Mailpit | 稳定 release | 127.0.0.1:1025/8025 | 仅本地邮件捕获 |

规则：

- 服务使用独立 backend network、named volumes 和 `restart: unless-stopped`。
- 凭据从环境变量注入，仓库只提供无效示例值。
- PostgreSQL、Redis、MinIO、Mailpit 均配置 healthcheck。
- MinIO init 容器幂等创建 `aivoya-dev` 私有 bucket。
- Redis key prefix 为 `aivoya:{APP_ENV}`，不用 Redis DB 编号隔离环境。
- CI 使用 digest 固定镜像；本地文件保持可维护的稳定版本标签。
- 生产环境不使用这些默认凭据或 Mailpit。

## 15. 配置

`packages/config` 在启动时使用 Zod 严格解析配置，缺少必填项或生产出现危险配置时立即失败。日志只能输出配置项名称和安全摘要，不输出密钥值。

主要配置：

- 应用：`NODE_ENV`、`APP_ENV`、`SERVICE_NAME`、`PORT`、`APP_VERSION`、`LOG_LEVEL`、`TRUST_PROXY`、`WEB_ORIGIN`
- 数据库：`DATABASE_URL`、`DATABASE_DIRECT_URL`、pool、statement/readiness timeout
- Redis：`REDIS_URL`、`BULLMQ_PREFIX`、并发、重试、锁和超时
- Outbox：batch、poll、lease、最大尝试和最大年龄
- Reconciler：执行间隔与任务过期时间
- 幂等：TTL、响应大小和等待时间
- SSE：保留期、batch、最大重放、heartbeat 和最大连接寿命
- S3：endpoint、region、bucket、access key、secret、path style
- SMTP：host、port、secure、user、password
- Sentry：DSN、environment、release、trace sample rate
- 安全：`DEV_LOGIN_ENABLED`

开发 `.env.example` 只提供不可用于生产的示例值；`.env`、密钥和本地同步材料必须被 Git 忽略。

## 16. 日志、追踪与错误上报

使用 Pino JSON 日志和 AsyncLocalStorage。

标准字段：

- 基础：timestamp、level、service、environment、version/git SHA、message
- HTTP：request ID、method、route template、status、duration
- 身份：tenant ID、actor ID
- 链路：trace、span、correlation、causation
- Job：job ID、BullMQ ID、type、queue、generation、attempt
- Error：type、code、message、stack

规则：

- 只接受合法 UUID/ULID 的 `X-Request-ID`，否则生成新值，并始终回传。
- API → Outbox → Worker 持久传播 request/tenant/actor/correlation。
- 同一异常只在全局边界记录一次；中间重试为 warn，终态失败为 error。
- 禁止记录 Authorization、Cookie、密码、密钥、邮件正文、上传正文、完整请求体和原始 Idempotency-Key。
- Redaction 同时使用敏感路径黑名单和允许字段白名单，并有自动化测试。

错误上报通过 `ErrorReporter` 接口：

- 默认 Noop；只有存在 `SENTRY_DSN` 才加载 Sentry。
- `sendDefaultPii=false`，`beforeSend` 二次清理 headers、cookie、body、邮件和密钥。
- 捕获未处理 5xx、uncaught exception/rejection 和 Worker 终态失败。
- 不上报预期 4xx 和每次中间重试。
- 无 DSN 时零网络请求；关闭时最多 flush 2 秒。

## 17. 健康检查与优雅关闭

### 17.1 API

`GET /health/live` 只判断进程和事件循环，不查询依赖。依赖故障时仍返回 200。

`GET /health/ready` 每项 750ms、总计 2s：

- PostgreSQL 可查询且 migration 版本匹配：强依赖。
- Redis 默认 degraded 但不阻断 API，因为任务已持久化到 Outbox；可用配置改为阻断。
- MinIO/Mailpit 只报告状态，不阻断阶段 0 API。
- 只返回依赖名称、状态和延迟，不暴露地址、凭据或堆栈。

### 17.2 Worker

Worker readiness 强依赖 PostgreSQL 和 Redis，任一不可用即不就绪。

### 17.3 关闭

- API 停止接收新请求，通知并关闭 SSE，最后关闭数据库连接。
- Worker pause，最多等待 30 秒；未完成任务依靠锁和心跳恢复。
- Dispatcher 停止领取 Outbox，等待或释放租约。
- 第二次终止信号立即退出。

## 18. CI 与测试分层

### 18.1 根命令

- `npm run dev`：只启动 Web 3344，保持现有使用习惯。
- `npm run dev:web`、`dev:api`、`dev:worker`：分别启动。
- `npm run dev:all`：并行启动三个应用。
- `npm run lint`、`typecheck`、`test`、`test:integration`、`build`。
- `npm run db:generate`、`db:migrate`、`db:deploy`、`db:validate`。
- `npm run infra:up`、`infra:down`、`infra:wait`。

### 18.2 单元测试

不启容器，覆盖：

- Guard 和权限判定。
- 配额 reserve/commit/release 状态机。
- 幂等哈希和重放判定。
- Job 状态机、退避与错误分类。
- Zod 契约版本。
- 日志脱敏与错误上报过滤。

### 18.3 集成测试

Testcontainers 启动 PostgreSQL 16、Redis 7、MinIO 和 Mailpit。每个并行进程使用独立数据库；迁移由 migrator 执行，RLS 测试使用非 superuser runtime role。

覆盖：

- 两租户 CRUD、关联、aggregate 和 raw SQL 隔离。
- 连接池复用不泄漏租户上下文。
- 配额边界、并发和重复 operation key。
- 幂等顺序重放与 20 路并发重放。
- Outbox 原子性、投递租约和两个 Dispatcher 并发。
- Redis 清空、Worker kill、Dispatcher 崩溃窗口恢复。
- SSE 实时、重放、并发发布顺序、游标过期和跨租户隔离。
- MinIO bucket、Mailpit SMTP 和配置契约。

### 18.4 浏览器测试

Playwright 对现有全部 HashRouter 页面做冒烟测试，验证：

- 3344 启动。
- 直接访问每个 hash 路径。
- 刷新、前进、后退。
- 单文件生产构建加载。
- 页面无致命 console error。

### 18.5 CI 门禁

Pull request：

1. lockfile/Node 版本验证。
2. Lint、format check、typecheck、unit tests。
3. Prisma generate 与空库 migrate deploy。
4. PostgreSQL/Redis/MinIO/Mailpit 集成测试。
5. Web build 和 13 页面 smoke。
6. workspace 全量 build。

main/nightly 增加：

- `docker compose up --wait` 真实 API + Worker smoke。
- Redis、Worker、API kill/restart 故障注入。
- 上一版本数据库快照向前迁移。
- Compose 持久化和端口绑定验证。

## 19. 验收矩阵

| 域 | 完成条件 |
|---|---|
| Workspace | 单根 lockfile；Node 24 CI；共享包和三个应用可独立构建 |
| Web | 3344 严格端口；13 个 HashRouter 页面、样式、单文件构建无回归 |
| API | 3355；live/ready 语义正确；生产不存在 dev/test 路由 |
| 会话 | 开发登录写真实会话；Cookie 只存 opaque token；登出撤销会话 |
| 权限 | admin/sales/reviewer 只能执行已有权限；业务代码不依赖角色名 |
| 租户 | 两租户在 ORM、relation、aggregate、raw SQL、SSE、缓存中零串读 |
| RLS | 所有租户表 FORCE RLS；runtime role 无 bypass/DDL；连接池上下文不泄漏 |
| 配额 | 并发边界不超扣；重复 operation key 不重复扣；ledger 不可变 |
| 幂等 | 顺序与 20 路并发重复只生成一个对象；key/body 冲突返回 409 |
| Outbox | 业务提交后即使 Redis/进程故障也不会静默丢任务 |
| Worker | 测试任务可消费；重试、超时、DLQ、人工恢复和审计完整 |
| 恢复 | Redis 丢失可从 DB 重建；Worker/Dispatcher 崩溃不重复副作用 |
| SSE | Last-Event-ID 可续传；并发不漏事件；跨租户为零；慢客户端可恢复 |
| 审计 | 敏感变更与审计同事务；不可变表无法更新/删除 |
| 日志 | request + tenant + actor + job 可串联；秘密与正文不出现 |
| 健康 | DB down 时 API ready 503/live 200；Redis down 时 Worker ready 503 |
| Compose | 四服务一条命令启动；只绑定 loopback；重启数据保留；bucket 幂等 |
| CI | Lint、类型、单元、集成、迁移、构建、浏览器 smoke 全部通过 |

## 20. 实施顺序

详细任务计划在本设计审阅通过后单独生成。实施依赖顺序固定为：

1. 仓库安全检查、分支基线和 Node/npm 版本约束。
2. npm workspaces 与无行为变化的 Web 迁移。
3. 共享 contracts/config/observability 基础包。
4. Compose 与数据库角色初始化。
5. Prisma 7、迁移框架和核心身份/租户 schema。
6. session、开发登录、ALS、Guard 与 RLS。
7. 套餐、配额、审计和不可变流水。
8. 幂等命令基础设施。
9. 持久任务、Outbox、BullMQ Worker 和 Reconciler。
10. system events 与 SSE。
11. 健康、日志、Sentry 和优雅关闭。
12. 全量集成、故障注入、Playwright 和 CI 门禁。

每个任务必须采用测试驱动：先提交失败测试，再实现最小代码使其通过；任务结束后分别进行规格符合性审查和代码质量审查。多 Agent 实施按依赖顺序进行，避免多个 Agent 同时修改共享 schema、锁文件或根配置。

## 21. 明确不允许的实现

- 生产构建注册 `/dev/login` 或测试任务端点。
- 以客户端提交的 `tenant_id` 或 `actor_id` 作为可信上下文。
- API 事务完成后再“尽力”写审计、Outbox 或配额流水。
- API 直接调用 `queue.add` 代替 Outbox。
- 使用 Redis Pub/Sub 作为 SSE 唯一事件源。
- 使用 Prisma 管理用户连接做 RLS 验证。
- 使用 session cookie 明文、可预测 token 或数据库明文 token。
- 只在 repository 方法中手工过滤租户而不启用 FORCE RLS。
- 自动修改已发布套餐版本或不可变 ledger/audit 行。
- 将密钥、Cookie、请求正文或邮件正文写入日志/Sentry。
- 依赖未配置时静默返回 Mock 成功。
- 改变 3344 前端端口、HashRouter、`base: './'` 或现有单文件构建行为。
- 把本地同步脚本、审阅草稿、密钥、数据库卷或临时审计文件提交到仓库。

## 22. 审阅后产物

本设计获得确认后，将生成：

- `docs/superpowers/plans/2026-07-21-phase-0-core-foundation.md`
- 按 2–10 分钟原子步骤拆分的测试驱动任务。
- 每个任务的精确文件、命令、预期失败、实现、验收和提交信息。
- Agent 执行顺序、任务级规格审查、代码质量审查和最终全分支审查。
