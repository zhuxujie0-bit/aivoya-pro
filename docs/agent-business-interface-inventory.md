# Agent 业务数据与人工接入清单

> 目的：让 Owner 或其智能体在不猜测数据权威的情况下，为 8 个 Agent 对接 Aivoya 已有业务能力。
>
> 本文只描述接口和测试边界，不包含凭证、会话数据或 Provider 原始载荷，不改动 Owner 现有认证、RLS、ACL、配额、审批、发送和发布策略。
>
> 审计基线：Owner `5e413d1`。本文明确区分 Owner 原仓已有能力与本 PR 新增的 Portable Runtime、Workflow Execution、Artifact/Evidence PostgreSQL 层；二者不得混称为原仓既有功能。

## 1. 数据分类

| 类别 | Owner 原仓现状 | 可用范围 | 不得声称 |
|---|---|---|---|
| 官方 Agent 契约样例 | 8 Agents / 24 Skills / 48 fixtures | Schema、状态、handoff、evidence 闭包回归 | 真实 Provider 数据 |
| Web 演示数据 | 4 产品、8 客户、7 市场、3 活动、7 证据来源、8 会话、12 review items 等 | 业务形状、UI/API 兼容、本地场景模拟 | 实际客户、实际市场结论 |
| Buyer Intelligence demo | 本地 demo 搜索、去重、证据、评分、入池流程 | Guanlan/Lieying/Zhiyin/Fupan 的 provider-neutral 业务回归 | ImportYeti/Apollo/Outscraper 实时结果 |
| Voya lead library | 确定性生成器，源规模 100,000，默认渲染前 2,000 | 批量、去重、分页和性能测试 | 真实 lead 库 |
| Development seed | 可创建 demo tenant/user/roles/permissions/subscription/quota | Owner 权限与数据库测试 | 真实租户数据 |
| 持久化能力但无持久数据 | Canonical PostgreSQL 与 Legacy SQLite schema/migrations；本地无数据库文件或业务记录 | 隔离数据库与 repository 测试 | 原仓已经带有真实业务数据 |
| Real-capable adapters（未配置） | ImportYeti、Outscraper、Apollo、ZeroBounce、OpenAI/兼容 LLM、SMTP/IMAP、LinkedIn、WhatsApp、S3/Minio | 配置检查、fake adapter、脱敏错误与 provider readiness 测试 | 已连接真实账号、已有真实 Provider 响应 |
| 真实 Provider 数据 | 当前本地未发现 `.env` / `.env.local`、业务 DB、LinkedIn/WhatsApp 会话或附件目录 | 无 | 已接通真实账号或真实外部数据 |

## 2. Agent 接口映射

| Agent | Owner `5e413d1` 原生数据/接口 | 本 PR 新增通用能力 | 无人工配置可测 | 真实化所需人工接入/开发 |
|---|---|---|---|---|
| 析微 Xiwei | 静态产品/证据；Products、Uploads、Knowledge、Assets、Memory V1、Product Parse Worker | Portable File、Workflow/Artifact/Evidence 与 Owner Journal bridge；尚未注册 Xiwei 模块 | 合成 fixtures、fake LLM、隔离产品/知识测试 | 真实产品材料；Canonical PG、Redis/BullMQ、S3/Minio；`LLM_*`。产品文件只能进入受控存储 |
| 观澜 Guanlan | Buyer Intelligence demo、市场/客户 mock、Market Search Strategy；ImportYeti/Outscraper real-capable adapters | 仅通用 Portable/Workflow 基座；Guanlan Agent 分支需后续适配 | demo 搜索、策略、provider readiness、fake adapter | `TRADE_DATA_PROVIDER=importyeti` + ImportYeti；`LEAD_SEARCH_PROVIDER=outscraper` + Outscraper；租户 feature flag。Provider key 仅服务端 |
| 猎影 Lieying | Search Leads；ImportYeti/Outscraper/Apollo/ZeroBounce/OpenAI 链；LinkedIn；PG discovery | 仅通用 Portable/Workflow 基座；Discover/Enrich 已在独立 Agent 分支验收 | mock 搜索、公司规范化、去重、联系人/验证 fake tests | Apollo/ZeroBounce、LinkedIn Session；联系人/邮箱/电话按敏感业务数据处理 |
| 知音 Zhiyin | `buyer-qualification` 确定性评分/资格/价值、qualification profile PG store、Buyer demo | 通用执行/产物/Journal；无独立 Provider | fixtures、确定性 qualification 与隔离 PG | 真实 Xiwei profile 与 Lieying evidence；明确 model/profile version；不需要独立 Provider key |
| 执笔 Zhibi | Inbox demo；Canonical Content Generation/Text Worker；OpenAI-compatible LLM；Legacy inbound-email draft | 通用执行/产物/Journal；尚未接真实渠道 | fake LLM、Inbox demo、草稿契约 | Canonical `LLM_*` 或 Legacy `OPENAI_*`；SMTP/IMAP/LinkedIn/WhatsApp 入站上下文。草稿不等于批准 |
| 守衡 Shouheng | 静态 ReviewQueue、RBAC/RLS/audit、有限 Content Asset approval；没有通用 review-gate/token store | controlled-artifact 与 Owner Journal bridge，不新增授权能力 | 纯声明验证/预检、权限与审计测试 | 人工定义合规规则、审批人、风险阈值；通用审批持久层仍需开发，不能靠配置补齐 |
| 飞书 Feishu | Email/Unibox、LinkedIn、WhatsApp 真实 runtime 与 fake tests | 只提供通用 execution/bridge；Feishu 尚未调用这些 ports | Lifecycle/渠道 fake engine、限速、幂等、同步测试 | SMTP/IMAP、LinkedIn Session、WhatsApp QR；通用 approval token 与 durable scheduler 仍需开发，真实发送保持关闭 |
| 复盘 Fupan | 静态 Funnel/Campaign/Activity/SEND_LOG、Unibox 事件、usage、AgentRun journal/reflection | 通用 controlled output/Journal；无 attribution domain runtime | 静态归类/归因输入与 fake events | 真实发送回执/回复/退订/退信/成交事件；真实 Campaign execution/outcome attribution 仍需开发 |

## 3. 人工接入顺序

1. **Canonical 数据库、队列、对象存储与身份**
   - 配置 `DATABASE_URL`、`DATABASE_DIRECT_URL`、`DATABASE_BOOTSTRAP_URL` 与 Owner PostgreSQL runtime roles。
   - 配置 `DEV_SEED_PASSWORD`、`REDIS_URL`、`BULLMQ_PREFIX`。
   - 文件能力还需 `S3_ENDPOINT`、`S3_REGION`、`S3_BUCKET`、`S3_ACCESS_KEY_ID`、`S3_SECRET_ACCESS_KEY`。
   - 使用 Owner 的 seed 建立开发租户、用户、角色、权限和配额。
   - 不得为 Agent 放宽 Owner RLS/ACL。
   - Legacy Web 的 `WEB_DATABASE_URL=file:./dev.db` 属于单独进程/配置面，不能与 Canonical PostgreSQL `DATABASE_URL` 混用。

2. **产品证据（Xiwei）**
   - 人工选定可用于测试的产品文档、证书、网页或录入信息。
   - 通过 Owner 受控上传/存储路径进入 Artifact/Evidence，不把文档内容硬编码进 Agent fixture。

3. **买家发现与联系人（Guanlan + Lieying）**
   - ImportYeti：`TRADE_DATA_PROVIDER=importyeti`、`IMPORTYETI_API_KEY`。
   - Outscraper：`LEAD_SEARCH_PROVIDER=outscraper`、`OUTSCRAPER_API_KEY`。
   - Apollo Search Leads：`LEAD_ENRICHMENT_PROVIDER=apollo`、`APOLLO_API_KEY`，可选 `APOLLO_ENABLE_PERSON_ENRICHMENT=true`；`CONTACT_DATA_PROVIDER=apollo` 仅用于 Buyer Intelligence readiness/diagnostic。
   - 邮箱验证：`EMAIL_VERIFICATION_PROVIDER=zerobounce`、`ZEROBOUNCE_API_KEY` 或 `EMAIL_VERIFIER_API_KEY`。
   - Canonical live buyer discovery 还需租户 feature flag `lieying.live_buyer_discovery`。
   - 保留 `BUYER_INTELLIGENCE_PROVIDER_KILL_SWITCH` 与 credit limits。
   - 先用 provider status/diagnostic 和单条搜索，确认配额与费用后再扩大。

4. **LLM 辅助（Xiwei/Guanlan/Lieying/Zhibi）**
   - Canonical Worker：`LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL`。
   - Search/Legacy Inbox：`LEAD_INTELLIGENCE_PROVIDER=openai`、`OPENAI_API_KEY`、`OPENAI_MODEL`、`OPENAI_BASE_URL`。
   - LLM 只解读已归一化证据，不得作为唯一业务事实来源。

5. **企业邮箱（Zhibi + Feishu + Fupan）**
   - 人工输入 SMTP/IMAP 主机、端口、邮箱和应用密码。
   - 服务端配置 `EMAIL_CREDENTIAL_KEY`；凭证不进浏览器环境变量或 Git。
   - 首次发送仅对受控测试收件人，并保留 Owner 确认门。
   - 当前 Google OAuth 只有配置模板/模拟 UI，不得当作已接通 Gmail OAuth。

6. **LinkedIn（Lieying/Zhibi/Feishu/Fupan）**
   - 人工启动本地 sidecar，完成 LinkedIn 登录、挑战/MFA 与会话持久化。
   - 配置 `LINKEDIN_PROVIDER=live` 与 `LINKEDIN_SIDECAR_URL`。
   - 该 sidecar 使用非官方 API，存在封号风险；仅用专用受控账号。

7. **WhatsApp（Zhibi/Feishu/Fupan）**
   - 准备专用受控号码、持久化 `WHATSAPP_SESSION_ROOT` 与 Chromium。
   - 人工扫 QR/完成设备信任；不自动重试认证，不绕过冷却或限速。
   - 首轮只在两个受控号码间测试单条收发。

8. **上线前审批与事件映射（Shouheng + Feishu + Fupan）**
   - Owner 确认审批人、合规策略、发送频率、订阅退出/投诉/硬退信等停止规则。
   - Agent 只消费受控结果，不自行授权、建号、生成 token 或放宽策略。

## 4. 自动化测试边界

可默认自动运行：

- 48 个官方 Agent fixtures 的 schema/semantic validation。
- Buyer Intelligence local demo、provider readiness、Search Leads mock。
- LinkedIn mock provider/API、WhatsApp runtime/API 的 fake engine、Email/Unibox fake repository。
- 本 PR 新增的 Portable Workflow/Artifact/Evidence PostgreSQL 测试；它们不是 Owner `5e413d1` 原仓数据。

必须人工显式启用：

- 任何付费 Provider 请求或可能消耗配额的诊断。
- SMTP/LinkedIn/WhatsApp 真实发送。
- OAuth、MFA、QR、Cookie/会话登录。
- CRM/Campaign 实际写入、生产 Worker 激活、云端发布。

## 5. 当前已验证的 Owner 原始数据基线

- Agent contracts validator：8 Agents / 24 Skills / 48 fixtures 通过。
- Owner 原仓聚焦测试：Buyer demo/readiness/provider、Search Leads mock、LinkedIn mock/API、WhatsApp runtime/API、Email runtime/Unibox，共 10 个测试文件 / 149 个测试通过。
- 验证期间未发起外部 Provider 请求、未发送消息、未使用真实凭证。
- 上述通过只证明 mock/fake 与边界行为，不代表真实 Provider、账号或发送已经接通。

## 6. Owner 智能体的实现规则

1. 优先调用 Owner 现有 API/Repository/Provider ports，不在 Agent 中重新实现 Provider 客户端。
2. Agent 输入必须是已归一化、已持久化、可引用的 Artifact/Evidence，不直通 Provider 原始载荷。
3. Owner 安全策略为权威：不改 RLS/ACL/auth/quota/approval/send/publish 语义。
4. Agent 只能在自有契约、边界校验和对抗性测试中做最小加固。
5. 没有真实凭证或真实数据时，结果必须标记为 `demo/mock/provider-neutral`，不得声称 live-ready 或 production-ready。

## 7. 云端网页发布边界

1. `VITE_*` 只能承载状态或公共 Base URL；禁止写入 API Key、Cookie、SMTP Secret、OAuth Token 或渠道 Session。
2. Legacy development actor 与 `WHATSAPP_API_AUTH_MODE=development` 不得用于公开云端。
3. LinkedIn/WhatsApp Session、邮箱加密材料、产品原文与附件根目录必须位于公开静态目录之外。
4. Provider diagnostic/status 只能返回 configured/missing 与脱敏错误；mock 和 live 数据必须明确标记来源。
5. 未经 Owner 审批不得激活 Feishu 发送；Fupan 不得把静态 Campaign/KPI 当作真实效果。
