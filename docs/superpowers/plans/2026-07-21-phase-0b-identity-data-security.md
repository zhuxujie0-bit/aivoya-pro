# Aivoya Phase 0B Identity, Tenant, Data Security Implementation Plan

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已转发到26，不要按旧 PATH 强制切回24。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 建立可供所有后续业务模块直接复用的真实用户会话、租户权限、PostgreSQL FORCE RLS、套餐配额与不可变审计底座。

**Architecture:** 全局用户和会话由 PostgreSQL 保存，租户成员、角色、权限、订阅、配额与审计数据由 `tenant_id`、复合外键和 FORCE RLS 隔离。API 使用 256-bit opaque Cookie 会话并将可信身份写入 AsyncLocalStorage；所有租户查询通过事务级 `set_config(..., true)` 执行，业务权限只检查稳定 permission key。配额与审计在调用方业务事务内追加，数据库触发器阻止历史流水被更新或删除。

**Tech Stack:** Node.js 24 LTS、npm 11、TypeScript 5.9、NestJS Express、Prisma 7、PostgreSQL 16、Zod 4、Argon2id、Vitest、Supertest、Testcontainers

## Global Constraints

- 仓库运行时固定 Node.js `>=24 <25`、npm `>=11 <12`、TypeScript `5.9`，只允许根目录一个 `package-lock.json`。
- Node workspace 使用 ESM、`NodeNext` 与 ES2023；workspace 间只能通过包名导入，不允许相对路径穿越包边界。
- PostgreSQL 固定 16；Prisma 固定 7，并使用 PostgreSQL driver adapter。
- `users`、`sessions`、`permissions`、`entitlement_definitions`、`plans`、`plan_entitlements`、`security_events` 是全局表；租户业务表必须包含 `tenant_id`。
- `tenants` 是全局根表，但租户面向查询按 `id` 启用并强制 RLS。
- 每个租户表必须同时执行 `ENABLE ROW LEVEL SECURITY` 与 `FORCE ROW LEVEL SECURITY`；runtime 角色不是表 owner 且没有 `BYPASSRLS`。
- 所有父子租户引用使用包含 `tenant_id` 的复合外键；租户索引以 `tenant_id` 为首列。
- 每个租户操作必须位于 Prisma interactive transaction 内，并通过事务级 `set_config('app.tenant_id'|'app.actor_id'|'app.request_id', value, true)` 设置上下文。
- 客户端提交的 `tenant_id`、`actor_id` 和 permission keys 永远不可信；它们只能来自已解析的服务端 session。
- 会话 Cookie 只保存 256-bit opaque token；数据库只保存 SHA-256 digest，不保存原 token。
- HTTP 开发 Cookie 名为 `aivoya_session`；HTTPS Cookie 名为 `__Host-aivoya_session`；均为 `HttpOnly`、`SameSite=Lax`、`Path=/`，HTTPS 额外设置 `Secure`，不得设置 `Domain`。
- `/api/v1/dev/login` 仅在 `APP_ENV=development` 且 `DEV_LOGIN_ENABLED=true` 时注册；生产模块图中必须不存在该路由，生产开启该配置时必须拒绝启动。
- 业务授权只检查稳定 permission key，不检查 `tenant_admin`、`sales`、`reviewer` 等角色名。
- 已发布套餐版本、`usage_ledger` 与 `audit_events` 不得 UPDATE/DELETE；纠错只能追加新行。
- 敏感业务修改与审计事件必须在同一事务提交；审计写入失败必须回滚业务修改。
- 本子计划不实现幂等请求、后台测试任务、Outbox、BullMQ 或 SSE；这些由 Phase 0C 负责。
- 实施每个任务前先运行该任务列出的失败测试；每项任务只在列出的定向测试和相关回归测试全部通过后提交。
- 所有数据库/API integration 测试统一由 Testcontainers 启动 `postgres:16-alpine`，使用随机宿主端口；测试不得依赖本机 `127.0.0.1:5432`、常驻 Docker Compose 服务或静态 `TEST_DATABASE_*` 环境变量。
- integration fixture 必须在运行时生成 administrator、migrator 与 app 三种连接 URL，并将它们作为 fixture 对象传入测试；只有 migrator URL 可用于部署迁移，只有 app URL 可用于 RLS/runtime 断言，administrator URL 只可用于创建与清理测试 fixture。
- 每次 `test:integration` 调用必须取得独立 PostgreSQL 容器和空数据库，完成后停止容器；同一次调用内测试文件串行运行、数据以随机 UUID/slug 隔离，并在 `afterAll` 清理自身 fixture。保留本地 Compose 命名卷，严禁测试或脚本自动执行 `docker compose down -v`。
- 数据库 runtime singleton 只能由 `DATABASE_URL`（app runtime role）构造；migrator/admin client 只能通过显式的受控工厂或 integration fixture 创建，绝不能成为业务代码的默认 client。

## File and Dependency Map

执行本计划前，Phase 0A 必须已经提供可构建的 `@aivoya/contracts`、`@aivoya/config`、`@aivoya/observability`、`@aivoya/database` 和 NestJS `apps/api` 骨架，以及根命令 `npm run infra:up`、`npm run db:generate`、`npm run db:migrate`、`npm run test`、`npm run test:integration`。

本计划锁定以下文件职责：

- `packages/contracts/src/auth/permissions.ts`：稳定 permission key、角色种子 key 与公共类型。
- `packages/contracts/src/auth/session.ts`：登录、当前用户和会话 DTO；不包含 Cookie token。
- `packages/database/prisma/schema.prisma`：身份、租户、RBAC、套餐、配额和审计模型。
- `packages/database/prisma/migrations/*/migration.sql`：扩展、RLS、数据库函数、角色授权和不可变触发器。
- `packages/database/src/tenant-transaction.ts`：唯一公开的租户事务入口 `withTenantTransaction(context, callback)`。
- `packages/database/src/quota/quota.service.ts`：在调用方 transaction 内执行配额 reserve/commit/release。
- `packages/database/src/audit/audit.service.ts`：在调用方 transaction 内追加租户审计。
- `packages/database/src/security/security-event.service.ts`：调用受控 security-definer 函数追加全局安全事件。
- `packages/observability/src/request-context.ts`：AsyncLocalStorage 的可信请求上下文。
- `apps/api/src/auth/*`：session 解析、Cookie、登录、登出、`/me`、Guard 与 permission decorator。
- `infra/postgres/bootstrap-runtime-roles.sql` 与 `packages/database/src/admin/bootstrap-runtime-roles.ts`：可重复执行的 owner/migrator/app/worker 角色 bootstrap；不硬编码密码，也不依赖首次 initdb。
- `packages/database/prisma/seed.ts`：只允许 development/test 的可重复开发 seed。

---

### Task 0: Establish the Integration-Test and Runtime Readiness Layer

**Files:**
- Create: `packages/database/src/testing/postgres16-fixture.ts`
- Create: `packages/database/src/testing/vitest-global-setup.ts`
- Create: `packages/database/vitest.integration.config.ts`
- Create: `apps/api/vitest.integration.config.ts`
- Create: `infra/postgres/bootstrap-runtime-roles.sql`
- Create: `packages/database/src/admin/bootstrap-runtime-roles.ts`
- Modify: `packages/database/src/client.ts`
- Modify: `packages/database/src/index.ts`
- Modify: `packages/database/package.json`
- Modify: `apps/api/package.json`
- Modify: `apps/api/src/bootstrap.ts`
- Modify: `package-lock.json`
- Test: `packages/database/src/testing/postgres16-fixture.integration.test.ts`

**Interfaces:**
- Produces a single reusable `Postgres16Fixture` test helper with `urls.admin`, `urls.migrator`, and `urls.app`; it starts PostgreSQL 16 through Testcontainers on a random mapped host port, runs the idempotent runtime-role bootstrap, deploys the current migrations through `urls.migrator`, can run Prisma migration generation/deployment child processes with only the ephemeral migrator URL, and stops the container during global teardown.
- Produces real `vitest.integration.config.ts` files for database and API before any business integration RED is run. Both configs must use the shared global setup, disable file-level parallelism, and make the fixture available through an explicit test helper rather than fixed process environment names.
- Produces `getPrismaClient(): PrismaClient`, backed only by `DATABASE_URL`, plus a test-only reset/configuration seam. `createDatabaseClient(url)` remains available for explicit administrator, migrator, and fixture clients. Application/runtime code must not accept an arbitrary database URL.

- [ ] **Step 1: Write readiness RED tests before business tests**

Create `packages/database/src/testing/postgres16-fixture.integration.test.ts` to assert that a fixture:

- starts PostgreSQL **16** and exposes a random host port selected by Testcontainers (never assumes host port 5432);
- returns three distinct URLs (`admin`, `migrator`, `app`) without requiring any `TEST_DATABASE_*` variable;
- deploys migrations using only the migrator URL;
- can create fixture data through an administrator client, while a runtime `getPrismaClient()` is configured only with the app URL; and
- stops/cleans the container on teardown, so a second test invocation starts with an empty database.

Run first:

```bash
npm run test:integration --workspace @aivoya/database -- src/testing/postgres16-fixture.integration.test.ts
```

Expected: FAIL because the integration Vitest config/global setup and fixture do not yet exist. Do not begin a Task 2+ business RED until this command reaches the intended test file.

- [ ] **Step 2: Add the missing declared dependencies and HTTP Cookie parsing**

Add `testcontainers` to the database workspace test dependencies, `argon2` to both the database (development seed) and API (development login) runtime dependencies, and `cookie-parser` plus `@types/cookie-parser` to the API workspace. Regenerate the single root `package-lock.json`; do not create nested lockfiles.

Register `cookie-parser` during API bootstrap before any authentication guard runs. The session Cookie extractor in Task 7 may read `request.cookies` only after this middleware is registered; it must never parse a Cookie header ad hoc or trust header-provided identity fields.

- [ ] **Step 3: Implement container, migration and isolation lifecycle**

The fixture must start `postgres:16-alpine` with Testcontainers and a randomly mapped `5432` port. It must construct URLs in memory and pass them through a typed fixture object, not through persistent shell configuration. Its lifecycle is:

1. connect as the container administrator and execute the canonical idempotent role bootstrap;
2. create `urls.migrator` and `urls.app`, deploy current migrations through `urls.migrator`, and configure only the test runtime singleton with `urls.app`;
3. expose explicitly created administrator clients only to fixture setup/cleanup code, never to RLS assertions; its migration helper passes the generated migrator URL only to the child Prisma process for that invocation;
4. serialize files for a given integration invocation; test data uses random IDs and each suite removes its own rows in `afterAll`; and
5. disconnect all Prisma clients and stop the container in global teardown even after a failing test.

The fixture may set short-lived internal process state for the Vitest invocation, but no business test may read `TEST_DATABASE_ADMIN_URL`, `TEST_DATABASE_MIGRATOR_URL`, or `TEST_DATABASE_APP_URL`. A test must receive its URLs from the fixture helper.

- [ ] **Step 4: Implement repeatable runtime-role bootstrap**

Move the canonical SQL from the old first-init-only approach into `infra/postgres/bootstrap-runtime-roles.sql`. It must be safe to execute repeatedly against an existing database: create missing roles, enforce their intended `LOGIN`/`NOLOGIN`, `NOSUPERUSER`, `NOBYPASSRLS`, membership and password properties on each invocation, and grant the minimum database access. The fixture invokes this SQL through its administrator connection before migrations. `packages/database/src/admin/bootstrap-runtime-roles.ts` provides the corresponding explicit local operator command using the direct/migrator connection.

Local Compose may mount the helper for operator convenience, but correctness must not depend on `/docker-entrypoint-initdb.d`: named volumes are retained and neither Task 0 nor later tasks may delete them automatically. Add an explicit `db:bootstrap-roles` database command; operators run it deliberately after a password/role configuration change.

- [ ] **Step 5: Implement and verify the app-only runtime singleton**

Implement `getPrismaClient()` so it creates/caches only `createDatabaseClient(process.env.DATABASE_URL!)`, validates that URL is present, and offers a test-only reset/configure mechanism used by the fixture. Export the approved runtime and testing surfaces deliberately from `packages/database/src/index.ts`; do not export a singleton configured with a migrator or administrator URL.

Run:

```bash
npm run test:integration --workspace @aivoya/database -- src/testing/postgres16-fixture.integration.test.ts
npm run test --workspace @aivoya/api -- src/health/health.controller.test.ts
npm run typecheck --workspace @aivoya/database
npm run typecheck --workspace @aivoya/api
```

Expected: integration configuration exists and the fixture test passes against its own PostgreSQL 16 container; regular API health tests continue to run without a database connection. Only after this GREEN checkpoint may a later task claim its first business integration test is RED.

- [ ] **Step 6: Commit the readiness layer**

```bash
git add packages/database/src/testing packages/database/src/admin packages/database/src/client.ts packages/database/src/index.ts packages/database/vitest.integration.config.ts apps/api/vitest.integration.config.ts apps/api/src/bootstrap.ts infra/postgres/bootstrap-runtime-roles.sql packages/database/package.json apps/api/package.json package-lock.json
git commit -m "test(infra): establish isolated postgres integration fixture"
```

---

### Task 1: Define Stable Permission and Session Contracts

**Files:**
- Create: `packages/contracts/src/auth/permissions.ts`
- Create: `packages/contracts/src/auth/session.ts`
- Create: `packages/contracts/src/auth/permissions.test.ts`
- Modify: `packages/contracts/src/index.ts`
- Test: `packages/contracts/src/auth/permissions.test.ts`

**Interfaces:**
- Consumes: Zod 4 from the Phase 0A contracts workspace.
- Produces: `PERMISSION_KEYS`, `PermissionKey`, `SYSTEM_ROLE_KEYS`, `SystemRoleKey`, `DevLoginRequestSchema`, `DevLoginRequest`, `MeResponseSchema`, `MeResponse`.

- [ ] **Step 1: Write the failing contract test**

Create `packages/contracts/src/auth/permissions.test.ts` with the exact assertions below:

```ts
import { describe, expect, it } from 'vitest';
import {
  DevLoginRequestSchema,
  PERMISSION_KEYS,
  SYSTEM_ROLE_KEYS,
} from '../index.js';

describe('identity contracts', () => {
  it('keeps permission and system role keys stable and duplicate-free', () => {
    expect(new Set(PERMISSION_KEYS).size).toBe(PERMISSION_KEYS.length);
    expect(PERMISSION_KEYS).toContain('tenant.read');
    expect(PERMISSION_KEYS).toContain('usage.read');
    expect(PERMISSION_KEYS).toContain('audit.read');
    expect(PERMISSION_KEYS).toContain('job.create');
    expect(PERMISSION_KEYS).toContain('job.read');
    expect(PERMISSION_KEYS).toContain('job.recover');
    expect(SYSTEM_ROLE_KEYS).toEqual(['tenant_admin', 'sales', 'reviewer']);
  });

  it('normalizes a development login request without accepting tenant or actor ids', () => {
    const result = DevLoginRequestSchema.parse({
      email: '  ADMIN@AIVOYA.LOCAL ',
      password: 'correct horse battery staple',
      tenantSlug: ' aivoya-demo ',
      remember: true,
    });

    expect(result).toEqual({
      email: 'admin@aivoya.local',
      password: 'correct horse battery staple',
      tenantSlug: 'aivoya-demo',
      remember: true,
    });
    expect('tenantId' in result).toBe(false);
    expect('actorId' in result).toBe(false);
  });
});
```

- [ ] **Step 2: Run the contract test and verify the missing exports fail**

Run: `npm run test --workspace @aivoya/contracts -- src/auth/permissions.test.ts`

Expected: FAIL with an import error naming `PERMISSION_KEYS`, `SYSTEM_ROLE_KEYS`, or `DevLoginRequestSchema`.

- [ ] **Step 3: Implement the browser-safe contracts**

Create `packages/contracts/src/auth/permissions.ts`:

```ts
export const PERMISSION_KEYS = [
  'tenant.read',
  'member.read',
  'member.manage',
  'role.read',
  'role.manage',
  'product.read',
  'product.manage',
  'content.read',
  'content.manage',
  'lead.read',
  'lead.manage',
  'campaign.read',
  'campaign.manage',
  'inbox.read',
  'inbox.manage',
  'integration.read',
  'integration.manage',
  'usage.read',
  'audit.read',
  'job.create',
  'job.read',
  'job.recover',
] as const;

export type PermissionKey = (typeof PERMISSION_KEYS)[number];

export const SYSTEM_ROLE_KEYS = [
  'tenant_admin',
  'sales',
  'reviewer',
] as const;

export type SystemRoleKey = (typeof SYSTEM_ROLE_KEYS)[number];
```

Create `packages/contracts/src/auth/session.ts`:

```ts
import { z } from 'zod';
import { PERMISSION_KEYS } from './permissions.js';

export const DevLoginRequestSchema = z
  .object({
    email: z.string().trim().toLowerCase().email().max(320),
    password: z.string().min(12).max(256),
    tenantSlug: z.string().trim().toLowerCase().min(1).max(63).optional(),
    remember: z.boolean().default(false),
  })
  .strict();

export type DevLoginRequest = z.infer<typeof DevLoginRequestSchema>;

export const MeResponseSchema = z.object({
  user: z.object({
    id: z.string().uuid(),
    email: z.string().email(),
    displayName: z.string().min(1),
    locale: z.string().min(2),
  }),
  tenant: z.object({
    id: z.string().uuid(),
    slug: z.string().min(1),
    name: z.string().min(1),
    timezone: z.string().min(1),
    locale: z.string().min(2),
  }),
  membership: z.object({
    id: z.string().uuid(),
    roles: z.array(z.string().min(1).max(64)),
  }),
  permissions: z.array(z.enum(PERMISSION_KEYS)),
  entitlements: z.array(
    z.object({
      key: z.string().min(1),
      kind: z.enum(['FEATURE', 'QUOTA']),
      enabled: z.boolean(),
      limit: z.string().regex(/^\d+$/).nullable(),
      used: z.string().regex(/^\d+$/).nullable(),
      reserved: z.string().regex(/^\d+$/).nullable(),
    }),
  ),
  sessionExpiresAt: z.string().datetime(),
});

export type MeResponse = z.infer<typeof MeResponseSchema>;
```

Export both files from `packages/contracts/src/index.ts`:

```ts
export * from './auth/permissions.js';
export * from './auth/session.js';
```

- [ ] **Step 4: Run contracts tests and typecheck**

Run: `npm run test --workspace @aivoya/contracts -- src/auth/permissions.test.ts && npm run typecheck --workspace @aivoya/contracts`

Expected: the two tests PASS and TypeScript exits with code 0.

- [ ] **Step 5: Commit the contracts**

```bash
git add packages/contracts/src/auth packages/contracts/src/index.ts
git commit -m "feat(contracts): define identity authorization contracts"
```

### Task 2: Create the Core Identity and Tenant Prisma Schema

**Files:**
- Modify: `packages/database/prisma/schema.prisma`
- Create: `packages/database/prisma/migrations/20260721090000_identity_tenant_rbac/migration.sql`
- Create: `packages/database/src/identity-schema.integration.test.ts`
- Test: `packages/database/src/identity-schema.integration.test.ts`

**Interfaces:**
- Consumes: the Task 0 PostgreSQL 16 fixture and Prisma 7 client factory `createDatabaseClient(databaseUrl: string): PrismaClient` from `packages/database/src/client.ts`.
- Produces: Prisma models `User`, `Tenant`, `Membership`, `Session`, `Permission`, `Role`, `RolePermission`, `MembershipRole`; enums `UserStatus`, `TenantStatus`, `MembershipStatus`.

- [ ] **Step 1: Write a failing identity persistence test**

Create `packages/database/src/identity-schema.integration.test.ts`:

```ts
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDatabaseClient,
  type PrismaClient,
} from './index.js';
import {
  getPostgres16Fixture,
  type Postgres16Fixture,
} from './testing/index.js';

describe('identity schema', () => {
  let fixture: Postgres16Fixture;
  let db: PrismaClient;

  beforeAll(() => {
    fixture = getPostgres16Fixture();
    db = createDatabaseClient(fixture.urls.admin);
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  it('prevents duplicate tenant memberships and cross-tenant role assignment', async () => {
    const suffix = randomUUID();
    const user = await db.user.create({
      data: {
        emailNormalized: `identity-${suffix}@aivoya.local`,
        displayName: 'Identity Test',
      },
    });
    const firstTenant = await db.tenant.create({
      data: { slug: `first-${suffix}`, name: 'First', createdById: user.id },
    });
    const secondTenant = await db.tenant.create({
      data: { slug: `second-${suffix}`, name: 'Second', createdById: user.id },
    });
    const membership = await db.membership.create({
      data: { tenantId: firstTenant.id, userId: user.id },
    });
    const foreignRole = await db.role.create({
      data: {
        tenantId: secondTenant.id,
        key: 'foreign-role',
        name: 'Foreign Role',
      },
    });

    await expect(
      db.membership.create({
        data: { tenantId: firstTenant.id, userId: user.id },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });

    await expect(
      db.membershipRole.create({
        data: {
          tenantId: firstTenant.id,
          membershipId: membership.id,
          roleId: foreignRole.id,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
  });
});
```

- [ ] **Step 2: Run the identity test through the ready fixture and verify that Prisma delegates are absent**

Run: `npm run test:integration --workspace @aivoya/database -- src/identity-schema.integration.test.ts`

Expected: the already-proven Task 0 integration config starts an isolated PostgreSQL 16 container, then this test FAILS during compilation or execution because `db.user`, `db.tenant`, or the identity tables do not exist. A missing Vitest config, missing container fixture, or localhost connection is a Task 0 regression, not this task's expected RED.

- [ ] **Step 3: Add the exact identity, session and RBAC models**

Append the following enums and models to `packages/database/prisma/schema.prisma`; retain the Phase 0A generator and datasource blocks unchanged:

```prisma
enum UserStatus {
  ACTIVE
  SUSPENDED
  DISABLED
}

enum TenantStatus {
  ACTIVE
  SUSPENDED
  CLOSED
}

enum MembershipStatus {
  ACTIVE
  SUSPENDED
  REMOVED
}

model User {
  id                String     @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  emailNormalized   String     @unique @map("email_normalized") @db.VarChar(320)
  displayName       String     @map("display_name") @db.VarChar(160)
  status            UserStatus @default(ACTIVE)
  devCredentialHash String?    @map("dev_credential_hash") @db.Text
  locale            String     @default("zh-CN") @db.VarChar(16)
  createdAt         DateTime   @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt         DateTime   @updatedAt @map("updated_at") @db.Timestamptz(6)
  version           Int        @default(1)
  createdTenants    Tenant[]   @relation("TenantCreator")
  memberships       Membership[]
  sessions          Session[]

  @@map("users")
}

model Tenant {
  id            String       @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  slug          String       @unique @db.VarChar(63)
  name          String       @db.VarChar(160)
  status        TenantStatus @default(ACTIVE)
  timezone      String       @default("Asia/Shanghai") @db.VarChar(64)
  locale        String       @default("zh-CN") @db.VarChar(16)
  createdById   String       @map("created_by_id") @db.Uuid
  createdAt     DateTime     @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt     DateTime     @updatedAt @map("updated_at") @db.Timestamptz(6)
  version       Int          @default(1)
  createdBy     User         @relation("TenantCreator", fields: [createdById], references: [id], onDelete: Restrict)
  memberships   Membership[]
  roles         Role[]
  sessions      Session[]

  @@unique([id, createdById])
  @@map("tenants")
}

model Membership {
  id              String           @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  tenantId        String           @map("tenant_id") @db.Uuid
  userId          String           @map("user_id") @db.Uuid
  status          MembershipStatus @default(ACTIVE)
  joinedAt        DateTime         @default(now()) @map("joined_at") @db.Timestamptz(6)
  suspendedAt     DateTime?        @map("suspended_at") @db.Timestamptz(6)
  removedAt       DateTime?        @map("removed_at") @db.Timestamptz(6)
  createdAt       DateTime         @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt       DateTime         @updatedAt @map("updated_at") @db.Timestamptz(6)
  version         Int              @default(1)
  tenant          Tenant           @relation(fields: [tenantId], references: [id], onDelete: Restrict)
  user            User             @relation(fields: [userId], references: [id], onDelete: Restrict)
  sessions        Session[]
  membershipRoles MembershipRole[]

  @@unique([tenantId, userId])
  @@unique([tenantId, id])
  @@index([tenantId, status])
  @@index([tenantId, userId, status])
  @@map("memberships")
}

model Session {
  id             String     @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  tokenHash      Bytes      @unique @map("token_hash") @db.ByteA
  userId         String     @map("user_id") @db.Uuid
  tenantId       String     @map("tenant_id") @db.Uuid
  membershipId   String     @map("membership_id") @db.Uuid
  createdAt      DateTime   @default(now()) @map("created_at") @db.Timestamptz(6)
  lastSeenAt     DateTime   @default(now()) @map("last_seen_at") @db.Timestamptz(6)
  idleExpiresAt  DateTime   @map("idle_expires_at") @db.Timestamptz(6)
  expiresAt      DateTime   @map("expires_at") @db.Timestamptz(6)
  revokedAt      DateTime?  @map("revoked_at") @db.Timestamptz(6)
  revokedReason  String?    @map("revoked_reason") @db.VarChar(64)
  ipHash         Bytes?     @map("ip_hash") @db.ByteA
  userAgentHash  Bytes?     @map("user_agent_hash") @db.ByteA
  user           User       @relation(fields: [userId], references: [id], onDelete: Cascade)
  tenant         Tenant     @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  membership     Membership @relation(fields: [tenantId, membershipId], references: [tenantId, id], onDelete: Cascade)

  @@index([userId, revokedAt])
  @@index([tenantId, membershipId, expiresAt])
  @@map("sessions")
}

model Permission {
  key         String           @id @db.VarChar(96)
  description String           @db.VarChar(240)
  createdAt   DateTime         @default(now()) @map("created_at") @db.Timestamptz(6)
  roleLinks   RolePermission[]

  @@map("permissions")
}

model Role {
  id              String           @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  tenantId        String           @map("tenant_id") @db.Uuid
  key             String           @db.VarChar(64)
  name            String           @db.VarChar(120)
  description     String?          @db.VarChar(240)
  systemManaged   Boolean          @default(false) @map("system_managed")
  createdAt       DateTime         @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt       DateTime         @updatedAt @map("updated_at") @db.Timestamptz(6)
  tenant          Tenant           @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  rolePermissions RolePermission[]
  membershipRoles MembershipRole[]

  @@unique([tenantId, key])
  @@unique([tenantId, id])
  @@index([tenantId, systemManaged])
  @@map("roles")
}

model RolePermission {
  tenantId     String     @map("tenant_id") @db.Uuid
  roleId       String     @map("role_id") @db.Uuid
  permissionKey String    @map("permission_key") @db.VarChar(96)
  createdAt    DateTime   @default(now()) @map("created_at") @db.Timestamptz(6)
  role         Role       @relation(fields: [tenantId, roleId], references: [tenantId, id], onDelete: Cascade)
  permission   Permission @relation(fields: [permissionKey], references: [key], onDelete: Restrict)

  @@id([tenantId, roleId, permissionKey])
  @@index([tenantId, permissionKey])
  @@map("role_permissions")
}

model MembershipRole {
  tenantId    String     @map("tenant_id") @db.Uuid
  membershipId String    @map("membership_id") @db.Uuid
  roleId      String     @map("role_id") @db.Uuid
  assignedAt  DateTime   @default(now()) @map("assigned_at") @db.Timestamptz(6)
  membership  Membership @relation(fields: [tenantId, membershipId], references: [tenantId, id], onDelete: Cascade)
  role        Role       @relation(fields: [tenantId, roleId], references: [tenantId, id], onDelete: Cascade)

  @@id([tenantId, membershipId, roleId])
  @@index([tenantId, roleId])
  @@map("membership_roles")
}
```

Generate `packages/database/prisma/migrations/20260721090000_identity_tenant_rbac/migration.sql` from this schema using the Phase 0A migration command, then inspect the SQL and retain all named composite unique constraints and foreign keys. Append this fixed non-login system actor so Worker transactions have a valid, auditable actor without consuming a membership or seat:

```sql
INSERT INTO users (
  id, email_normalized, display_name, status, dev_credential_hash,
  locale, created_at, updated_at, version
) VALUES (
  '00000000-0000-4000-8000-000000000000'::uuid,
  'system@internal.aivoya.invalid',
  'Aivoya System',
  'ACTIVE',
  NULL,
  'zh-CN',
  statement_timestamp(),
  statement_timestamp(),
  1
) ON CONFLICT (id) DO NOTHING;
```

Extend the identity integration test to assert this user exists, has no credential, membership, role, or session, and cannot be selected by development login because the internal domain is rejected.

- [ ] **Step 4: Generate, deploy and verify the schema**

Run:

```bash
npm run db:generate
npm run test:integration --workspace @aivoya/database -- src/identity-schema.integration.test.ts
npm run db:validate
```

Generate the migration through the Task 0 fixture's migration helper, which runs `prisma migrate dev --name identity_tenant_rbac` in a child process with only its generated `urls.migrator`; never use a static test URL. The integration global setup deploys the checked-in migration to its fresh container before the test runs, so the test command above is the deployment proof for CI. Expected: Prisma client generation succeeds; the migration deploys on a clean PostgreSQL 16 container; the duplicate membership assertion rejects with `P2002`; the cross-tenant role assignment rejects with `P2003`; validation exits 0.

- [ ] **Step 5: Commit the identity schema**

```bash
git add packages/database/prisma packages/database/src/identity-schema.integration.test.ts
git commit -m "feat(database): add identity tenant and rbac schema"
```

### Task 3: Initialize Separated Database Roles and Enforce FORCE RLS

**Files:**
- Modify: `infra/postgres/bootstrap-runtime-roles.sql`
- Modify: `packages/database/src/admin/bootstrap-runtime-roles.ts`
- Create: `packages/database/prisma/migrations/20260721091500_runtime_roles_rls/migration.sql`
- Create: `packages/database/src/tenant-transaction.ts`
- Modify: `packages/database/src/index.ts`
- Create: `packages/database/src/tenant-rls.integration.test.ts`
- Modify: `docker-compose.yml`
- Modify: `.env.example`
- Test: `packages/database/src/tenant-rls.integration.test.ts`

**Interfaces:**
- Consumes: `getPrismaClient(): PrismaClient` from `packages/database/src/client.ts` and generated `Prisma.TransactionClient`.
- Produces: `TenantTransactionContext` and `withTenantTransaction<T>(context, callback): Promise<T>`.

```ts
export type TenantTransactionContext = Readonly<{
  tenantId: string;
  actorId: string;
  requestId: string;
}>;

export function withTenantTransaction<T>(
  context: TenantTransactionContext,
  callback: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T>;
```

- [ ] **Step 1: Write failing two-tenant and connection-reuse tests**

Create `packages/database/src/tenant-rls.integration.test.ts` with these cases, using the Task 0 fixture's administrator client only for fixture setup and its `aivoya_app` runtime client for assertions:

```ts
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDatabaseClient,
  getPrismaClient,
  type PrismaClient,
} from './index.js';
import {
  getPostgres16Fixture,
  type Postgres16Fixture,
} from './testing/index.js';
import { withTenantTransaction } from './tenant-transaction.js';

describe('tenant FORCE RLS', () => {
  let fixture: Postgres16Fixture;
  let fixtureAdmin: PrismaClient;
  let actorId: string;
  let firstTenantId: string;
  let secondTenantId: string;

  beforeAll(async () => {
    fixture = getPostgres16Fixture();
    fixtureAdmin = createDatabaseClient(fixture.urls.admin);
    const suffix = randomUUID();
    const actor = await fixtureAdmin.user.create({
      data: { emailNormalized: `rls-${suffix}@aivoya.local`, displayName: 'RLS Actor' },
    });
    actorId = actor.id;
    firstTenantId = (
      await fixtureAdmin.tenant.create({ data: { slug: `rls-a-${suffix}`, name: 'RLS A', createdById: actorId } })
    ).id;
    secondTenantId = (
      await fixtureAdmin.tenant.create({ data: { slug: `rls-b-${suffix}`, name: 'RLS B', createdById: actorId } })
    ).id;
    await fixtureAdmin.membership.createMany({
      data: [
        { tenantId: firstTenantId, userId: actorId },
        { tenantId: secondTenantId, userId: actorId },
      ],
    });
  });

  afterAll(async () => {
    await fixtureAdmin.$disconnect();
  });

  it('returns only the active tenant through ORM, relation, aggregate and parameterized raw SQL', async () => {
    await expect(
      withTenantTransaction(
        { tenantId: firstTenantId, actorId, requestId: randomUUID() },
        async (tx) => ({
          rows: await tx.membership.findMany(),
          count: await tx.membership.count(),
          raw: await tx.$queryRaw<Array<{ tenant_id: string }>>`
            SELECT tenant_id FROM memberships WHERE tenant_id = ${firstTenantId}::uuid
          `,
        }),
      ),
    ).resolves.toMatchObject({
      rows: [{ tenantId: firstTenantId }],
      count: 1,
      raw: [{ tenant_id: firstTenantId }],
    });
  });

  it('does not leak transaction-local tenant settings through a reused pool connection', async () => {
    const first = await withTenantTransaction(
      { tenantId: firstTenantId, actorId, requestId: randomUUID() },
      (tx) => tx.membership.count(),
    );
    const second = await withTenantTransaction(
      { tenantId: secondTenantId, actorId, requestId: randomUUID() },
      (tx) => tx.membership.count(),
    );
    const outside = await getPrismaClient().membership.count();

    expect(first).toBe(1);
    expect(second).toBe(1);
    expect(outside).toBe(0);
  });
});
```

The test receives its URLs from the Task 0 fixture, not `TEST_DATABASE_*` variables. Only its fixture setup may create a client with `fixture.urls.admin`; every RLS assertion uses `getPrismaClient()` configured by Task 0 with `fixture.urls.app`. Do not run RLS assertions through a superuser, table owner, or migrator connection.

- [ ] **Step 2: Run the RLS test and verify cross-tenant rows are visible before enforcement**

Run: `npm run test:integration --workspace @aivoya/database -- src/tenant-rls.integration.test.ts`

Expected: Task 0 has already started an isolated container and deployed the preceding migration; this test FAILS because the runtime roles, RLS policy, or `withTenantTransaction` is absent. If it reaches the assertion, `count` is `2` or the outside-transaction count is nonzero.

- [ ] **Step 3: Extend the repeatable non-bypass role bootstrap without storing secrets**

Task 0 already created the canonical repeatable bootstrap. Extend `infra/postgres/bootstrap-runtime-roles.sql` and its explicit `db:bootstrap-roles` runner with these semantics (the runner supplies passwords through protected process input, never committed SQL):

```sql
DO $$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['aivoya_owner', 'aivoya_auth_definer', 'aivoya_migrator', 'aivoya_app', 'aivoya_worker']
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN', role_name);
    END IF;
  END LOOP;
END $$;

ALTER ROLE aivoya_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE aivoya_auth_definer NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS;
SELECT format('ALTER ROLE aivoya_migrator LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS', :'migrator_password') \gexec
SELECT format('ALTER ROLE aivoya_app LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS', :'app_password') \gexec
SELECT format('ALTER ROLE aivoya_worker LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS', :'worker_password') \gexec

GRANT aivoya_owner, aivoya_auth_definer TO aivoya_migrator;
GRANT CONNECT ON DATABASE :"database_name" TO aivoya_migrator, aivoya_app, aivoya_worker;
```

Append these invalid development-only values to `.env.example`:

```dotenv
AIVOYA_MIGRATOR_PASSWORD=dev-only-migrator
AIVOYA_APP_PASSWORD=dev-only-app
AIVOYA_WORKER_PASSWORD=dev-only-worker
```

Make the creation/alteration branches idempotent: when roles already exist, reconcile their login, superuser, bypass-RLS and password properties rather than silently preserving stale configuration. Extend the Phase 0A PostgreSQL Compose service with these exact environment entries while preserving its existing image, volume, port, network, restart, and healthcheck settings:

```yaml
environment:
  AIVOYA_MIGRATOR_PASSWORD: ${AIVOYA_MIGRATOR_PASSWORD:?required}
  AIVOYA_APP_PASSWORD: ${AIVOYA_APP_PASSWORD:?required}
  AIVOYA_WORKER_PASSWORD: ${AIVOYA_WORKER_PASSWORD:?required}
```

Merge these mappings with the existing `POSTGRES_*` environment entries; do not replace them. Compose may expose the bootstrap helper for manual operator use, but it must not be mounted as a first-init-only `/docker-entrypoint-initdb.d` dependency. Keep the named volume and never automate `docker compose down -v`; invoke `npm run db:bootstrap-roles --workspace @aivoya/database` deliberately after relevant local configuration changes.

- [ ] **Step 4: Add helper functions, grants and FORCE RLS policies in explicit SQL**

Create `packages/database/prisma/migrations/20260721091500_runtime_roles_rls/migration.sql` containing:

```sql
SET ROLE aivoya_owner;

CREATE SCHEMA IF NOT EXISTS app_private AUTHORIZATION aivoya_owner;
GRANT USAGE, CREATE ON SCHEMA app_private TO aivoya_auth_definer;

CREATE OR REPLACE FUNCTION app_private.current_tenant_id()
RETURNS uuid
LANGUAGE sql
STABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid
$$;

CREATE OR REPLACE FUNCTION app_private.current_actor_id()
RETURNS uuid
LANGUAGE sql
STABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT NULLIF(current_setting('app.actor_id', true), '')::uuid
$$;

ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenants_isolation ON tenants
  USING (id = app_private.current_tenant_id())
  WITH CHECK (id = app_private.current_tenant_id());

ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE memberships FORCE ROW LEVEL SECURITY;
CREATE POLICY memberships_isolation ON memberships
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());

ALTER TABLE roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE roles FORCE ROW LEVEL SECURITY;
CREATE POLICY roles_isolation ON roles
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());

ALTER TABLE role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE role_permissions FORCE ROW LEVEL SECURITY;
CREATE POLICY role_permissions_isolation ON role_permissions
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());

ALTER TABLE membership_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE membership_roles FORCE ROW LEVEL SECURITY;
CREATE POLICY membership_roles_isolation ON membership_roles
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());

REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public, app_private TO aivoya_app, aivoya_worker;
GRANT SELECT (id, email_normalized, display_name, status, locale, created_at, updated_at, version)
  ON users TO aivoya_app, aivoya_worker;
GRANT SELECT ON permissions TO aivoya_app, aivoya_worker;
GRANT SELECT, INSERT, UPDATE, DELETE ON tenants, memberships, roles, role_permissions, membership_roles
  TO aivoya_app, aivoya_worker;
GRANT SELECT, INSERT, UPDATE ON sessions TO aivoya_app, aivoya_worker;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO aivoya_app, aivoya_worker;

ALTER DEFAULT PRIVILEGES FOR ROLE aivoya_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO aivoya_app, aivoya_worker;
ALTER DEFAULT PRIVILEGES FOR ROLE aivoya_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO aivoya_app, aivoya_worker;

RESET ROLE;
```

The identity migration must create its objects while `SET ROLE aivoya_owner` is active. Verify with `SELECT tableowner FROM pg_tables WHERE schemaname='public'` that every application table owner is `aivoya_owner`. `aivoya_auth_definer` is NOLOGIN and may own only the narrowly granted session and development-login resolver functions; API and Worker are not members of it.

- [ ] **Step 5: Implement the only public tenant transaction entry point**

Create `packages/database/src/tenant-transaction.ts`:

```ts
import { z } from 'zod';
import { Prisma } from './generated/prisma/client.js';
import { getPrismaClient } from './client.js';

const RequestIdSchema = z.union([
  z.string().uuid(),
  z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/i),
]);

const TenantTransactionContextSchema = z.object({
  tenantId: z.string().uuid(),
  actorId: z.string().uuid(),
  requestId: RequestIdSchema,
});

export type TenantTransactionContext = Readonly<
  z.infer<typeof TenantTransactionContextSchema>
>;

export async function withTenantTransaction<T>(
  context: TenantTransactionContext,
  callback: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  const parsed = TenantTransactionContextSchema.parse(context);

  return getPrismaClient().$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.tenant_id', ${parsed.tenantId}, true)`;
    await tx.$queryRaw`SELECT set_config('app.actor_id', ${parsed.actorId}, true)`;
    await tx.$queryRaw`SELECT set_config('app.request_id', ${parsed.requestId}, true)`;
    return callback(tx);
  });
}
```

Add `export * from './tenant-transaction.js';` to `packages/database/src/index.ts`. Do not add an overload that accepts tenant or actor values from an HTTP body.

- [ ] **Step 6: Verify RLS and role attributes in the isolated PostgreSQL 16 fixture**

Run:

```bash
npm run test:integration --workspace @aivoya/database -- src/tenant-rls.integration.test.ts
```

Extend the fixture-backed integration assertions to query role attributes through its ephemeral migrator URL: `aivoya_app` and `aivoya_worker` are non-superuser/non-bypass roles, and `aivoya_auth_definer` is NOLOGIN with `BYPASSRLS`. The test must also prove that a query through `getPrismaClient()` outside `withTenantTransaction` sees zero tenant rows. Do not attempt to inspect a stopped fixture with shell `psql`, and do not use `infra:down`, `infra:up`, or `db:deploy` as a prerequisite for integration tests.

Expected: both RLS tests PASS; role attributes match the constraints above; a query through `aivoya_app` outside a tenant transaction sees zero tenant rows.

- [ ] **Step 7: Commit runtime roles, RLS and tenant transaction helper**

```bash
git add infra/postgres/bootstrap-runtime-roles.sql packages/database/src/admin/bootstrap-runtime-roles.ts packages/database/prisma/migrations/20260721091500_runtime_roles_rls packages/database/src/tenant-transaction.ts packages/database/src/tenant-rls.integration.test.ts packages/database/src/index.ts docker-compose.yml .env.example
git commit -m "feat(database): enforce tenant rls with runtime roles"
```

### Task 4: Add AsyncLocalStorage Request Context

**Files:**
- Create: `packages/observability/src/request-context.ts`
- Create: `packages/observability/src/request-context.test.ts`
- Modify: `packages/observability/src/index.ts`
- Create: `apps/api/src/common/request-context.middleware.ts`
- Create: `apps/api/src/common/request-context.middleware.test.ts`
- Modify: `apps/api/src/app.module.ts`
- Test: `packages/observability/src/request-context.test.ts`
- Test: `apps/api/src/common/request-context.middleware.test.ts`

**Interfaces:**
- Consumes: Node.js `AsyncLocalStorage`, the API logger/request ID utility supplied by Phase 0A.
- Produces: `RequestContext`, singleton `requestContextStore`, and `RequestContextMiddleware`.

```ts
export type RequestContext = {
  requestId: string;
  traceId: string;
  source: 'api' | 'worker' | 'dispatcher' | 'reconciler' | 'system';
  spanId?: string;
  correlationId?: string;
  causationId?: string;
  actorId: string | null;
  tenantId: string | null;
  membershipId: string | null;
  sessionId: string | null;
  permissions: readonly PermissionKey[];
  jobId?: string;
  jobType?: string;
  generation?: number;
  attempt?: number;
};

export interface RequestContextStore {
  run<T>(context: RequestContext, callback: () => T): T;
  get(): RequestContext | undefined;
  require(): RequestContext;
  assign(patch: Partial<RequestContext>): RequestContext;
}
```

- [ ] **Step 1: Write failing isolation and middleware tests**

Create `packages/observability/src/request-context.test.ts`:

```ts
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { requestContextStore, type RequestContext } from './request-context.js';

const context = (requestId: string): RequestContext => ({
  requestId,
  traceId: requestId,
  source: 'api',
  actorId: null,
  tenantId: null,
  membershipId: null,
  sessionId: null,
  permissions: [],
});

describe('requestContextStore', () => {
  it('isolates concurrent async request contexts and applies trusted patches', async () => {
    const firstId = randomUUID();
    const secondId = randomUUID();

    const [first, second] = await Promise.all([
      requestContextStore.run(context(firstId), async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        requestContextStore.assign({ tenantId: randomUUID() });
        return requestContextStore.require();
      }),
      requestContextStore.run(context(secondId), async () => requestContextStore.require()),
    ]);

    expect(first.requestId).toBe(firstId);
    expect(first.tenantId).not.toBeNull();
    expect(second).toEqual(context(secondId));
    expect(requestContextStore.get()).toBeUndefined();
  });

  it('throws outside a context', () => {
    expect(() => requestContextStore.require()).toThrow('REQUEST_CONTEXT_MISSING');
  });
});
```

Create `apps/api/src/common/request-context.middleware.test.ts` and assert that an invalid `X-Request-ID` is replaced, valid UUID and ULID values are retained, and the response always contains the resulting `X-Request-ID`.

- [ ] **Step 2: Run tests and verify the store and middleware are missing**

Run:

```bash
npm run test --workspace @aivoya/observability -- src/request-context.test.ts
npm run test --workspace @aivoya/api -- src/common/request-context.middleware.test.ts
```

Expected: FAIL with module-not-found errors for `request-context` and `RequestContextMiddleware`.

- [ ] **Step 3: Implement the context store with immutable replacement**

Create `packages/observability/src/request-context.ts`:

```ts
import { AsyncLocalStorage } from 'node:async_hooks';
import type { PermissionKey } from '@aivoya/contracts';

export type RequestContext = {
  requestId: string;
  traceId: string;
  source: 'api' | 'worker' | 'dispatcher' | 'reconciler' | 'system';
  spanId?: string;
  correlationId?: string;
  causationId?: string;
  actorId: string | null;
  tenantId: string | null;
  membershipId: string | null;
  sessionId: string | null;
  permissions: readonly PermissionKey[];
  jobId?: string;
  jobType?: string;
  generation?: number;
  attempt?: number;
};

class NodeRequestContextStore {
  readonly #storage = new AsyncLocalStorage<RequestContext>();

  run<T>(context: RequestContext, callback: () => T): T {
    return this.#storage.run(Object.freeze({ ...context }), callback);
  }

  get(): RequestContext | undefined {
    return this.#storage.getStore();
  }

  require(): RequestContext {
    const context = this.get();
    if (!context) throw new Error('REQUEST_CONTEXT_MISSING');
    return context;
  }

  assign(patch: Partial<RequestContext>): RequestContext {
    const current = this.require();
    const next = Object.freeze({ ...current, ...patch });
    this.#storage.enterWith(next);
    return next;
  }
}

export const requestContextStore = new NodeRequestContextStore();
export type RequestContextStore = NodeRequestContextStore;
```

Export it from `packages/observability/src/index.ts`:

```ts
export * from './request-context.js';
```

- [ ] **Step 4: Install the API request-context middleware**

Create `apps/api/src/common/request-context.middleware.ts`:

```ts
import { randomUUID } from 'node:crypto';
import { Injectable, type NestMiddleware } from '@nestjs/common';
import { requestContextStore } from '@aivoya/observability';
import type { NextFunction, Request, Response } from 'express';

const REQUEST_ID = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|[0-9A-HJKMNP-TV-Z]{26})$/i;

@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  use(request: Request, response: Response, next: NextFunction): void {
    const supplied = request.header('x-request-id');
    const requestId = supplied && REQUEST_ID.test(supplied) ? supplied : randomUUID();
    const traceId = request.header('x-trace-id');

    response.setHeader('X-Request-ID', requestId);
    requestContextStore.run(
      {
        requestId,
        traceId: traceId && REQUEST_ID.test(traceId) ? traceId : requestId,
        source: 'api',
        actorId: null,
        tenantId: null,
        membershipId: null,
        sessionId: null,
        permissions: [],
      },
      next,
    );
  }
}
```

Register the middleware for all routes through `MiddlewareConsumer` in `apps/api/src/app.module.ts`. Do not read actor, tenant, membership, session, or permissions from headers or request body.

- [ ] **Step 5: Verify context isolation and HTTP request ID behavior**

Run:

```bash
npm run test --workspace @aivoya/observability -- src/request-context.test.ts
npm run test --workspace @aivoya/api -- src/common/request-context.middleware.test.ts
npm run typecheck --workspace @aivoya/observability
npm run typecheck --workspace @aivoya/api
```

Expected: all context tests PASS, the middleware test returns a UUID `X-Request-ID`, and both typechecks exit 0.

- [ ] **Step 6: Commit request context plumbing**

```bash
git add packages/observability/src apps/api/src/common/request-context.middleware.ts apps/api/src/common/request-context.middleware.test.ts apps/api/src/app.module.ts
git commit -m "feat(observability): propagate trusted request context"
```

### Task 5: Implement Opaque Sessions and the Security-Definer Resolver

**Files:**
- Create: `apps/api/src/auth/session-principal.ts`
- Create: `apps/api/src/auth/auth-context.ts`
- Create: `apps/api/src/auth/session-token.ts`
- Create: `apps/api/src/auth/session-cookie.ts`
- Create: `apps/api/src/auth/session.repository.ts`
- Create: `apps/api/src/auth/session.service.ts`
- Create: `apps/api/src/auth/auth.module.ts`
- Create: `apps/api/src/auth/session-token.test.ts`
- Create: `apps/api/src/auth/session.repository.integration.test.ts`
- Create: `packages/database/prisma/migrations/20260721092000_session_resolver/migration.sql`
- Test: `apps/api/src/auth/session-token.test.ts`
- Test: `apps/api/src/auth/session.repository.integration.test.ts`

**Interfaces:**
- Consumes: `PermissionKey`; `requestContextStore`; `createDatabaseClient`; global `users`, `sessions` and `permissions` models; tenant RBAC tables.
- Produces: `SessionPrincipal`, `AuthContext`, token and cookie helpers, `SessionRepository`, `SessionService`.

```ts
export type SessionPrincipal = Readonly<{
  userId: string;
  sessionId: string;
  tenantId: string;
  membershipId: string;
  email: string;
  displayName: string;
  locale: string;
  tenantSlug: string;
  tenantName: string;
  tenantTimezone: string;
  tenantLocale: string;
  roles: readonly string[];
  permissions: readonly PermissionKey[];
  expiresAt: Date;
}>;

export type AuthContext = Readonly<{
  actorId: string;
  tenantId: string;
  membershipId: string;
  sessionId: string;
  permissions: readonly PermissionKey[];
}>;
```

- [ ] **Step 1: Write failing token, cookie and resolver tests**

Create `apps/api/src/auth/session-token.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import {
  createOpaqueSessionToken,
  digestSessionToken,
} from './session-token.js';
import {
  sessionCookieName,
  sessionCookieOptions,
} from './session-cookie.js';

describe('opaque session credentials', () => {
  it('creates 256 random bits and stores only a deterministic SHA-256 digest', () => {
    const first = createOpaqueSessionToken();
    const second = createOpaqueSessionToken();

    expect(Buffer.from(first, 'base64url')).toHaveLength(32);
    expect(first).not.toBe(second);
    expect(digestSessionToken(first)).toHaveLength(32);
    expect(digestSessionToken(first)).toEqual(digestSessionToken(first));
  });

  it('uses host-only secure cookie rules on HTTPS', () => {
    expect(sessionCookieName(false)).toBe('aivoya_session');
    expect(sessionCookieName(true)).toBe('__Host-aivoya_session');
    expect(sessionCookieOptions(true, true)).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 2_592_000_000,
    });
    expect(sessionCookieOptions(true, true)).not.toHaveProperty('domain');
  });
});
```

Create `apps/api/src/auth/session.repository.integration.test.ts` with fixtures for one active principal, one revoked session, one suspended user, one suspended membership, and one suspended tenant. Assert that only the active session resolves, raw token bytes never equal `sessions.token_hash`, roles and permissions are deduplicated, and two calls within five minutes update `last_seen_at` at most once.

- [ ] **Step 2: Run session tests and verify missing modules/functions**

Run:

```bash
npm run test --workspace @aivoya/api -- src/auth/session-token.test.ts
npm run test:integration --workspace @aivoya/api -- src/auth/session.repository.integration.test.ts
```

Expected: FAIL because `session-token`, `session-cookie`, `SessionRepository`, and `app_private.resolve_session_principal` do not exist.

- [ ] **Step 3: Implement token, cookie and public principal types**

Create `apps/api/src/auth/session-token.ts`:

```ts
import { createHash, randomBytes } from 'node:crypto';

export function createOpaqueSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

export function digestSessionToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}
```

Create `apps/api/src/auth/session-cookie.ts`:

```ts
import type { CookieOptions } from 'express';

export function sessionCookieName(secure: boolean): string {
  return secure ? '__Host-aivoya_session' : 'aivoya_session';
}

export function sessionCookieOptions(
  secure: boolean,
  remember: boolean,
): CookieOptions {
  return {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    ...(remember ? { maxAge: 30 * 24 * 60 * 60 * 1000 } : {}),
  };
}
```

Create `apps/api/src/auth/session-principal.ts` and `apps/api/src/auth/auth-context.ts` with the exact public types from the Interfaces block. `AuthContext` is created only from `SessionPrincipal`, never from request data.

- [ ] **Step 4: Add the controlled session resolver function**

Create `packages/database/prisma/migrations/20260721092000_session_resolver/migration.sql`:

```sql
SET ROLE aivoya_owner;

CREATE TYPE app_private.session_principal_row AS (
  user_id uuid,
  session_id uuid,
  tenant_id uuid,
  membership_id uuid,
  email text,
  display_name text,
  locale text,
  tenant_slug text,
  tenant_name text,
  tenant_timezone text,
  tenant_locale text,
  roles text[],
  permissions text[],
  expires_at timestamptz
);

CREATE OR REPLACE FUNCTION app_private.resolve_session_principal(p_token_hash bytea)
RETURNS app_private.session_principal_row
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = pg_catalog, public, app_private
AS $$
  SELECT ROW(
    u.id,
    s.id,
    t.id,
    m.id,
    u.email_normalized,
    u.display_name,
    u.locale,
    t.slug,
    t.name,
    t.timezone,
    t.locale,
    COALESCE(array_agg(DISTINCT r.key) FILTER (WHERE r.key IS NOT NULL), ARRAY[]::text[]),
    COALESCE(array_agg(DISTINCT rp.permission_key) FILTER (WHERE rp.permission_key IS NOT NULL), ARRAY[]::text[]),
    s.expires_at
  )::app_private.session_principal_row
  FROM public.sessions s
  JOIN public.users u ON u.id = s.user_id
  JOIN public.tenants t ON t.id = s.tenant_id
  JOIN public.memberships m
    ON m.id = s.membership_id
   AND m.tenant_id = s.tenant_id
   AND m.user_id = s.user_id
  LEFT JOIN public.membership_roles mr
    ON mr.tenant_id = m.tenant_id AND mr.membership_id = m.id
  LEFT JOIN public.roles r
    ON r.tenant_id = mr.tenant_id AND r.id = mr.role_id
  LEFT JOIN public.role_permissions rp
    ON rp.tenant_id = r.tenant_id AND rp.role_id = r.id
  WHERE s.token_hash = p_token_hash
    AND s.revoked_at IS NULL
    AND s.expires_at > statement_timestamp()
    AND s.idle_expires_at > statement_timestamp()
    AND u.status = 'ACTIVE'
    AND t.status = 'ACTIVE'
    AND m.status = 'ACTIVE'
  GROUP BY u.id, s.id, t.id, m.id
$$;

CREATE OR REPLACE FUNCTION app_private.touch_session(p_session_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
VOLATILE
SET search_path = pg_catalog, public
AS $$
  UPDATE public.sessions
  SET last_seen_at = statement_timestamp()
  WHERE id = p_session_id
    AND last_seen_at < statement_timestamp() - interval '5 minutes'
$$;

CREATE TYPE app_private.dev_login_identity_row AS (
  user_id uuid,
  user_status text,
  dev_credential_hash text,
  membership_id uuid,
  membership_status text,
  tenant_id uuid,
  tenant_slug text,
  tenant_status text
);

CREATE OR REPLACE FUNCTION app_private.resolve_dev_login_identity(p_email text)
RETURNS SETOF app_private.dev_login_identity_row
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = pg_catalog, public, app_private
AS $$
  SELECT ROW(
    u.id,
    u.status::text,
    u.dev_credential_hash,
    m.id,
    m.status::text,
    t.id,
    t.slug,
    t.status::text
  )::app_private.dev_login_identity_row
  FROM public.users u
  LEFT JOIN public.memberships m ON m.user_id = u.id
  LEFT JOIN public.tenants t ON t.id = m.tenant_id
  WHERE u.email_normalized = lower(trim(p_email))
$$;

REVOKE ALL ON FUNCTION app_private.resolve_session_principal(bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.touch_session(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.resolve_dev_login_identity(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.resolve_session_principal(bytea) TO aivoya_app, aivoya_worker;
GRANT EXECUTE ON FUNCTION app_private.touch_session(uuid) TO aivoya_app, aivoya_worker;
GRANT EXECUTE ON FUNCTION app_private.resolve_dev_login_identity(text) TO aivoya_app;

RESET ROLE;
ALTER FUNCTION app_private.resolve_session_principal(bytea) OWNER TO aivoya_auth_definer;
ALTER FUNCTION app_private.resolve_dev_login_identity(text) OWNER TO aivoya_auth_definer;
```

The two resolver functions are owned by the NOLOGIN `aivoya_auth_definer` so they can read FORCE-RLS tenant tables before a trusted tenant is known; `touch_session` remains owned by `aivoya_owner`. Runtime roles receive EXECUTE only and are not members of the definer role. The session resolver never returns `users.dev_credential_hash`; the development identity resolver returns it only to the development login service and is never called by production modules.

- [ ] **Step 5: Implement session repository and service**

Implement these exact method signatures:

```ts
export type IssueSessionInput = Readonly<{
  userId: string;
  tenantId: string;
  membershipId: string;
  remember: boolean;
  ipAddress?: string;
  userAgent?: string;
}>;

export class SessionRepository {
  issue(input: IssueSessionInput): Promise<{ token: string; expiresAt: Date }>;
  resolve(token: string): Promise<SessionPrincipal | null>;
  revoke(token: string, reason: 'LOGOUT' | 'ROTATED' | 'ADMIN'): Promise<void>;
}

export class SessionService {
  issue(input: IssueSessionInput): Promise<{ token: string; expiresAt: Date }>;
  authenticate(token: string): Promise<SessionPrincipal | null>;
  logout(token: string): Promise<void>;
}
```

`SessionRepository.issue` must generate the token once, persist only `digestSessionToken(token)`, hash IP and user agent with SHA-256 when present, use a 12-hour idle expiry, and use 12 hours for a session Cookie or 30 days when `remember=true`. `resolve` must call `app_private.resolve_session_principal(digest)` using parameterized Prisma `$queryRaw`, validate the returned row with an internal Zod schema, call `touch_session`, and return `null` for an empty result. `revoke` must digest the Cookie token and set `revoked_at` plus `revoked_reason` without revealing whether it existed.

Create `apps/api/src/auth/auth.module.ts` as a Nest module that provides and exports `SessionRepository` and `SessionService`. Task 7 will add the authenticated controller and guards to this same module.

- [ ] **Step 6: Run token and session lifecycle tests**

Run:

```bash
npm run test --workspace @aivoya/api -- src/auth/session-token.test.ts
npm run test:integration --workspace @aivoya/api -- src/auth/session.repository.integration.test.ts
```

Expected: the Task 0 API integration setup deploys the checked-in migrations to its fresh PostgreSQL 16 fixture; all tests PASS; active session resolves with its exact tenant/permissions; revoked and suspended fixtures return `null`; session table contains only a 32-byte digest; the second resolve within five minutes leaves `last_seen_at` unchanged.

- [ ] **Step 7: Commit opaque session support**

```bash
git add apps/api/src/auth/session-principal.ts apps/api/src/auth/auth-context.ts apps/api/src/auth/session-token.ts apps/api/src/auth/session-cookie.ts apps/api/src/auth/session.repository.ts apps/api/src/auth/session.service.ts apps/api/src/auth/auth.module.ts apps/api/src/auth/session-token.test.ts apps/api/src/auth/session.repository.integration.test.ts packages/database/prisma/migrations/20260721092000_session_resolver
git commit -m "feat(auth): add opaque tenant-bound sessions"
```

### Task 6: Register Development Login Only in Development

**Files:**
- Create: `apps/api/src/auth/dev/dev-auth.module.ts`
- Create: `apps/api/src/auth/dev/dev-login.controller.ts`
- Create: `apps/api/src/auth/dev/dev-login.service.ts`
- Create: `apps/api/src/auth/dev/dev-login.e2e.test.ts`
- Create: `apps/api/src/auth/auth-module.factory.ts`
- Create: `apps/api/src/auth/auth-module.factory.test.ts`
- Modify: `apps/api/src/app.module.ts`
- Test: `apps/api/src/auth/dev/dev-login.e2e.test.ts`
- Test: `apps/api/src/auth/auth-module.factory.test.ts`

**Interfaces:**
- Consumes: `DevLoginRequestSchema`, `SessionService`, session cookie helpers, Phase 0A validated `NodeConfig` with `appEnv`, `nodeEnv`, `devLoginEnabled`, `trustProxy`.
- Produces: `buildAuthImports(config: NodeConfig): Array<Type<unknown> | DynamicModule>` and `POST /api/v1/dev/login` only in the development module graph.

- [ ] **Step 1: Write failing module-graph and login behavior tests**

Create `apps/api/src/auth/auth-module.factory.test.ts` with these assertions:

```ts
import { describe, expect, it } from 'vitest';
import { buildAuthImports } from './auth-module.factory.js';

describe('buildAuthImports', () => {
  it('includes DevAuthModule only when both development switches are enabled', () => {
    expect(
      buildAuthImports({ appEnv: 'development', devLoginEnabled: true } as never)
        .map((module) => ('name' in module ? module.name : 'dynamic')),
    ).toContain('DevAuthModule');
    expect(
      buildAuthImports({ appEnv: 'development', devLoginEnabled: false } as never)
        .map((module) => ('name' in module ? module.name : 'dynamic')),
    ).not.toContain('DevAuthModule');
  });

  it('refuses a production process with development login enabled', () => {
    expect(() =>
      buildAuthImports({ appEnv: 'production', devLoginEnabled: true } as never),
    ).toThrow('DEV_LOGIN_FORBIDDEN_IN_PRODUCTION');
  });
});
```

Create `apps/api/src/auth/dev/dev-login.e2e.test.ts` to start separate Nest test apps with production-disabled and development-enabled module graphs. Assert:

- production `POST /api/v1/dev/login` returns 404 even with a valid body;
- nonexistent user and wrong password both return the same `401 AUTH_INVALID_CREDENTIALS` body;
- an active user with multiple active memberships and no `tenantSlug` returns `409 AUTH_TENANT_REQUIRED`;
- suspended user/tenant/membership returns the same 401 as invalid credentials;
- valid credentials plus `tenantSlug` return 204, no JSON body, and an `aivoya_session` Cookie with HttpOnly, SameSite=Lax and Path=/;
- the persisted session contains the selected tenant and only a digest.

- [ ] **Step 2: Run the module and E2E tests and verify the route is missing**

Run:

```bash
npm run test --workspace @aivoya/api -- src/auth/auth-module.factory.test.ts
npm run test:integration --workspace @aivoya/api -- src/auth/dev/dev-login.e2e.test.ts
```

Expected: FAIL because `buildAuthImports`, `DevAuthModule`, and the development login route do not exist.

- [ ] **Step 3: Implement the fail-closed module factory**

Create `apps/api/src/auth/auth-module.factory.ts`:

```ts
import type { DynamicModule, Type } from '@nestjs/common';
import type { NodeConfig } from '@aivoya/config';
import { AuthModule } from './auth.module.js';
import { DevAuthModule } from './dev/dev-auth.module.js';

export function buildAuthImports(
  config: NodeConfig,
): Array<Type<unknown> | DynamicModule> {
  if (config.appEnv === 'production' && config.devLoginEnabled) {
    throw new Error('DEV_LOGIN_FORBIDDEN_IN_PRODUCTION');
  }
  return config.appEnv === 'development' && config.devLoginEnabled
    ? [AuthModule, DevAuthModule]
    : [AuthModule];
}
```

Call this function while constructing `AppModule`; do not import `DevAuthModule` unconditionally and do not register a controller that returns 403 in production.

- [ ] **Step 4: Implement uniform credential verification and tenant selection**

`DevLoginService.login(input, metadata)` must:

1. Parse with `DevLoginRequestSchema`.
2. Call `app_private.resolve_dev_login_identity(normalizedEmail)` through a parameterized query and validate its rows with an internal Zod schema; do not grant runtime roles direct SELECT access to `users.dev_credential_hash`.
3. Always perform one Argon2id verification; use a precomputed invalid Argon2id hash if the user/hash is absent to reduce username timing leakage.
4. Return the identical `UnauthorizedException({ code: 'AUTH_INVALID_CREDENTIALS' })` for absent user, wrong password, suspended user, no active membership, suspended tenant or suspended membership.
5. If `tenantSlug` is present, require one matching active membership; otherwise require exactly one active membership and return `ConflictException({ code: 'AUTH_TENANT_REQUIRED' })` when more than one exists.
6. Call `SessionService.issue` using the selected server-side `userId`, `tenantId`, `membershipId`, `remember`, IP and user agent.

Use `argon2.verify(hash, password, { type: argon2.argon2id })`; never compare password strings or log the request body.

- [ ] **Step 5: Implement the development controller and Cookie response**

Create `DevAuthModule` containing only `DevLoginController` and `DevLoginService`. Implement the controller method with this public shape:

```ts
@Post('dev/login')
@HttpCode(204)
async login(
  @Body() body: unknown,
  @Req() request: Request,
  @Res({ passthrough: true }) response: Response,
): Promise<void> {
  const input = DevLoginRequestSchema.parse(body);
  const secure = request.secure;
  const issued = await this.devLoginService.login(input, {
    ipAddress: request.ip,
    userAgent: request.header('user-agent'),
  });
  response.cookie(
    sessionCookieName(secure),
    issued.token,
    sessionCookieOptions(secure, input.remember),
  );
}
```

The global `/api/v1` prefix makes the route `/api/v1/dev/login`. Ensure the service returns the raw token only to this controller and that no response serializer, logger or error object receives it.

- [ ] **Step 6: Verify production absence and all development login branches**

Run:

```bash
npm run test --workspace @aivoya/api -- src/auth/auth-module.factory.test.ts
npm run test:integration --workspace @aivoya/api -- src/auth/dev/dev-login.e2e.test.ts
APP_ENV=production DEV_LOGIN_ENABLED=true npm run start --workspace @aivoya/api
```

Expected: unit and E2E tests PASS; production-disabled route returns 404; the final command exits nonzero before listening on 3355 and prints `DEV_LOGIN_FORBIDDEN_IN_PRODUCTION` without printing any secret.

- [ ] **Step 7: Commit development-only login**

```bash
git add apps/api/src/auth apps/api/src/app.module.ts
git commit -m "feat(auth): add development-only database login"
```

### Task 7: Authenticate Requests and Expose Logout and Current User

**Files:**
- Modify: `apps/api/src/auth/auth.module.ts`
- Create: `apps/api/src/auth/session-auth.guard.ts`
- Create: `apps/api/src/auth/session-cookie.extractor.ts`
- Create: `apps/api/src/auth/current-principal.decorator.ts`
- Create: `apps/api/src/auth/auth.controller.ts`
- Create: `apps/api/src/auth/me.service.ts`
- Create: `apps/api/src/auth/auth.controller.e2e.test.ts`
- Create: `apps/api/src/types/express.d.ts`
- Test: `apps/api/src/auth/auth.controller.e2e.test.ts`

**Interfaces:**
- Consumes: `SessionService.authenticate/logout`, `SessionPrincipal`, session Cookie helpers, `requestContextStore`, `MeResponseSchema`.
- Produces: `SessionAuthGuard`, trusted `request.principal`, `request.auth`, `request.requestId`, `request.sessionToken`, `CurrentPrincipal` decorator, `POST /api/v1/auth/logout`, and `GET /api/v1/me`.

- [ ] **Step 1: Write failing authentication, logout and `/me` E2E tests**

Create `apps/api/src/auth/auth.controller.e2e.test.ts` with an issued active session and assert:

- no Cookie and a random Cookie both return `401 AUTH_REQUIRED` from `/api/v1/me`;
- the valid Cookie returns 200 matching `MeResponseSchema`, with roles, permission keys and current entitlement summaries but no token, hash, credential hash, IP hash or user-agent hash;
- the request context seen inside `MeService` has actor, tenant, membership, session and permissions from the resolved principal;
- logout with a valid Cookie returns 204, revokes the session and clears both development and secure Cookie names;
- a second logout with the same Cookie also returns 204;
- the revoked Cookie can no longer access `/api/v1/me`.

- [ ] **Step 2: Run the E2E test and verify the auth routes are missing**

Run: `npm run test:integration --workspace @aivoya/api -- src/auth/auth.controller.e2e.test.ts`

Expected: FAIL with 404 for `/api/v1/me` or a missing `SessionAuthGuard` provider.

- [ ] **Step 3: Implement Cookie extraction and request authentication**

Create `apps/api/src/auth/session-cookie.extractor.ts`:

```ts
import type { Request } from 'express';

export function extractSessionToken(request: Request): string | null {
  const secure = request.cookies?.['__Host-aivoya_session'];
  const development = request.cookies?.aivoya_session;
  const token = typeof secure === 'string' ? secure : development;
  return typeof token === 'string' && token.length <= 256 ? token : null;
}
```

Add this exact converter to `apps/api/src/auth/auth-context.ts`:

```ts
export function authContextFromPrincipal(principal: SessionPrincipal): AuthContext {
  return {
    actorId: principal.userId,
    tenantId: principal.tenantId,
    membershipId: principal.membershipId,
    sessionId: principal.sessionId,
    permissions: principal.permissions,
  };
}
```

Implement `SessionAuthGuard.canActivate(context)` to extract the Cookie, call `SessionService.authenticate`, throw `UnauthorizedException({ code: 'AUTH_REQUIRED' })` when absent/invalid, and assign only server-derived values:

```ts
const requestId = requestContextStore.require().requestId;
request.principal = principal;
request.auth = authContextFromPrincipal(principal);
request.requestId = requestId;
request.sessionToken = token;
requestContextStore.assign({
  actorId: principal.userId,
  tenantId: principal.tenantId,
  membershipId: principal.membershipId,
  sessionId: principal.sessionId,
  permissions: principal.permissions,
});
```

Add an Express type augmentation in `apps/api/src/types/express.d.ts` for `Request.principal?: SessionPrincipal`, `Request.auth?: AuthContext`, `Request.requestId?: string`, and `Request.sessionToken?: string`. `CurrentPrincipal` reads `request.principal`; downstream business controllers read `request.auth`. Do not accept `X-Tenant-ID`, `X-Actor-ID`, body tenant fields or body permission fields.

- [ ] **Step 4: Implement idempotent logout and safe current-user projection**

Create `apps/api/src/auth/auth.controller.ts` with:

```ts
@Controller()
export class AuthController {
  constructor(
    private readonly sessions: SessionService,
    private readonly me: MeService,
  ) {}

  @Post('auth/logout')
  @HttpCode(204)
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<void> {
    const token = extractSessionToken(request);
    if (token) await this.sessions.logout(token);
    response.clearCookie('aivoya_session', { httpOnly: true, sameSite: 'lax', path: '/' });
    response.clearCookie('__Host-aivoya_session', { httpOnly: true, secure: true, sameSite: 'lax', path: '/' });
  }

  @Get('me')
  @UseGuards(SessionAuthGuard)
  meResponse(@CurrentPrincipal() principal: SessionPrincipal): Promise<MeResponse> {
    return this.me.getCurrentUser(principal);
  }
}
```

`MeService.getCurrentUser(principal)` must execute inside `withTenantTransaction` using IDs from the principal, query the current tenant/membership, and return the exact `MeResponse` contract with `entitlements: []` until Task 9 adds the plan/quota tables. Do not expose internal hashes or Cookie data.

- [ ] **Step 5: Verify auth lifecycle and response secrecy**

Run:

```bash
npm run test:integration --workspace @aivoya/api -- src/auth/auth.controller.e2e.test.ts
npm run typecheck --workspace @aivoya/api
```

Expected: all E2E cases PASS; valid `/me` matches `MeResponseSchema`; both logout requests return 204; the revoked session returns 401; typecheck exits 0.

- [ ] **Step 6: Commit authenticated request handling**

```bash
git add apps/api/src/auth apps/api/src/types/express.d.ts
git commit -m "feat(auth): expose current session and logout"
```

### Task 8: Enforce Tenant and Permission Guards by Permission Key

**Files:**
- Create: `apps/api/src/auth/require-permission.ts`
- Create: `apps/api/src/auth/tenant.guard.ts`
- Create: `apps/api/src/auth/permission.guard.ts`
- Create: `apps/api/src/auth/guard-order.integration.test.ts`
- Modify: `apps/api/src/auth/auth.module.ts`
- Test: `apps/api/src/auth/guard-order.integration.test.ts`

**Interfaces:**
- Consumes: `PermissionKey`, `SessionPrincipal`, `request.auth`, `requestContextStore`.
- Produces: `requirePermission(key)`, `TenantGuard`, `PermissionGuard`.

```ts
export function requirePermission(
  key: PermissionKey,
): MethodDecorator & ClassDecorator;
```

- [ ] **Step 1: Write failing guard-order and authorization tests**

Create `apps/api/src/auth/guard-order.integration.test.ts` with a test-only controller whose handler uses `@UseGuards(SessionAuthGuard, TenantGuard, PermissionGuard)` and `@requirePermission('audit.read')`. Assert:

- no session returns `401 AUTH_REQUIRED`, not 403;
- an authenticated principal with a missing/deleted membership returns `403 TENANT_ACCESS_DENIED`;
- an active principal without `audit.read` returns `403 PERMISSION_DENIED`;
- adding `audit.read` to any role allows the request regardless of that role's name;
- naming a role `tenant_admin` without assigning `audit.read` still returns 403;
- changing `X-Tenant-ID`, request body `tenantId`, or body `permissions` never changes the resolved context;
- inside the successful handler, `requestContextStore.require()` contains the session's actor, tenant, membership, session and permissions.

- [ ] **Step 2: Run the guard test and verify missing decorators/guards**

Run: `npm run test:integration --workspace @aivoya/api -- src/auth/guard-order.integration.test.ts`

Expected: FAIL because `requirePermission`, `TenantGuard`, or `PermissionGuard` is missing.

- [ ] **Step 3: Implement stable permission metadata**

Create `apps/api/src/auth/require-permission.ts`:

```ts
import { SetMetadata } from '@nestjs/common';
import type { PermissionKey } from '@aivoya/contracts';

export const REQUIRED_PERMISSION = Symbol('aivoya.required-permission');

export function requirePermission(
  key: PermissionKey,
): MethodDecorator & ClassDecorator {
  return SetMetadata(REQUIRED_PERMISSION, key);
}
```

Do not expose a decorator that accepts arbitrary strings or role names.

- [ ] **Step 4: Implement tenant and permission guards**

`TenantGuard.canActivate` must require `request.auth`, verify that its IDs equal the IDs already assigned to `requestContextStore.require()`, then execute a lightweight membership/tenant active-state check inside `withTenantTransaction`. It throws `ForbiddenException({ code: 'TENANT_ACCESS_DENIED' })` for mismatches or inactive state.

Implement `PermissionGuard` with this exact decision:

```ts
const required = this.reflector.getAllAndOverride<PermissionKey | undefined>(
  REQUIRED_PERMISSION,
  [context.getHandler(), context.getClass()],
);
if (!required) return true;
const principal = context.switchToHttp().getRequest<Request>().auth;
if (!principal?.permissions.includes(required)) {
  throw new ForbiddenException({ code: 'PERMISSION_DENIED' });
}
return true;
```

Register both guards as providers exported by `AuthModule`. Routes must list guard order as `SessionAuthGuard`, `TenantGuard`, `PermissionGuard`; do not register `PermissionGuard` as a global guard ahead of authentication.

- [ ] **Step 5: Verify permissions are independent of role names**

Run:

```bash
npm run test:integration --workspace @aivoya/api -- src/auth/guard-order.integration.test.ts
npm run test --workspace @aivoya/api -- src/auth
npm run typecheck --workspace @aivoya/api
```

Expected: all cases PASS; unauthenticated requests are 401; tenant denial precedes permission denial; only the stable permission key controls the successful request.

- [ ] **Step 6: Commit authorization guards**

```bash
git add apps/api/src/auth/require-permission.ts apps/api/src/auth/tenant.guard.ts apps/api/src/auth/permission.guard.ts apps/api/src/auth/guard-order.integration.test.ts apps/api/src/auth/auth.module.ts
git commit -m "feat(auth): enforce tenant permission guards"
```

### Task 9: Add Immutable Plan Versions and Concurrency-Safe Quotas

**Files:**
- Modify: `packages/database/prisma/schema.prisma`
- Create: `packages/database/prisma/migrations/20260721093000_entitlements_quotas/migration.sql`
- Create: `packages/database/src/quota/quota.service.ts`
- Create: `packages/database/src/quota/quota.service.integration.test.ts`
- Modify: `packages/database/src/index.ts`
- Modify: `apps/api/src/auth/me.service.ts`
- Test: `packages/database/src/quota/quota.service.integration.test.ts`

**Interfaces:**
- Consumes: `Prisma.TransactionClient`, `TenantTransactionContext`, `withTenantTransaction`.
- Produces: Prisma plan/quota models and `QuotaService.reserve/commit/release`.

```ts
export type QuotaBalance = Readonly<{
  bucketId: string;
  limit: bigint;
  used: bigint;
  reserved: bigint;
}>;

export type ReserveQuotaInput = Readonly<{
  entitlementKey: string;
  periodKey: string;
  amount: bigint;
  operationKey: string;
}>;

export type SettleQuotaInput = Readonly<{
  operationKey: string;
  reserveOperationKey: string;
}>;

export class QuotaService {
  reserve(
    tx: Prisma.TransactionClient,
    context: TenantTransactionContext,
    input: ReserveQuotaInput,
  ): Promise<QuotaBalance>;
  commit(
    tx: Prisma.TransactionClient,
    context: TenantTransactionContext,
    input: SettleQuotaInput,
  ): Promise<QuotaBalance>;
  release(
    tx: Prisma.TransactionClient,
    context: TenantTransactionContext,
    input: SettleQuotaInput,
  ): Promise<QuotaBalance>;
}
```

- [ ] **Step 1: Write failing quota boundary, idempotency and concurrency tests**

Create `packages/database/src/quota/quota.service.integration.test.ts`. Seed one quota bucket with `limit=10`, `used=2`, `reserved=0`, then assert:

```ts
it('reserves, commits and releases without changing history', async () => {
  const reserved = await withTenantTransaction(context, (tx) =>
    quotas.reserve(tx, context, {
      entitlementKey: 'phase0.test.jobs',
      periodKey: '2026-07',
      amount: 3n,
      operationKey: 'job-1:reserve',
    }),
  );
  expect(reserved).toMatchObject({ limit: 10n, used: 2n, reserved: 3n });

  const replay = await withTenantTransaction(context, (tx) =>
    quotas.reserve(tx, context, {
      entitlementKey: 'phase0.test.jobs',
      periodKey: '2026-07',
      amount: 3n,
      operationKey: 'job-1:reserve',
    }),
  );
  expect(replay).toEqual(reserved);

  const committed = await withTenantTransaction(context, (tx) =>
    quotas.commit(tx, context, {
      operationKey: 'job-1:commit',
      reserveOperationKey: 'job-1:reserve',
    }),
  );
  expect(committed).toMatchObject({ used: 5n, reserved: 0n });
});
```

Also assert:

- amount `0` or negative is rejected before SQL;
- replaying an operation key with different amount/action returns `QUOTA_OPERATION_CONFLICT` and does not mutate the bucket;
- a commit/release referencing a nonexistent reserve returns `QUOTA_RESERVATION_NOT_FOUND`;
- settling the same reserve a second time under a new operation key returns `QUOTA_RESERVATION_SETTLED`;
- reserving beyond `limit - used - reserved` returns `QUOTA_EXCEEDED`;
- 20 concurrent `reserve(amount=1)` operations against a limit of 5 produce exactly 5 successes, 15 `QUOTA_EXCEEDED` errors, `reserved=5`, and 5 ledger rows;
- the same `operationKey` submitted 20 times creates exactly one ledger row and changes the bucket once;
- a second tenant cannot reference the first tenant's subscription, bucket or ledger.

- [ ] **Step 2: Run the quota test and verify models/service are absent**

Run: `npm run test:integration --workspace @aivoya/database -- src/quota/quota.service.integration.test.ts`

Expected: FAIL because `QuotaService`, `quota_buckets`, or `usage_ledger` does not exist.

- [ ] **Step 3: Add plan, entitlement, subscription, bucket and ledger models**

Add these enums and models to `packages/database/prisma/schema.prisma`:

```prisma
enum EntitlementKind {
  FEATURE
  QUOTA
}

enum SubscriptionStatus {
  ACTIVE
  EXPIRED
  CANCELLED
}

enum UsageAction {
  RESERVE
  COMMIT
  RELEASE
  ADJUST
}

model EntitlementDefinition {
  key              String            @id @db.VarChar(96)
  kind             EntitlementKind
  description      String            @db.VarChar(240)
  unit             String?           @db.VarChar(32)
  createdAt        DateTime          @default(now()) @map("created_at") @db.Timestamptz(6)
  planEntitlements PlanEntitlement[]
  quotaBuckets     QuotaBucket[]

  @@map("entitlement_definitions")
}

model Plan {
  id              String             @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  key             String             @db.VarChar(64)
  version         Int
  name            String             @db.VarChar(120)
  publishedAt     DateTime?          @map("published_at") @db.Timestamptz(6)
  createdAt       DateTime           @default(now()) @map("created_at") @db.Timestamptz(6)
  planEntitlements PlanEntitlement[]
  subscriptions   TenantSubscription[]

  @@unique([key, version])
  @@unique([id, version])
  @@map("plans")
}

model PlanEntitlement {
  planId          String                @map("plan_id") @db.Uuid
  planVersion     Int                   @map("plan_version")
  entitlementKey String                @map("entitlement_key") @db.VarChar(96)
  enabled         Boolean               @default(true)
  limitValue      BigInt?               @map("limit_value")
  plan            Plan                  @relation(fields: [planId, planVersion], references: [id, version], onDelete: Restrict)
  entitlement     EntitlementDefinition @relation(fields: [entitlementKey], references: [key], onDelete: Restrict)

  @@id([planId, planVersion, entitlementKey])
  @@map("plan_entitlements")
}

model TenantSubscription {
  id            String             @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  tenantId      String             @map("tenant_id") @db.Uuid
  planId        String             @map("plan_id") @db.Uuid
  planVersion   Int                @map("plan_version")
  status        SubscriptionStatus @default(ACTIVE)
  startsAt      DateTime           @map("starts_at") @db.Timestamptz(6)
  endsAt        DateTime?          @map("ends_at") @db.Timestamptz(6)
  createdAt     DateTime           @default(now()) @map("created_at") @db.Timestamptz(6)
  tenant        Tenant             @relation(fields: [tenantId], references: [id], onDelete: Restrict)
  plan          Plan               @relation(fields: [planId, planVersion], references: [id, version], onDelete: Restrict)
  quotaBuckets  QuotaBucket[]

  @@unique([tenantId, id])
  @@index([tenantId, status, startsAt, endsAt])
  @@map("tenant_subscriptions")
}

model QuotaBucket {
  id              String                @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  tenantId        String                @map("tenant_id") @db.Uuid
  subscriptionId  String                @map("subscription_id") @db.Uuid
  entitlementKey  String                @map("entitlement_key") @db.VarChar(96)
  periodKey       String                @map("period_key") @db.VarChar(64)
  limitValue      BigInt                @map("limit_value")
  usedValue       BigInt                @default(0) @map("used_value")
  reservedValue   BigInt                @default(0) @map("reserved_value")
  createdAt       DateTime              @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt       DateTime              @updatedAt @map("updated_at") @db.Timestamptz(6)
  subscription    TenantSubscription    @relation(fields: [tenantId, subscriptionId], references: [tenantId, id], onDelete: Restrict)
  entitlement     EntitlementDefinition @relation(fields: [entitlementKey], references: [key], onDelete: Restrict)
  ledgerEntries   UsageLedger[]

  @@unique([tenantId, id])
  @@unique([tenantId, entitlementKey, periodKey])
  @@index([tenantId, subscriptionId])
  @@map("quota_buckets")
}

model UsageLedger {
  id                       String      @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  tenantId                 String      @map("tenant_id") @db.Uuid
  bucketId                 String      @map("bucket_id") @db.Uuid
  action                   UsageAction
  operationKey             String      @map("operation_key") @db.VarChar(128)
  reserveOperationKey      String?     @map("reserve_operation_key") @db.VarChar(128)
  amount                   BigInt
  balanceAfterUsed         BigInt      @map("balance_after_used")
  balanceAfterReserved     BigInt      @map("balance_after_reserved")
  actorId                  String      @map("actor_id") @db.Uuid
  requestId                String      @map("request_id") @db.Uuid
  reason                   String?     @db.VarChar(240)
  createdAt                DateTime    @default(now()) @map("created_at") @db.Timestamptz(6)
  bucket                   QuotaBucket @relation(fields: [tenantId, bucketId], references: [tenantId, id], onDelete: Restrict)

  @@unique([tenantId, operationKey])
  @@index([tenantId, bucketId, createdAt])
  @@index([tenantId, reserveOperationKey])
  @@map("usage_ledger")
}
```

Add reverse relations to `Tenant`: `subscriptions TenantSubscription[]` and `quotaBuckets QuotaBucket[]` only if Prisma requires the latter; run formatter to confirm relation completeness.

- [ ] **Step 4: Generate migration SQL with RLS, constraints and immutable published plans**

Generate the migration, then append explicit SQL that:

- adds `CHECK (limit_value >= 0 AND used_value >= 0 AND reserved_value >= 0 AND used_value + reserved_value <= limit_value)` to `quota_buckets`;
- adds `CHECK (amount > 0)` for RESERVE/COMMIT/RELEASE ledger actions;
- enables and forces RLS on `tenant_subscriptions`, `quota_buckets`, and `usage_ledger` using the same `tenant_id = app_private.current_tenant_id()` policy;
- grants runtime roles the minimum table privileges;
- installs `app_private.reject_published_plan_mutation()` so UPDATE/DELETE on a `plans` row with non-null `published_at`, and INSERT/UPDATE/DELETE on entitlements belonging to a published plan, raise SQLSTATE `55000`.

Run migration generation as:

```bash
npm run db:generate
npm run db:migrate -- --name entitlements_quotas
```

Expected: one migration directory named `20260721093000_entitlements_quotas` exists and contains both generated DDL and the explicit RLS/trigger SQL.

- [ ] **Step 5: Implement the quota state machine inside caller transactions**

Create `packages/database/src/quota/quota.service.ts` using the exact Interfaces signatures. Each method must first query `usage_ledger` by `(tenantId, operationKey)` and return the recorded balance only when action, amount/reference and bucket identity match; otherwise throw `QUOTA_OPERATION_CONFLICT`.

For a new operation, issue this parameterized row lock before arithmetic:

```sql
SELECT id, limit_value, used_value, reserved_value
FROM quota_buckets
WHERE tenant_id = $tenantId::uuid
  AND entitlement_key = $entitlementKey
  AND period_key = $periodKey
FOR UPDATE
```

`reserve` validates `amount > 0`, checks `used + reserved + amount <= limit`, increments only `reserved_value`, and inserts one `RESERVE` ledger row. `commit` loads the referenced `RESERVE`, confirms no COMMIT/RELEASE already references it, decrements reserved and increments used by the reserved amount, then inserts `COMMIT`. `release` performs the same settled check, decrements reserved without incrementing used, then inserts `RELEASE`. Every query includes explicit `tenant_id`, even though RLS is active. Export `QuotaService` and its types from `packages/database/src/index.ts`.

- [ ] **Step 6: Expand `/me` entitlement projection**

Update `MeService.getCurrentUser` to left-join the active subscription's plan entitlements and current quota buckets inside the existing tenant transaction. Feature entitlements return `enabled` and null numeric fields; quota entitlements return decimal strings for `limit`, `used`, and `reserved`. Before this task `/me` must return `entitlements: []`; after this task it returns seeded values without changing the public DTO.

- [ ] **Step 7: Verify quota concurrency, RLS and immutable plan versions**

Run:

```bash
npm run test:integration --workspace @aivoya/database -- src/quota/quota.service.integration.test.ts
npm run test:integration --workspace @aivoya/api -- src/auth/auth.controller.e2e.test.ts
npm run typecheck --workspace @aivoya/database
```

Expected: each integration invocation obtains an isolated fixture with current migrations; all tests PASS; exactly five of twenty competing reservations succeed; repeated operation keys mutate once; cross-tenant foreign keys fail; published plan/entitlement mutations raise SQLSTATE `55000`; `/me` serializes bigint values as strings.

- [ ] **Step 8: Commit plan and quota infrastructure**

```bash
git add packages/database/prisma packages/database/src/quota packages/database/src/index.ts apps/api/src/auth/me.service.ts
git commit -m "feat(database): add immutable plans and quota ledger"
```

### Task 10: Add Transactional Audit and Global Security Events

**Files:**
- Modify: `packages/database/prisma/schema.prisma`
- Create: `packages/database/prisma/migrations/20260721094500_audit_security_events/migration.sql`
- Create: `packages/database/src/audit/audit.service.ts`
- Create: `packages/database/src/security/security-event.service.ts`
- Create: `packages/database/src/audit/audit-security.integration.test.ts`
- Modify: `packages/database/src/index.ts`
- Modify: `apps/api/src/auth/dev/dev-login.service.ts`
- Modify: `apps/api/src/auth/session.service.ts`
- Test: `packages/database/src/audit/audit-security.integration.test.ts`

**Interfaces:**
- Consumes: `Prisma.TransactionClient`, `TenantTransactionContext`, runtime role grants, session/dev-login services.
- Produces: `AuditService.append` and `SecurityEventService.record`.

```ts
export type AppendAuditEventInput = Readonly<{
  action: string;
  resourceType: string;
  resourceId?: string;
  outcome: 'SUCCESS' | 'DENIED' | 'FAILURE';
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}>;

export class AuditService {
  append(
    tx: Prisma.TransactionClient,
    context: TenantTransactionContext,
    input: AppendAuditEventInput,
  ): Promise<{ id: string }>;
}

export type RecordSecurityEventInput = Readonly<{
  type: 'LOGIN_SUCCEEDED' | 'LOGIN_FAILED' | 'SESSION_REVOKED';
  outcome: 'SUCCESS' | 'DENIED';
  actorUserId?: string;
  tenantHint?: string;
  requestId: string;
  ipHash?: Uint8Array;
  userAgentHash?: Uint8Array;
  details?: Record<string, unknown>;
}>;

export class SecurityEventService {
  record(input: RecordSecurityEventInput): Promise<{ id: string }>;
}
```

- [ ] **Step 1: Write failing atomicity, immutability and privilege tests**

Create `packages/database/src/audit/audit-security.integration.test.ts` and assert:

- an audited role change and its `audit_events` row commit together;
- forcing `AuditService.append` to fail rolls back the role change;
- runtime SQL UPDATE/DELETE against `audit_events` and `usage_ledger` raises SQLSTATE `55000`;
- runtime SQL INSERT/UPDATE/DELETE against `security_events` is denied;
- `SecurityEventService.record` successfully appends through the security-definer function without a tenant context;
- login failure details contain only normalized reason code, request ID and hashes, never password, Cookie token or raw email body;
- login success and logout append the specified security event once.

- [ ] **Step 2: Run the test and verify audit/security models are missing**

Run: `npm run test:integration --workspace @aivoya/database -- src/audit/audit-security.integration.test.ts`

Expected: FAIL because `AuditEvent`, `SecurityEvent`, `AuditService`, or the security-definer function is absent.

- [ ] **Step 3: Add audit and security event models**

Add these models to `packages/database/prisma/schema.prisma`:

```prisma
model AuditEvent {
  id           String   @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  tenantId     String   @map("tenant_id") @db.Uuid
  actorId      String   @map("actor_id") @db.Uuid
  requestId    String   @map("request_id") @db.Uuid
  action       String   @db.VarChar(96)
  resourceType String   @map("resource_type") @db.VarChar(96)
  resourceId   String?  @map("resource_id") @db.VarChar(160)
  outcome      String   @db.VarChar(16)
  before       Json?
  after        Json?
  metadata     Json?
  occurredAt   DateTime @default(now()) @map("occurred_at") @db.Timestamptz(6)

  @@index([tenantId, occurredAt(sort: Desc)])
  @@index([tenantId, resourceType, resourceId])
  @@map("audit_events")
}

model SecurityEvent {
  id            String   @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  type          String   @db.VarChar(64)
  outcome       String   @db.VarChar(16)
  actorUserId   String?  @map("actor_user_id") @db.Uuid
  tenantHint    String?  @map("tenant_hint") @db.VarChar(160)
  requestId     String   @map("request_id") @db.Uuid
  ipHash        Bytes?   @map("ip_hash") @db.ByteA
  userAgentHash Bytes?   @map("user_agent_hash") @db.ByteA
  details       Json?
  occurredAt    DateTime @default(now()) @map("occurred_at") @db.Timestamptz(6)

  @@index([occurredAt(sort: Desc)])
  @@index([actorUserId, occurredAt(sort: Desc)])
  @@map("security_events")
}
```

Add `auditEvents AuditEvent[]` only where needed for Prisma relation completeness; audit actor/tenant IDs intentionally have no cascading relation so historical rows survive account lifecycle changes.

- [ ] **Step 4: Add FORCE RLS, append-only triggers and security-definer insertion**

Generate `20260721094500_audit_security_events`, then append explicit SQL:

```sql
SET ROLE aivoya_owner;

ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_events_isolation ON audit_events
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (
    tenant_id = app_private.current_tenant_id()
    AND actor_id = app_private.current_actor_id()
  );

CREATE OR REPLACE FUNCTION app_private.reject_immutable_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER audit_events_immutable
BEFORE UPDATE OR DELETE ON audit_events
FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_mutation();

CREATE TRIGGER usage_ledger_immutable
BEFORE UPDATE OR DELETE ON usage_ledger
FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_mutation();

CREATE OR REPLACE FUNCTION app_private.record_security_event(
  p_type text,
  p_outcome text,
  p_actor_user_id uuid,
  p_tenant_hint text,
  p_request_id uuid,
  p_ip_hash bytea,
  p_user_agent_hash bytea,
  p_details jsonb
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
VOLATILE
SET search_path = pg_catalog, public
AS $$
DECLARE created_id uuid;
BEGIN
  IF p_type NOT IN ('LOGIN_SUCCEEDED', 'LOGIN_FAILED', 'SESSION_REVOKED') THEN
    RAISE EXCEPTION 'invalid security event type' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.security_events (
    type, outcome, actor_user_id, tenant_hint, request_id,
    ip_hash, user_agent_hash, details
  ) VALUES (
    p_type, p_outcome, p_actor_user_id, left(p_tenant_hint, 160), p_request_id,
    p_ip_hash, p_user_agent_hash, COALESCE(p_details, '{}'::jsonb)
  ) RETURNING id INTO created_id;
  RETURN created_id;
END;
$$;

REVOKE ALL ON security_events FROM aivoya_app, aivoya_worker;
REVOKE ALL ON FUNCTION app_private.record_security_event(text,text,uuid,text,uuid,bytea,bytea,jsonb) FROM PUBLIC;
GRANT SELECT, INSERT ON audit_events TO aivoya_app, aivoya_worker;
GRANT EXECUTE ON FUNCTION app_private.record_security_event(text,text,uuid,text,uuid,bytea,bytea,jsonb)
  TO aivoya_app, aivoya_worker;

RESET ROLE;
```

- [ ] **Step 5: Implement transactional audit and controlled security event services**

`AuditService.append` must validate action/resource strings to 1–96 characters, require context UUIDs, explicitly set `tenantId`, `actorId` and `requestId` from `TenantTransactionContext`, and call `tx.auditEvent.create`. It must not catch insert errors; a failure propagates and aborts the caller's transaction.

`SecurityEventService.record` must Zod-validate its discriminated input, remove keys named `password`, `cookie`, `token`, `authorization`, `body`, or `email` recursively from `details`, limit the resulting JSON to 8 KiB, and call `app_private.record_security_event` through a parameterized `$queryRaw`. It must never insert `security_events` directly.

Update dev login to record `LOGIN_FAILED` after uniform authentication failure and `LOGIN_SUCCEEDED` after session creation. Update logout to record `SESSION_REVOKED`. Authentication failure remains 401 even if event recording fails, but the failure to record must be surfaced to the application error reporter; sensitive tenant business mutations continue to fail closed through `AuditService`.

- [ ] **Step 6: Verify transaction rollback, append-only history and secure login events**

Run:

```bash
npm run test:integration --workspace @aivoya/database -- src/audit/audit-security.integration.test.ts
npm run test:integration --workspace @aivoya/api -- src/auth/dev/dev-login.e2e.test.ts src/auth/auth.controller.e2e.test.ts
```

Expected: each integration invocation obtains an isolated fixture with current migrations; all tests PASS; failed audit rolls back its business mutation; update/delete attempts receive SQLSTATE `55000`; runtime direct security table writes are denied; login/logout security events contain no secrets.

- [ ] **Step 7: Commit audit and security events**

```bash
git add packages/database/prisma packages/database/src/audit packages/database/src/security packages/database/src/index.ts apps/api/src/auth/dev/dev-login.service.ts apps/api/src/auth/session.service.ts
git commit -m "feat(security): add immutable audit and auth events"
```

### Task 11: Seed a Reproducible Development Tenant and Run the Security Acceptance Matrix

**Files:**
- Create: `packages/database/prisma/seed.ts`
- Create: `packages/database/prisma/seed.integration.test.ts`
- Modify: `packages/database/package.json`
- Modify: `.env.example`
- Test: `packages/database/prisma/seed.integration.test.ts`

**Interfaces:**
- Consumes: all schema models, `PERMISSION_KEYS`, `SYSTEM_ROLE_KEYS`, Argon2id, migrator database URL.
- Produces: `seedDevelopmentDatabase(env): Promise<void>` and a deterministic local tenant usable by `/api/v1/dev/login`.

- [ ] **Step 1: Write failing environment-gate and repeatability tests**

Create `packages/database/prisma/seed.integration.test.ts` and assert:

- `APP_ENV=production` always throws `DEV_SEED_FORBIDDEN_IN_PRODUCTION` before connecting;
- missing or fewer than 12-character `DEV_SEED_PASSWORD` throws `DEV_SEED_PASSWORD_INVALID`;
- two development seed runs produce one `aivoya-demo` tenant, three users, three memberships, three system roles, one row per stable permission, one plan version, one subscription and one `phase0.test.jobs` bucket;
- all three `devCredentialHash` values begin with the Argon2id marker `$argon2id$` and do not equal the supplied password;
- admin receives every permission; sales receives product/content/lead/campaign/inbox read/manage permissions, `tenant.read`, `job.create`, and `job.read`; reviewer receives product/content/campaign read plus `audit.read` and `job.read`;
- running the seed does not create any session, usage ledger, audit event or security event.

The test obtains its fresh PostgreSQL 16 fixture from Task 0 and passes `fixture.urls.migrator` as `DATABASE_DIRECT_URL` in the explicit `env` argument. It never reads a persistent test URL or starts local Compose.

- [ ] **Step 2: Run the seed test and verify the seed entry point is absent**

Run: `npm run test:integration --workspace @aivoya/database -- prisma/seed.integration.test.ts`

Expected: FAIL because `seedDevelopmentDatabase` and the package seed command do not exist.

- [ ] **Step 3: Implement the fail-closed development seed**

Create `packages/database/prisma/seed.ts` exporting:

```ts
export async function seedDevelopmentDatabase(env: NodeJS.ProcessEnv): Promise<void> {
  if (env.APP_ENV === 'production') throw new Error('DEV_SEED_FORBIDDEN_IN_PRODUCTION');
  const password = env.DEV_SEED_PASSWORD;
  if (!password || password.length < 12) throw new Error('DEV_SEED_PASSWORD_INVALID');
  const directDatabaseUrl = env.DATABASE_DIRECT_URL;
  if (!directDatabaseUrl) throw new Error('DEV_SEED_DATABASE_URL_MISSING');
  await seedWithMigratorTransaction(password, directDatabaseUrl);
}
```

`seedWithMigratorTransaction(password, directDatabaseUrl)` is a private function in the same file containing the single transaction, fixed UUID upserts, role grants, plan, subscription and bucket operations specified in the remainder of this step; it creates an explicit migrator client from that supplied URL and has no exported surface. It must never call the app-only `getPrismaClient()`.

Use these stable development-only UUIDs so the transaction can set a trusted RLS context before querying tenant tables:

| Entity | UUID |
|---|---|
| `aivoya-demo` tenant | `00000000-0000-4000-8000-000000000001` |
| admin user | `00000000-0000-4000-8000-000000000101` |
| sales user | `00000000-0000-4000-8000-000000000102` |
| reviewer user | `00000000-0000-4000-8000-000000000103` |

Inside one Prisma interactive transaction, execute `SET LOCAL ROLE aivoya_owner`, then transaction-local `set_config` with the demo tenant UUID, admin actor UUID and a generated request UUID. Hash the password once with:

```ts
const credentialHash = await argon2.hash(password, {
  type: argon2.argon2id,
  memoryCost: 65_536,
  timeCost: 3,
  parallelism: 1,
});
```

Upsert these normalized identities and tenant by stable natural keys:

| Entity | Stable key | Display value |
|---|---|---|
| Tenant | `aivoya-demo` | `Aivoya Demo` |
| Admin | `admin@aivoya.local` | `Aivoya Admin` |
| Sales | `sales@aivoya.local` | `Aivoya Sales` |
| Reviewer | `reviewer@aivoya.local` | `Aivoya Reviewer` |
| Plan | `phase0-dev`, version `1` | `Phase 0 Development` |
| Entitlement | `phase0.test.jobs` | kind `QUOTA`, unit `job` |
| Quota bucket | period `development` | limit `1000`, used `0`, reserved `0` |

Upsert the users and tenant with the explicit UUIDs above, then upsert `PERMISSION_KEYS`; create tenant-scoped system roles from `SYSTEM_ROLE_KEYS`; replace each role's permission links with the exact grants stated in Step 1; assign one role to its matching membership; publish the plan; create the active subscription and bucket. Use nested writes only when every nested relation includes the same tenant ID. `SET LOCAL ROLE` and all three `set_config(..., true)` values must reset automatically when the transaction ends; never use session-scoped `SET ROLE` or `set_config(..., false)` through a pooled connection.

At the module bottom, execute the function only when the file is the process entry point, disconnect in `finally`, and exit nonzero with an error code but without printing passwords or connection strings.

- [ ] **Step 4: Register the seed command and safe example variable**

Add to `packages/database/package.json`:

```json
{
  "scripts": {
    "db:seed": "tsx prisma/seed.ts"
  }
}
```

Add `DEV_SEED_PASSWORD=replace-with-at-least-12-characters` to `.env.example`. The value is intentionally invalid for production and must not be copied to production configuration.

- [ ] **Step 5: Verify repeatable seed and the complete Phase 0B acceptance matrix**

Run:

```bash
npm run test:integration --workspace @aivoya/database -- prisma/seed.integration.test.ts src/identity-schema.integration.test.ts src/tenant-rls.integration.test.ts src/quota/quota.service.integration.test.ts src/audit/audit-security.integration.test.ts
npm run test:integration --workspace @aivoya/api -- src/auth
npm run typecheck --workspace @aivoya/contracts
npm run typecheck --workspace @aivoya/observability
npm run typecheck --workspace @aivoya/database
npm run typecheck --workspace @aivoya/api
```

The seed integration test calls `seedDevelopmentDatabase` twice with an in-memory environment whose direct/migrator and runtime URLs come from its Task 0 fixture; it must not invoke a shell seed command against local port 5432. Expected: both seed runs exit 0 with unchanged row counts; all identity, RLS, quota, audit and auth tests PASS; all typechecks exit 0; the three seeded accounts can log in only when development login is enabled. The `db:seed` command remains an explicit local-development operator command and is not the integration-test harness.

- [ ] **Step 6: Run explicit negative production and cross-tenant checks**

Run:

```bash
APP_ENV=production DEV_LOGIN_ENABLED=true npm run start --workspace @aivoya/api
APP_ENV=production DEV_SEED_PASSWORD='aivoya-local-only-password' npm run db:seed --workspace @aivoya/database
```

Expected: the first command exits nonzero with `DEV_LOGIN_FORBIDDEN_IN_PRODUCTION`; the second exits nonzero with `DEV_SEED_FORBIDDEN_IN_PRODUCTION`; the Task 3 fixture-backed RLS assertion already proves an app-role query outside a tenant transaction returns zero rows without relying on a static shell URL.

- [ ] **Step 7: Commit the development seed and acceptance coverage**

```bash
git add packages/database/prisma/seed.ts packages/database/prisma/seed.integration.test.ts packages/database/package.json .env.example
git commit -m "test(database): seed and verify phase zero identity security"
```

## Phase 0B Completion Gate

Do not hand this sub-plan to Phase 0C until every item below is evidenced by the commands above:

- [ ] `withTenantTransaction(context, callback)` sets tenant, actor and request using transaction-local `set_config(..., true)` and leaks no context through pool reuse.
- [ ] `SessionPrincipal`, `AuthContext`, `requirePermission(key)`, and `QuotaService.reserve/commit/release` match the exact signatures in this plan.
- [ ] ORM, relation, aggregate and parameterized raw SQL tests return zero rows from another tenant under the non-bypass runtime role.
- [ ] Runtime roles are not table owners, superusers, creators or `BYPASSRLS` roles.
- [ ] Development login is absent from the production module graph and dangerous production configuration fails before binding port 3355.
- [ ] Cookie contains only a 256-bit opaque token; PostgreSQL contains only its 32-byte SHA-256 digest.
- [ ] Permission decisions are independent of role names and ignore all client-submitted tenant/actor/permission fields.
- [ ] Twenty concurrent quota reservations cannot overdraw a bucket; repeated operation keys cannot double reserve or settle.
- [ ] Published plans, usage ledger and audit history reject UPDATE/DELETE; sensitive audit failure rolls back the business transaction.
- [ ] Development seed is repeatable, production-forbidden, Argon2id-protected and creates no sessions or event history.
