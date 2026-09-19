# Winston 反馈诊断汇总（2026-09-03）

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已于 2026-09-19 移除，不要按旧 PATH 强制切回24。

本文汇总 P-01～P-13 的 13 份 Codex Luna 只读诊断日志。每份日志均取 `tokens used` 之后最后一份完整输出，并在当前 checkout 重新抽查其 `path:line`。日志诊断基于提交 `593779d…`，本次复核基于提交 `be23780…`；下文引用均已换成当前提交的 repo 相对路径与当前行号。除读取日志、源码和配置键的脱敏状态外，未连接外部服务、未调用 provider、未读写数据库、未运行测试，也未复制任何凭据或敏感配置值。

## 1. 总览

| 编号 | 模块 | 结论一句话 | 置信度 | 性质 |
|---|---|---|---|---|
| P-01 | 产品资料上传 | JPG/PDF 均受支持；当前本地公网 S3 签名端点是不可路由占位配置，可共同导致浏览器直传失败，但截图对应运行时根因仍需网络、任务与 quota 证据确认。 | 中（格式/配置高，截图归因 0.55） | 需运行时确认 |
| P-02 | 线索池 CSV 导入 | Dialog 会读并解析 CSV，但父页面丢弃解析结果，只做 GET 刷新；legacy 与 canonical 两套导入后端均未被当前按钮调用。 | 高（0.99） | 前端未接线 |
| P-03 | 手动添加客户网址 | 结构化前端和 Web API 的既定合同都要求绝对 HTTP(S) URL；裸域名自动补全只存在于 legacy 路径。 | 高（0.99） | 设计约束 |
| P-04 | Analytics / Agents | Analytics 仅活动总览、Agents 仅审核队列部分使用真实数据，其余核心图表、状态卡、编排与任务流仍为硬编码或定时模拟。 | 高（0.99） | 前端未接线｜后端缺失 |
| P-05 | 客户 360 / ImportYeti | ImportYeti 的 slug、贸易统计和 enrichment 在搜索结果到持久化线索详情之间断裂；深度贸易详情又依赖无 TTL、无租户维度的进程缓存。 | 高（0.95） | 数据链断裂 |
| P-06 | Unibox 邮件发送 | 无有效 `customerHandle` 时前端直接阻断而不发请求；有合法邮箱后才进入 legacy Web SMTP 链，真实 SMTP、账号和路由状态需运行时确认。 | 高（前端 0.98；运行时 0.60） | 数据链断裂｜需运行时确认 |
| P-07 | 会话邮箱展示 | 发件邮箱已从 IMAP 入库并进入 DTO/adapter，但线程 Header 完全未渲染；“Email · 未知”的“未知”是语言，不是邮箱。 | 高（0.99） | 前端未接线 |
| P-08 | 联系人名回退 | Unibox 的联系人名回退链不包含公司名，且 truthy 的“待补全联系人”哨兵会阻断继续回退。 | 高（0.99） | 数据链断裂 |
| P-09 | 查看客户 360 | 两个入口都只裸跳 `/leads`；已有 `leadId` 在前端 adapter 丢失，目标页也不消费 URL/state，无法定位当前线索。 | 高（0.99） | 前端未接线｜数据链断裂 |
| P-10 | 消息翻译 | 按钮仅切换本地 state；实时 DTO、数据库、API、provider 与缓存均无译文链，缺译文时还错误显示“已翻译”。 | 高（0.99） | 后端缺失 |
| P-11 | 会话星标 | 点击 handler 与当前会话绑定存在，但星标只是组件内 `Set`，没有 DTO/API/数据库持久化；即时不高亮仍需浏览器确认。 | 高（持久化 0.99；即时视觉 0.65） | 后端缺失｜样式 |
| P-12 | AI Lead Discovery CTA | 启用态白字深绿底无同色或遮罩问题；禁用态整按钮 `opacity-50` 导致低对比度，是当前唯一静态可确认风险。 | 中（0.75） | 样式｜需运行时确认 |
| P-13 | 企业邮箱接入 | 六类选项均复用可执行的通用 SMTP preset；Gmail/Microsoft OAuth 未实现，真实 DNS/TCP/TLS/SMTP AUTH 与逐供应商收发未被代码或 fake 测试证明。 | 中高（代码 0.90；真实连通 0.50） | 后端缺失｜需运行时确认 |

## 2. 逐题诊断

### 2.1 P-01 产品资料上传失败

**现象**：JPG 上传失败，同批 PDF 也显示统一的“没有读取成功”类文案。

**当前调用链**：`UploadPanel.onFiles()` 串行执行上传、建 Product、绑定 ProductFile、启动 parse、轮询 Job；上传 client 依次调用 `POST /uploads`、`POST /uploads/:id/parts`、浏览器直连签名 URL `PUT`、`POST /uploads/:id/complete`，随后 canonical API 创建解析任务并由 worker 消费。

**根因判断**：当前代码明确接受 PDF/JPG/JPEG，不支持“JPG 格式本身有缺陷”的判断。当前本地 `.env` 的 `S3_PUBLIC_ENDPOINT` 是不可路由占位地址；API 又专门使用该 endpoint 生成浏览器签名 URL，因此运行时若加载这份配置，PDF/JPG 会在共同的浏览器 PUT 阶段失败。仓库另有 2026-09-02 的历史生产证据：上传、建 Product、绑定文件成功，失败在 `product.parse` quota bucket 缺失；当前代码已把该错误映射为 `PRODUCT_PARSE_NOT_ENTITLED`。两者是不同阶段的触发条件，不能互相替代，更不能据静态代码断言截图当前生产根因。

**path:line 证据**：格式白名单见 `apps/web/src/components/pages/products/UploadPanel.tsx:21`、`apps/api/src/uploads/file-inspection.ts:37-51`；四步上传与浏览器直传见 `apps/web/src/lib/products/client.ts:293-341`；JPG/PDF MIME 映射见 `apps/web/src/lib/products/client.ts:344-354`；公网 signer 与内部 S3 client 分离见 `apps/api/src/uploads/uploads.module.ts:59-72`；上传到解析的 UI 链见 `apps/web/src/components/pages/products/UploadPanel.tsx:125-158`；parse quota 预留见 `apps/api/src/products/products.service.ts:196-269`，错误映射见 `apps/api/src/products/products.errors.ts:20-24`；历史生产事实见 `docs/superpowers/specs/2026-09-02-web-cloud-integration-baseline-design.md:20-24`。本地配置只记录脱敏分类：`PHASE_ONE_ENABLED` 已启用、内部 endpoint 为 loopback、公网 endpoint 为不可路由占位，位置分别为 `.env:11`、`.env:23`、`.env:261`。

**配置/数据前置条件**：API 实际加载的环境、浏览器到公网 S3 的 DNS/TLS/CORS/ETag、MinIO bucket、当前租户 `product.parse` entitlement、worker `processors` role 与 job/outbox 状态必须同时成立。

**已有测试与缺口**：已有 PDF/JPG 声明与魔数测试 `apps/api/src/uploads/file-inspection.test.ts:100-146`、multipart API 测试 `apps/api/src/uploads/uploads.e2e.test.ts:90-167`、Web 上传 client 测试 `apps/web/src/lib/products/client.test.ts:91-122`、JPG attach 合同 `apps/web/src/lib/products/client.test.ts:301-326`、worker PDF/JPG extractor 测试 `apps/worker/src/extractors/extractor-registry.test.ts:266-280` 与 `apps/worker/src/extractors/extractor-registry.test.ts:399-426`。缺少浏览器到真实公网 S3 的 PUT/CORS/ETag、真实 JPG/PDF 全链、无效公网 endpoint 的启动期 fail-fast，以及当前租户 quota/worker 消费验收。

**静态无法确认项**：截图来自哪一环境；实际进程是否加载该 `.env` 或另有注入；失败发生在签名 PUT、complete、parse acceptance 还是 worker；线上 quota 与 job 状态。

### 2.2 P-02 CSV 导入不落库

**现象**：选择 CSV 后 UI 报“成功导入/已接收”，刷新后线索池没有新增记录。

**当前调用链**：按钮只打开 Dialog；`FileReader.readAsText()` 在浏览器把每行解析为 `Lead[]`；Dialog 调用 `onImport(leads)`；父页面只清空选择、回到第 1 页、调用 `refreshLeadPage()`，该刷新是 GET `/api/v1/leads/page`。

**根因**：前端丢弃了实际 `Lead[]`，没有上传 client、POST、preview/commit 或 service 调用。后端同时存在 Web legacy 单步 `POST /api/v1/leads/imports` 和 canonical `apps/api` 两阶段 preview/commit，但当前 UI 谁都没接。次级缺陷是模板没有邮箱，而 legacy 分页强制联系人邮箱非空；即使接错到 legacy import，也可能“写入但列表看不到”。手写 `split(',')` 还不支持 CSV 引号内逗号。

**path:line 证据**：本地 parser 与 `FileReader` 见 `apps/web/src/components/pages/leads/ImportCsvDialog.tsx:25-79`，模板及 `email: null` 见 `apps/web/src/components/pages/leads/ImportCsvDialog.tsx:11-12`、`apps/web/src/components/pages/leads/ImportCsvDialog.tsx:43-45`；父回调丢弃数据只刷新见 `apps/web/src/pages/Leads.tsx:1005-1013`；legacy 路由及持久化循环见 `apps/web/src/server/search-leads-api.ts:939-940`、`apps/web/src/server/search-leads-api.ts:1586-1617`；canonical 两阶段合同见 `apps/api/src/leads/leads.controller.ts:34-58`；分页邮箱过滤见 `apps/web/src/server/search-leads-prisma-repository.ts:1188-1192`。

**配置/数据前置条件**：必须先决定 canonical 两阶段合同还是 legacy 单步合同；canonical 需要 session、tenant、`lead.manage` 和 canonical PostgreSQL，legacy 需要 Vite embedded runtime 及其 Web Prisma 数据库。`VITE_API_BASE_URL` 决定请求实际到哪一套后端。

**已有测试与缺口**：legacy import 有 `apps/web/src/server/search-leads-api.test.ts:2241` 附近覆盖，canonical 有 `apps/api/src/leads/leads.e2e.test.ts:35-70` 的 preview/commit；`apps/web/src/pages/Leads.test.tsx:48` 只验证入口存在。缺少 Dialog 文件选择/拖拽、标准 CSV parser、UI→canonical import、导入→落库→分页可见、缺邮箱策略与重复导入幂等测试。

**静态无法确认项**：运行时 API base、数据库指向与权限；反馈 CSV 的真实列结构、编码、是否含邮箱/引号字段；当前数据库是否已有被列表过滤的导入记录。

### 2.3 P-03 公司网址裸域名被拒

**现象**：公司网站输入裸域名时提示“请输入有效的 http 或 https 链接”。

**当前调用链**：`ManualCustomerDialog.save()` 先执行前端 `validate()`；通过后 `createManualCustomer()` POST `/api/v1/leads`；Web legacy API 的结构化 body 再经 `parseManualCustomerBody()` 与 `normalizeOptionalUrl()` 校验，然后 repository 以归一化 domain 去重并保存。

**根因**：这是当前前后端一致执行的设计约束，而非偶发校验 bug。前端 `new URL()` 和后端 `new URL()` 都要求绝对 HTTP(S) URL。自动补 `https://` 只在 legacy flat body 与通用 `normalizeUrl()` 中存在，结构化 UI 路径不使用它，形成同一产品不同入口策略不一致。

**path:line 证据**：表单 URL 类型与 placeholder 见 `apps/web/src/components/pages/leads/ManualCustomerDialog.tsx:122-133`；提交前校验见 `apps/web/src/components/pages/leads/ManualCustomerDialog.tsx:75-91`，绝对 URL 校验与中文错误见 `apps/web/src/components/pages/leads/ManualCustomerDialog.tsx:194-212`；结构化 client 见 `apps/web/src/lib/search-leads/client.ts:107-133`；后端结构化解析与严格 URL 校验见 `apps/web/src/server/search-leads-api.ts:4351-4419`；legacy 裸域补全见 `apps/web/src/server/search-leads-api.ts:4395-4404`；repository 保留 website、派生 domain 并按 domain 去重见 `apps/web/src/server/search-leads-prisma-repository.ts:750-811`。

**配置/数据前置条件**：无 provider 或网络依赖；若产品决定接受裸域名，应由服务端统一归一化为绝对 HTTPS URL，避免下游 website enrichment 收到不可直接 fetch 的裸域。

**已有测试与缺口**：前端危险协议测试见 `apps/web/src/components/pages/leads/ManualCustomerDialog.test.tsx:87-99`；后端拒绝非 HTTP(S) 见 `apps/web/src/server/search-leads-api.test.ts:405-429`；legacy 裸域补全见 `apps/web/src/server/search-leads-api.test.ts:492-517`。缺少结构化前端/API 的裸域政策测试及 canonical contract 一致性测试。

**静态无法确认项**：反馈是否来自当前这个唯一中文错误入口；线上 bundle 是否对应当前提交；目标域名是否真实可达不属于现有格式校验范围。

### 2.4 P-04 Analytics / Agents / 任务流 Mock 数据

**现象**：Analytics 图表与 Agents 状态/任务流看起来实时，但数字长期固定或循环变化。

**当前调用链**：Analytics 页面只有 `CampaignPerformance` 在 mount 时调用 `listCampaigns()`；时间范围只改 state 并做 250ms opacity 过渡。趋势、漏斗、渠道、归因、市场、A/B 与闭环卡使用本地常量。Agents 页面从 Campaign API 拉真实 pending review；8 张运行卡、编排节点/边、任务日志则来自本地数据文件和定时器。canonical AgentRun API 与表存在，但 `/agents` 不读取它。

**根因**：真实/演示数据混排，视觉“LIVE”、动画和定时插入没有对应运行时事件源；多数 Analytics 聚合 API 尚未形成可供页面消费的合同。不是 provider 缺失后的显式 fallback，而是组件无条件载入 fixture。

**path:line 证据**：范围切换与假导出见 `apps/web/src/pages/Analytics.tsx:40-60`，真实活动区入口见 `apps/web/src/pages/Analytics.tsx:101-112`；固定日期/seed 见 `apps/web/src/components/pages/analytics/TrendChart.tsx:37-41`，硬编码漏斗见 `apps/web/src/components/pages/analytics/CompareFunnel.tsx:25-34`；真实 Campaign 只在 mount 取一次见 `apps/web/src/components/pages/analytics/CampaignPerformance.tsx:31-52`。Agent 固定指标和日志池见 `apps/web/src/components/pages/agents/data.ts:23-32`、`apps/web/src/components/pages/agents/data.ts:54-72`；2.5 秒模拟插入见 `apps/web/src/components/pages/agents/TaskLog.tsx:27-45`；固定编排与 2.2 秒动画见 `apps/web/src/components/pages/agents/OrchestrationCanvas.tsx:16-38`、`apps/web/src/components/pages/agents/OrchestrationCanvas.tsx:83-90`；真实审核队列见 `apps/web/src/pages/Agents.tsx:64-98`；真实 AgentRun 入口存在于 `apps/api/src/agent-runs/find-customers.controller.ts:37-60`，canonical 表见 `packages/database/prisma/schema.prisma:513-525`。

**配置/数据前置条件**：真实活动区依赖 Web runtime 的数据库和 actor；真实 Agent 状态需要定义 AgentRun/BackgroundJob/Review 的查询合同、租户范围、时间窗与刷新机制。没有数据时应显示空态，而不是回退为未标识的 mock。

**已有测试与缺口**：Campaign 聚合、API DTO 与后端指标已有 `apps/web/src/components/pages/analytics/campaign-aggregates.test.ts:57`、`apps/web/src/server/campaign-api.test.ts:110`、`apps/web/src/server/campaign-metrics.test.ts:29` 附近覆盖。缺少 Analytics 页面、时间范围、Agents 页面、状态卡、编排、任务流及真实 AgentRun 消费测试。

**静态无法确认项**：当前数据库的 Campaign/Review/AgentRun 数量；线上是否另有反向代理或 API 未在 checkout；业务希望展示“演示数据”还是隐藏未接通模块。

### 2.5 P-05 客户详情未展示已导入的 Yeti 数据

**现象**：搜索阶段看得到公司画像或贸易信息，进入线索池客户 360 后为空，深度贸易区域可能长期显示旧值。

**当前调用链**：ImportYeti response 被规范化为 `importYetiSlug`、`tradeStats` 并进入搜索结果/`SearchJob.resultsJson`；搜索过程中先 upsert Company/Lead，再把 enrichment profile 与 tradeStats 合并到本次 `resultCompany`；线索池随后重新从 Company/Contact/Lead 读取并组装 Drawer；Drawer 只有拿到 slug 才调用 `/api/v1/companies/:slug/trade-detail`，该接口重新请求 ImportYeti 并先查进程内 cache。

**根因**：当前仓库只有 `ImportYeti` 概念，没有独立 `Yeti` 模块。最可能的“Yeti 数据”是 ImportYeti 海关贸易数据。Company schema 虽有 `importYetiSlug`，但 `companyData()` 和 merge 写映射没有写它；`tradeStats` 根本不在 Company 表。enrichment 在首次 upsert 后只作用于内存 `resultCompany`，没有第二次持久化。深度详情缓存是以 slug 为唯一 key 的全局 `Map`，无 TTL、tenant、版本或导入失效机制。canonical discovery 虽另存 raw evidence/trade snapshot，当前 legacy Leads/Drawer 没有投影读取。

**path:line 证据**：ImportYeti 规范化入口见 `apps/web/src/server/search-leads-api.ts:2440-2470`；Company 字段见 `apps/web/prisma/schema.prisma:145-169`，缺失写映射见 `apps/web/src/server/search-leads-prisma-repository.ts:851-896`，读取只能恢复 slug 而不能恢复 tradeStats 见 `apps/web/src/server/search-leads-prisma-repository.ts:1014-1036`；enrichment 只合入临时结果见 `apps/web/src/server/search-leads-api.ts:1133-1205`。Drawer 的 slug gate 与按需请求见 `apps/web/src/components/pages/search/CompanyDrawer.tsx:123-175`，贸易区渲染见 `apps/web/src/components/pages/search/CompanyDrawer.tsx:502-515`；无 TTL 全局 cache 与命中短路见 `apps/web/src/server/search-leads-api.ts:2506-2508`、`apps/web/src/server/search-leads-api.ts:2566-2589`；canonical trade snapshot 落点见 `packages/database/src/discovery/search-orchestration-shadow-store.ts:78-81`。

**配置/数据前置条件**：需要明确“已导入”指搜索结果快照、legacy Company/Lead，还是 canonical discovery evidence；运行时还依赖 ImportYeti key/base URL、目标 slug、Web 进程生命周期与租户数据库。若快照是事实源，Drawer 不应默认再次付费拉取；若 live provider 是事实源，应定义 TTL、刷新、隔离与来源时间。

**已有测试与缺口**：provider 贸易统计与详情已有 `apps/web/src/server/search-leads-api.test.ts:1043-1175`；详情 view-model 有 `apps/web/src/components/pages/search/task3-real-data-workflow.test.ts:94-161`。缺少 Company upsert 保留 slug/tradeStats、enrichment 持久化、搜索→线索池→Drawer 全链、缓存 TTL/租户/失效、canonical snapshot→客户 360 投影测试。

**静态无法确认项**：反馈客户具体数据在哪套表/哪个 SearchJob；运行时 slug、provider response、cache 是否已污染；“Yeti”是否是业务方对另一个数据源的简称。

### 2.6 P-06 Unibox 邮件发不出

**现象**：确认发送后邮件没有发出，界面可能同时显示“待补全联系人”与“Email · 未知”。

**当前调用链**：AI 模式下 `requestSend()` 打开人工确认 Dialog；确认后 `doSend()` 先检查 `selectedConv.customerHandle`；通过后调用 `sendConversationReply()` POST `/api/v1/conversations/:id/reply`；Vite 将其交给 Web embedded `emailRuntime`；`ConversationService` 读取持久化会话并校验角色/可回复性；Email transport 同步执行 Nodemailer `sendMail()` 后回写 SendAttempt、Message 与 Conversation。

**根因**：首要静态根因是收件地址数据链。Email 会话的 `customerHandle` 不含 `@` 时，前端直接 toast 并 return，后端完全不被调用；“Email · 未知”只是 `language` 展示，不是发送门。前端只用 `includes('@')`，后端使用更严格邮箱正则，仍可能出现“前端放行、后端拒绝”。另有跨题数据错误：payload 的 `leadId` 被赋成 `selectedConv.customerId`，而该字段实际是 conversation ID；它不决定 SMTP `to`，但会污染发送追踪/Lead 关联。

**path:line 证据**：前端阻断、recipient 和错误的 `leadId` 赋值见 `apps/web/src/pages/Inbox.tsx:124-149`；人工确认分支见 `apps/web/src/pages/Inbox.tsx:198-209`、`apps/web/src/pages/Inbox.tsx:495-503`；HTTP client 见 `apps/web/src/lib/email/client.ts:136-166`；Vite 路由见 `apps/web/vite.config.ts:401-455`；服务端回复入口见 `apps/web/src/server/email-api.ts:582-672`，账号/readiness 与 SMTP `to` 见 `apps/web/src/server/email-api.ts:715-785`；持久化会话权限见 `apps/web/src/server/conversation-service.ts:36-44`；“未知”来自语言映射和 Header，见 `apps/web/src/components/pages/inbox/live-data.ts:16-20`、`apps/web/src/components/pages/inbox/MessageThread.tsx:211-219`。

**配置/数据前置条件**：会话需有合法邮箱、可回复状态和正确租户/账号绑定；请求必须到达 Web embedded runtime；同租户需有 connected/warming ChannelAccount；凭据可解密；部署网络能连 SMTP；未达额度/抑制名单门。P-13 的连接与租户问题是本题后半链依赖。

**已有测试与缺口**：client、ConversationService 与服务端 SMTP 成功/失败/幂等/manual-review 已有 `apps/web/src/lib/email/client.test.ts:46-73`、`apps/web/src/server/conversation-service.test.ts:13-74`、`apps/web/src/server/email-api.test.ts:243-804`。`apps/web/src/pages/Inbox.test.tsx:13-28` 没有 mock/断言真实 reply client，缺少确认发送、无邮箱、严格邮箱校验、conversation ID/lead ID 分离和 Web middleware→SMTP 端到端测试。

**静态无法确认项**：目标会话的实际 `customerHandle`；请求是否进入 Network；Web/Canonical API 路由；ChannelAccount、SMTP、DNS/TLS 和回写状态；截图是否是前端阻断还是后端错误。

### 2.7 P-07 会话不显示线索邮箱

**现象**：线程顶部只显示“来自 Email · 未知”，人工无法看到当前会话的具体邮箱。

**当前调用链**：IMAP 原始 From → `parseInboundEmail.fromAddress` → `Conversation.customerHandle` 与 `Message.fromHandle` → repository `LiveConversationRecord` → `LiveConversationDto.customerHandle` → `mapLiveConversation().customerHandle` → selected conversation。Header 只消费联系人名、渠道、语言、公司和职位。

**根因**：字段已入库、已传输、已保留，但 Header 未渲染，是纯前端漏接；“未知”来自 `Conversation.language` 默认值，与邮箱无关。

**path:line 证据**：From 地址解析见 `apps/web/src/server/inbound-email-message.ts:87-97`；会话与消息持久化见 `apps/web/src/server/inbound-email-prisma-repository.ts:882-909`；repository 输出 `customerHandle` 见 `apps/web/src/server/inbound-email-prisma-repository.ts:1264-1299`；DTO 声明见 `apps/web/src/lib/email/inbox-client.ts:28-48`；adapter 保留见 `apps/web/src/components/pages/inbox/live-data.ts:5-23`；Header 未使用该字段见 `apps/web/src/components/pages/inbox/MessageThread.tsx:208-222`；语言默认见 `apps/web/prisma/schema.prisma:460-475`。

**配置/数据前置条件**：该会话必须来自当前 Web Unibox schema 且 `customerHandle` 非空；历史或非 Email 会话可能持有 URL/电话而非邮箱，UI 需按 channel 命名。

**已有测试与缺口**：解析、repository 与 adapter 均已有邮箱 fixture，见 `apps/web/src/server/inbound-email-message.test.ts:58-68`、`apps/web/src/server/inbound-email-prisma-repository.test.ts:1059-1083`、`apps/web/src/components/pages/inbox/live-data.test.ts:6-39`。缺少 API response 明确断言、MessageThread Header 显示邮箱和按 channel 展示 handle 的测试。

**静态无法确认项**：线上该会话字段是否为空；实际 bundle 是否为当前实现；隐私产品策略是否允许对所有角色完整展示邮箱。

### 2.8 P-08 缺联系人名时未回退公司名

**现象**：联系人名缺失时显示邮箱/电话/URL或“待补全联系人”，没有使用已有公司名。

**当前调用链**：API 提供顶层 `customerName/customerCompany/customerHandle`，有唯一 CRM 联系人时还提供嵌套 `customer`；`mapCustomer()` 分别独立计算 company 与 contact name；ConversationList、MessageThread、CustomerPanel 都复用映射后的 `customer.contact.name`。

**根因**：普通会话联系人链为 `customer.contactName → dto.customerName → dto.customerHandle`，公司链为 `customer.company → dto.customerCompany → Email 域名 → 未知公司`，两者从不相交。不确定邮件更只用 `customerName → customerHandle`，API 还主动移除 company/customer。truthy 的“待补全联系人”会被当成真实姓名，不能继续回退。LinkedIn 同步摘要没有公司名；WhatsApp 缺名时会把空字符串再次写回，渠道数据质量并不一致。

**path:line 证据**：两条独立回退链见 `apps/web/src/components/pages/inbox/live-data.ts:92-132`；Email DTO 的公司/contact 来源见 `apps/web/src/server/inbound-email-prisma-repository.ts:1296-1318`；不确定邮件字段裁剪见 `apps/web/src/server/inbound-email-api.ts:279-297`；非 Email DTO 见 `apps/web/src/server/inbound-email-prisma-repository.ts:1605-1659`；LinkedIn 摘要只给 name/profile URL 见 `apps/web/src/server/linkedin-provider.ts:185-197`；WhatsApp 空名会覆盖更新见 `apps/web/src/server/whatsapp-prisma-repository.ts:1666-1684`；“待补全联系人”上游哨兵可来自 `apps/web/src/server/desktop-lead-syncer.ts:215-224`。

**配置/数据前置条件**：需先确定哨兵值是否视为 missing、公司名回退适用于哪些 channel/角色，以及无 CRM linkage 时公司名从哪里权威获取。同公司多个 thread 仍由 `tenantId + channel + account + externalThreadId` 区分，不应因同名标签合并。

**已有测试与缺口**：现有 `apps/web/src/components/pages/inbox/live-data.test.ts:41-56` 明确固化了空名回退到邮箱及邮箱域名公司的旧行为。缺少“空名 + 有公司名”、哨兵值、三渠道一致性、后续空名不覆盖旧名、重复标签可区分测试。

**静态无法确认项**：截图里的“待补全联系人”来自哪个上游字段/历史数据；目标会话是否有 `customerCompany` 或 CRM company；业务是否接受用公司名冒充联系人名。

### 2.9 P-09 查看客户 360 未联动

**现象**：从线程菜单或右侧客户卡点击“查看客户 360”只进入线索池，没有自动选中当前线索或打开 Drawer。

**当前调用链**：两个 UI 入口调用同一个 `onView360`；父层均执行 `navigate('/leads')`；Email repository 实际能从 `Conversation.leadId` 返回 DTO `leadId`；`mapLiveConversation()` 却只把 `dto.id` 写成误命名的 `customerId`，`Conversation` 类型没有 `leadId`；Leads 页面没有读取 params/search/state，只能由表格行点击调用 `openDrawer()`。

**根因**：三重断点同时存在：源页面不传 ID、adapter 丢 DTO `leadId`、目标页不消费 deep-link 参数。WhatsApp/LinkedIn DTO 还没有 `leadId` 字段输出。不对应 Lead 时也没有 toast、创建/匹配流程或专门空态。

**path:line 证据**：两个裸导航见 `apps/web/src/pages/Inbox.tsx:393-434`、`apps/web/src/pages/Inbox.tsx:478-488`；菜单/右栏入口见 `apps/web/src/components/pages/inbox/MessageThread.tsx:266-281`、`apps/web/src/components/pages/inbox/CustomerPanel.tsx:157-169`。Email `leadId` 查询与输出见 `apps/web/src/server/inbound-email-prisma-repository.ts:1231-1246`、`apps/web/src/server/inbound-email-prisma-repository.ts:1296-1300`；DTO 声明见 `apps/web/src/lib/email/inbox-client.ts:44-52`；adapter 丢 ID 且把 conversation ID 命名为 customerId 见 `apps/web/src/components/pages/inbox/live-data.ts:5-23`，前端类型也无 leadId 见 `apps/web/src/components/pages/inbox/inbox-data.ts:52-86`。目标页状态与手动开 Drawer 见 `apps/web/src/pages/Leads.tsx:119-148`、`apps/web/src/pages/Leads.tsx:375-379`，Drawer 仅消费本地状态见 `apps/web/src/pages/Leads.tsx:966-974`。

**配置/数据前置条件**：会话需有同租户有效 Lead linkage；deep link 应定义可刷新 URL、授权失败/不存在/未关联时行为，并对 WhatsApp/LinkedIn 建立 identity resolution。

**已有测试与缺口**：repository 已覆盖 Email `leadId`，见 `apps/web/src/server/inbound-email-prisma-repository.test.ts:1205-1223`；adapter fixture 带 `leadId` 但没有映射断言，见 `apps/web/src/components/pages/inbox/live-data.test.ts:145-168`。缺少两个入口 URL、adapter 保留、Leads deep-link 打开、无 Lead 反馈、跨租户 404 与非 Email 联动测试。

**静态无法确认项**：实际会话是否已有 lead linkage；产品希望打开 Drawer、独立详情页还是搜索并高亮行；无对应 Lead 时是提示、建档还是进入匹配流程。

### 2.10 P-10 翻译不工作

**现象**：点击“原文/中文”后文本不变，但界面显示“已翻译为中文”。

**当前调用链**：按钮触发 `onToggleTranslate`，父层只切换全局 `showTranslated`；CustomerBubble 执行 `showTranslated ? msg.translated ?? msg.original : msg.original`；实时 API 仅返回 `messages[].text`，adapter 只写 `original`；数据库只保存 `originalText`。

**根因**：按钮不是死按钮，而是“只切换预先存在的译文”。静态 demo `ChatMessage` 有 `translated`，实时链没有 translation 字段、生成 API、provider、缓存或持久化；缺译文时静默回原文，却无条件展示“已翻译”，造成错误成功反馈。`showTranslated` 还是页面全局状态，切换会话时会沿用。

**path:line 证据**：切换与误导反馈见 `apps/web/src/components/pages/inbox/MessageThread.tsx:56-80`、`apps/web/src/components/pages/inbox/MessageThread.tsx:224-239`；父 state/handler 见 `apps/web/src/pages/Inbox.tsx:52-56`、`apps/web/src/pages/Inbox.tsx:393-399`；实时 adapter 只写原文见 `apps/web/src/components/pages/inbox/live-data.ts:56-90`；DTO 只有 `text` 见 `apps/web/src/lib/email/inbox-client.ts:64-77`；当前会话 API 只有列表读取见 `apps/web/src/server/inbound-email-api.ts:157-173`；Message schema 无译文字段见 `apps/web/prisma/schema.prisma:577-608`。

**配置/数据前置条件**：当前不存在翻译配置。需先决定 provider、目标语言、按需/预生成、缓存或持久化、成本/配额、敏感消息出境、失败提示和译文版本/来源。

**已有测试与缺口**：现有 live adapter、client、repository 测试只覆盖原文；仓库内未发现 Unibox translation 测试。需补 provider contract、权限/配额、成功/失败/重试、缓存隔离、DTO→UI、缺译文不显示成功、逐会话 state 测试。

**静态无法确认项**：线上是否有仓库外翻译网关；截图消息是否来自 demo fixture；期望目标语言是否固定中文；合规是否允许第三方翻译。

### 2.11 P-11 星标不高亮/不持久化

**现象**：点击星标后看不出状态，刷新或重新进入后状态丢失，也无法从列表判断哪些会话已星标。

**当前调用链**：`Inbox` 用组件内 `ReadonlySet<string>` 保存 starred IDs；MessageThread 收到当前 `selectedConv.customerId` 的布尔值和闭包；按钮点击后增删该 ID，SVG 在 true 时增加 amber fill/text class。会话轮询不覆盖这个 Set，但组件卸载/刷新会重置。

**根因**：核心缺口是持久化合同完全不存在，而不是没有 handler。DTO、client、API、repository 和 Conversation schema 均无 starred/favorite。视觉只改变 15px SVG，不改变按钮背景，也无 `aria-pressed`；因此“即时完全不高亮”按源码并非预期，但可能因点击目标、CSS bundle 或观察对象产生，需浏览器确认。正常闭包使用相同 conversation ID，未见误作用其他会话的直接证据。

**path:line 证据**：本地 Set 初值见 `apps/web/src/pages/Inbox.tsx:46-55`；当前会话闭包更新见 `apps/web/src/pages/Inbox.tsx:393-407`；按钮与图标 active class 见 `apps/web/src/components/pages/inbox/MessageThread.tsx:227-247`；DTO 无 starred 见 `apps/web/src/lib/email/inbox-client.ts:28-87`；会话 API 只读列表见 `apps/web/src/server/inbound-email-api.ts:110-123`、`apps/web/src/server/inbound-email-api.ts:157-173`；Conversation schema 无星标字段/关系见 `apps/web/prisma/schema.prisma:460-498`。

**配置/数据前置条件**：需决定星标是“每用户私有”还是“租户共享/会话属性”，以及排序、过滤、审计、归档后的保留语义。每用户私有时不应直接在 Conversation 放单一布尔值。

**已有测试与缺口**：现有 `apps/web/src/pages/Inbox.test.tsx:70-268` 覆盖布局、附件、建议与数据显示，但没有星标交互；`apps/web/src/components/pages/inbox/live-data.test.ts:6-168` 也无 starred 合同。缺少即时高亮、两会话隔离、轮询保持、刷新持久化、列表标识、API 权限/租户与无障碍测试。

**静态无法确认项**：同次点击后 SVG 的 computed style；当前部署 CSS/bundle；用户反馈是在即时点击、切换会话还是刷新之后观察。

### 2.12 P-12 AI Lead Discovery CTA 文字被盖

**现象**：AI Lead Discovery 输入区右侧“生成搜索策略”文字看似被背景覆盖或不可读。

**当前调用链**：Search 页面把 query、phase、isGenerating 传给唯一的 `SearchHero`；CTA 是原生 button，启用态 `bg-pine-800 text-white`，查询为空、searching 或短暂 generating 时 disabled，并对整个按钮应用 `opacity-50`。

**根因**：当前静态代码没有遮罩、绝对定位、z-index、truncate 或 foreground/background 同色。启用态为白字深绿底，对比充足；可确认风险是 disabled opacity 作用于背景和文字整体，在白色父背景上会把深绿与白字同时洗浅，形成明显低对比度，主观上像“文字被背景吃掉”。输入 `flex-1 min-w-0`、按钮 `shrink-0`，常规 viewport 不会互相覆盖；极窄宽度只可能整体横向溢出。

**path:line 证据**：唯一组件、输入布局、disabled 条件和样式见 `apps/web/src/components/pages/search/SearchHero.tsx:28-72`；状态来源见 `apps/web/src/pages/Search.tsx:105-115`、`apps/web/src/pages/Search.tsx:270-278`；品牌色值见 `apps/web/tailwind.config.js:51-65`；页面侧栏与内容宽度见 `apps/web/src/components/layout/AppLayout.tsx:569-595`。

**配置/数据前置条件**：无后端依赖；需拿到问题截图的 viewport、DPR、按钮状态、浏览器和 computed styles。空 query 时按钮默认 disabled，因此初始态最值得复现。

**已有测试与缺口**：未发现 `SearchHero.test.tsx`；`apps/web/src/pages/Search.test.ts:10-19` 只覆盖搜索结果自动入池逻辑。缺少 enabled/disabled/compact DOM 状态、WCAG 对比度、320px/桌面响应式和视觉回归测试。

**静态无法确认项**：截图像素状态、是否加载旧 CSS、浏览器插件/缩放、是否真有运行时 overlay；因此不能把 disabled 低对比度等同于截图唯一根因。

### 2.13 P-13 企业邮箱六类接入矩阵

**现象**：设置页列出阿里企业邮箱、腾讯企业邮、网易企业邮箱、Gmail SMTP、Outlook/Microsoft 365、自定义 SMTP，但不确定是否真实接通及跨网络可用。

**当前调用链**：UI 和服务端各维护一份 provider preset；“测试连接”POST 到 Web email runtime，归一化并临时加密 secret 后调用 Nodemailer `verify()`，不落库；“保存”再次 verify，写 ChannelAccount；Campaign/人工回复最终从库读账号、解密并调用 `sendMail()`。这套链位于 `apps/web` embedded runtime，而非 canonical `apps/api`/worker。

**根因/矩阵判断**：六类都不是纯占位，均复用通用 SMTP transport；前三类与自定义是用户名/授权码模式，Gmail/Microsoft 也被固定保存为 `authMode: smtp`，没有 OAuth 授权、refresh token、XOAUTH2、Gmail API 或 Microsoft Graph。自定义 SMTP UI 只暴露 host/port，没有 TLS/IMAP 控件，默认 SSL、空 IMAP、reply sync 开启，不足以配置常见的 `587 + STARTTLS` 收发组合。代码可连接任意公网 host，但真实连通取决于部署 DNS、出站端口、TLS、provider SMTP AUTH/应用密码政策。

**path:line 证据**：六类服务端 preset 见 `apps/web/src/server/email-service.ts:92-159`；UI 重复 preset 见 `apps/web/src/components/pages/settings/EmailConnectionDialog.tsx:25-46`；输入归一化见 `apps/web/src/server/email-service.ts:165-196`；UI 只呈现 SMTP host/port 见 `apps/web/src/components/pages/settings/EmailConnectionDialog.tsx:145-174`；Nodemailer 配置、verify、固定 authMode 见 `apps/web/src/server/email-api.ts:445-463`、`apps/web/src/server/email-api.ts:465-505`；真实发送见 `apps/web/src/server/email-api.ts:745-786`；client 三个接口见 `apps/web/src/lib/email/client.ts:60-85`；Vite runtime 创建见 `apps/web/vite.config.ts:369-382`。

**安全与租户前置条件**：生产必须显式提供 credential key；当前缺失时会回退固定 development key，见 `apps/web/src/server/email-service.ts:315-317`。邮箱子系统使用静态 `EMAIL_TENANT_ID`，而非当前 actor tenant，见 `apps/web/src/server/email-api.ts:219-231`；管理入口虽限 admin，见 `apps/web/src/server/email-runtime.ts:358-364`，但多租户绑定仍需重构和隔离测试。自定义 host 可触发服务端任意出站连接，需 SSRF/内网地址/端口策略。STARTTLS transport 未设置 `requireTLS`，见 `apps/web/src/server/email-api.ts:445-458`。不要把 `packages/outreach-execution-core` 的 loopback-only SMTP 与设置页链混为一谈；前者明确拒绝非 loopback，见 `packages/outreach-execution-core/src/smtp-outbound-port.ts:168-180`。

**已有测试与缺口**：已有 preset、AES、脱敏错误、fake verify/send、fake IMAP 与 repository tenant where 测试，主要集中在 `apps/web/src/server/email-service.test.ts:1-60`、`apps/web/src/server/email-api.test.ts:25-242`、`apps/web/src/server/inbound-email-imap.test.ts:1-100`、`apps/web/src/server/email-prisma-repository.test.ts:16-90`。缺少六类逐项真实配置矩阵、Nodemailer options、OAuth、custom STARTTLS/IMAP UI、部署网络、真实收发闭环、多租户 actor→ChannelAccount 绑定、生产 credential key fail-closed 与 SSRF 测试。

**静态无法确认项**：任一供应商当前是否启用 SMTP AUTH/应用密码；部署网络是否放行 465/587/993；账号 MFA/组织策略；TLS 协议与证书；真实邮件是否送达并能通过 IMAP 回流。

## 3. 跨题共性

### 3.1 ID 命名掩盖了实体边界

`mapLiveConversation()` 把后端 Conversation ID 写进 `customerId`（`apps/web/src/components/pages/inbox/live-data.ts:5-13`），而 `Conversation` 类型又沿用“与 mock Customer id 对应”的旧注释（`apps/web/src/components/pages/inbox/inbox-data.ts:52-58`）。这同时造成：

- P-09 的真实 `leadId` 被丢弃，无法 deep-link 客户 360；
- P-06 发信 payload 把 conversation ID 当作 `leadId`（`apps/web/src/pages/Inbox.tsx:136-145`）；
- P-11 星标当前虽按稳定 conversation ID 工作，但错误命名增加未来绑定到客户/Lead 的风险。

应先把 `conversationId`、`leadId`、`contactId/companyId` 分成显式字段，再做导航、发信追踪与持久化动作。

### 3.2 `live-data.ts` 是 Unibox 的字段漏斗

服务端已提供 `customerHandle` 和部分 Email `leadId`，但 adapter 只保留前者、丢弃后者；实时消息只映射 `original`，没有 translation；联系人回退也在这里将公司和姓名拆成两条不相交链（`apps/web/src/components/pages/inbox/live-data.ts:5-45`、`apps/web/src/components/pages/inbox/live-data.ts:56-90`、`apps/web/src/components/pages/inbox/live-data.ts:92-132`）。P-07、P-08、P-09、P-10 共用此边界，不能分派多人同时改该文件。

### 3.3 Web legacy runtime 与 canonical `apps/api` 双轨

- CSV：legacy 有单步 import（`apps/web/src/server/search-leads-api.ts:939-940`），canonical 有 preview/commit（`apps/api/src/leads/leads.controller.ts:34-58`），UI 两者都没接。
- Unibox/SMTP：Conversation 模型在 `apps/web/prisma/schema.prisma:460-498`，路由由 Vite 指向 embedded email runtime（`apps/web/vite.config.ts:428-455`），不是 canonical API。
- Buyer discovery：canonical 已有 raw evidence/trade snapshot（`packages/database/src/discovery/search-orchestration-shadow-store.ts:78-81`），客户详情仍读 legacy Company/Lead/ImportYeti live endpoint。

如果不先指定每条业务链的权威后端，修复很容易“写进一套、从另一套读”，再次形成 P-02/P-05 类问题。

### 3.4 “成功反馈”早于可验证业务结果

CSV 在仅本地解析后报成功；翻译在没有译文时显示“已翻译”；Analytics 导出只延时 toast；星标/归档/已读只改内存。共同问题不是 toast 文案本身，而是 UI 把“已接收意图”当作“服务端已完成并可重读”。验收应统一要求 mutation receipt、重新读取后的状态或明确的“仅本机/演示”标识。

### 3.5 进程内状态缺少租户、版本和生命周期

P-05 的 trade detail cache 以 slug 为唯一 key；P-11 的 starred、Inbox 已读/归档、P-10 的 showTranslated 都在 React 内存；P-04 的 Growth/Agent 展示还有定时模拟。进程重启、页面重载、切换租户后没有可靠语义。凡属业务状态，应进入租户隔离的持久层；纯 UI 状态也应按 conversation key，而不是全页共享。

### 3.6 配置可解析不等于可运行

P-01 只校验 S3 endpoint 是合法 URL，不校验浏览器可达；P-13 preset/host 可构造 transport，不证明部署网络与 provider 认证可用。需要启动期 fail-fast、健康检查和受控真实验收，而不是把 schema parse 或 fake transport 通过当作 production readiness。

## 4. 修复分组建议

### 4.1 工作包 A：产品上传与解析运行时闭环（P-01）

- **涉及文件**：`packages/config/src/node-config.ts`、`apps/api/src/uploads/uploads.module.ts`、`apps/api/src/uploads/uploads.service.ts`、`apps/api/src/products/products.service.ts`、`apps/web/src/lib/products/client.ts`、`apps/web/src/components/pages/products/UploadPanel.tsx`、对应 API/Web/Worker 测试。
- **依赖顺序**：先明确对象存储公网 endpoint 与 quota/worker readiness → 加启动期/健康检查 → 区分上传、complete、quota、worker 错误 → 最后补 UI 文案和浏览器 E2E。
- **建议执行者**：Sol 主责（配置、对象存储、quota、worker 数据流与安全）；Luna 接手已经写死的错误合同和测试 fixture；Sonnet 只做最终 UI 失败态。
- **与其他包关系**：可与 B、E、F 并行；不依赖 Unibox。
- **验收命令**：`scripts/use-node26 npm run test --workspace @aivoya/api -- src/uploads`；`scripts/use-node26 npm run test:integration --workspace @aivoya/api -- src/uploads/uploads.e2e.test.ts`；`scripts/use-node26 npm run test --workspace @aivoya/web -- src/lib/products/client.test.ts src/components/pages/products/UploadPanel.test.tsx`；`scripts/use-node26 npm run test --workspace @aivoya/worker -- src/extractors`；`scripts/use-node26 npm run typecheck --workspace @aivoya/api`；`scripts/use-node26 npm run typecheck --workspace @aivoya/web`；`git diff --check`。
- **人工验收**：用受控 JPG/PDF 各跑一次，Network 依次看到 create/parts/PUT/complete/attach/parse，Job 到 `SUCCEEDED`；再分别模拟公网 S3 不可达、quota 缺失、worker 停止，确认页面给出不同可行动错误且不泄露内部值。

### 4.2 工作包 B：Lead 导入、网址与 ImportYeti 数据一致性（P-02/P-03/P-05/P-12）

- **涉及文件**：`apps/web/src/components/pages/leads/ImportCsvDialog.tsx`、`apps/web/src/pages/Leads.tsx`、`packages/api-client/src/lead-client.ts`、`apps/api/src/leads/*`、`packages/contracts/src/lead-import.ts`、`packages/database/src/leads/*`、`apps/web/src/server/search-leads-api.ts`、`apps/web/src/server/search-leads-prisma-repository.ts`、`apps/web/prisma/schema.prisma`、`apps/web/src/components/pages/search/CompanyDrawer.tsx`、`apps/web/src/components/pages/search/SearchHero.tsx`。
- **依赖顺序**：先决定 canonical import 与 Yeti 事实源 → 固定 CSV/URL/Company profile 合同 → migration/store/projection → Web client/Dialog/刷新 → Drawer cache/来源时间 → 最后做 CTA disabled 可访问性。`search-leads-api.ts`、repository、schema 的改动必须串行；SearchHero 样式可在合同确定后独立完成。
- **建议执行者**：Sol 主责合同选择、数据迁移、租户隔离和 cache；Luna 实现已确定的 parser/preview/commit/投影合同与测试；Sonnet 实现 Dialog、Drawer 状态和 SearchHero 样式。
- **与其他包关系**：可与 A、E、F 并行；若 Leads deep-link 也改 `Leads.tsx`，须与工作包 C 的目标页改动排队合并。
- **验收命令**：`scripts/use-node26 npm run test --workspace @aivoya/api -- src/leads`；`scripts/use-node26 npm run test:integration --workspace @aivoya/api -- src/leads/leads.e2e.test.ts`；`scripts/use-node26 npm run test --workspace @aivoya/web -- src/components/pages/leads src/pages/Leads.test.tsx src/server/search-leads-api.test.ts src/server/search-leads-prisma-repository.test.ts src/components/pages/search/task3-real-data-workflow.test.ts`；`scripts/use-node26 npm run typecheck --workspace @aivoya/web`；`scripts/use-node26 npm run lint --workspace @aivoya/web`；`git diff --check`。
- **人工验收**：导入含引号逗号、重复行、缺邮箱和无效行的 CSV，确认 preview→commit→刷新可重读；裸域按决策归一化且危险协议拒绝；ImportYeti 搜索结果入池后重启 Web、切换租户再开客户 360，数据仍正确且显示来源/时间；空 query、searching、compact、320px/桌面 CTA 均可读。

### 4.3 工作包 C：Unibox 身份合同与客户 360 联动（P-07/P-08/P-09）

- **涉及文件**：`apps/web/src/lib/email/inbox-client.ts`、`apps/web/src/components/pages/inbox/inbox-data.ts`、`apps/web/src/components/pages/inbox/live-data.ts`、`apps/web/src/server/inbound-email-prisma-repository.ts`、`apps/web/src/server/inbound-email-api.ts`、`apps/web/src/pages/Inbox.tsx`、`apps/web/src/components/pages/inbox/MessageThread.tsx`、`apps/web/src/components/pages/inbox/CustomerPanel.tsx`、`apps/web/src/pages/Leads.tsx`。
- **依赖顺序**：先定义 `conversationId/leadId/customerHandle/displayName/companyName` 合同与哨兵规则 → repository/API/DTO → adapter → Header/列表/右栏 → `/leads?leadId=` deep link 与无关联行为。`live-data.ts`、`Inbox.tsx`、`Leads.tsx` 必须单线串行。
- **建议执行者**：Sol 先定 identity/tenant 数据合同并补服务端测试；Sonnet 完成字段展示、fallback、deep link 和空态；Luna 补确定性的 adapter/route contract 测试。
- **与其他包关系**：必须先于 D；与 B 同改 `Leads.tsx` 时必须串行合并。
- **验收命令**：`scripts/use-node26 npm run test --workspace @aivoya/web -- src/server/inbound-email-prisma-repository.test.ts src/server/inbound-email-api.test.ts src/components/pages/inbox/live-data.test.ts src/pages/Inbox.test.tsx src/pages/Leads.test.tsx`；`scripts/use-node26 npm run typecheck --workspace @aivoya/web`；`scripts/use-node26 npm run lint --workspace @aivoya/web`；`git diff --check`。
- **人工验收**：分别打开 Email/LinkedIn/WhatsApp 会话；确认 handle 按渠道显示、空姓名按决策回退且哨兵不冒充真人；两个“查看客户 360”均打开同一 Lead；无 Lead、跨租户或已删除 Lead 显示明确反馈且不泄露存在性。

### 4.4 工作包 D：Unibox 发送、翻译与星标业务状态（P-06/P-10/P-11）

- **涉及文件**：`apps/web/src/pages/Inbox.tsx`、`apps/web/src/components/pages/inbox/MessageThread.tsx`、`apps/web/src/lib/email/client.ts`、`apps/web/src/lib/email/inbox-client.ts`、`apps/web/src/server/email-api.ts`、`apps/web/src/server/conversation-service.ts`、`apps/web/src/server/inbound-email-api.ts`、`apps/web/src/server/inbound-email-prisma-repository.ts`、`apps/web/prisma/schema.prisma` 及 migration/tests。
- **依赖顺序**：C 先完成 ID/recipient 权威合同 → 星标数据模型（建议用户-会话关系）与 migration/API → 翻译 provider/缓存/DTO → UI state/反馈 → 发信 recipient 与 lead tracking 校验 → 角色/租户/重放/失败 E2E。由于核心文件高度重叠，三题不要并行改。
- **建议执行者**：Sol 主责 schema、租户、recipient 权威、translation provider 与发送安全；Luna 实现固定的 API/DTO/idempotency 合同；Sonnet 最后实现逐会话交互、loading/error/highlight/无障碍。
- **与其他包关系**：代码依赖 C；P-06 的真实 SMTP 人工验收还依赖 F。
- **验收命令**：`scripts/use-node26 npm run test --workspace @aivoya/web -- src/pages/Inbox.test.tsx src/components/pages/inbox/live-data.test.ts src/lib/email/client.test.ts src/lib/email/inbox-client.test.ts src/server/conversation-service.test.ts src/server/email-api.test.ts src/server/inbound-email-api.test.ts src/server/inbound-email-prisma-repository.test.ts`；`scripts/use-node26 npm run typecheck --workspace @aivoya/web`；`scripts/use-node26 npm run lint --workspace @aivoya/web`；`git diff --check`。
- **人工验收**：A/B 两会话分别星标，轮询、刷新、重新登录后仍按用户语义保存；逐会话翻译成功/失败/重试不串状态，缺译文不报成功；无邮箱不发请求，合法邮箱实际发送，服务端从持久化会话确认 recipient，发送记录中的 leadId 不再是 conversation ID。

### 4.5 工作包 E：Analytics 与 Agents 去 Mock 化（P-04）

- **涉及文件**：`apps/web/src/pages/Analytics.tsx`、`apps/web/src/components/pages/analytics/*`、`apps/web/src/pages/Agents.tsx`、`apps/web/src/components/pages/agents/*`、`apps/api/src/agent-runs/*`、Campaign/AgentRun 查询 service/store/contracts，以及必要的 canonical database query。
- **依赖顺序**：先定义指标、时间窗、空值、刷新与 Agent 状态合同 → Sol 实现 tenant-scoped read APIs → Luna 实现稳定 adapter/aggregates → Sonnet 替换 mock、添加 loading/empty/stale/source 标识。未接通项先隐藏或明确“演示”，不能继续标“LIVE”。
- **建议执行者**：Sol 主责真实查询、权限、性能和租户；Luna 主责固定合同、聚合和 deterministic tests；Sonnet 主责时间范围、空态、来源标签和交互。
- **与其他包关系**：可与 A、B、C、F 并行。
- **验收命令**：`scripts/use-node26 npm run test --workspace @aivoya/api -- src/agent-runs`；`scripts/use-node26 npm run test --workspace @aivoya/web -- src/components/pages/analytics src/components/pages/agents src/pages/Analytics.test.tsx src/pages/Agents.test.tsx`；`scripts/use-node26 npm run typecheck --workspace @aivoya/api`；`scripts/use-node26 npm run typecheck --workspace @aivoya/web`；`scripts/use-node26 npm run lint --workspace @aivoya/web`；`git diff --check`。
- **人工验收**：空租户不出现演示数字；切 7/30/90 天时 Network query 与数值同步变化；新建/推进真实 AgentRun 后状态卡和任务流出现真实事件；审核成功后队列与统计一致，断网时显示 stale/error 而不是 mock。

### 4.6 工作包 F：企业邮箱连接矩阵与生产硬化（P-13，支撑 P-06）

- **涉及文件**：`apps/web/src/components/pages/settings/EmailConnectionDialog.tsx`、`apps/web/src/lib/email/client.ts`、`apps/web/src/server/email-service.ts`、`apps/web/src/server/email-api.ts`、`apps/web/src/server/email-runtime.ts`、`apps/web/src/server/email-prisma-repository.ts`、`apps/web/src/server/inbound-email-imap.ts`、`apps/web/prisma/schema.prisma`、配置/部署文档和测试。
- **依赖顺序**：先决策密码 SMTP 与 Gmail/Microsoft OAuth 范围 → actor tenant 绑定与 credential key fail-closed → provider capability 单一事实源 → TLS/IMAP/custom host 安全策略 → OAuth/token 生命周期 → 六类受控真实验收。安全边界完成前不做生产开放。
- **建议执行者**：Sol 单主责（认证、加密、SSRF、租户、SMTP/IMAP/OAuth）；Sonnet 只在合同锁定后做 capability-aware 表单；Luna 可补固定 provider matrix 与 fake transport tests。
- **与其他包关系**：可与 A、B、C、E 并行；D 的真实发信验收依赖本包。
- **验收命令**：`scripts/use-node26 npm run test --workspace @aivoya/web -- src/server/email-service.test.ts src/server/email-api.test.ts src/server/email-runtime.test.ts src/server/email-prisma-repository.test.ts src/server/inbound-email-imap.test.ts src/components/pages/settings/IntegrationsSection.test.tsx`；`scripts/use-node26 npm run typecheck --workspace @aivoya/web`；`scripts/use-node26 npm run lint --workspace @aivoya/web`；`git diff --check`。
- **人工验收**：用六类受控测试账号逐一执行“测试连接→保存→发一封→收到→IMAP 回流”；记录 DNS/TCP/TLS/AUTH 分层结果；验证 custom 465 SSL 与 587 STARTTLS；不同租户管理员互不可见/不可发；无生产 credential key、内网/loopback host、禁用 SMTP AUTH 时均 fail closed 且错误脱敏。

**建议并行拓扑**：A、B、E、F 可同时启动；C 与 B 的 `Leads.tsx` 变更协调后执行；D 必须在 C 之后，且其 SMTP 实验收等待 F。任何同时修改 `live-data.ts`、`Inbox.tsx`、`Leads.tsx`、`search-leads-api.ts` 或 `apps/web/prisma/schema.prisma` 的工作都应排队，不做并行写入。

## 5. 需要铭哥决策的产品问题

1. **CSV 权威合同**：是否正式选 canonical `preview → commit` 为唯一导入入口，并逐步退役 Web legacy 单步 import？建议选 canonical，否则落库、RLS、列表读取会继续双轨。
2. **裸域名策略**：继续要求用户输入绝对 URL，还是接受裸域并由服务端补 `https://`？建议接受常见裸域、保存时统一绝对 HTTPS，同时拒绝显式非 HTTP(S) scheme；前后端、legacy/canonical 共用同一合同。
3. **“Yeti 数据”定义与事实源**：它是否明确等于 ImportYeti？客户 360 应展示导入时不可变快照，还是每次打开的 live 数据？建议以带 `capturedAt/provider/evidenceId` 的租户快照为事实源，另设显式“刷新”而非静默付费重拉。
4. **缺联系人姓名的产品语义**：是直接把公司名当联系人显示，还是显示“未识别联系人 · 公司名”？建议后者，避免把公司实体伪装成人；并把“待补全联系人”等哨兵视为 missing。
5. **客户 360 无 Lead 行为**：无 `leadId` 时是提示“尚未关联”、自动建 Lead，还是进入人工匹配？建议不自动建档，先给明确状态与受控匹配入口。
6. **星标所有权**：星标是每用户私有、团队共享，还是会话全局属性？建议每用户私有关系表；同时决定是否驱动排序/过滤、归档后是否保留。
7. **翻译产品合同**：provider/模型、目标语言、按需或预生成、是否持久化、缓存 TTL、成本配额、失败重试、敏感内容出境与 AI 标识。建议先做按需翻译 + 租户/消息/目标语言/版本 key 的缓存，并让用户看到来源与失败态。
8. **发信 recipient 与人工授权**：服务端应以持久化 Conversation 的 handle 为权威，还是允许客户端覆盖 recipients？当前客户端可提交任意 recipient，且“人工授权”只是前端 Dialog。建议服务端绑定持久化 recipient；修改收件人需独立、可审计权限，并明确是否接入正式 approval receipt。
9. **Analytics/Agents 的展示政策**：真实接口未完成前，是隐藏模块、显示明确演示标签，还是保留当前视觉？建议试用环境也必须区分“真实/演示/数据接入中”，禁止未标识的模拟 LIVE 与成功 toast。
10. **SMTP/OAuth 范围**：首期只承诺应用密码 SMTP，还是把 Gmail/Microsoft OAuth 作为正式能力？若做 OAuth，是 SMTP XOAUTH2 还是 Gmail API/Graph，并需要哪些最小 scope、管理员同意、token 轮换/撤销和租户归属。还需决定 custom SMTP 是否允许任意 host、是否支持 587 STARTTLS/自定义 IMAP，以及生产开放前的 SSRF 与出站 allowlist。

## 6. 结论

13 条反馈中，P-02、P-07～P-11 是明确的接线或数据合同缺口；P-03 是已实现但体验不一致的设计约束；P-04 是真实与演示混排；P-05 是跨存储/投影/缓存的数据血缘断裂；P-12 的唯一静态证据是 disabled 低对比度；P-01、P-06 后半链和 P-13 必须补运行时证据，不能只凭代码宣称已修复或已接通。

修复顺序的关键不是逐按钮打补丁，而是先统一权威实体与后端：Lead 导入选 canonical 合同，Unibox 分离 conversation/lead/customer ID，ImportYeti 明确快照事实源，邮箱绑定 actor tenant 与正式认证边界。完成这些基础合同后，前端展示、交互和样式修复才不会再次把数据写进一套、从另一套读。
