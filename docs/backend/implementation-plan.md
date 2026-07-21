# Aivoya 统一后端实施计划 V2

## 一、总体目标

将 `aivoya` 建设为唯一业务系统和数据源。Voya、AIVO 仅作为代码和能力参考，不作为独立生产服务运行。

核心约束：

- 现有 Vite/React 前端保持不变，3344 仅运行 Aivoya 前端。
- 新增 NestJS 后端，开发端口固定为 3355。
- 使用 npm workspaces 统一管理前端、API、Worker 和共享包。
- 基础设施保持云厂商中立：PostgreSQL、Redis、S3 兼容存储、Docker。
- 所有业务数据从第一天起携带 `tenant_id`。
- 阶段 0 建立最小租户、会话、权限和配额骨架；阶段 7 再完成生产级登录与企业管理。
- 阶段 1–6 只能用于开发、测试和内部试运行，阶段 7 完成后才能正式开放生产用户。

## 二、目标工程结构

```text
aivoya/
├── apps/
│   ├── web/                 # 现有 Vite/React 前端，端口 3344
│   ├── api/                 # NestJS REST API、SSE、Webhook，端口 3355
│   └── worker/              # BullMQ 后台任务
├── packages/
│   ├── contracts/           # Zod DTO、枚举、共享 API 类型
│   ├── api-client/          # 前端类型化 API Client
│   ├── provider-sdk/        # 第三方服务适配接口
│   ├── config/              # 环境变量校验、共享配置
│   └── observability/       # 日志、追踪、指标
├── prisma/
│   ├── schema.prisma
│   ├── migrations/
│   └── seed/
├── infrastructure/
│   ├── docker-compose.yml
│   ├── docker/
│   └── reverse-proxy/
└── docs/backend/
```

开发服务：

- Web：`http://localhost:3344`
- API：`http://localhost:3355/api/v1`
- PostgreSQL、Redis、MinIO、Mailpit 仅开放给本机或 Docker 内网。
- 生产环境只暴露统一 HTTPS 域名，通过反向代理分发 Web、API 和 SSE。

## 三、公共技术规范

### 数据与多租户

- PostgreSQL 作为唯一关系型数据源。
- Prisma 负责 Schema、迁移和大部分数据访问。
- 报表、全文搜索及 `pgvector` 使用参数化 SQL。
- 所有业务表包含 `tenant_id`。
- NestJS Tenant Guard 与 PostgreSQL RLS 双重隔离。
- 后台跨租户操作必须使用单独的管理角色，并写入审计日志。
- Mock 数据只能进入本地开发 Seed，不得进入生产数据库。

### API

统一前缀：`/api/v1`

统一规则：

- 请求与响应使用共享 Zod Schema。
- 时间使用 ISO 8601 UTC。
- 列表接口使用 cursor 分页。
- 所有写操作记录 `request_id`、`tenant_id`、`actor_id`。
- 创建任务、发送消息和扣减配额必须携带 `Idempotency-Key`。
- 长任务通过 SSE 返回进度，并支持 `Last-Event-ID` 断线续传。
- 前端只能通过生成的类型化 API Client 调用后端。

### 后台任务

Redis + BullMQ 处理：

- 文件解析
- 产品知识提取
- 图片、视频、数字人生成
- 客户搜索
- 线索验证
- 邮件发送
- IMAP 收信
- 分析聚合
- Agent 工作流

任务必须具备：

- 唯一业务幂等键
- 最大重试次数
- 指数退避
- 超时控制
- 死信队列
- 人工重试
- 任务日志
- 配额扣减与失败补偿

数据库提交与任务投递采用事务 Outbox，避免数据已提交但任务未进入队列。

### 第三方适配器

业务模块不能直接调用第三方 SDK，统一通过 Provider 接口：

- `ObjectStorageProvider`
- `LlmProvider`
- `ImageGenerationProvider`
- `VideoGenerationProvider`
- `DigitalHumanProvider`
- `LeadSearchProvider`
- `LeadEnrichmentProvider`
- `EmailVerificationProvider`
- `EmailSenderProvider`
- `InboxSyncProvider`
- `CrmProvider`
- `SocialChannelProvider`

供应商密钥使用 AES-GCM 加密，只允许服务端解密，API 永不返回明文。

## 四、阶段实施顺序

### 阶段 0：工程与核心底座

#### 目标

建立后续所有模块共同依赖的工程、数据、队列、租户和安全骨架。

#### 实施内容

1. 将现有前端迁入 `apps/web`，保持全部页面、样式和 HashRouter 行为不变。
2. 创建 NestJS API、Worker 和共享包。
3. 建立 Docker Compose：PostgreSQL、Redis、MinIO、Mailpit。
4. 建立 Prisma Schema 和迁移流程。
5. 建立最小身份模型：`users`、`tenants`、`memberships`、`sessions`、`roles`、`permissions`。
6. 提供仅限开发环境的内部登录，生成真实数据库会话。
7. 建立 Tenant Guard、Role Guard 和 PostgreSQL RLS。
8. 建立最小配额模型：套餐、权益、当前用量、不可变用量流水。
9. 建立审计日志、Outbox、幂等请求和系统事件表。
10. 建立结构化日志、健康检查、请求追踪和错误上报。
11. 配置类型检查、Lint、单元测试、构建和 Prisma 迁移验证 CI。

#### API

- `GET /health/live`
- `GET /health/ready`
- `POST /api/v1/dev/login`
- `POST /api/v1/auth/logout`
- `GET /api/v1/me`
- `GET /api/v1/events`

`/dev/login` 在生产构建中必须完全禁用。

#### 完成标准

- 3344 前端正常运行，3355 API 正常运行。
- Worker 可消费测试任务。
- 两个租户无法读取对方数据。
- 重复幂等请求不会产生重复数据。
- 数据库提交后的 Outbox 事件不会丢失。
- 所有后续数据模型都能取得可信的 `tenant_id` 和 `actor_id`。

### 阶段 1：产品知识与内容底座

#### 目标

把产品资料库和内容资产从 Mock 页面转成真实、可追溯、可版本管理的数据系统。

#### 数据模型

- `products`
- `product_files`
- `file_uploads`
- `parse_jobs`
- `knowledge_entries`
- `knowledge_evidence`
- `knowledge_versions`
- `asset_folders`
- `content_assets`
- `brand_profiles`
- `generation_records`

七维知识分类：事实证据、能力优势、客户收益、适用角色、应用场景、限制条件、可信度。

#### 实施内容

1. 完成 S3 分片上传、断点续传和签名下载。
2. 校验文件类型、大小、哈希和租户路径。
3. 接入文档、图片、视频元数据解析。
4. 使用 OpenAI-compatible LLM 提取七维知识。
5. 每条知识绑定原始文件、页码、时间点或文本证据。
6. 支持人工修订、标记存疑、删除、恢复和版本回滚。
7. 实现产品列表、详情和知识完成度。
8. 实现内容文件夹、内容资产和引用关系。
9. 支持价值主张、邮件、LinkedIn 文案、WhatsApp 文案和产品介绍等文本内容生成。
10. 记录模型、提示词、输入知识、输出内容、人工修改和资产引用。

#### API

- `/api/v1/products`
- `/api/v1/products/:id`
- `/api/v1/products/:id/files`
- `/api/v1/products/:id/parse`
- `/api/v1/products/:id/knowledge`
- `/api/v1/products/:id/versions`
- `/api/v1/uploads`
- `/api/v1/assets`
- `/api/v1/asset-folders`
- `/api/v1/content/generate-text`

#### 完成标准

- 产品页面不再读取 Mock 产品。
- 上传后可看到真实解析进度。
- 每条 AI 知识都能追溯到证据。
- 人工修订优先于 AI 结果。
- 刷新页面后产品、知识和内容仍然存在。
- 跨租户不能读取文件或签名下载地址。

### 阶段 2：AIVO 媒体能力

#### 目标

将 AIVO 的图片、视频和数字人能力提前接入 Aivoya，并统一到内容资产与配额体系。

#### 实施内容

1. 复用 AIVO 的长任务、SSE、对象存储和生成供应商经验。
2. 接入商品图、场景替换、抠图、放大、换色和海报等图片生成与编辑能力。
3. 接入图生视频、营销短视频、分镜生成、视频状态查询、合成与导出。
4. 接入 TTS、音色选择或克隆、数字人口播和长视频切片。
5. 每个生成任务统一进入 BullMQ。
6. 任务提交时预占配额，成功后结算，失败后自动补偿。
7. 输出自动进入内容资产，并保留来源产品和生成参数。
8. 限制远程媒体域名，防止 SSRF。
9. 文件下载和导出使用短期签名 URL。

#### API

- `/api/v1/media/image-jobs`
- `/api/v1/media/video-jobs`
- `/api/v1/media/digital-human-jobs`
- `/api/v1/media/jobs/:id`
- `/api/v1/media/jobs/:id/cancel`
- `/api/v1/media/jobs/:id/retry`
- `/api/v1/media/exports`

#### 完成标准

- Worker 重启后任务可恢复。
- SSE 断开后可以继续查看任务状态。
- 重复提交不会重复扣减配额。
- 失败任务完成配额补偿。
- 生成结果自动进入对应租户的内容资产。
- 供应商密钥缺失时返回明确配置错误，不返回假结果。

### 阶段 3：搜索与线索

#### 目标

将客户搜索、线索池、验证和评分转为真实数据闭环。

#### 数据模型

- `search_jobs`
- `search_sources`
- `companies`
- `contacts`
- `lead_sources`
- `lead_evidence`
- `verification_results`
- `lead_scores`
- `lead_stage_history`
- `lead_imports`
- `dedup_records`

#### 实施内容

1. 复用 Voya 的 Provider Registry、缓存、评分和去重思路。
2. 首批接入 Outscraper/Google Maps、Apollo 和可配置邮箱验证供应商。
3. 保存原始来源、证据、采集时间和供应商许可信息。
4. 对公司、域名、邮箱、电话和联系人进行标准化。
5. 实现企业与联系人归并，防止重复线索。
6. 实现电话状态、邮箱可达性和反向业务或海关证据三级验证。
7. 实现可信度、成熟度和触达优先级评分。
8. 支持 CSV 导入、错误报告和批量验证。
9. 实现线索阶段及完整变更历史。

#### API

- `/api/v1/search-jobs`
- `/api/v1/search-jobs/:id`
- `/api/v1/search-jobs/:id/results`
- `/api/v1/leads`
- `/api/v1/leads/imports`
- `/api/v1/leads/:id`
- `/api/v1/leads/:id/verify`
- `/api/v1/leads/batch-verify`
- `/api/v1/leads/:id/stage`

#### 完成标准

- 同一公司和联系人不会被重复创建。
- 搜索结果能够解释来源和匹配理由。
- 未配置供应商时明确报错。
- 线索验证结果有时间和供应商记录。
- 搜索和验证消耗均进入用量流水。
- 客户搜索和线索池页面不再依赖 Mock 数据。

### 阶段 4：活动与邮件闭环

#### 目标

完成“内容→模板→审批→自动发送→收信→回复”的邮件闭环。

#### 数据模型

- `channel_accounts`
- `templates`
- `template_versions`
- `template_approvals`
- `campaigns`
- `campaign_audiences`
- `campaign_steps`
- `send_jobs`
- `send_attempts`
- `conversations`
- `messages`
- `attachments`
- `suppression_entries`
- `unsubscribe_events`

#### 实施内容

1. 复用 Voya 的 SMTP、IMAP、Gmail OAuth 和 Unibox 代码。
2. 支持通用 SMTP/IMAP 与 Gmail OAuth。
3. 模板采用不可变版本。
4. 模板批准时保存允许变量、受众条件、渠道、发送时段、每日上限和有效期。
5. 模板批准范围内允许自动发送。
6. 修改正文、变量、受众或节奏后必须重新审批。
7. 实现时区发送、每日配额和邮箱账号限速。
8. 实现退信、退订、重复发送和失败重试。
9. IMAP 同步消息并通过 `Message-ID` 去重。
10. 将入站回复关联到联系人、线索和活动。
11. AI 可以生成回复建议，但首次回复默认要求人工确认。
12. LinkedIn、WhatsApp 此阶段只支持内容和名单导出。

#### API

- `/api/v1/channel-accounts`
- `/api/v1/channel-accounts/:id/test`
- `/api/v1/templates`
- `/api/v1/templates/:id/approve`
- `/api/v1/templates/:id/revoke`
- `/api/v1/campaigns`
- `/api/v1/campaigns/:id/start`
- `/api/v1/campaigns/:id/pause`
- `/api/v1/campaigns/:id/logs`
- `/api/v1/conversations`
- `/api/v1/conversations/:id/messages`
- `/api/v1/conversations/:id/reply`

#### 完成标准

- 撤销模板后未发送任务立即停止。
- 重复任务不会重复发送邮件。
- 收件箱重复同步不会产生重复消息。
- 退订联系人不能再次进入发送队列。
- 配额不足时活动暂停并产生审核项。
- 活动和统一回复页面完全使用真实数据。

### 阶段 5：分析与 Agent 编排

#### 目标

建立可信分析数据和可恢复的 Agent 工作流。

#### 数据模型

- `business_events`
- `daily_metrics`
- `funnel_snapshots`
- `attribution_records`
- `workflows`
- `workflow_versions`
- `agent_runs`
- `agent_steps`
- `review_items`
- `agent_evidence`

#### 实施内容

1. 所有业务模块发布可信服务端事件。
2. Worker 聚合增长漏斗、渠道表现、国家市场热力、内容采用率、回复率、询盘和成交归因。
3. 报表不得依赖前端上报的金额、发送数或配额。
4. Agent 采用 Plan、Execute、Observe、Review、Continue/Stop 持久化状态机。
5. 每个步骤记录输入、输出、模型和供应商、成本与配额、证据、执行者、重试次数和审核状态。
6. 支持停止、继续、失败恢复和人工接管。
7. 超出模板范围、低置信度、高投诉风险、配额不足、供应商结果冲突或证据不足时必须转入审核。

#### API

- `/api/v1/analytics/overview`
- `/api/v1/analytics/funnel`
- `/api/v1/analytics/channels`
- `/api/v1/analytics/markets`
- `/api/v1/analytics/attribution`
- `/api/v1/analytics/export`
- `/api/v1/workflows`
- `/api/v1/agent-runs`
- `/api/v1/agent-runs/:id/stop`
- `/api/v1/agent-runs/:id/retry`
- `/api/v1/review-items`
- `/api/v1/review-items/:id/approve`

#### 完成标准

- 仪表盘和分析页面只显示服务端可信数据。
- Worker 重启不会丢失 Agent 状态。
- 停止运行后不能继续产生外部副作用。
- Agent 的每个结论可以追溯到输入和证据。
- 两次处理同一业务事件不会重复计入分析指标。

### 阶段 6：扩展渠道

#### 目标

在邮件闭环稳定后增加其他获客和客户管理渠道。

#### 推荐顺序

1. WhatsApp Business
2. LinkedIn 自动化供应商
3. HubSpot CRM
4. 企业微信
5. 海关数据
6. 其他 CRM 或社媒渠道

#### 实施要求

- 每个渠道必须实现独立 Provider Adapter。
- 每个渠道必须支持连接测试、健康状态、速率限制和审计。
- LinkedIn 必须配置账号风险保护和暂停策略。
- WhatsApp 必须支持模板审核、号码状态和 Webhook 验签。
- CRM 同步必须有字段映射、冲突策略和增量游标。
- 渠道异常不能阻塞邮件和其他正常渠道。

#### 完成标准

- 新渠道不修改核心活动和会话数据模型。
- 供应商切换不影响前端 API。
- Webhook 重放不会重复创建消息或状态。
- 单个渠道故障可以独立熔断和恢复。

### 阶段 7：生产级身份、租户和管理能力

#### 目标

将阶段 0 的最小租户骨架升级为可正式开放的企业 SaaS 管理系统。

#### 实施内容

1. 接入阿里云或兼容短信供应商，实现验证码发送、频率限制、风险控制和验证码哈希存储。
2. 接入微信公众号参数二维码、扫码状态、微信回调验签、OpenID/UnionID 绑定和首次扫码手机号绑定。
3. 建立 HttpOnly Cookie、短期访问会话、可撤销刷新会话、设备记录、会话注销和全部设备下线。
4. 完成成员邀请、成员停用、角色调整、数据与任务转交、席位限制和租户切换。
5. 完成合同生效时间、到期时间、席位以及搜索、验证、AI、媒体、发送和存储配额。
6. 完成企业、用户、套餐、配额、供应商、模型健康、审计、任务和死信恢复管理后台。
7. 删除生产环境中的开发登录入口。
8. 完成隐私、数据导出、账号注销和数据保留策略。

#### API

- `/api/v1/auth/sms/send`
- `/api/v1/auth/sms/verify`
- `/api/v1/auth/wechat/qrcode`
- `/api/v1/auth/wechat/status`
- `/api/v1/auth/wechat/callback`
- `/api/v1/auth/sessions`
- `/api/v1/tenants/current`
- `/api/v1/tenants/:id/members`
- `/api/v1/tenants/:id/invitations`
- `/api/v1/entitlements`
- `/api/v1/usage`
- `/api/v1/admin/tenants`
- `/api/v1/admin/users`
- `/api/v1/admin/providers`
- `/api/v1/admin/audit`
- `/api/v1/admin/jobs`

#### 生产发布门禁

- 开发登录在生产环境不存在。
- 手机验证码与微信回调通过真实环境验证。
- 所有页面已移除隐式 Mock 降级。
- RLS、RBAC 和跨租户安全测试全部通过。
- 配额与合同到期策略生效。
- 用户、供应商和系统操作均有审计记录。
- 隐私政策、用户协议和数据处理说明已完成法律审核。

## 五、测试与质量标准

### 自动化测试

- 单元测试：权限、评分、配额、模板变量、节奏、去重、补偿和归因。
- 集成测试：Testcontainers 启动 PostgreSQL、Redis、MinIO、Mailpit。
- Provider 契约测试：正常、超时、限流、认证失败、异常响应。
- E2E：Playwright 覆盖主要业务闭环。
- 迁移测试：空库升级、版本升级、失败回滚。
- 安全测试：跨租户、越权、SSRF、恶意上传、Webhook 伪造和密钥泄漏。
- 并发测试：重复发送、配额扣减、任务重试和 Outbox 消费。

### 性能基线

- 普通 API P95 小于 500ms。
- 仪表盘聚合 P95 小于 1.5s。
- 列表接口必须分页，禁止无上限全表返回。
- 媒体、搜索和发送任务不得阻塞 API 进程。
- Worker 数量可以水平扩展。

## 六、GitHub 交付方式

审核通过后：

1. 本文件作为正式实施基线。
2. 生成 `docs/backend/task-checklist.md`，按阶段拆分可勾选任务和依赖关系。
3. 不提交临时审计脚本、本地同步文稿或任何密钥。
4. 提交到 `aivoya-pro/main`。
5. 同步相同提交到 `GenEngine-Traffic-Cloud/main`。
6. 推送后校验两个远程仓库的 `main` SHA 完全一致。
