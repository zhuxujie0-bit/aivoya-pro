# Login Trial Readiness

> 状态基线：2026-08-19，Login 17:00 fast-track。本文件同时记录本地试用验收与明确延期的生产硬化项。
>
> **只想知道"什么时候会弹人机验证"看 [登录验证触发规则](login-verification-rules.md)**——那份是当前生效规则与全部阈值的单一事实源，本文件侧重试用验收状态与延期清单。

## 结论

本地正式登录链路已具备人工试用入口。Web 先向 API 提交不含密码的 login intent；未选择“保持登录 30 天”、同账号在窗口内失败次数达到阈值、或同一 IP 在窗口内失败次数达到阈值时，API 要求人机验证。验证完成后，短期 challenge 兑换为账号/IP 绑定、一次性消费的 proof，正式登录成功才签发 HttpOnly session 与账号绑定的 30 天 trusted-device cookie。现有 Redis 硬限流、Argon2 本机/全局 admission、失败计数与成功清理已接入 `PasswordLoginService`。

## 数据与权限边界

- 联系人、客户与其他真实业务数据由负责数据来源的 teammate 提供；本 Login 分支不造数据、不改数据来源、不复制演示隔离数据。
- 1 个共享管理员与 10 个预置的“特邀先享”账号进入同一真实租户，读写同一份业务数据；不提供自助创建账号入口。
- 管理员使用 `Aivoya Workspace Admin` / `workspace-admin@aivoya.syzqai.com`；特邀账号显示名为 `Aivoya 特邀先享 · LP-001` 至 `LP-010`，登录名为 `launch-001@aivoya.syzqai.com` 至 `launch-010@aivoya.syzqai.com`。
- 10 个特邀先享账号使用 `sales` 身份，具有产品、内容、线索、活动、收件箱的完整业务读写/管理能力以及任务创建与读取。
- UUID 与密码由本地 `0600` 权限交付清单提供，不写入 Git、PR、测试夹具或日志；生产账号由 Owner 按相同身份边界配置。
- `sales` 不继承 `tenant_admin`；成员/角色管理、集成密钥、用量/账单、审计与系统任务恢复仍由管理员/Owner 负责。后端 permission guard 仍是最终授权事实源，Web 功能可见性不代替后端授权。

## 状态分类

### 已实现

- API 正式密码登录：`POST /api/v1/auth/login`；成功写入 HttpOnly session cookie，失败保持统一 `AUTH_INVALID_CREDENTIALS`。
- 当前会话读取：受 `SessionAuthGuard` 保护的 `GET /api/v1/me`；服务端返回 `displayName`，登录页据此建立现有 Web workspace session。
- API 登出：`POST /api/v1/auth/logout`，撤销 session 并清理两种 session cookie。
- 预置账号生命周期：数据库侧 audited provision/rotate/decommission CLI 与集成测试已存在；read 由正式 `GET /api/v1/me` 提供；本地账号密码只通过本机环境/标准输入提供，不写 Git。
- Task 1 本地代理：`apps/web/vite.config.ts` 的 `createAuthProxyConfig` 同时挂载到 dev `server.proxy` 与 preview `preview.proxy`。
- Task 2 abuse runtime：专用 fail-fast Redis client、HMAC subject key、Redis Lua counter/TTL、local Argon2 admission、global lease、关闭清理及单元/Redis 集成测试已存在并已接入正式密码登录。
- 自适应人机验证：login intent、一次性 challenge/proof、同账号可信设备与 PlayCaptcha Web 交互已接通；客户端在需要验证前不发送密码。
- 验证触发口径（2026-08-27 修订）：勾选“保持登录 30 天（仅限私人设备）”时首次登录不再要求验证，密码正确即进入，成功后签发 30 天 trusted-device cookie；不勾选按公共/临时设备处理，每次登录都要求验证。触发条件在 login intent 与 login 两侧由同一份策略实现，避免两处漂移导致客户端拿到“无需验证”却被服务端以缺少 proof 拒绝。
- 风险触发改用失败计数（2026-08-27 修订）：此前 IP 维度读的是 preflight 的**尝试**计数器，而该计数器对每一次登录（含全部成功）递增，导致共用出口 IP 的团队互相拖累、本地反复测试必然反复弹验证。现由独立的按 IP **失败**计数驱动；硬限流仍按尝试数计，未改动。阈值不再硬编码，见 `AUTH_LOGIN_IDENTITY_CHALLENGE_FAILURES`、`AUTH_LOGIN_IP_CHALLENGE_FAILURES`、`AUTH_LOGIN_IP_FAILURE_WINDOW_SECONDS`。
- 已知取舍：IP 失败计数不随某个账号登录成功而清零，只随窗口自然过期。否则攻击者用自己的账号成功登录一次即可清掉整个 IP 的失败记录。代价是同一 IP 在失败越线后的窗口期内，正常用户也会被要求验证一次。
- 密码管理器兼容语义：正式登录表单使用稳定的原生表单字段及 `autocomplete="username"` / `autocomplete="current-password"`；真实 Edge Dev 验收未出现保存密码提示，此浏览器侧兼容细节不阻断登录链路，作为后续集成项保留。
- Task 1 trusted login boundary 基座：生产配置要求 server-only `AUTH_LOGIN_HMAC_SECRET`（至少 32 字符），`TRUST_PROXY` 控制恰好一跳 Express trust proxy，Nginx 覆盖客户端 `X-Forwarded-For`。

### 已强制执行

- Web 代理配置测试强制只允许 `/api/v1/auth` 与 `/api/v1/me` 两个 key，且 dev/preview 使用同一目标；没有通用 `/api/v1` catch-all。
- `/api/v1/me` 的 API session guard、tenant/membership active 检查和失效 session 的 `AUTH_REQUIRED` 已在 API 请求链执行。
- 生产 API 启动在 `NODE_ENV=production` 且 `APP_ENV=production` 时缺少 HMAC secret 会拒绝启动；生产缺少可信 IP/Redis 时的 503 contract 已由 abuse runtime/filter 基座定义。
- `PasswordLoginService` 强制执行 Redis preflight、风险判断、必要时消费 proof、受控 Argon2、失败计数、成功清理及可信设备签发；不存在账号与错误密码仍使用统一错误。

### 已实现但仍有边界

- **PlayCaptcha 服务端证明边界**：服务器强制 challenge/proof 状态机，但当前开源小游戏只在浏览器回调完成，不能提供第三方签名的服务端真实性凭据；它能约束正常 Web 流程，不能宣称可阻止直接模拟 completion API 的专用脚本。
- **displayName**：`/me` contract 与登录页消费已接通；头像字段、头像存储/上传/裁剪和展示链尚未存在，不能把 displayName 当作 avatar readiness。

## Tracked 延期清单

| 项目 | 状态 | 解除条件/责任边界 |
| --- | --- | --- |
| 生产级 CAPTCHA attestation | 延期，不阻断本地试产 | Owner 选择可由服务端验签的供应商/自建证明协议后，替换当前仅客户端完成回调的 attestation；保留现有 intent、一次性 proof、可信设备和风险策略接口。 |
| Task 2 review P1：同一 Redis client 的 connect race | 延期，P1 | 当前仅 `status === "wait"` 时 connect；并发处于 `connecting` 可能在 `enableOfflineQueue: false` 下触发 `Stream isn't writeable`。改为共享并等待单一 connect promise，补同 client 并发测试。 |
| Task 2 review P1：IP 校验与 canonicalization | 延期，P1 | 生产目前只拒绝缺失 IP；`not-an-ip`、空白、IPv4-mapped IPv6 未用 `net.isIP` 校验/统一，可能进入错误 HMAC bucket。非法/缺失生产 IP 应 fail-closed 503，并补等价地址测试。 |
| Task 2 review P2：真实 Redis 边界/生命周期覆盖 | 延期，P2 | 补 IP 20/60、100/900、global 600 边界、TTL mutation、同 client 并发、local timeout/fairness/close、Redis down 生命周期；fake Redis 不能替代 Lua/nonce 证据。 |
| 自助注册、管理 UI、账号管理 workflow | 延期 | 当前只使用 audited preset-account CLI；不得把本地预置账号扩展成公开注册。 |
| Edge Dev 密码保存提示 | 延期，不阻断登录 | 页面已使用标准表单与 autocomplete 语义，但本地 Edge Dev 未弹出保存提示；后续由 Owner 在最终域名、HTTPS 和正式部署环境复测浏览器密码管理器策略。30 天 HttpOnly session 不依赖此提示。 |
| profile/avatar schema 与 UI | 延期 | displayName 已可读；avatar 数据模型、媒体生命周期与租户隔离需单独设计/审批。 |
| 全局 session 定期 revalidation | 延期 | 当前首屏恢复、路由保护、真实身份展示与退出已接通；长时间停留页面的后台定期重验后续补齐。 |
| 生产 HMAC secret、Redis 运营与代理拓扑 | Owner-only | Owner 负责生成/注入/轮换 server-only secret、Redis TLS/ACL/HA/告警、Nginx→API→Web 拓扑、可信 proxy hop 与部署回滚；禁止把值写入仓库、日志或浏览器。 |
| 生产部署/激活正式登录 | Owner-only | 本 Task 只完成本地代理和 ledger；生产 activation、真实账号与客户 workflow 均停在人工验收点。 |
| 既有数据库 migration checksum 漂移 | Owner/ops 后续收口 | 旧本地 volume 曾执行旧版 `20260812160000_agent_runtime_foundation`，当前文件 checksum 与 ledger 不一致并可能与 `agent_run_journal` 撞表。不得删除旧 volume、手工改 ledger 或伪造已应用状态；Login 本地验证使用从当前 32 条 migration 新建的隔离数据库，Owner 后续制定历史修复方案。 |

## Task 2 review 证据边界

Task 2 review 结论为 `CHANGES_REQUESTED`。已有 unit 及可用 Redis 集成证据覆盖 HMAC raw-data absence、identity cap、local queue、global-first、TTL、global lease/stale lease、close 等，但 review 明确指出上表两个 P1 与 P2 覆盖缺口。Testcontainers 在该基线环境报 `Could not find a working container runtime strategy`；不能因此把未运行的集成场景记为通过。

## 基线 Security Gate 限制

`npm run verify:phase-one:security` 在本基线仍失败于既有 `SECURITY_BINARY_FILE`，原因是两个被 security gate 纳入扫描的文本路径含 NUL 字节：

- `packages/agent-ports/src/ports/deterministic-content-generator.ts`
- `packages/buyer-qualification/src/lieying-discovery-core.ts`

这两个基线问题不属于 Login Task 1，未修改、未清理，也不应被本地 Login 验收误报为本 Task 回归。Login 改动不得新增二进制文件或凭证。

## 重新进入开发与验证

使用本机 `.env`（已忽略，凭证不入 Git）并在 Node 24 / npm 11 下：

```bash
# 基础设施与数据库（需要本地 Docker/Compose）
npm run infra:up
npm run infra:wait
DATABASE_URL="$DATABASE_DIRECT_URL" npm run db:deploy
npm run db:seed --workspace @aivoya/database

# 三个本地进程（分别打开终端）
npm run dev:api
npm run dev:web
# 账号：通过 npm run db:preset-accounts 的 stdin JSON 预置，不把密码写进命令参数或文件
# 浏览器：HashRouter 登录入口为 http://127.0.0.1:3344/#/login
```

账号 lifecycle 只使用已有 audited CLI/API 测试或标准输入 JSON；不要在命令历史、日志、fixture、Git 中写密码/token。人工检查顺序为：登录 → `/api/v1/me` → 现有 app；完成后清理本地试用残留，不执行破坏性删除。

```bash
# Task 1 focused + Login UI + Web regression
npm run test --workspace @aivoya/web -- vite.config.test.ts
npm run test --workspace @aivoya/web -- src/pages/Login.test.tsx
npm test --workspace @aivoya/web
npm run typecheck --workspace @aivoya/web
npm run lint --workspace @aivoya/web
git diff --check
git diff --name-only -- apps/web/src

# 全仓 baseline gate（当前预期仍因上述两个 NUL 文件失败）
npm run verify:phase-one:security
```
