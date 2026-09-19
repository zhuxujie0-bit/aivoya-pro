# Aivoya Pro

B2B 外贸获客与销售触达平台：客户搜索与买家情报、产品资料库与内容资产、Email 触达活动、统一回复、效果分析。

- 工程约定、命令与目录说明见 [`AGENTS.md`](AGENTS.md)。
- 当前待办见 [`docs/OPEN-WORK.md`](docs/OPEN-WORK.md)，现状与决策记录见 `docs/handoff/`（以最新一份为准）。

## 运行要求

- Node.js 26、npm 11（`.nvmrc` 指定补丁版本；仓库命令统一经 `scripts/use-node26` 执行）
- Docker（本地 PostgreSQL / Redis / MinIO / Mailpit 由 `docker-compose.yml` 提供）

## 快速开始

```bash
nvm use                                  # 读取 .nvmrc
scripts/use-node26 npm ci
cp .env.example .env                     # 按需填写；缺省即演示数据
scripts/use-node26 npm run infra:up      # 起容器并初始化数据库角色
scripts/use-node26 npm run db:deploy:canonical
DATABASE_URL="$WEB_DATABASE_DIRECT_URL" scripts/use-node26 npm run db:deploy:web
scripts/use-node26 npm run dev:all       # web 3344 / api 3355 / worker
```

启动前须把根 `.env` 注入进程环境；web 进程要以 `WEB_DATABASE_URL` 作为它的 `DATABASE_URL`，并设 `VITE_API_BASE_URL=""`。已知坑位见 `docs/handoff/2026-09-19-current-state.md` §5。

## 验证

```bash
scripts/use-node26 npm run check        # runtime + contract + lint + build + typecheck + test
```

`apps/web` 的测试有一份已知失败基线，判断回归时与最新的 `docs/handoff/*-current-state.md` 对照。

## Phase 1 backend verification

The backend acceptance gate requires Node 26 and npm 11 plus a running Docker daemon. Testcontainers pulls PostgreSQL 16, Redis 7, and MinIO images as needed.

```bash
scripts/use-node26 npm run verify:runtime
scripts/use-node26 npm run verify:phase-one
```

`verify:phase-one` runs all backend gates serially and stops at the first failure. `verify:phase-one:production` runs immediately after a successful `build`, so it always consumes fresh compiled subjects; use the one-command gate instead of invoking the production check first. The final clean-diff gate is read-only; for handoff, separately confirm a clean worktree with `git status --short`.

For focused debugging of the slow Docker-backed boundaries, run:

```bash
npm run test:integration --workspace @aivoya/database
npm run test:integration --workspace @aivoya/api
npm run test:integration --workspace @aivoya/worker
npm run test:integration --workspace @aivoya/provider-sdk -- --run src/storage/s3-object-storage-provider.integration.test.ts
```

## 外部服务

- **AIVO 媒体**：canonical worker 的 `FACTORY_TOUR` 经 AIVO public media API 的 `storyboard` video job 生成，需要服务端持有的 `AIVO_API_BASE_URL`、`AIVO_SERVICE_TOKEN`、公网 `S3_PUBLIC_ENDPOINT` 与输入/输出 host allowlist；配置缺失或校验失败一律 fail closed，不回退到 fixture。`DIGITAL_HUMAN` 仍只回放 accepted build-v2 fixture。
- **LinkedIn / WhatsApp**：现阶段不做，相关代码保留、默认走演示数据。LinkedIn sidecar 说明见 [`linkedin-sidecar/README.md`](linkedin-sidecar/README.md)。

## 仓库

单一 `main` 分支；云端 `origin`、本地 Forgejo `forge` 与本机检出保持同一提交。回退锚点 tag `snapshot/20260919-before-slim`，完整历史快照的位置与恢复方法见 `docs/handoff/2026-09-19-slim-down.md`。
