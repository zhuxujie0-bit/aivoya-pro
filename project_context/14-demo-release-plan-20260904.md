# 演示版安全发布与线上验收 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在不以自建 SMTP 为前提的条件下，把当前 integration 安全发布为 2026-09-05 可演示版本，并让 localhost、GitHub integration、GitHub main 与 production 最终对齐到同一个 release commit。

**Architecture:** 先只读确认生产 Web 数据库的真实身份，再补齐 canonical/Web 双数据库的独立迁移、备份和失败保护；同时把失效 SMTP/IMAP 凭据降级成明确错误状态。所有修改形成单一候选提交，经隔离数据库演练和发布梯度验证后，以 integration 合入 main 产生的 merge commit 作为唯一 release，最后验收生产并快进其它基线。

**Tech Stack:** Node.js 24、npm 11、TypeScript、NestJS、React/Vite、Prisma 7、PostgreSQL 16、Vitest/Node test、GitHub Actions、systemd、Bash。

**Spec:** `project_context/05-unify-decisions-20260903.md`（尤其 266–319 行）；本计划是阶段一的当前执行事实源，旧的 `project_context/13-campaign-plan-20260903-pm.md` 与 `~/.claude/plans/eager-seeking-feigenbaum.md` 只作历史参考，不提供执行授权。

## Global Constraints（全局约束）

- 本阶段优先让团队尽快测试；自建 SMTP、Stalwart、邮箱自动化、完整 CRM 和 canonical Lead 收敛均不得阻塞发布。
- 当前起始基线为 `integration/content-pipeline-test-20260901@c53e67b0`；执行 T0 时必须重新 fetch，以实时 SHA 替换本计划中的历史快照。
- 正式发布只能由 integration 合入 `main` 后的 merge commit 触发；不得把直接部署 integration 当作正式统一。
- 生产只有一套运行环境；T6 开始后严格串行，任何在途部署未结束前不得触发第二次部署。
- Web runtime 数据库和 canonical 数据库必须是两个独立 PostgreSQL database；不得靠库名、旧文档或 URL 字符串替换猜测生产目标。
- migration 使用 migrator 凭据；运行时使用最小权限角色。任何日志、报告或测试制品不得输出 DSN、密码、Token、Cookie、私钥或完整环境文件。
- D、B1、B2 Web migrations 均按加法迁移处理；应用回滚不自动执行 `rollback.sql`，数据库恢复必须单独授权。
- `EMAIL_CREDENTIAL_KEY` 继续作为生产启动硬依赖；“没有有效 SMTP 账号”不是应用启动依赖，也不是停止发布条件。
- 数字人和工厂巡礼入口继续 `enabled:false`。
- 所有 Node/npm 命令通过 `scripts/use-node24` 执行。
- 当前两个未跟踪副本 `ProductFolders 2.tsx`、`ProductFolders.test 2.tsx` 不删除、不提交、不纳入候选；最终验收使用另一个干净 worktree。
- 实施、数据库写入、main merge、生产部署、恢复和最终 acceptance 尚未由本计划自动授权；到对应 checkpoint 由主控复核实际状态。

---

## 1. 发布边界与完成定义

### 1.1 当前现状

| 层级 | 规划时基线 | 事实状态 |
|---|---|---|
| localhost | `integration@c53e67b0` | API、Web、Worker 从 integration worktree 运行；该 worktree 含两个无关未跟踪副本 |
| GitHub integration | `personal/integration/content-pipeline-test-20260901@c53e67b0` | 与规划时 localhost HEAD 一致 |
| GitHub main | `personal/main@d845e568` | 落后于 integration |
| production | `main@d845e568` | 不含最新 Winston B/D、第二轮反馈、线索广场和部署加固 |

已完成并位于 integration 的产品能力：

- Winston 第一轮 P-01～P-13 代码闭环。
- Winston 第二轮 R2-01～R2-03 代码闭环。
- 线索广场、我的线索、认领、退回和关系过滤。
- 部署健康诊断、Worker 冷启动重试、restart 稳定性判断和邮箱同步异常保护。
- 本地正确 `aivoya_web` 上 D/B1/B2 migrations 与真实 PostgreSQL 冒烟。

当前两个发布阻断：

1. 部署链只自动处理 `packages/database/prisma/migrations`，没有识别、备份或迁移 `apps/web/prisma/migrations`。
2. SMTP/IMAP 认证失败不会可靠地把账号状态持久化为错误，设置页可能仅因存在账号记录而显示“已连接”。

### 1.2 预期结果

设 integration 候选为 `C`，合入 main 产生的 merge commit 为 `R`。本阶段完成时必须同时成立：

- `personal/main == R`。
- `personal/integration/content-pipeline-test-20260901 == R`，且为 `--ff-only` 快进。
- production `/opt/aivoya/current/.release-commit == R`，网站 release marker 也为 `R`。
- localhost API、Web、Worker 均从干净的 `R` worktree 启动。
- canonical 与 Web database 都没有 pending/failed migration 或未知 drift。
- D/B1/B2 Web migrations 已在生产真实 Web database 上各应用一次。
- SMTP 无有效授权时，UI 明确显示认证失败或未连接，发信不显示成功；登录、上传、搜索、线索、内容资产、Analytics、Agents 和历史 Unibox 不受影响。
- 核心演示路径在真实生产环境通过，跨租户读取与写入均未发生。

### 1.3 本阶段范围

- 生产 Web database 只读诊断。
- Web 独立 migration 命令与环境合同。
- canonical/Web 双库备份、迁移、目标校验和失败保护。
- SMTP/IMAP 认证失败状态化与设置页安全降级。
- 唯一 release candidate、integration→main merge、自动部署。
- 生产验收及四处 SHA 对齐。
- Winston 两轮、线索广场和部署加固的聚焦回归。

### 1.4 本阶段非范围

- 自建 SMTP/Stalwart、独立邮件 IP、PTR、SPF、DKIM、DMARC。
- Gmail、Microsoft、阿里或其它供应商的新授权/OAuth 实现。
- 自动注册邮箱、有效性检测、垃圾箱检测、自动更换和邮箱 MCP。
- canonical Lead 收敛与完整 CRM。
- 清理本机 canonical `aivoya` 中误入的 Web migration 记录。
- 数字人和工厂巡礼开放或效果打磨。
- 历史 key/password 轮换；其安全风险保持在延期台账中，进入专项时另设授权点。

### 1.5 硬 checkpoint

| Gate | 通过条件 | 不通过时动作 |
|---|---|---|
| H0 基线冻结 | fresh fetch 后记录完整 SHA、merge-base；候选 worktree 干净 | main/integration 变化则废弃旧候选并重算 |
| H1 Web DB 身份 | 从运行中 Web MainPID 的进程环境取目标指纹，并用只读 SQL 核验 Web 表与 migration 状态 | 无法确认即停止发布，不猜测 |
| H2 双库合同 | Web runtime 与 Web migrator 是同一 host/port/database；与 canonical database 不同 | 修正配置合同后重验 |
| H3 备份与演练 | 两库备份均可 `pg_restore --list`；Web 三迁移在隔离 PG16 恢复副本成功 | 不进入候选门禁 |
| H4 候选门禁 | deploy tests、typecheck、build、聚焦回归和无新增 baseline failure | 任何修改产生新候选并重跑相关梯度 |
| H5 发布授权 | PR head=`C`；main 未漂移；确认 merge commit 会触发生产部署 | main 漂移则回到 T0 |
| H6 生产验收 | exact SHA、两库、服务、租户隔离和核心演示链通过 | 依停止条件选择应用回滚或暂停写入 |
| H7 四处对齐 | main/integration/localhost/production 全为 `R` | 未对齐不得宣布完成 |

## 2. 文件结构与接口地图

### 2.1 新建文件

| 文件 | 单一职责 |
|---|---|
| `scripts/diagnose-web-runtime.mjs` | 从运行中 Web service 发现并脱敏核验实际 Web DB 目标与 migration 状态 |
| `scripts/diagnose-web-runtime.test.mjs` | 覆盖进程发现、URL 指纹、只读检查和 secret redaction |
| `docs/operations/production-database-migrations.md` | 固定 canonical/Web 双库身份、角色、备份、演练、失败与恢复边界 |

### 2.2 修改文件

| 文件组 | 职责 |
|---|---|
| `.github/workflows/deploy-production.yml`、`scripts/deploy-workflow.test.mjs` | 提供“只诊断不部署”的 workflow_dispatch 路径，并确保 main 自动部署行为不被改变 |
| `apps/web/package.json`、root `package.json` | 增加明确的 Web migrate deploy 入口，与 canonical 命令分名 |
| `.env.example`、`AGENTS.md` | 消除“Web 与 canonical 共库/SQLite”的陈旧说明，声明两个 PostgreSQL database 和 direct URL 边界 |
| `scripts/deploy-prebuilt.sh`、`scripts/deploy-prebuilt.test.mjs` | prebuilt 发布的双库变化检测、目标校验、备份、迁移和回滚合同 |
| `scripts/deploy-production.sh`、`scripts/deploy-production.test.mjs` | source deployment 与 prebuilt deployment 保持同一双库合同 |
| `apps/web/src/server/inbound-email-sync.ts`、`inbound-email-prisma-repository.ts` | IMAP 认证失败归类、账号状态持久化和同步排除 |
| `apps/web/src/server/email-runtime.ts`、`email-api.ts`、`email-prisma-repository.ts`、`email-service.ts` | SMTP 认证失败状态化、连接账号选择、成功恢复与安全错误 DTO |
| `apps/web/src/lib/email/client.ts`、`IntegrationsSection.tsx` | 浏览器端严格解析邮箱状态，不把“有记录”当“已连接” |
| 对应 `*.test.ts(x)` | 钉死认证失败、瞬时网络失败、恢复、无邮箱核心链不受影响等行为 |

### 2.3 任务间稳定接口

T1 产出的脱敏诊断对象必须至少提供以下语义；字段值不得含 DSN：

```ts
interface WebDatabaseDiagnostic {
  serviceActive: boolean
  releaseCommit: string
  targetFingerprint: string
  databaseName: string
  runtimeRole: string
  webBaselinePresent: boolean
  lastAppliedMigration: string | null
  pendingMigrationCount: number
  failedMigrationCount: number
}
```

T2/T3 使用统一的环境合同：

```text
DATABASE_DIRECT_URL      = canonical migrator DSN
WEB_DATABASE_DIRECT_URL  = Web migrator DSN
DATABASE_URL             = 当前子进程对应的 runtime/migration datasource；只在命令作用域映射
```

邮箱状态使用现有 `ChannelAccount.status` 和 `lastError`，本阶段不增加 migration。持久化错误只使用固定安全码：

```text
EMAIL_AUTHENTICATION_FAILED
EMAIL_CONNECTION_TEMPORARILY_UNAVAILABLE
EMAIL_ACCOUNT_NOT_CONNECTED
```

## 3. 任务图与调度

### 3.1 依赖图

```mermaid
flowchart TD
  T0["T0 冻结基线与干净候选"]
  T1["T1 只读确认生产 Web DB"]
  T2["T2 Web migration 命令与环境合同"]
  T3["T3 双库备份与迁移发布链"]
  T4["T4 SMTP/IMAP 安全降级"]
  T5["T5 单一候选与测试梯度"]
  T6["T6 合入 main 并自动部署 R"]
  T7["T7 生产验收与四处对齐"]

  T0 --> T1
  T0 --> T4
  T1 --> T2 --> T3
  T1 --> T3
  T3 --> T5
  T4 --> T5
  T5 --> T6 --> T7
```

### 3.2 波次、Agent 与文件所有权

| 波次 | 任务 | 执行者 | Effort | 独占文件 | 串行边界 |
|---|---|---|---|---|---|
| 0 | T0 | 主控 | — | 无 | 先于所有写入 |
| 1A | T1 | Codex Sol | xhigh | diagnostic、workflow、workflow test | 与 T4 并行 |
| 1B | T4 | Codex Sol | high | email/inbound/UI 及其测试 | 与 T1 并行，不碰 deploy 文件 |
| 1C | 验收矩阵只读核对 | Codex Luna | high | 不写文件 | 为 T2–T5 提供检查表 |
| 2A | T2 | Codex Luna | medium | package scripts、环境文档 | 依赖 T1 receipt |
| 2B | T3 | Codex Sol | xhigh | deploy scripts/tests | 依赖 T1+T2 |
| 2C | T3 失败注入复审 | Codex Luna | high | 只读，不修改 T3 文件 | T3 作者不得自签 PASS |
| 3 | T5 对抗审查 | Codex Sol | xhigh | 只读 | 单一候选形成后 |
| 4 | T6–T7 | 主控 | — | GitHub、production、baseline | 全部串行 |

并发上限：主控加三个 Agent；写入 Agent 同时不超过两个。生产和 main 相关动作永不委托。

每次 Agent 交接必须包含：base/head SHA、exact changed files、合同逐项 PASS/FAIL、完整命令与退出码、未验证项、`git diff --check`；数据库和邮箱报告只返回脱敏标识与固定错误码。

## 4. 实施任务

### 4.1 T0：冻结候选基线

**Files:** 不修改文件。

**Produces:** baseline receipt，包括 integration/main 40 位 SHA、merge-base、左右提交数、候选 worktree 路径和无未跟踪文件证明。

- [ ] **Step 1：刷新远端事实。**

```bash
git fetch personal --prune
git rev-parse personal/integration/content-pipeline-test-20260901
git rev-parse personal/main
git merge-base personal/main personal/integration/content-pipeline-test-20260901
git rev-list --left-right --count personal/main...personal/integration/content-pipeline-test-20260901
```

- [ ] **Step 2：确认 integration 本地/远端一致。** 若当前 worktree HEAD 与远端不一致，停止并查明来源，不做 reset。

- [ ] **Step 3：从最新 integration 创建干净候选 worktree。** 不复制 `.env` 内容；只使用受控软链或会话环境。

- [ ] **Step 4：在候选 worktree 验证 `git status --porcelain=v1` 为空。** 两个 `ProductFolders 2` 副本继续留在原 worktree，不处理。

- [ ] **Step 5：生成 baseline receipt 并由主控确认。** main 在此后前进即使所有测试已绿，也必须废弃旧 merge 结论并重新执行 T0。

**Commit:** 无。

### 4.2 T1：生产 Web database 只读诊断

**Files:**

- Create: `scripts/diagnose-web-runtime.mjs`
- Create: `scripts/diagnose-web-runtime.test.mjs`
- Modify: `.github/workflows/deploy-production.yml`
- Modify: `scripts/deploy-workflow.test.mjs`
- Modify: `package.json`

**Consumes:** T0 baseline receipt；现有 `scripts/diagnose-worker-runtime.mjs` 的 MainPID、`/proc/<pid>/environ`、release marker 与 redaction 模式。

**Produces:** `WebDatabaseDiagnostic` 脱敏 JSON；workflow_dispatch 的 `diagnose_web_database` 只读入口。

- [ ] **Step 1：先补 failing contract tests。** 覆盖 service inactive、MainPID 无效、非 PostgreSQL URL、正常 URL 指纹、Web 基线表缺失、pending/failed migration 和输出中不得出现密码/host raw value。

- [ ] **Step 2：运行新测试并确认因入口不存在而失败。**

```bash
scripts/use-node24 node --test scripts/diagnose-web-runtime.test.mjs
```

- [ ] **Step 3：实现 URL 解析和目标指纹。** 只保留规范化 host hash、port 和 database；禁止回显 username/password/query parameters。

- [ ] **Step 4：实现 systemd MainPID 与进程级环境读取。** 固定服务名 `aivoya-web-runtime.service`；不读取或打印整个 `.env`。

- [ ] **Step 5：实现只读 SQL。** 查询 `current_database()`、`current_user`、Web 基线表存在性、最后成功 migration、pending/failed 数；显式 read-only transaction。

- [ ] **Step 6：为 workflow 增加 diagnosis input 和 job。** 修改 deploy job 条件，确保 `diagnose_web_database=true` 时不会进入任何 deploy、migration、restart 或 symlink step。

- [ ] **Step 7：运行 focused tests。**

```bash
scripts/use-node24 node --test scripts/diagnose-web-runtime.test.mjs
scripts/use-node24 node --test scripts/deploy-workflow.test.mjs
scripts/use-node24 npm run test:deploy
```

- [ ] **Step 8：主控触发只读 workflow，并核验返回只含诊断对象。** 任何 DSN 或 secret 泄漏立即停止并轮换相关 secret，不进入 T2。

- [ ] **Step 9：提交。**

```bash
git add scripts/diagnose-web-runtime.mjs scripts/diagnose-web-runtime.test.mjs \
  .github/workflows/deploy-production.yml scripts/deploy-workflow.test.mjs package.json
git commit -m "chore(deploy): add redacted web database diagnostics"
```

### 4.3 T2：建立独立 Web migration 命令与配置合同

**Files:**

- Modify: `apps/web/package.json`
- Modify: `package.json`
- Modify: `.env.example`
- Modify: `AGENTS.md`
- Create: `docs/operations/production-database-migrations.md`

**Consumes:** T1 的 production target fingerprint 和真实 database identity。

**Produces:** `db:deploy:canonical`、`db:deploy:web` 两个无歧义命令；`WEB_DATABASE_DIRECT_URL` 合同。

- [ ] **Step 1：为 package/deploy contract 增加失败断言。** 断言 Web workspace 缺少 `db:deploy`、root 缺少分名命令时失败。

- [ ] **Step 2：在 Web workspace 增加 `db:deploy: "prisma migrate deploy"`。** 保持 `apps/web/prisma.config.ts` 为唯一 Web Prisma 配置。

- [ ] **Step 3：在 root 明确增加 canonical/Web 两个命令。** 不改变现有 canonical schema 路径；旧 `db:deploy` 若保留，必须只作为 canonical 的兼容别名并在文档中写明。

- [ ] **Step 4：修正 `.env.example` 与 `AGENTS.md`。** 明确 Web schema 当前也是 PostgreSQL、使用独立 database；禁止写入真实 host、库名、用户名和密码。

- [ ] **Step 5：写双库 runbook。** 记录 runtime/direct URL、角色权限、目标指纹、备份命名、迁移顺序、不可自动 down migration 和手工恢复 checkpoint。

- [ ] **Step 6：验证 Prisma 配置和命令发现。**

```bash
scripts/use-node24 npm run --workspace @aivoya/web
scripts/use-node24 npm run db:generate --workspace @aivoya/web
scripts/use-node24 npx prisma validate --config apps/web/prisma.config.ts
git diff --check
```

- [ ] **Step 7：提交。**

```bash
git add apps/web/package.json package.json .env.example AGENTS.md \
  docs/operations/production-database-migrations.md
git commit -m "chore(db): add explicit web migration contract"
```

### 4.4 T3：部署脚本支持双库备份与迁移

**Files:**

- Modify: `scripts/deploy-prebuilt.sh`
- Modify: `scripts/deploy-prebuilt.test.mjs`
- Modify: `scripts/deploy-production.sh`
- Modify: `scripts/deploy-production.test.mjs`

**Consumes:** T1 target fingerprint；T2 command/env contract。

**Produces:** `CANONICAL_MIGRATION_REQUIRED`、`WEB_MIGRATION_REQUIRED` 独立路径；两个可验证 dump；迁移失败不切版本的 release contract。

- [ ] **Step 1：先写变化矩阵测试。** 分别覆盖“只有 canonical”“只有 Web”“两者都有”“两者都没有”。

- [ ] **Step 2：写目标校验失败测试。** 覆盖 Web direct URL 缺失、runtime/migrator mismatch、Web/canonical 同 database、URL 无法解析。

- [ ] **Step 3：写备份与失败注入测试。** 覆盖 Web dump 无效、canonical dump 无效、任一 migration 失败、Web migration 成功但 health 失败。

- [ ] **Step 4：运行测试并确认旧脚本无法满足新增断言。**

```bash
scripts/use-node24 node --test scripts/deploy-prebuilt.test.mjs
scripts/use-node24 node --test scripts/deploy-production.test.mjs
```

- [ ] **Step 5：分别计算两类 migration 目录差异。** 输出只有 `canonicalMigration=0|1`、`webMigration=0|1`、stage、release SHA。

- [ ] **Step 6：实现双库目标校验。** Web direct 目标必须等于 T1 runtime 指纹，并与 canonical 指纹不同；任何失败发生在 `systemctl stop` 与 symlink switch 之前。

- [ ] **Step 7：实现双备份。** 文件名和校验结果分开；每个 dump 都必须通过 `pg_restore --list` 才可继续。

- [ ] **Step 8：实现迁移顺序。** canonical migrate → canonical status → Web migrate → Web status/schema check → stop/switch/restart；无需迁移的库不得要求无关 direct URL。

- [ ] **Step 9：固定回滚语义。** migration 后健康失败只回滚 backend/website symlink 和服务配置；不运行 D/B1/B2 rollback，不自动恢复 database。

- [ ] **Step 10：让 source deploy 与 prebuilt deploy 共用同一合同。** 不允许 workflow_dispatch 绕过 Web migration。

- [ ] **Step 11：运行发布合同测试。**

```bash
scripts/use-node24 node --test scripts/deploy-prebuilt.test.mjs
scripts/use-node24 node --test scripts/deploy-production.test.mjs
scripts/use-node24 npm run test:deploy
git diff --check
```

- [ ] **Step 12：由未参与实现的 Luna 逐项做失败注入复审。** 没有独立 PASS 不合入候选。

- [ ] **Step 13：提交。**

```bash
git add scripts/deploy-prebuilt.sh scripts/deploy-prebuilt.test.mjs \
  scripts/deploy-production.sh scripts/deploy-production.test.mjs
git commit -m "fix(deploy): back up and migrate the active web database"
```

### 4.5 T4：SMTP/IMAP 认证失败安全降级

**Files:**

- Modify: `apps/web/src/server/inbound-email-sync.ts`
- Modify: `apps/web/src/server/inbound-email-prisma-repository.ts`
- Modify: `apps/web/src/server/email-runtime.ts`
- Modify: `apps/web/src/server/email-api.ts`
- Modify: `apps/web/src/server/email-prisma-repository.ts`
- Modify: `apps/web/src/server/email-service.ts`
- Modify: `apps/web/src/lib/email/client.ts`
- Modify: `apps/web/src/components/pages/settings/IntegrationsSection.tsx`
- Test: 对应现有 `*.test.ts(x)`，包括 `inbound-email-sync.test.ts`

**Consumes:** 现有 `ChannelAccount.status/lastError`、`safeEmailError` 和 IMAP socket error listener。

**Produces:** 固定错误码、账号状态更新与恢复合同；无有效邮箱时的显式失败 DTO。

- [ ] **Step 1：写 SMTP EAUTH/535 failing tests。** 断言按 tenant+account id 写 `status="error"`、固定 `lastError`、发送结果 `sent:false`，且不生成成功 Message/toast。

- [ ] **Step 2：写 IMAP AUTHENTICATIONFAILED/EAUTH failing tests。** 断言同步进程不退出、账号进入 error、后续定时选择排除该账号。

- [ ] **Step 3：写瞬时网络错误测试。** timeout/connection reset 返回“暂时不可用”，不伪装认证失败，不永久清除凭据。

- [ ] **Step 4：写恢复测试。** 重新测试并保存成功后 `status="connected"`、`lastError=null`，同步重新可选。

- [ ] **Step 5：写设置页测试。** `status=error` 即使存在账号记录也显示“认证失败，请重新配置”；无账号显示未连接；只有 connected 才显示已连接。

- [ ] **Step 6：写非邮箱能力隔离测试。** 邮箱 resolver 无可用账号时，历史 Unibox 查询和用户星标/翻译仍能工作；邮件 mutation 明确失败，不影响 Web runtime readiness。

- [ ] **Step 7：实现认证错误分类与 repository 状态更新。** `lastError` 只存固定安全码，不保存服务商原始响应。

- [ ] **Step 8：收紧 connected account 查询。** `error` 账号不进入发信或同步；campaign send 失败保持可重试 `pending/manual-review`，不标 completed。

- [ ] **Step 9：实现成功恢复和 UI 状态。** 保持 `EMAIL_CREDENTIAL_KEY` 的 fail-closed 行为不变。

- [ ] **Step 10：运行聚焦测试。**

```bash
scripts/use-node24 npm run test --workspace @aivoya/web -- \
  src/server/email-api.test.ts \
  src/server/email-runtime.test.ts \
  src/server/inbound-email-sync.test.ts \
  src/server/inbound-email-prisma-repository.test.ts \
  src/components/pages/settings/IntegrationsSection.test.tsx \
  src/lib/email/client.test.ts
scripts/use-node24 npm run typecheck --workspace @aivoya/web
scripts/use-node24 npm run lint --workspace @aivoya/web
git diff --check
```

- [ ] **Step 11：提交。**

```bash
git add apps/web/src/server apps/web/src/lib/email \
  apps/web/src/components/pages/settings/IntegrationsSection.tsx \
  apps/web/src/components/pages/settings/IntegrationsSection.test.tsx
git commit -m "fix(email): surface mailbox authentication failure safely"
```

### 4.6 T5：形成唯一候选并执行发布梯度

**Files:** 不新增业务文件；只整合 T1–T4 已审查提交。

**Consumes:** H1–H4 全部证据。

**Produces:** immutable candidate SHA `C` 及与其绑定的测试 receipt。

- [ ] **Step 1：在干净候选 worktree 合并 T1–T4。** 所有冲突交回主控，Agent 不自行重解释合同。

- [ ] **Step 2：记录 `C`，冻结候选。** 测试后任何代码、migration、workflow 或文档合同改动都生成新 `C`。

- [ ] **Step 3：执行 G0–G4。** 结果必须绑定 `C`，不得用此前分支测试代替。

- [ ] **Step 4：在生产 Web 脱敏恢复副本或同结构隔离 PG16 上执行三条 Web migration。** 不在生产直接演练。

- [ ] **Step 5：比较旧 release 在加法 schema 上的读兼容。** 若旧代码不能启动或读取，回滚策略不成立，停止发布。

- [ ] **Step 6：由独立 Sol 对 candidate diff、tenant boundary、migration、secret output 和 accepted/sent 语义出具 PASS/FAIL。

- [ ] **Step 7：主控签署候选 receipt。** 任何未解释 FAIL 都不能带入 T6。

**Commit:** 无额外测试提交。

### 4.7 T6：合入 main 并自动发布

**Files:** 不修改文件。

**Consumes:** exact candidate `C` 和 H5 发布授权。

**Produces:** GitHub merge commit/release SHA `R`；自动部署 run。

- [ ] **Step 1：重新 fetch 并确认 PR head=`C`、base=`personal/main`、main 仍为 T0 冻结值。**

- [ ] **Step 2：确认没有其它 production workflow 正在运行。** concurrency 不自动取消在途部署。

- [ ] **Step 3：使用 merge commit 合入。** 禁止 squash/rebase；若仓库策略不允许 merge commit，停止并重定发布方案。

- [ ] **Step 4：记录 `R`。** `R` 是唯一正式 release identity，不能用 `C` 代替。

- [ ] **Step 5：观察 `push main@R` 自动部署。** 不先直接部署 integration；`workflow_dispatch(main@R)` 只可用于相同 SHA 重跑。

- [ ] **Step 6：若迁移前失败，保持旧生产；若迁移后失败，按第 7 节选择应用回滚或人工数据库处置。**

**Commit:** GitHub 产生 merge commit `R`。

### 4.8 T7：生产验收与四处 SHA 对齐

**Files:** 不修改业务文件。

**Consumes:** 部署成功的 `R`。

**Produces:** production acceptance receipt；四处 `R` 一致证明；阶段二入口判断。

- [ ] **Step 1：先验收 production exact SHA、服务和两库 migration。** 未通过前不得移动 integration 或 localhost。

- [ ] **Step 2：在指定体验租户执行第 6 节核心流程。** 所有写入带唯一验收标记，完成后只清理由本次创建且可安全删除的数据。

- [ ] **Step 3：执行跨租户对照。** 任一越权读取/写入立即停止，不得以“演示数据”豁免。

- [ ] **Step 4：验证无有效 SMTP 的降级。** 若用户此时提供有效授权，可附加做发送→收到→IMAP 回流，但该结果不改变主发布结论。

- [ ] **Step 5：验收通过后，将 integration `--ff-only` 快进到 `R` 并推送。** 禁止再造 merge commit。

- [ ] **Step 6：从干净 `R` worktree 重启 localhost 三进程。** 原 worktree 的两个未跟踪副本继续隔离，不混入。

- [ ] **Step 7：分别核对 GitHub main、GitHub integration、production marker、localhost HEAD 都等于 `R`。**

- [ ] **Step 8：记录满足项、未满足项和回退状态，再结束当前 goal stage。**

## 5. 测试梯度

### 5.1 G0：静态与边界

```bash
git status --porcelain=v1
git diff --check personal/main...HEAD
scripts/use-node24 npm run verify:runtime
scripts/use-node24 npm run verify:web
scripts/use-node24 npm run verify:memory-boundary
scripts/use-node24 npm run db:validate
```

通过：候选 worktree 干净；无 secret/凭据文件；runtime/Web/memory 合同和 canonical schema 有效。

### 5.2 G1：发布合同与构建

```bash
scripts/use-node24 npm run test:deploy
scripts/use-node24 npm run typecheck
scripts/use-node24 npm run build
scripts/use-node24 npm run verify:phase-one:production
scripts/use-node24 npm --prefix website run build
```

通过：所有命令 exit 0；GitHub PR smoke 不能替代 `test:deploy` 和完整 typecheck/build。

### 5.3 G2：Winston B/D 与邮箱聚焦回归

```bash
scripts/use-node24 npm run test --workspace @aivoya/web -- \
  src/pages/Inbox.test.tsx \
  src/pages/Leads.test.tsx \
  src/pages/Search.test.ts \
  src/components/pages/inbox/live-data.test.ts \
  src/components/pages/leads \
  src/components/pages/search \
  src/components/pages/settings/IntegrationsSection.test.tsx \
  src/lib/email/client.test.ts \
  src/lib/email/inbox-client.test.ts \
  src/lib/search-leads/client.test.ts \
  src/server/conversation-service.test.ts \
  src/server/email-api.test.ts \
  src/server/email-runtime.test.ts \
  src/server/inbound-email-api.test.ts \
  src/server/inbound-email-sync.test.ts \
  src/server/inbound-email-prisma-repository.test.ts \
  src/server/search-leads-api.test.ts \
  src/server/search-leads-prisma-repository.test.ts
```

通过：聚焦套件全绿；认证失败、搜索刷新恢复、CSV/裸域、关系/认领和用户状态持久化均有断言。

### 5.4 G3：隔离 PostgreSQL 16 migration rehearsal

在隔离恢复副本中，通过会话环境传入 Web migrator URL：

```bash
DATABASE_URL="$WEB_DATABASE_DIRECT_URL" scripts/use-node24 npm run db:deploy:web
DATABASE_URL="$WEB_DATABASE_DIRECT_URL" scripts/use-node24 npx prisma migrate status \
  --config apps/web/prisma.config.ts
DATABASE_URL="$WEB_DATABASE_DIRECT_URL" scripts/use-node24 npx prisma migrate diff \
  --config apps/web/prisma.config.ts \
  --from-config-datasource \
  --to-schema apps/web/prisma/schema.prisma \
  --exit-code
```

通过：

- D、B1、B2 各成功一次，重复 deploy 不增加行。
- schema diff exit 0。
- 原 Company、Lead、Conversation 行数不减少。
- B1 新字段对旧行为空值。
- B2 backfill 数量可由原数据解释，无孤儿或跨租户关系。
- 旧 release 能在迁移后的副本启动并读取。

### 5.5 G4：全仓回归

```bash
scripts/use-node24 npm test
scripts/use-node24 npm run lint
```

如果存在历史失败，同一命令必须在 `personal/main@d845e568`（或 T0 的实时 main）重跑形成 baseline delta。候选不得新增失败；“预存在”必须有 exact test/error 对照，不能口头豁免。

## 6. 生产验收

### 6.1 基础设施与身份

| 验收项 | 真实动作 | PASS |
|---|---|---|
| Release SHA | 查 GitHub run、current symlink 和网站 marker | 全部=`R` |
| 服务 | Web/API/Worker 连续两次诊断 | active；API live/ready 200；Worker restart 不增长 |
| canonical DB | migrate status、runtime role | 无 pending/failed；使用受限角色 |
| Web DB | runtime/migrator 指纹、status、schema diff | 指纹一致且不同于 canonical；D/B1/B2 applied；diff 0 |
| 日志 | 检查本次 release 窗口 | 无 secret、正文、DSN 或 provider 原始错误泄漏 |

### 6.2 演示价值链

| 路径 | 真实动作 | PASS |
|---|---|---|
| 登录 | trial A 登录，trial B/C 对照 | tenant/role 正确，跨租户不可见 |
| 产品资料 | 小 JPG/PDF/DOCX 上传并解析 | Job SUCCEEDED；证据与知识刷新可重读 |
| 内容资产 | 预览、下载已有海报和手册 | MIME、字节、SHA 正确；手册无空白页 |
| 搜索 | 提交真实搜索并刷新 `?job=` 页面 | 恢复同一结果，不重复 provider 请求，不显示供应商名 |
| CSV/裸域 | 带引号/重复/坏行 CSV；裸域输入 | preview/commit 可重读；HTTPS 归一化；危险 scheme 拒绝 |
| 线索广场 | A claim、B 冲突、A release、B claim | 单 active claim；409；刷新后保持；release 不删 Lead |
| 客户 360 | 从搜索与 Unibox 打开关联 Lead | leadId/联系人正确；不存在/跨租户返回安全结果 |
| Analytics/Agents | 有数据租户与空租户各打开 | 真实数据或明确“演示/接入中”，无伪 LIVE |
| Unibox | 两用户星标/翻译/刷新/重登 | 状态不串；缓存按消息；失败无成功提示 |
| 邮箱降级 | 对失效账号做一次受控测试/发送 | 认证失败或未连接；`sent:false`；核心服务仍健康 |

### 6.3 可选邮箱附加验收

只有用户本人在产品设置页提供有效授权时执行：测试连接 → 保存 → 发出 → 外部收到 → IMAP 回流。四段分别留证，不把 SMTP accepted 当 delivered；失败不改变“非邮箱主链可发布”的结论。

## 7. 回退、停止条件与恢复边界

### 7.1 回退矩阵

1. migration/backup 前失败：不停止服务、不切 symlink，旧 release 继续运行。
2. migration 后、switch 前失败：旧 release 继续运行；保留加法 schema，人工检查 migration 状态。
3. switch 后 health 失败：切回旧 backend/website symlink 和旧 worker drop-in，重启旧服务；不运行 Web rollback。
4. 发布后产品验收失败：若旧代码兼容加法 schema，应用回滚；冻结新写入并保留所有 migration/event 证据。
5. 数据库确认被破坏：先停止对应写入，再由主控选择恢复 canonical、Web 或两者；每个库使用自己的验证过备份。数据库恢复不等同于应用回滚。
6. D/B1/B2 rollback 会删列、表或关系数据，永不自动执行。

### 7.2 立即停止条件

- 无法从活跃 Web MainPID 无歧义确认实际 DB。
- Web runtime 与 Web migrator 不同目标，或 Web 与 canonical 是同一 database。
- 任一库出现 failed migration、未知 drift 或不可验证备份。
- 隔离 rehearsal 失败，或 B2 backfill/actor mapping 无法解释。
- main 在冻结后新增提交，或 PR 只能 squash/rebase。
- release marker 与 GitHub SHA 不一致。
- Worker restart 持续增长，或 migrated path 出现缺表/缺列 500。
- 任意跨租户读取或写入。
- SMTP/IMAP 错误导致 Web 进程退出，或 UI 仍显示已连接/已发送。
- 部署日志、测试制品或诊断输出出现 secret/DSN/邮件正文。

单纯 SMTP 授权失败不在停止条件中；只要降级真实、服务不崩溃、UI 不伪装成功，即可继续非邮箱主链发布。

## 8. 阶段交接

### 8.1 交付制品

- baseline receipt：T0 实时 SHA、merge-base、候选 worktree。
- Web DB diagnostic：脱敏指纹、角色、database、migration 状态。
- canonical/Web 双备份验证、隔离 migration rehearsal 和回滚演练记录。
- candidate `C` 与 release `R` 的测试/部署/生产验收 receipt。
- 四处 SHA 对齐证明。
- 未满足项、回滚动作和仍存风险。

### 8.2 进入阶段二的条件

阶段一完成并不自动启动阶段二。只有以下条件均成立，才把 `project_context/15-managed-mail-hosting-plan-20260904.md` 设为下一活动阶段：

- 生产 `R` 已被接受，四处 SHA 已对齐。
- 无效外部 SMTP 已安全降级，不再阻塞其它能力。
- 双数据库发布链在生产验证通过，可承载后续托管邮箱 schema。
- 自建邮件主机的域名、独立服务器/IP、DNS/PTR 控制权和试验费用边界由 Owner 明确。
- 当前 stage 已用 `goal.py end` 记录满足/未满足项；不能并行把阶段二标成活动 stage。
