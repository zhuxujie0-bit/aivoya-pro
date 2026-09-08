# 自建托管邮箱基础能力 Implementation Plan

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已转发到26，不要按旧 PATH 强制切回24。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在不迁移或破坏现有外部 SMTP 账号的前提下，验证并建立 Aivoya 可人工运营的托管邮箱基础能力，完成独立 Mail Host、租户/用户绑定、SMTP/IMAP、真实投递事件、退信抑制、监控和备份恢复闭环。

**Architecture:** Stalwart 仅作为首选候选，先以固定版本在隔离实验室证明 submission、IMAP、队列事件、DSN、open-relay 防护和恢复能力，再决定是否投产。canonical PostgreSQL 的 `HostedMailbox` 是租户、用户、生命周期和凭据版本真源；`aivoya_web.ChannelAccount` 仅保留为阶段一 SMTP/IMAP/Unibox 的兼容投影，现有 external 账号原地兼容。

**Tech Stack:** Stalwart Mail Server、Docker Compose、Linux、Postfix-compatible SMTP、IMAP、TLS、DNS、Node.js 24、TypeScript、NestJS、React/Vite legacy runtime、Prisma 7、PostgreSQL 16、GitHub Actions。

**Spec:** `project_context/05-unify-decisions-20260903.md:290-319`；依赖阶段一 `project_context/14-demo-release-plan-20260904.md` 完成。官方候选资料：<https://stalw.art/docs/install/platform/docker/>、<https://stalw.art/docs/install/dns/>、<https://stalw.art/docs/management/>、<https://stalw.art/docs/development/api/>、<https://stalw.art/docs/auth/authentication/api-key/>、<https://stalw.art/docs/ref/object/domain/>、<https://stalw.art/docs/mta/authentication/dkim/sign/>、<https://stalw.art/docs/spamfilter/dmarc/>。

## Global Constraints（全局约束）

- 本阶段在阶段一生产 release 被接受后单独启动；不得回头阻塞 2026-09-05 演示。
- Stalwart 在完成固定版本 PoC 与硬退出标准前只能称“首选候选”，不能写成已选定生产方案。
- Mail Host 使用独立服务器、独立静态公网 IPv4、独立邮件子域、独立持久卷和独立 GitHub Environment/Secrets；不加入根 `docker-compose.yml`，不复用应用 VPS secrets。
- 不改现有主域 MX；托管邮箱使用 Owner 控制的专用邮件子域。
- 现有 `alibaba-mail`、`tencent-exmail`、`netease-mail`、`gmail`、`custom-smtp` 记录不改 ID、provider、密文、counter 或 IMAP 水位。
- managed 邮箱默认 `paused`，必须显式指定 `channelAccountId`；绝不加入隐式默认账号 fallback。
- 普通用户只能使用分配给自己的 managed mailbox；external 账号继续保持现有 tenant-shared 兼容语义，除非另有产品裁决。
- `smtp_auth_verified`、`submission_accepted`、`remote_mta_accepted`、`delivery_confirmed` 是不同状态；任何 AUTH 或 SMTP 2xx 都不得直接显示为 delivered。
- 不承诺 100% 送达、Inbox placement、零垃圾箱、零退信/投诉、新 IP 立即具备信誉或所有收件服务均接受。
- 不自动创建、更换、预热或轮转邮箱；不实现自动有效性/垃圾箱检测、OAuth、计费、Webmail、Calendar、Contacts、HA 或邮箱 MCP。
- 自动化不得用来绕过投诉、退订、suppression、供应商封禁、日限额或收件域策略。
- 管理 token、DKIM/TLS 私钥只存在 Mail Host/secret manager；Aivoya 只持有每邮箱 runtime credential reference，不在日志、CLI 参数或仓库中出现 secret。
- 所有 Node/npm 命令通过 `scripts/use-node24`。
- DNS、PTR、服务器开通、GitHub Environment、生产部署和真实外部发信均有外部副作用，执行前由主控确认当次范围。

---

## 1. 当前现状、目标与阶段边界

### 1.1 已有可复用能力

| 能力 | 现状 |
|---|---|
| SMTP | Nodemailer transport、AUTH、465 implicit TLS、587 STARTTLS、超时与 SNI |
| IMAP | 993 TLS/143 STARTTLS、UIDVALIDITY/highestUid/retryUids、并发 checkpoint fence |
| 凭据 | AES-256-GCM、随机 IV、认证标签、生产缺 `EMAIL_CREDENTIAL_KEY` 时 fail closed |
| 多租户 | Web actor 来自 canonical `/me`；邮箱管理入口受 admin 权限限制 |
| 发送 | pending→provider accepted→completed/manual review/failed 的幂等骨架 |
| Unibox | MIME、threading、分类、Conversation/Message、回复通道 |
| 抑制 | `SuppressionEntry` 已预留 hard_bounce/complaint，发送前已有 suppression 检查 |
| 限速数据 | `dailyLimit`、`minDelayMinutes` 和 mailbox rotation planner 已存在 |
| 发布 | 阶段一完成后具备 canonical/Web 双库备份与 migration 链 |

### 1.2 当前缺口

- canonical schema 尚无托管邮箱真源。
- Web `ChannelAccount` 缺少 managed/external 来源、membership/user 归属、credential reference/version、暂停原因和 Mail Host principal。
- 未指定账号时会在 connected/warming 中隐式选择，可能让 managed 邮箱抢走 external 流量。
- provider accepted 后部分 Web 记录直接写为 `sent`，缺少远端 MX、DSN 和收件端事实区分。
- 入站新建 Conversation 未稳定写 `channelAccountId`；多邮箱回复可能退化到任意 connected 账号。
- bounce 当前只被内容规则识别，没有可靠关联 SendAttempt 和写 suppression。
- `minDelayMinutes` 没有在并发发送路径原子强制；daily counter 缺 reservation。
- v1 密文没有 key ID/version/AAD，无法安全渐进轮换。
- 当前 Message-ID 使用 `@local`，不适合作为互联网邮件稳定关联标识。
- 仓库没有 Mail Host IaC、DNS runbook、监控、队列观测和恢复演练。

### 1.3 本阶段预期

- 固定一个 Stalwart image digest，并完成一次 PoC 升级/回退；若硬退出标准失败，有明确 fallback 决策。
- 独立邮件子域具备 A/MX/PTR/HELO、SPF、DKIM、DMARC、TLS 的可验证配置。
- 25/587/993 按信任边界开放；管理面仅 VPN/Tailscale/跳板可达；open relay 测试拒绝未授权中继。
- canonical `HostedMailbox` 以 RLS 管理 tenant/membership/user、地址、principal、状态和凭据版本。
- operator 可人工创建 Mail Host mailbox，通过 stdin 安全绑定到既有 tenant/user；失败可幂等重跑。
- Web managed projection 只显式发送，入站/回复固定原账号；external v1 全量回归无变化。
- submission、deferred、remote accepted、positive DSN、hard bounce、complaint 和 manual review 形成幂等事件。
- hard bounce/complaint 精确关联后原子写 suppression；未知事件不猜测归属。
- Gmail、Outlook.com、一个企业自定义域、Yahoo/iCloud 至少一个、受控自有域完成真实发送/回复/退信矩阵。
- 监控、暂停、备份和 restore drill 可用；内部金丝雀稳定后才允许 design partner。

### 1.4 范围

- Stalwart 候选评估与 fallback 判据。
- 单节点、单静态 IP、单托管邮件子域。
- 人工 mailbox provisioning、绑定、暂停、凭据轮换。
- SMTP submission、IMAP、Unibox 回流。
- canonical 真源与 Web 兼容投影。
- DNS/PTR/TLS、open-relay、防火墙和最小权限管理面。
- 显式账号选择、daily/短窗限速、global/tenant/account pause。
- queue/DSN/ARF 最小事件和 hard bounce/complaint suppression。
- 监控、备份、恢复、真实送达矩阵和金丝雀。

### 1.5 非范围

- 用户自助/自动注册邮箱。
- 邮箱地址有效性或自动 Inbox/junk placement 检测。
- 自动预热、自动邮箱更换、IP rotation。
- 独立邮箱 MCP。
- Gmail/Microsoft OAuth 或第三方平台注册自动化。
- 自动客户域 onboarding、自动 DNS 和计费系统。
- Webmail、Calendar、Contacts、多节点 HA。
- 删除、迁移或重加密现有 external SMTP 账号。
- 每租户独立 IP、通用 MTA 产品或不限量群发。

定制前缀/后缀本阶段只由 operator 人工处理；系统记录 `localPart` 和 `mailDomain`，不承诺任意地址可用，也不实现价格和库存。

## 2. 目标架构与信任边界

### 2.1 数据流

```mermaid
flowchart LR
  Ops["Aivoya 运维"] --> Admin["Stalwart 私有管理面"]
  Ops --> API["canonical mailbox operator service"]

  subgraph Canonical["canonical PostgreSQL 控制面"]
    HM["HostedMailbox"]
    HC["HostedMailboxCredential"]
  end

  subgraph Web["阶段一兼容数据面"]
    CA["ChannelAccount managed projection"]
    Send["SMTP/approval/idempotent send"]
    IMAP["IMAP UID sync"]
    U["Unibox"]
    Event["EmailDeliveryEvent"]
    Supp["SuppressionEntry"]
  end

  API --> HM
  API --> HC
  HM --> CA
  HC --> Send
  CA --> Send
  CA --> IMAP
  Send -->|"587 AUTH+STARTTLS"| MTA["独立 Mail Host"]
  MTA -->|"25"| MX["外部 MX"]
  Internet["外部回复"] -->|"25"| MTA
  MTA -->|"993 TLS"| IMAP
  IMAP --> U
  MTA -->|"queue/DSN/ARF"| Event
  Event --> Supp
```

### 2.2 网络边界

| 端口/面 | 暴露方式 | 约束 |
|---|---|---|
| 25/tcp | Internet | 接收/投递 MTA；支持有效 STARTTLS；不得 open relay |
| 587/tcp | 优先仅 Aivoya 出口 IP | 强制 AUTH+STARTTLS；应用 submission |
| 993/tcp | 优先仅 Aivoya 出口 IP | 强制 TLS；应用 IMAP |
| 465/tcp | 首期不开放 | 现有客户端兼容能力不等于基础设施必须开放 |
| Admin UI/API | VPN/Tailscale/跳板 | 不公开；独立 token、审计和最小权限 |

Mail Host 故障只降低托管邮件能力，不得让 Aivoya 登录、搜索、内容或整体 `/health/ready` 失败。

### 2.3 DNS 命名合同

Owner 在 M0 选择并记录一个专用邮件子域，结构固定为：

```text
用户地址域：outreach.<owned-root>
MX/HELO/PTR：mx1.outreach.<owned-root>
Return-Path：bounces.outreach.<owned-root>
DKIM selector：s1._domainkey.outreach.<owned-root>
```

- 子域有自己的 MX，不改主域 MX。
- `A(mx1) → dedicated IPv4`，`PTR(dedicated IPv4) → mx1`，HELO/EHLO 同名。
- SPF 首期只授权精确 IP，验证完成后使用 `-all`。
- DKIM 2048-bit；私钥不进仓库；selector 轮换有新旧重叠窗口。
- DMARC 先 `p=none` 收 aggregate reports，alignment 稳定后再单独决定升级策略。
- 没有可靠 IPv6 PTR 和监控时不发布 AAAA。

### 2.4 状态合同

| 状态 | 事实含义 |
|---|---|
| `smtp_auth_verified` | Aivoya 能登录 submission 服务 |
| `submission_accepted` | Mail Host 接受消息进入本地队列 |
| `temporarily_deferred` | 远端 4xx，仍在重试 |
| `remote_mta_accepted` | 最终外部 MX 对 DATA 返回 2xx；不代表 Inbox |
| `delivery_confirmed` | positive DSN 或受控收件箱实际观察到 Message-ID |
| `hard_bounced` | 可验证永久 DSN/5xx |
| `complained` | 可验证 ARF/FBL |
| `manual_review` | 有事件但无法唯一关联 tenant/account/attempt，或 source event 冲突 |

### 2.5 Bounce/Complaint 不变量

- 每次发送使用可关联的 Return-Path token 和受控域 Message-ID。
- DSN 解析标准字段：Original/Final Recipient、Action、Status、原 Message-ID；不靠 subject 或 `MAILER-DAEMON` 猜测。
- `4.x.x` 保持 deferred；确定 `5.x.x` 才写 hard bounce。
- `EmailDeliveryEvent` 与 `SuppressionEntry` 在精确关联后同事务写入。
- 同 `sourceEventId`+同 digest 是 replay；同 ID+不同 digest 是 conflict，暂停对应 scope。
- 无法唯一关联只进 manual review，不自动抑制或更改 attempt。
- FBL/ARF 不覆盖所有收件服务，产品不得展示为完整投诉事实。

## 3. 文件结构与稳定接口

### 3.1 Mail Host 基础设施

| 文件 | 单一职责 |
|---|---|
| `infra/mail-hosting/compose.yml` | 固定 digest 的独立 Mail Host 服务与持久卷 |
| `infra/mail-hosting/stalwart/config.toml.template` | 无 secret 的配置模板、listeners、storage、queue、auth、metrics |
| `infra/mail-hosting/env.example` | 仅变量名与安全说明 |
| `infra/mail-hosting/scripts/preflight.sh` | 端口、DNS、磁盘、权限、secret presence 和 image digest 检查 |
| `infra/mail-hosting/scripts/health.sh` | SMTP/IMAP/admin/queue 的脱敏健康检查 |
| `infra/mail-hosting/scripts/backup.sh` | 一致性备份配置、store、metadata/index 和 key material 的受控封装 |
| `infra/mail-hosting/scripts/restore-drill.sh` | 在隔离主机恢复并验证 mailbox/queue/config |
| `infra/mail-hosting/scripts/pause.sh`、`resume.sh` | 停止新 submission、保留 inbound/DSN 的操作开关 |
| `infra/mail-hosting/tests/mail-host-contract.test.mjs` | 静态 IaC、端口、secret、固定 digest、持久卷和 open-relay contract |
| `.github/workflows/deploy-mail-host.yml` | 仅手动、独立 Environment 的 Mail Host 发布 |

### 3.2 文档

- `docs/architecture/hosted-mail-stalwart-evaluation.md`
- `docs/architecture/hosted-mail-state-model.md`
- `docs/operations/hosted-mail-runbook.md`
- `docs/operations/hosted-mail-dns.md`
- `docs/operations/hosted-mail-backup-recovery.md`
- `docs/operations/hosted-mail-deliverability-acceptance.md`

### 3.3 canonical 真源

- `packages/contracts/src/mail/hosted-mailbox.ts`
- `packages/contracts/src/mail/hosted-mailbox.test.ts`
- `packages/contracts/src/index.ts`
- `packages/database/prisma/schema.prisma`
- `packages/database/prisma/migrations/<generated-timestamp>_hosted_mailbox_foundation/migration.sql`
- `packages/database/src/mail/hosted-mailbox-store.ts`
- `packages/database/src/mail/hosted-mailbox-store.integration.test.ts`
- `packages/database/src/index.ts`

最小 `HostedMailbox` 合同：

```ts
type HostedMailboxStatus =
  | "REGISTERED"
  | "BINDING"
  | "ACTIVE"
  | "PAUSED"
  | "ERROR"
  | "RETIRED"

interface HostedMailboxIdentity {
  id: string
  tenantId: string
  assignedMembershipId: string
  assignedUserId: string
  addressNormalized: string
  localPart: string
  mailDomain: string
  providerKind: "STALWART"
  providerPrincipalId: string
  status: HostedMailboxStatus
  webChannelAccountId: string | null
  credentialKeyId: string
  credentialVersion: number
  version: number
}
```

数据库不变量：

- `(tenant_id,id)` unique；`address_normalized`、`provider_principal_id` 全局 unique。
- membership/user 使用 `(tenantId,membershipId,userId)` 复合 FK，必须是同租户 active membership。
- `addressNormalized=lower(localPart@domain)`；local/domain lowercase CHECK。
- `credential_version>0`，凭据轮换使用 optimistic CAS。
- 所有新 canonical 表 `ENABLE` + `FORCE ROW LEVEL SECURITY`，使用现有 `app.tenant_id/app.actor_id/app.request_id` transaction context。

### 3.4 Web 兼容投影与事件

- `apps/web/prisma/schema.prisma`
- `apps/web/prisma/migrations/<generated-timestamp>_managed_channel_account_projection/migration.sql`
- `apps/web/src/server/hosted-mailbox/hosted-mailbox.types.ts`
- `apps/web/src/server/hosted-mailbox/hosted-mailbox-repository.ts`
- `apps/web/src/server/hosted-mailbox/operator-binding-service.ts`
- `apps/web/src/server/email-credential-resolver.ts`
- 现有 `email-*`、`inbound-email-*` 文件及测试
- `scripts/hosted-mailbox-bind.mts`
- `scripts/hosted-mailbox-pause.mts`
- `scripts/hosted-mailbox-rotate-credential.mts`
- `apps/web/src/server/hosted-mailbox/delivery-event.ts`
- `apps/web/src/server/hosted-mailbox/dsn-parser.ts`
- `apps/web/src/server/hosted-mailbox/arf-parser.ts`
- `apps/web/src/server/hosted-mailbox/bounce-processor.ts`
- `test/fixtures/email-delivery/hard-bounce.eml`
- `test/fixtures/email-delivery/soft-defer.eml`
- `test/fixtures/email-delivery/positive-dsn.eml`
- `test/fixtures/email-delivery/arf-complaint.eml`

Web additive 字段：

```text
source = external | managed                 default external
managedMailboxId String?                    unique
assignedUserId String?
credentialScheme = legacy-v1 | canonical-ref-v2
credentialRef String?
credentialKeyId String?
credentialVersion Int?
credentialUpdatedAt DateTime?
```

旧行只回填 `external+legacy-v1`；不得修改其它字段或 IMAP state。managed 行要求 mailbox id、assigned user 和 credential reference。

事件合同至少包含：

```ts
interface EmailDeliveryEventInput {
  tenantId: string
  channelAccountId: string
  sendAttemptId: string
  providerQueueId: string | null
  rfcMessageId: string
  sourceEventId: string
  eventType: string
  smtpCode: number | null
  enhancedStatusCode: string | null
  observedAt: string
  evidenceDigest: string
}
```

## 4. 任务图与调度

### 4.1 依赖图

```mermaid
flowchart TD
  M0["M0 冻结合同与 Stalwart 退出标准"]
  M1["M1 独立 Mail Host PoC"]
  M2["M2 canonical HostedMailbox/RLS"]
  M3["M3 复核双 DB 发布链"]
  M4["M4 Web managed projection 与安全绑定"]
  M5["M5 Delivery fixtures 与验收矩阵"]
  M6["M6 queue/DSN/ARF/suppression"]
  M7["M7 external 回归、监控与恢复"]
  M8["M8 内部金丝雀与真实送达"]

  M0 --> M1
  M0 --> M2
  M0 --> M3
  M0 --> M5
  M2 --> M4
  M3 --> M4
  M1 --> M6
  M4 --> M6
  M5 --> M6
  M1 --> M7
  M4 --> M7
  M6 --> M8
  M7 --> M8
```

### 4.2 Agent 分配与所有权

| 任务 | 执行者 | Effort | 独占文件 | 交接物 |
|---|---|---|---|---|
| M0 | Sol | xhigh | `docs/architecture/hosted-mail-*` | 状态词、非范围、Stalwart oracle、fallback gate |
| M1 | Luna | high | `infra/mail-hosting/**`、mail-host workflow | digest、config check、open-relay 和恢复证据 |
| M2 | Sol | xhigh | contracts mail、canonical schema/migration/store | schema diff、RLS、复合 FK 和 concurrency tests |
| M3 | Sol | high，只读为主 | 阶段一 deploy files | 双库生产 receipt 与未闭合项；有改动则独立小 PR |
| M4 | Sol | high | hosted-mailbox runtime、email/inbound files | external v1 回归、managed fixture、secret scan |
| M5 | Luna | medium | delivery fixtures、验收文档 | 可重放 fixture 与真实矩阵模板 |
| M6 | Sol | xhigh | event migration/parser/processor/suppression | replay/conflict/hard/soft/RLS tests |
| M7 | Luna+主控 | high | ops scripts/monitoring docs；外部状态归主控 | backup/restore、alerts、external regression |
| M8 | 主控；Sol 只读审查 | —/xhigh | 真实 Mail Host/DNS/production | 金丝雀与 acceptance receipt |

- M1、M2、M3、M5 可在 M0 通过后并行。
- M4 严格等待 M2+M3；M6 等 M1+M4+M5；M8 等 M6+M7。
- Luna 不修改 canonical schema/runtime；Sol 不修改 `infra/mail-hosting/**`。
- migration/RLS/credential 变更由未参与实现的 Sol 审查；IaC/open-relay/恢复由未参与实现的 reviewer 审查。
- 主控保留域名/IP、DNS、Mail Host deploy、真实发信、暂停和生产 acceptance。

## 5. 实施任务

### 5.1 M0：冻结产品、状态与候选退出合同

**Files:** 创建两个 architecture 文档。

**Produces:** 不含含糊词的状态表、Stalwart PASS/FAIL oracle、fallback 条件、专用子域选择 receipt。

- [ ] **Step 1：把范围、非范围和客户不可承诺项写成审查表。**
- [ ] **Step 2：冻结状态转换及允许事件来源。** `submission_accepted` 不得跳到 `delivery_confirmed`。
- [ ] **Step 3：固定 Stalwart PoC 版本与 image digest。** 记录官方 release、配置兼容性和许可证；禁止 `latest`。
- [ ] **Step 4：Owner 选择专用邮件子域并确认主域 MX 不变。** 未选择不进入 M1 外部配置。
- [ ] **Step 5：定义硬退出标准。** 必须证明 submission、IMAP UIDVALIDITY、queue ID、远端结果、DSN replay、metrics、backup/restore、open-relay 拒绝和一次升级/回退。
- [ ] **Step 6：定义 fallback。** 任一关键能力无法可靠验证时，停止 Stalwart 投产，另开 Postfix+Dovecot+Rspamd 分体评估；不在本任务边写边换架构。
- [ ] **Step 7：独立审查并提交文档。**

### 5.2 M1：独立 Mail Host 实验室与 IaC

**Files:** `infra/mail-hosting/**`、`.github/workflows/deploy-mail-host.yml`、hosted-mail ops docs。

**Consumes:** M0 digest、端口、域名和退出合同。

**Produces:** 可重复部署/暂停/备份/恢复的隔离 Mail Host；不接 production traffic。

- [ ] **Step 1：先写静态 contract tests。** 断言固定 digest、无默认 admin password、无 secret literal、持久卷、独立 network、25/587/993、admin 不公开、workflow 仅 manual。
- [ ] **Step 2：运行测试确认 IaC 尚不存在而失败。**

```bash
scripts/use-node24 node --test infra/mail-hosting/tests/mail-host-contract.test.mjs
```

- [ ] **Step 3：实现 Compose 与无 secret 模板。** 持久化 `/etc/stalwart` 和 `/var/lib/stalwart`；所有 secret 从独立环境/secret store 注入。
- [ ] **Step 4：实现 preflight。** 检查 arm/x86 image compatibility、静态 IPv4、PTR/DNS、端口冲突、磁盘/inode、文件权限、TLS 与 secret presence。
- [ ] **Step 5：实现仅手动 deploy workflow。** 独立 GitHub Environment；不能读取应用 VPS secrets；deploy 前后输出仅版本、digest 和脱敏健康。
- [ ] **Step 6：在隔离实验室验证 SMTP submission 与 IMAP UIDVALIDITY。** 保存 queue ID、Message-ID 和 UID checkpoint，不保存正文或 credential。
- [ ] **Step 7：执行 open-relay 测试。** 未认证外部→外部 relay 必须拒绝；认证用户只允许受控 sender/domain。
- [ ] **Step 8：验证 queue event/DSN 可消费、幂等重放、metrics 可采集。**
- [ ] **Step 9：执行 backup、隔离 restore、升级和回退实验。** 恢复后核对 principal、mailbox、queue、index/metadata、DKIM/TLS key 指纹。
- [ ] **Step 10：对照 M0 oracle 判定 PASS/FAIL。** FAIL 时停止本主路径并启动已记录 fallback，不进入生产。
- [ ] **Step 11：提交 IaC 与脱敏实验 receipt。**

### 5.3 M2：canonical HostedMailbox 真源

**Files:** contracts mail、canonical Prisma schema/migration/store/test。

**Consumes:** M0 状态合同。

**Produces:** strict public/internal DTO、RLS schema、tenant-safe store 和 optimistic credential rotation。

- [ ] **Step 1：写 strict contract tests。** 拒绝未知字段、非 UUID、跨 tenant membership、非法状态、非 lowercase 地址、credential version≤0。
- [ ] **Step 2：写 PostgreSQL integration tests。** 覆盖复合 FK、地址/principal unique、FORCE RLS、跨租户 0/拒绝、同 tenant admin/operator、并发 CAS 只有一个成功。
- [ ] **Step 3：运行测试并确认模型不存在而失败。**
- [ ] **Step 4：实现合同与 schema。** 不把 provider admin token、mailbox password 或 raw config 放入公开 DTO。
- [ ] **Step 5：生成 additive migration。** migration 不创建默认 mailbox、不写 secret、不修改 existing Lead/Auth 表。
- [ ] **Step 6：实现 store。** 所有 mutation 使用 `withTenantTransaction`、actor/request context、idempotency/optimistic version 和 audit event。
- [ ] **Step 7：在真实 PostgreSQL 16 fixture 运行两次 migration 与 RLS tests。**
- [ ] **Step 8：运行 package test/typecheck/schema validate。**

```bash
scripts/use-node24 npm run db:validate
scripts/use-node24 npm test --workspace @aivoya/contracts
scripts/use-node24 npm test --workspace @aivoya/database
scripts/use-node24 npm run typecheck --workspace @aivoya/database
git diff --check
```

- [ ] **Step 9：由独立 Sol 审查 migration、RLS、credential fields 和 tenant boundary 后提交。**

### 5.4 M3：复核阶段一双数据库发布链

**Files:** 默认不改；发现缺口时只在阶段一 deploy files 单独修复。

**Consumes:** 阶段一 production receipt。

**Produces:** canonical/Web 新 migration 可安全部署的证明。

- [ ] **Step 1：验证运行时角色的实际能力，而不是指纹与身份。**
  ⚠️ 2026-09-05 修正：原文「验证两个 runtime/migrator target 指纹与角色」建立在阶段一 H2
  「Web database 与 canonical 不同」之上，该前提**在生产不成立**（两者共库），H2 已废止。
  且“验证角色”若只确认在用哪个角色，无法发现权限为空——这正是阶段一 T8 处理的故障形态
  （`42501 permission denied for table`）。
  本步骤改为：确认 `HostedMailbox` 相关新表对运行时角色（生产为 `aivoya_app`）**实际可读写**，
  且 `ALTER DEFAULT PRIVILEGES` 对新建表生效。
  依据见 `project_context/14` §1.1.1 与 §4.9 T8、`project_context/16` §1.3.1。
- [ ] **Step 2：在隔离 PG16 分别应用 HostedMailbox canonical migration 和 managed projection Web migration。**
- [ ] **Step 3：验证两库备份、status、schema diff、failure injection 和旧 release forward compatibility。**
- [ ] **Step 4：若阶段一合同仍完整，记录 PASS 且不改文件；若发现缺口，停止 M4 并做独立 deploy PR。**

### 5.5 M4：Web managed projection、凭据 resolver 与人工绑定

**Files:** Web schema/migration、hosted-mailbox runtime、email/inbound 文件、三个 operator scripts。

**Consumes:** M2 canonical store；M3 deploy PASS。

**Produces:** external v1 不变、managed v2 默认 paused、按 tenant/user/account 显式发送和幂等绑定状态机。

- [ ] **Step 1：写 migration tests。** 旧行只增加 `external+legacy-v1` 默认值，其 ID/provider/email/host/ciphertext/status/counter/IMAP state 字节级不变。
- [ ] **Step 2：写账号选择 tests。** managed 未显式指定时永不被选中；普通用户只能选 assignedUserId=自己；admin 仍需显式指定；external 保持原 tenant-shared 行为。
- [ ] **Step 3：写 ownership conflict tests。** external upsert 遇到 managed 同地址返回 `EMAIL_ACCOUNT_OWNERSHIP_CONFLICT`，不得覆盖 managed 记录。
- [ ] **Step 4：写 binding state-machine tests。** REGISTERED→BINDING→paused projection→SMTP AUTH→IMAP AUTH→ACTIVE；任一步失败保留 ERROR/paused，重跑幂等。
- [ ] **Step 5：写 credential resolver tests。** managed 走 canonical-ref-v2 与 key/version；external 走 legacy-v1；公开响应和日志无 username/secret/raw provider error。
- [ ] **Step 6：写 inbound/thread tests。** 新建 Conversation 固定 `channelAccountId`；reply 使用原账号；同 Message-ID/UID 重放不重复。
- [ ] **Step 7：写发送限速 tests。** daily reservation 原子、min interval 生效、并发不超限；client 的 `rotate:true` 必须与 server 合同一致，managed 不自动轮转。
- [ ] **Step 8：实现 additive schema 和 runtime。** 未知 provider 不回退到阿里配置。
- [ ] **Step 9：实现 operator scripts。** 敏感值只从隐藏 stdin/安全存储读取，不进入参数、history 或日志；脚本输出 ID、状态和固定错误码。
- [ ] **Step 10：运行 Web focused tests、PostgreSQL migration、typecheck 和 lint baseline delta。**
- [ ] **Step 11：独立审查 external 回归、tenant/user scope、duplicate send 和 secret scan 后提交。**

### 5.6 M5：投递 fixture 与真实验收矩阵

**Files:** 四个 `.eml` fixtures 和 deliverability acceptance 文档。

**Consumes:** M0 状态合同。

**Produces:** 可重复解析且无真实 PII/secret 的 hard/soft/positive/complaint 样本；真实矩阵证据模板。

- [ ] **Step 1：从标准格式制作合成 fixture。** 使用保留示例域，不复制真实客户邮件。
- [ ] **Step 2：为每个 fixture 写预期 event、status code、recipient token 和 digest。**
- [ ] **Step 3：定义真实矩阵的最小证据：submission time/queue id、remote MX result、Message-ID、Authentication-Results、reply/IMAP、DSN replay。**
- [ ] **Step 4：定义敏感信息脱敏规则。** 保存 recipient domain，不保存完整地址或正文。
- [ ] **Step 5：review 并提交。**

### 5.7 M6：DeliveryEvent、DSN/ARF 与 suppression

**Files:** Web event schema/migration、delivery parsers/processors/tests。

**Consumes:** M1 queue/event 实证；M4 account/attempt identity；M5 fixtures。

**Produces:** idempotent delivery ledger；hard bounce/complaint suppression transaction；manual review queue。

- [ ] **Step 1：写 parser unit tests。** 覆盖 multipart/report、Original/Final Recipient、Action、Status、原 Message-ID、malformed input、size limit 和无正文日志。
- [ ] **Step 2：写 event idempotency tests。** 同 source ID/digest replay 不新增；不同 digest conflict，暂停 scope 并进入 manual review。
- [ ] **Step 3：写 association tests。** Return-Path token、Message-ID、providerQueueId 必须唯一关联同 tenant/account/attempt；未知或多匹配不猜测。
- [ ] **Step 4：写 hard/soft tests。** 4xx/deferred 不写 suppression；确定 5xx/hard bounce 原子写 event+suppression；ARF complaint 同理。
- [ ] **Step 5：写跨租户和 webhook/event replay tests。** 任意跨租户 ID 返回 404/拒绝，不能靠 caller 提供 tenant 直接信任。
- [ ] **Step 6：实现 additive event schema、unique constraint 和 parser/processor。**
- [ ] **Step 7：修正发送状态。** SMTP submission 只写 `submission_accepted`；只有相应事件才能推进 remote/delivery 状态。
- [ ] **Step 8：运行 unit、真实 PostgreSQL transaction、API integration 和 failure injection。**
- [ ] **Step 9：独立审查后提交。**

### 5.8 M7：监控、暂停、备份恢复和 external 全回归

**Files:** Mail Host ops scripts/docs、可选 API health adapter；不混入业务模型重构。

**Consumes:** M1、M4、M6。

**Produces:** 可观测指标、告警、三级 pause、恢复 receipt、external provider 回归。

- [ ] **Step 1：实现脱敏指标。** queue depth/oldest age、4xx/5xx、per-domain defer、IMAP lag、DSN/FBL lag、disk/inode、cert expiry、backup age、blocklist signal。
- [ ] **Step 2：实现 global/tenant/account pause。** pause 停止新 submission，但保留 25 inbound、IMAP 和 DSN/FBL，让在途结果收敛。
- [ ] **Step 3：执行完整 backup/restore drill。** 记录 RPO/RTO 实测值，不提前承诺 SLA。
- [ ] **Step 4：回归所有 external provider fixture。** 账号 ID、密文、status、counter、UIDVALIDITY/watermark 不变；managed failure 不改变 external 状态。
- [ ] **Step 5：故障注入 Mail Host timeout、4xx storm、disk threshold、cert warning、IMAP failure、event lag。**
- [ ] **Step 6：确认应用整体 readiness 不因 managed mail down 失败，邮件 feature health 明确 degraded。**
- [ ] **Step 7：提交监控和 runbook 变更。**

### 5.9 M8：真实送达与金丝雀

**Files:** 不写业务代码；更新脱敏 acceptance receipt。

**Consumes:** M1–M7 全部 PASS。

**Produces:** 内部金丝雀、真实送达矩阵和是否进入 design partner 的明确结论。

- [ ] **Step 1：实验室仅使用测试域与受控收件箱。**
- [ ] **Step 2：内部 tenant 人工创建 2–3 个 managed mailbox。** 默认 paused；显式绑定和激活。
- [ ] **Step 3：首周每 mailbox 每天不超过 10 封、IP 每天不超过 25 封；每封收件人和内容人工批准。**
- [ ] **Step 4：执行 Gmail、Outlook.com、企业 custom domain、Yahoo/iCloud 至少一个、受控自有域矩阵。**
- [ ] **Step 5：每格核验 submission、queue、remote MX、Message-ID、Authentication-Results、reply→IMAP→Unibox exactly once。**
- [ ] **Step 6：验证不存在收件人 hard bounce、临时 4xx 和同 DSN replay。**
- [ ] **Step 7：连续 7 天无立即暂停条件后，才允许一个 design partner、小名单、逐封人工批准。**
- [ ] **Step 8：由主控签署 acceptance；未达标则保持内部 paused/degraded，不把 PoC 当生产完成。**

## 6. 测试与验收梯度

### 6.1 自动化门禁

1. contracts：strict Zod、未知字段、公开 DTO secret scan。
2. pure unit：地址规范化、状态机、账号选择、credential version、DSN/ARF、限速和 pause。
3. PostgreSQL 16：RLS、复合 FK、unique、event/suppression transaction、并发 reservation/CAS。
4. Web/API integration：session、permission、tenant/user scope、idempotency、cross-tenant 404。
5. migration：clean DB、阶段一生产结构脱敏快照、重复 deploy、失败注入、旧 release forward compatibility。
6. Mail Host contract：fixed digest、private admin、ports、persistent volumes、no defaults/secrets。
7. protocol：SMTP AUTH/submission、IMAP UIDVALIDITY、open relay reject、queue event/DSN replay。
8. resilience：Mail Host timeout、queue backlog、disk/cert/backup threshold、app restart、event consumer restart。
9. full regression：external SMTP/IMAP、Unibox、campaign send、阶段一非邮件核心链。

最低合并门：相关 workspace unit/integration、`db:validate`、typecheck、lint baseline delta、build、`test:deploy`、mail-host contract、`git diff --check`。

### 6.2 真实送达 PASS

每个目标收件服务必须保存脱敏证据：

- SMTP submission accepted time 和 queue ID。
- 远端 MX 最终响应。
- 收件端实际 Message-ID 与原始 `Authentication-Results`。
- SPF、DKIM、DMARC alignment。
- Reply→IMAP→Unibox exactly once。
- hard bounce→SendAttempt/Event→Suppression。
- 4xx 保持 deferred，不提前标 failed/delivered。
- DSN replay 不产生第二次状态变化。

人工观察 Inbox 可作为一次验收证据，但不得产品化为“自动垃圾标记检测”。

### 6.3 立即暂停条件

- 任意 open relay、公开 admin、tenant/user 越权或 secret 泄漏。
- TLS 无效，PTR/HELO 不一致，SPF/DKIM/DMARC fail。
- 金丝雀出现一宗 confirmed complaint。
- 首批 20 封出现 2 个 hard bounce，或最近 100 封 hard bounce >2%。
- 某主要收件域 deferred >20% 持续 15 分钟，或最老 queue item >1 小时。
- delivery event conflict 或无法关联 account/attempt 的比例非零且未进入 manual review。
- DSN/FBL lag >5 分钟，或 IMAP 连续两个周期失败。
- disk/inode ≥80%，backup age >26 小时，certificate 剩余 <14 天。
- IP/domain 进入主要 blocklist。

## 7. 回退与恢复

1. 关闭 `HOSTED_MAIL_ENABLED`，canonical mailbox 与 managed projection 置 `PAUSED/paused`。
2. 停止新 submission；继续开放 25、IMAP、DSN/FBL，让在途结果收敛。
3. 不自动切回 existing external SMTP；改变发件身份需要重新授权和人工选择。
4. 应用代码可回退 symlink；additive migration、delivery event 和 suppression 保留，不做 destructive down migration。
5. Mail Host 回退前冻结 submission、导出 queue 并完成备份；恢复后先核对已 accepted 的 message，避免重复投递。
6. MX/SPF/DKIM 和旧 selector 不立即删除，覆盖在途 queue 和 reply 窗口。
7. Stalwart PoC 硬退出失败时，保留脱敏证据和 IaC 分支，不部署 production；启动 Postfix+Dovecot+Rspamd 的独立评估，不在原环境混装。
8. managed scope 失败只能暂停 managed；不得修改 external status、counter、credential 或 sync watermark。

## 8. 阶段交接

### 8.1 交付制品

- Stalwart evaluation PASS/FAIL 与固定 digest。
- 独立 Mail Host IaC、网络/DNS/TLS receipt、open-relay evidence。
- canonical/Web 两套 migration head、RLS 和 external compatibility receipt。
- operator provisioning/binding/pause/rotation runbook。
- delivery state、DSN/ARF replay、suppression 和 manual review receipt。
- monitoring、backup/restore、RPO/RTO 实测值。
- 真实送达矩阵、金丝雀观察和暂停事件。
- 未满足项与 fallback 状态。

### 8.2 进入阶段三的条件

阶段二完成不自动启动全部长期项目。进入 `project_context/16-long-term-convergence-plan-20260904.md` 前必须：

- 阶段二当前 stage 已结束并记录满足/未满足项。
- managed mailbox 仍可被全局/tenant/account 三级暂停。
- external v1 全回归通过，无数据或行为漂移。
- REST/service、RLS、audit、idempotency 和 delivery state 已稳定，才能讨论邮箱自动化或 MCP。
- canonical Lead、CRM 和邮箱自动化分别设独立 program/lane；禁止一次性大迁移。
- 任何自动替换都继承 suppression、complaint、quota 和 thread identity，不能成为规避限制的手段。
