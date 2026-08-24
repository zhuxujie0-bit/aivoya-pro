# Task 2 实施报告：Redis atomic counters and bounded Argon2 admission

## 改动文件

- `apps/api/src/auth/auth-login-abuse.types.ts`：定义 `AuthLoginAttempt` 与 `AuthLoginAbuseGate`。
- `apps/api/src/auth/auth-login-abuse.service.ts`：HMAC subject key、Lua 原子全局/IP/identity 计数、local Argon2 admission、Redis global lease 与生命周期。
- `apps/api/src/auth/auth-login-abuse.service.test.ts`：unit TDD 覆盖 raw-data absence、identity cap、local queue、fail-open/fail-closed、nonce release。
- `apps/api/src/auth/auth-login-abuse.integration.test.ts`：Redis 7 真实并发、TTL、global-first、identity、stale lease、shutdown。
- `apps/api/src/auth/auth-login-abuse.module.ts`：global dynamic module，专用 fail-fast Redis client。
- `apps/api/src/auth/auth-module.factory.ts`：runtime module 单次注册，随后 static `AuthModule` 与可选 `DevAuthModule`。
- `apps/api/src/testing/vitest-global-setup.ts`、`vitest-worker-setup.ts`、`apps/api/vitest.integration.config.ts`：API 私有 Redis fixture 与 Vitest wiring。
- `apps/api/package.json`、`package-lock.json`：API integration 的 `testcontainers` dev dependency。

## TDD RED/GREEN

- Unit RED：服务文件不存在，Vitest 报 `Cannot find module './auth-login-abuse.service.js'`；GREEN：6 tests passed。
- Redis integration 首轮 RED：未显式建立 lazy Redis connection 时 offline queue 报 `Stream isn't writeable`，且旧计数断言暴露 subject creation 误判；GREEN：修复显式 connect、global-first Lua 及 identity 仅由失败记录递增后 4 tests passed。

## 真实 Redis 证据

使用 Redis 7 loopback `redis://127.0.0.1:6379`（Colima/Testcontainers 配置）运行：

```text
Test Files  1 passed (1)
Tests       4 passed (4)
```

覆盖 global cap 前不创建 subject key、所有计数 TTL > 0、raw email 不进入 key、identity 跨 IP、global Argon2 并发最多 4、stale lease 清理与幂等 release、close 不等待 reconnect。测试只扫描并 `UNLINK` 本测试 namespace，不使用 FLUSHDB/FLUSHALL。

## 阈值/并发/生命周期

- Lua：global 600/300s 先检查；IP short 20/60s、long 100/900s；identity 8/900s 仅 `recordInvalidCredential` 递增，达到 cap 停止递增。
- Key：`aivoya:${APP_ENV}:auth-login:v1` 下使用 HMAC-SHA256(`kind\0value`) digest；Redis value 仅计数或随机 nonce，不写 raw identity/IP/password。
- Local Argon2：2 active、8 waiting、1000ms max wait；global sorted-set lease 4 active、30s stale TTL；release nonce 绑定且幂等。
- Redis client：`lazyConnect`、offline queue disabled、finite retries/timeouts、独立连接；Nest destroy 清理等待者并 disconnect。
- Production Redis/IP failure：503；development Redis failure：preflight/global lease fail-open，但 local admission 仍执行。

## 验证

- `npm test --workspace @aivoya/api`：19 files / 101 tests passed。
- Redis integration：1 file / 4 tests passed（真实 Redis 7）。
- `npm run typecheck --workspace @aivoya/api`：passed。
- `npm run lint --workspace @aivoya/api`：passed。
- `git diff --check`：passed。

## 已知问题

- 本报告不宣称全仓 Gate 绿色；Task 1 基线的两个 NUL 文件仍按计划存在，未纳入本 Task 处理。
- 尚未接入 Task 3 的 `PasswordLoginService` orchestration；本 Task 仅提供 gate/runtime。

## Commit

待本地提交：`feat(auth): add login abuse admission runtime`
