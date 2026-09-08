# Aivoya Phase 0C Reliable Jobs and Events Implementation Plan

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已转发到26，不要按旧 PATH 强制切回24。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build transactionally idempotent commands, PostgreSQL-backed background jobs and event streams, recoverable BullMQ execution, and resumable tenant-safe SSE delivery.

**Architecture:** PostgreSQL is the sole source of truth for commands, jobs, attempts, dead letters, Outbox rows, and client events; Redis/BullMQ is a rebuildable execution transport. API commands commit their business result, durable job, Outbox row, and replayable response in one tenant transaction; workers claim deterministic BullMQ jobs, persist every transition, and a reconciler repairs all defined crash windows. `EventStore.append()` serializes stream allocation with a PostgreSQL advisory transaction lock, while SSE combines `LISTEN` wake-ups with table replay and periodic session revalidation.

**Tech Stack:** Node.js 24 LTS, npm 11 workspaces, TypeScript 5.9, NestJS Express, Prisma 7 with `@prisma/adapter-pg`, PostgreSQL 16, Redis 7, BullMQ, Zod 4, Vitest, Testcontainers, Supertest.

## Global Constraints

- Repository runtime is Node.js `>=24 <25`, npm `>=11 <12`, TypeScript `5.9`, ESM, `NodeNext`, and ES2023 for Node packages.
- API listens on `3355`; Aivoya Web remains the only process on `3344`.
- PostgreSQL 16 is the only durable source for command, job, dead-letter, Outbox, and SSE state; BullMQ data may be deleted and rebuilt.
- Every tenant-scoped database operation runs inside a Prisma interactive transaction after transaction-local `app.tenant_id`, `app.actor_id`, and `app.request_id` are set.
- Every tenant table uses `ENABLE ROW LEVEL SECURITY`, `FORCE ROW LEVEL SECURITY`, tenant-leading indexes, and runtime roles without `BYPASSRLS`.
- API code never calls `queue.add()`; only the Outbox dispatcher publishes to BullMQ.
- BullMQ payload contains only `jobId`, `tenantId`, `generation`, `type`, and `schemaVersion`; processors load authoritative input from PostgreSQL.
- Explicit command endpoints require `Idempotency-Key`; transparent global idempotency middleware is prohibited.
- The `system.test.echo.v1` command route is registered only outside production; production must return `404` because its module is absent from the module graph.
- Default job policy is five attempts, exponential delays of `1/2/4/8` seconds with jitter, a 30-second soft timeout, local concurrency `4`, and deployment concurrency ceiling `16`.
- Outbox claims at most `100` rows with `FOR UPDATE SKIP LOCKED`, use a `30`-second lease, cap retry delay at five minutes, and become terminal after `20` attempts or `24` hours.
- SSE replays batches of `100`, allows at most `10,000` replayed events, heartbeats every `15` seconds, reconnects after `55` minutes, and revalidates session/membership every `60` seconds.
- SSE limits are five connections per user, 100 per tenant, 500 per instance; disconnect a client blocked for more than 10 seconds or buffered beyond 256 frames or 1 MiB.
- Internal Outbox payloads, credentials, Cookie, Authorization, raw idempotency keys, and request/message bodies never enter public events, logs, or replay storage.
- Tests must run migrations with `aivoya_migrator` and exercise RLS through `aivoya_app` or `aivoya_worker`, never a superuser/owner connection.
- No production path silently falls back to a Mock result when PostgreSQL or Redis is unavailable.

---

## File and Interface Map

The implementer must keep responsibilities split as follows:

- `packages/contracts/src/idempotency.ts`: browser-safe idempotency header, error, and replay metadata schemas.
- `packages/contracts/src/jobs.ts`: versioned job envelope, echo command/result, job state, and recovery DTO schemas.
- `packages/contracts/src/events.ts`: versioned public system-event envelope and cursor schemas.
- `packages/database/prisma/schema.prisma`: durable models and Prisma enums only.
- `packages/database/prisma/migrations/20260721100000_reliable_jobs_events/migration.sql`: RLS, immutable triggers, composite foreign keys, indexes, and database checks Prisma cannot express.
- `packages/database/src/idempotency/idempotent-command.service.ts`: explicit command transaction/replay coordinator.
- `packages/database/src/jobs/job-store.ts`: durable job state machine and attempt/dead-letter persistence.
- `packages/database/src/outbox/outbox-store.ts`: Outbox creation, lease claim, acknowledgement, and failure transitions.
- `packages/database/src/events/event-store.ts`: advisory-lock append, replay, retention bounds, and visibility filtering.
- `apps/api/src/system-test/test-jobs.controller.ts`: non-production idempotent echo command and job query.
- `apps/api/src/system-jobs/system-jobs.controller.ts`: authenticated job read and authorized manual recovery.
- `apps/api/src/events/events.controller.ts`: authenticated `GET /api/v1/events` SSE endpoint.
- `apps/api/src/events/sse-stream.service.ts`: replay/live merge, limits, backpressure, heartbeats, and session revalidation.
- `apps/worker/src/outbox/outbox-dispatcher.ts`: PostgreSQL Outbox to deterministic BullMQ publication.
- `apps/worker/src/processors/echo.processor.ts`: idempotent `system.test.echo.v1` execution.
- `apps/worker/src/processors/job-runner.ts`: timeout, classification, attempts, retry, and dead-letter orchestration.
- `apps/worker/src/reconciler/job-reconciler.ts`: lease, heartbeat, and missing-Redis repair.
- `tests/integration/reliable-jobs/*.integration.test.ts`: real PostgreSQL/Redis crash-window and recovery tests.
- `tests/integration/events/*.integration.test.ts`: concurrent event-ordering and SSE resume/isolation tests.

### Task 1: Versioned reliable-command contracts and strict runtime limits

**Files:**
- Create: `packages/contracts/src/idempotency.ts`
- Create: `packages/contracts/src/jobs.ts`
- Create: `packages/contracts/src/events.ts`
- Create: `packages/contracts/src/__tests__/reliable-contracts.test.ts`
- Modify: `packages/contracts/src/index.ts`
- Modify: `packages/config/src/node-config.ts`
- Modify: `packages/config/src/node-config.test.ts`

**Interfaces:**
- Consumes: Zod `z` from `zod`; the contracts package is browser-safe and imports no Node, Prisma, Redis, or NestJS symbols; `NodeConfig` comes from Phase 0A.
- Produces: `idempotencyKeySchema`, `idempotencyErrorSchema`, `jobEnvelopeSchema`, `JobEnvelope`, `echoJobInputSchema`, `EchoJobInput`, `echoJobResultSchema`, `jobViewSchema`, `manualRetryResponseSchema`, `systemEventEnvelopeSchema`, `SystemEventEnvelope`, `eventCursorSchema`, and `NodeConfig.reliability`.

- [ ] **Step 1: Write the failing contract tests**

```ts
// packages/contracts/src/__tests__/reliable-contracts.test.ts
import { describe, expect, it } from 'vitest';
import {
  echoJobInputSchema,
  eventCursorSchema,
  idempotencyKeySchema,
  jobEnvelopeSchema,
  systemEventEnvelopeSchema,
} from '../index.js';

describe('reliable command contracts', () => {
  it('accepts printable ASCII idempotency keys from 1 through 128 bytes', () => {
    expect(idempotencyKeySchema.parse('echo-20260721')).toBe('echo-20260721');
    expect(() => idempotencyKeySchema.parse('line\nbreak')).toThrow();
    expect(() => idempotencyKeySchema.parse('x'.repeat(129))).toThrow();
  });

  it('rejects job envelopes without the exact versioned transport fields', () => {
    expect(jobEnvelopeSchema.parse({
      jobId: '018f3df3-5bb0-7c24-a9e8-4d2435c66a10',
      tenantId: '018f3df3-5bb0-7c24-a9e8-4d2435c66a11',
      generation: 0,
      type: 'system.test.echo.v1',
      schemaVersion: 1,
    })).toMatchObject({ generation: 0, schemaVersion: 1 });
    expect(() => jobEnvelopeSchema.parse({ jobId: 'not-a-uuid' })).toThrow();
  });

  it('caps echo input and numeric SSE cursors', () => {
    expect(echoJobInputSchema.parse({ text: 'hello' })).toEqual({ text: 'hello' });
    expect(() => echoJobInputSchema.parse({ text: 'x'.repeat(4097) })).toThrow();
    expect(eventCursorSchema.parse('42')).toBe(42n);
    expect(() => eventCursorSchema.parse('-1')).toThrow();
  });

  it('requires a public, versioned SSE envelope', () => {
    expect(systemEventEnvelopeSchema.parse({
      streamId: '42',
      eventId: '018f3df3-5bb0-7c24-a9e8-4d2435c66a12',
      name: 'job.succeeded',
      schemaVersion: 1,
      aggregateType: 'background_job',
      aggregateId: '018f3df3-5bb0-7c24-a9e8-4d2435c66a10',
      resourceVersion: 3,
      payload: { status: 'SUCCEEDED' },
      occurredAt: '2026-07-21T08:00:00.000Z',
    }).payload).toEqual({ status: 'SUCCEEDED' });
  });
});
```

- [ ] **Step 2: Run the tests and verify the missing exports fail**

Run: `npm run test -w @aivoya/contracts -- reliable-contracts.test.ts`

Expected: FAIL with module/export errors for `idempotencyKeySchema`, `jobEnvelopeSchema`, and `systemEventEnvelopeSchema`.

- [ ] **Step 3: Add the minimal complete contracts**

```ts
// packages/contracts/src/idempotency.ts
import { z } from 'zod';

export const idempotencyKeySchema = z.string().min(1).max(128).regex(/^[\x20-\x7E]+$/);

export const idempotencyErrorSchema = z.object({
  code: z.enum(['IDEMPOTENCY_KEY_REQUIRED', 'IDEMPOTENCY_KEY_REUSED', 'IDEMPOTENCY_IN_PROGRESS']),
  message: z.string(),
  requestId: z.string().min(1),
});

export const idempotencyReplayHeadersSchema = z.object({
  location: z.string().optional(),
  etag: z.string().optional(),
}).strict();
```

```ts
// packages/contracts/src/jobs.ts
import { z } from 'zod';

export const jobTypeSchema = z.literal('system.test.echo.v1');
export const jobStatusSchema = z.enum([
  'ACCEPTED', 'QUEUED', 'RUNNING', 'SUCCEEDED', 'DEAD', 'CANCELLED', 'BLOCKED',
]);

export const jobEnvelopeSchema = z.object({
  jobId: z.string().uuid(),
  tenantId: z.string().uuid(),
  generation: z.number().int().nonnegative(),
  type: jobTypeSchema,
  schemaVersion: z.literal(1),
}).strict();
export type JobEnvelope = z.infer<typeof jobEnvelopeSchema>;

export const echoJobInputSchema = z.object({ text: z.string().min(1).max(4096) }).strict();
export type EchoJobInput = z.infer<typeof echoJobInputSchema>;

export const echoJobResultSchema = z.object({ echoed: z.string(), completedAt: z.string().datetime() }).strict();

export const createEchoJobResponseSchema = z.object({
  jobId: z.string().uuid(),
  status: z.literal('ACCEPTED'),
}).strict();

export const jobViewSchema = z.object({
  id: z.string().uuid(),
  type: jobTypeSchema,
  status: jobStatusSchema,
  generation: z.number().int().nonnegative(),
  attempts: z.number().int().nonnegative(),
  progress: z.number().int().min(0).max(100),
  result: echoJobResultSchema.nullable(),
  errorCode: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
}).strict();

export const manualRetryResponseSchema = z.object({
  jobId: z.string().uuid(),
  generation: z.number().int().positive(),
  status: z.literal('ACCEPTED'),
}).strict();
```

```ts
// packages/contracts/src/events.ts
import { z } from 'zod';

export const eventCursorSchema = z.string().regex(/^\d+$/).transform((value) => BigInt(value));

export const systemEventEnvelopeSchema = z.object({
  streamId: z.string().regex(/^\d+$/),
  eventId: z.string().uuid(),
  name: z.enum([
    'job.accepted', 'job.queued', 'job.running',
    'job.progress', 'job.succeeded', 'job.failed',
  ]),
  schemaVersion: z.number().int().positive(),
  aggregateType: z.string().min(1).max(100),
  aggregateId: z.string().uuid(),
  resourceVersion: z.number().int().nonnegative(),
  payload: z.record(z.string(), z.unknown()),
  occurredAt: z.string().datetime(),
}).strict();
export type SystemEventEnvelope = z.infer<typeof systemEventEnvelopeSchema>;
```

```ts
// packages/contracts/src/index.ts — add these exports
export * from './events.js';
export * from './idempotency.js';
export * from './jobs.js';
```

- [ ] **Step 4: Run contract tests and package checks**

Extend `packages/config/src/node-config.test.ts` with exact default assertions and the production fault-point rejection:

```ts
it('applies the approved reliability defaults', () => {
  const config = loadNodeConfig(base, 'worker').reliability;
  expect(config).toMatchObject({
    workerRoles: ['processors', 'outbox', 'reconciler'], workerConcurrency: 4,
    workerGlobalConcurrency: 16, jobAttempts: 5, jobTimeoutMs: 30_000,
    jobHeartbeatMs: 10_000, outboxBatchSize: 100, outboxLeaseMs: 30_000,
    outboxMaxAttempts: 20, outboxMaxDelayMs: 300_000,
    reconcileIntervalMs: 60_000, jobStaleAfterMs: 120_000,
    idempotencyTtlHours: 168, eventRetentionDays: 7, eventBatchSize: 100,
    eventMaxReplay: 10_000, sseHeartbeatMs: 15_000,
    sseMaxLifetimeMs: 3_300_000, sseUserLimit: 5, sseTenantLimit: 100,
    sseInstanceLimit: 500, sseSessionRevalidateMs: 60_000,
    sseSlowClientMs: 10_000, sseMaxBufferedFrames: 256,
    sseMaxBufferedBytes: 1_048_576, sseIdlePollMs: 1_000,
  });
});

it('honors reliability overrides instead of retaining defaults', () => {
  const config = loadNodeConfig({
    ...base,
    JOB_ATTEMPTS: '2', JOB_TIMEOUT_MS: '75', JOB_HEARTBEAT_MS: '20',
    OUTBOX_BATCH_SIZE: '3', OUTBOX_POLL_MS: '9', OUTBOX_LEASE_MS: '40',
    OUTBOX_MAX_ATTEMPTS: '4', OUTBOX_MAX_AGE_HOURS: '2', OUTBOX_MAX_DELAY_MS: '80',
    RECONCILE_INTERVAL_MS: '11', JOB_STALE_AFTER_MS: '90',
    EVENT_BATCH_SIZE: '7', EVENT_MAX_REPLAY: '21', SSE_HEARTBEAT_MS: '12',
    SSE_MAX_LIFETIME_MS: '120', SSE_USER_LIMIT: '1', SSE_TENANT_LIMIT: '2',
    SSE_INSTANCE_LIMIT: '3', SSE_SESSION_REVALIDATE_MS: '13', SSE_SLOW_CLIENT_MS: '14',
    SSE_MAX_BUFFERED_FRAMES: '4', SSE_MAX_BUFFERED_BYTES: '512', SSE_IDLE_POLL_MS: '15',
  }, 'worker').reliability;
  expect(config).toMatchObject({
    jobAttempts: 2, jobTimeoutMs: 75, jobHeartbeatMs: 20,
    outboxBatchSize: 3, outboxPollMs: 9, outboxLeaseMs: 40,
    outboxMaxAttempts: 4, outboxMaxAgeHours: 2, outboxMaxDelayMs: 80,
    reconcileIntervalMs: 11, jobStaleAfterMs: 90,
    eventBatchSize: 7, eventMaxReplay: 21, sseHeartbeatMs: 12,
    sseMaxLifetimeMs: 120, sseUserLimit: 1, sseTenantLimit: 2,
    sseInstanceLimit: 3, sseSessionRevalidateMs: 13, sseSlowClientMs: 14,
    sseMaxBufferedFrames: 4, sseMaxBufferedBytes: 512, sseIdlePollMs: 15,
  });
});

it('rejects production fault injection', () => {
  expect(() => loadNodeConfig({ ...base, APP_ENV: 'production', NODE_ENV: 'production', AIVOYA_FAULT_POINT: 'pause_after_queue_add' }, 'worker'))
    .toThrow(/AIVOYA_FAULT_POINT/);
});
```

Add this exact nested type to `NodeConfig`:

```ts
readonly reliability: Readonly<{
  bullmqPrefix: string; workerRoles: readonly ('processors' | 'outbox' | 'reconciler')[];
  workerConcurrency: number; workerGlobalConcurrency: number; jobAttempts: number;
  jobTimeoutMs: number; jobLockMs: number; jobHeartbeatMs: number;
  outboxBatchSize: number; outboxPollMs: number; outboxLeaseMs: number;
  outboxMaxAttempts: number; outboxMaxAgeHours: number; outboxMaxDelayMs: number;
  reconcileIntervalMs: number; jobStaleAfterMs: number; idempotencyTtlHours: number;
  idempotencyResponseMaxBytes: number; idempotencyWaitMs: number; eventRetentionDays: number;
  eventBatchSize: number; eventMaxReplay: number; sseHeartbeatMs: number;
  sseMaxLifetimeMs: number; sseUserLimit: number; sseTenantLimit: number;
  sseInstanceLimit: number; sseSessionRevalidateMs: number; sseSlowClientMs: number;
  sseMaxBufferedFrames: number; sseMaxBufferedBytes: number; sseIdlePollMs: number;
  faultPoint: string | undefined;
}>;
```

Extend `EnvironmentInputSchema` with these fields and defaults:

```ts
BULLMQ_PREFIX: z.string().min(1).optional(),
WORKER_ROLES: z.string().default('processors,outbox,reconciler'),
WORKER_CONCURRENCY: z.coerce.number().int().positive().default(4),
WORKER_GLOBAL_CONCURRENCY: z.coerce.number().int().positive().default(16),
JOB_ATTEMPTS: z.coerce.number().int().positive().default(5),
JOB_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
JOB_LOCK_MS: z.coerce.number().int().positive().default(60_000),
JOB_HEARTBEAT_MS: z.coerce.number().int().positive().default(10_000),
OUTBOX_BATCH_SIZE: z.coerce.number().int().positive().default(100),
OUTBOX_POLL_MS: z.coerce.number().int().positive().default(500),
OUTBOX_LEASE_MS: z.coerce.number().int().positive().default(30_000),
OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().positive().default(20),
OUTBOX_MAX_AGE_HOURS: z.coerce.number().int().positive().default(24),
OUTBOX_MAX_DELAY_MS: z.coerce.number().int().positive().default(300_000),
RECONCILE_INTERVAL_MS: z.coerce.number().int().positive().default(60_000),
JOB_STALE_AFTER_MS: z.coerce.number().int().positive().default(120_000),
IDEMPOTENCY_TTL_HOURS: z.coerce.number().int().positive().default(168),
IDEMPOTENCY_RESPONSE_MAX_BYTES: z.coerce.number().int().positive().default(65_536),
IDEMPOTENCY_WAIT_MS: z.coerce.number().int().positive().default(5_000),
EVENT_RETENTION_DAYS: z.coerce.number().int().positive().default(7),
EVENT_BATCH_SIZE: z.coerce.number().int().positive().default(100),
EVENT_MAX_REPLAY: z.coerce.number().int().positive().default(10_000),
SSE_HEARTBEAT_MS: z.coerce.number().int().positive().default(15_000),
SSE_MAX_LIFETIME_MS: z.coerce.number().int().positive().default(3_300_000),
SSE_USER_LIMIT: z.coerce.number().int().positive().default(5),
SSE_TENANT_LIMIT: z.coerce.number().int().positive().default(100),
SSE_INSTANCE_LIMIT: z.coerce.number().int().positive().default(500),
SSE_SESSION_REVALIDATE_MS: z.coerce.number().int().positive().default(60_000),
SSE_SLOW_CLIENT_MS: z.coerce.number().int().positive().default(10_000),
SSE_MAX_BUFFERED_FRAMES: z.coerce.number().int().positive().default(256),
SSE_MAX_BUFFERED_BYTES: z.coerce.number().int().positive().default(1_048_576),
SSE_IDLE_POLL_MS: z.coerce.number().int().positive().default(1_000),
AIVOYA_FAULT_POINT: z.string().min(1).optional(),
```

Parse and return the nested object with this exact code before the existing `return`:

```ts
const allowedRoles = new Set(['processors', 'outbox', 'reconciler'] as const);
const workerRoles = parsed.WORKER_ROLES.split(',').map((role) => role.trim()).filter(Boolean);
if (workerRoles.some((role) => !allowedRoles.has(role as never))) throw new Error('WORKER_ROLES contains an unsupported role');
if (parsed.APP_ENV === 'production' && parsed.AIVOYA_FAULT_POINT) throw new Error('AIVOYA_FAULT_POINT is forbidden in production');

const reliability: NodeConfig['reliability'] = {
  bullmqPrefix: parsed.BULLMQ_PREFIX ?? `aivoya:${parsed.APP_ENV}`,
  workerRoles: workerRoles as NodeConfig['reliability']['workerRoles'],
  workerConcurrency: parsed.WORKER_CONCURRENCY,
  workerGlobalConcurrency: parsed.WORKER_GLOBAL_CONCURRENCY,
  jobAttempts: parsed.JOB_ATTEMPTS,
  jobTimeoutMs: parsed.JOB_TIMEOUT_MS,
  jobLockMs: parsed.JOB_LOCK_MS,
  jobHeartbeatMs: parsed.JOB_HEARTBEAT_MS,
  outboxBatchSize: parsed.OUTBOX_BATCH_SIZE,
  outboxPollMs: parsed.OUTBOX_POLL_MS,
  outboxLeaseMs: parsed.OUTBOX_LEASE_MS,
  outboxMaxAttempts: parsed.OUTBOX_MAX_ATTEMPTS,
  outboxMaxAgeHours: parsed.OUTBOX_MAX_AGE_HOURS,
  outboxMaxDelayMs: parsed.OUTBOX_MAX_DELAY_MS,
  reconcileIntervalMs: parsed.RECONCILE_INTERVAL_MS,
  jobStaleAfterMs: parsed.JOB_STALE_AFTER_MS,
  idempotencyTtlHours: parsed.IDEMPOTENCY_TTL_HOURS,
  idempotencyResponseMaxBytes: parsed.IDEMPOTENCY_RESPONSE_MAX_BYTES,
  idempotencyWaitMs: parsed.IDEMPOTENCY_WAIT_MS,
  eventRetentionDays: parsed.EVENT_RETENTION_DAYS,
  eventBatchSize: parsed.EVENT_BATCH_SIZE,
  eventMaxReplay: parsed.EVENT_MAX_REPLAY,
  sseHeartbeatMs: parsed.SSE_HEARTBEAT_MS,
  sseMaxLifetimeMs: parsed.SSE_MAX_LIFETIME_MS,
  sseUserLimit: parsed.SSE_USER_LIMIT,
  sseTenantLimit: parsed.SSE_TENANT_LIMIT,
  sseInstanceLimit: parsed.SSE_INSTANCE_LIMIT,
  sseSessionRevalidateMs: parsed.SSE_SESSION_REVALIDATE_MS,
  sseSlowClientMs: parsed.SSE_SLOW_CLIENT_MS,
  sseMaxBufferedFrames: parsed.SSE_MAX_BUFFERED_FRAMES,
  sseMaxBufferedBytes: parsed.SSE_MAX_BUFFERED_BYTES,
  sseIdlePollMs: parsed.SSE_IDLE_POLL_MS,
  faultPoint: parsed.AIVOYA_FAULT_POINT,
};
```

Add `reliability` to the existing returned `NodeConfig` object.

Run: `npm run test -w @aivoya/contracts -- reliable-contracts.test.ts && npm run typecheck -w @aivoya/contracts && npm run test -w @aivoya/config -- node-config.test.ts && npm run typecheck -w @aivoya/config`

Expected: both commands exit `0`; Vitest reports `4 passed`.

- [ ] **Step 5: Commit the contracts**

```bash
git add packages/contracts/src/idempotency.ts packages/contracts/src/jobs.ts packages/contracts/src/events.ts packages/contracts/src/__tests__/reliable-contracts.test.ts packages/contracts/src/index.ts packages/config/src/node-config.ts packages/config/src/node-config.test.ts
git commit -m "feat(contracts): define reliable job and event contracts"
```

### Task 2: Durable reliability schema, RLS, and immutable records

**Files:**
- Modify: `packages/database/prisma/schema.prisma`
- Create: `packages/database/prisma/migrations/20260721100000_reliable_jobs_events/migration.sql`
- Create: `packages/database/src/__tests__/reliable-schema.integration.test.ts`
- Modify: `packages/database/src/index.ts`
- Modify: `packages/database/package.json`

**Interfaces:**
- Consumes: `Tenant`, `User`, `Membership`, and tenant transaction/runtime role setup from the Phase 0B identity-security plan.
- Produces: Prisma enums `IdempotencyStatus`, `JobStatus`, `OutboxDestination`, `OutboxStatus`, and models `IdempotencyRequest`, `BackgroundJob`, `JobAttempt`, `DeadLetterEntry`, `EchoJobResult`, `OutboxEvent`, and `SystemEvent`.

- [ ] **Step 1: Write the failing integration test for tenant isolation and immutability**

```ts
// packages/database/src/__tests__/reliable-schema.integration.test.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createIntegrationDatabase, type IntegrationDatabase } from '../testing/integration-database.js';

describe('reliable jobs schema', () => {
  let db: IntegrationDatabase;
  beforeAll(async () => { db = await createIntegrationDatabase(); });
  afterAll(async () => { await db.close(); });

  it('hides tenant A jobs from tenant B and blocks cross-tenant outbox references', async () => {
    const fixture = await db.seedTwoTenants();
    const job = await db.asTenant(fixture.a, (tx) => tx.backgroundJob.create({ data: {
      tenantId: fixture.a.tenantId,
      type: 'system.test.echo.v1',
      businessKey: 'echo:a',
      input: { text: 'a' },
      status: 'ACCEPTED',
      requestedById: fixture.a.actorId,
      requestId: fixture.a.requestId,
    } }));
    await expect(db.asTenant(fixture.b, (tx) => tx.backgroundJob.findUnique({ where: { id: job.id } })))
      .resolves.toBeNull();
    await expect(db.asTenant(fixture.b, (tx) => tx.outboxEvent.create({ data: {
      tenantId: fixture.b.tenantId,
      backgroundJobId: job.id,
      destination: 'QUEUE',
      eventType: 'system.test.echo.v1',
      schemaVersion: 1,
      aggregateType: 'background_job',
      aggregateId: job.id,
      dedupeKey: `job:${job.id}:0`,
      internalPayload: {},
      publicPayload: {},
    } }))).rejects.toMatchObject({ code: 'P2003' });
  });

  it('rejects updates and deletes on append-only attempt and dead-letter tables', async () => {
    const fixture = await db.seedJobAttemptAndDeadLetter();
    await expect(db.sqlAsTenant(fixture.context,
      'UPDATE job_attempts SET error_code = $1 WHERE id = $2', ['changed', fixture.attemptId],
    )).rejects.toThrow(/append-only/);
    await expect(db.sqlAsTenant(fixture.context,
      'DELETE FROM dead_letter_entries WHERE id = $1', [fixture.deadLetterId],
    )).rejects.toThrow(/append-only/);
  });
});
```

- [ ] **Step 2: Run the schema test and verify it fails before migration**

Run: `npm run test:integration -w @aivoya/database -- reliable-schema.integration.test.ts`

Expected: FAIL because `backgroundJob`, `outboxEvent`, and the migration tables do not exist.

- [ ] **Step 3: Add the Prisma enums and models**

```prisma
// packages/database/prisma/schema.prisma — append enums
enum IdempotencyStatus {
  IN_PROGRESS
  COMPLETED
}

enum JobStatus {
  ACCEPTED
  QUEUED
  RUNNING
  SUCCEEDED
  DEAD
  CANCELLED
  BLOCKED
}

enum OutboxDestination {
  QUEUE
  SYSTEM_EVENT
  BOTH
}

enum OutboxStatus {
  PENDING
  CLAIMED
  DISPATCHED
  DEAD
}
```

```prisma
// packages/database/prisma/schema.prisma — append models
model IdempotencyRequest {
  id                 String            @id @default(uuid()) @db.Uuid
  tenantId           String            @map("tenant_id") @db.Uuid
  scope              String            @db.VarChar(150)
  idempotencyKeyHash String            @map("idempotency_key_hash") @db.Char(64)
  actorId            String            @map("actor_id") @db.Uuid
  requestHash        String            @map("request_hash") @db.Char(64)
  state              IdempotencyStatus @default(IN_PROGRESS)
  statusCode         Int?              @map("status_code")
  responseBody       Json?             @map("response_body")
  responseHeaders    Json?             @map("response_headers")
  originalRequestId  String            @map("original_request_id") @db.VarChar(64)
  createdAt          DateTime          @default(now()) @map("created_at") @db.Timestamptz(6)
  completedAt        DateTime?         @map("completed_at") @db.Timestamptz(6)
  expiresAt          DateTime          @map("expires_at") @db.Timestamptz(6)

  @@unique([tenantId, scope, idempotencyKeyHash])
  @@index([tenantId, expiresAt])
  @@map("idempotency_requests")
}

model BackgroundJob {
  id              String       @id @default(uuid()) @db.Uuid
  tenantId        String       @map("tenant_id") @db.Uuid
  type            String       @db.VarChar(120)
  businessKey     String       @map("business_key") @db.VarChar(255)
  status          JobStatus    @default(ACCEPTED)
  generation      Int          @default(0)
  resourceVersion Int          @default(0) @map("resource_version")
  requestedById   String       @map("requested_by_id") @db.Uuid
  requestId       String       @map("request_id") @db.VarChar(64)
  correlationId   String?      @map("correlation_id") @db.Uuid
  input           Json
  result          Json?
  errorCode       String?      @map("error_code") @db.VarChar(100)
  errorMessage    String?      @map("error_message") @db.VarChar(1000)
  attemptCount    Int          @default(0) @map("attempt_count")
  maxAttempts     Int          @default(5) @map("max_attempts")
  progress        Int          @default(0)
  heartbeatAt     DateTime?    @map("heartbeat_at") @db.Timestamptz(6)
  startedAt       DateTime?    @map("started_at") @db.Timestamptz(6)
  finishedAt      DateTime?    @map("finished_at") @db.Timestamptz(6)
  createdAt       DateTime     @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt       DateTime     @updatedAt @map("updated_at") @db.Timestamptz(6)

  attempts        JobAttempt[]
  deadLetters     DeadLetterEntry[]
  echoResult      EchoJobResult?
  outboxEvents    OutboxEvent[]

  @@unique([tenantId, type, businessKey])
  @@unique([tenantId, id])
  @@index([tenantId, status, updatedAt])
  @@map("background_jobs")
}

model JobAttempt {
  id              String   @id @default(uuid()) @db.Uuid
  tenantId        String   @map("tenant_id") @db.Uuid
  backgroundJobId String   @map("background_job_id") @db.Uuid
  generation      Int
  attemptNumber   Int      @map("attempt_number")
  workerId        String   @map("worker_id") @db.VarChar(120)
  startedAt       DateTime @map("started_at") @db.Timestamptz(6)
  finishedAt      DateTime? @map("finished_at") @db.Timestamptz(6)
  outcome         String?  @db.VarChar(40)
  errorClass      String?  @map("error_class") @db.VarChar(120)
  errorCode       String?  @map("error_code") @db.VarChar(100)
  errorMessage    String?  @map("error_message") @db.VarChar(1000)
  durationMs      Int?     @map("duration_ms")

  backgroundJob BackgroundJob @relation(fields: [tenantId, backgroundJobId], references: [tenantId, id])

  @@unique([tenantId, backgroundJobId, generation, attemptNumber])
  @@index([tenantId, backgroundJobId])
  @@map("job_attempts")
}

model DeadLetterEntry {
  id              String   @id @default(uuid()) @db.Uuid
  tenantId        String   @map("tenant_id") @db.Uuid
  backgroundJobId String   @map("background_job_id") @db.Uuid
  generation      Int
  reasonCode      String   @map("reason_code") @db.VarChar(100)
  errorClass      String?  @map("error_class") @db.VarChar(120)
  safeError       Json     @map("safe_error")
  createdAt       DateTime @default(now()) @map("created_at") @db.Timestamptz(6)

  backgroundJob BackgroundJob @relation(fields: [tenantId, backgroundJobId], references: [tenantId, id])

  @@unique([tenantId, backgroundJobId, generation])
  @@index([tenantId, createdAt])
  @@map("dead_letter_entries")
}

model EchoJobResult {
  id              String   @id @default(uuid()) @db.Uuid
  tenantId        String   @map("tenant_id") @db.Uuid
  backgroundJobId String   @unique @map("background_job_id") @db.Uuid
  echoed          String   @db.VarChar(4096)
  completedAt     DateTime @map("completed_at") @db.Timestamptz(6)

  backgroundJob BackgroundJob @relation(fields: [tenantId, backgroundJobId], references: [tenantId, id])

  @@unique([tenantId, backgroundJobId])
  @@index([tenantId, completedAt])
  @@map("echo_job_results")
}

model OutboxEvent {
  id              String            @id @default(uuid()) @db.Uuid
  tenantId        String            @map("tenant_id") @db.Uuid
  backgroundJobId String?           @map("background_job_id") @db.Uuid
  destination     OutboxDestination
  eventType       String            @map("event_type") @db.VarChar(160)
  schemaVersion   Int               @map("schema_version")
  aggregateType   String            @map("aggregate_type") @db.VarChar(100)
  aggregateId     String            @map("aggregate_id") @db.Uuid
  dedupeKey       String            @map("dedupe_key") @db.VarChar(255)
  internalPayload Json              @map("internal_payload")
  publicPayload   Json              @map("public_payload")
  status          OutboxStatus      @default(PENDING)
  availableAt     DateTime          @default(now()) @map("available_at") @db.Timestamptz(6)
  attempts        Int               @default(0)
  leaseOwner      String?           @map("lease_owner") @db.VarChar(120)
  leaseUntil      DateTime?         @map("lease_until") @db.Timestamptz(6)
  lastError       String?           @map("last_error") @db.VarChar(1000)
  createdAt       DateTime          @default(now()) @map("created_at") @db.Timestamptz(6)
  dispatchedAt    DateTime?         @map("dispatched_at") @db.Timestamptz(6)

  backgroundJob BackgroundJob? @relation(fields: [tenantId, backgroundJobId], references: [tenantId, id])

  @@unique([tenantId, dedupeKey])
  @@index([tenantId, status, availableAt])
  @@index([status, availableAt, leaseUntil])
  @@map("outbox_events")
}

model SystemEvent {
  streamId        BigInt   @id @default(autoincrement()) @map("stream_id")
  eventId         String   @unique @default(uuid()) @map("event_id") @db.Uuid
  tenantId        String   @map("tenant_id") @db.Uuid
  visibility      String   @db.VarChar(20)
  targetActorId   String?  @map("target_actor_id") @db.Uuid
  name            String   @db.VarChar(160)
  schemaVersion   Int      @map("schema_version")
  aggregateType   String   @map("aggregate_type") @db.VarChar(100)
  aggregateId     String   @map("aggregate_id") @db.Uuid
  resourceVersion Int      @map("resource_version")
  publicPayload   Json     @map("public_payload")
  requestId       String   @map("request_id") @db.VarChar(64)
  correlationId   String?  @map("correlation_id") @db.Uuid
  causationId     String?  @map("causation_id") @db.Uuid
  actorId         String?  @map("actor_id") @db.Uuid
  occurredAt      DateTime @map("occurred_at") @db.Timestamptz(6)
  publishedAt     DateTime @default(now()) @map("published_at") @db.Timestamptz(6)
  expiresAt       DateTime @map("expires_at") @db.Timestamptz(6)

  @@index([tenantId, streamId])
  @@index([tenantId, expiresAt])
  @@index([tenantId, targetActorId, streamId])
  @@map("system_events")
}
```

- [ ] **Step 4: Add database-only invariants, RLS, and append-only triggers**

```sql
-- packages/database/prisma/migrations/20260721100000_reliable_jobs_events/migration.sql
SET ROLE aivoya_owner;

CREATE OR REPLACE FUNCTION app_private.prevent_reliable_record_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER job_attempts_append_only
BEFORE UPDATE OR DELETE ON job_attempts
FOR EACH ROW EXECUTE FUNCTION app_private.prevent_reliable_record_mutation();

CREATE TRIGGER dead_letter_entries_append_only
BEFORE UPDATE OR DELETE ON dead_letter_entries
FOR EACH ROW EXECUTE FUNCTION app_private.prevent_reliable_record_mutation();

ALTER TABLE idempotency_requests ADD CONSTRAINT idempotency_response_size
CHECK (response_body IS NULL OR pg_column_size(response_body) <= 65536);
ALTER TABLE background_jobs ADD CONSTRAINT background_jobs_progress_range CHECK (progress BETWEEN 0 AND 100);
ALTER TABLE background_jobs ADD CONSTRAINT background_jobs_attempt_range CHECK (attempt_count >= 0 AND max_attempts BETWEEN 1 AND 20);
ALTER TABLE outbox_events ADD CONSTRAINT outbox_attempts_nonnegative CHECK (attempts >= 0);
ALTER TABLE system_events ADD CONSTRAINT system_events_visibility CHECK (visibility IN ('TENANT', 'ACTOR'));
ALTER TABLE system_events ADD CONSTRAINT system_events_actor_visibility
CHECK ((visibility = 'ACTOR') = (target_actor_id IS NOT NULL));

ALTER TABLE idempotency_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE idempotency_requests FORCE ROW LEVEL SECURITY;
ALTER TABLE background_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE background_jobs FORCE ROW LEVEL SECURITY;
ALTER TABLE job_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_attempts FORCE ROW LEVEL SECURITY;
ALTER TABLE dead_letter_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE dead_letter_entries FORCE ROW LEVEL SECURITY;
ALTER TABLE echo_job_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE echo_job_results FORCE ROW LEVEL SECURITY;
ALTER TABLE outbox_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE outbox_events FORCE ROW LEVEL SECURITY;
ALTER TABLE system_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE system_events FORCE ROW LEVEL SECURITY;

DO $policies$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'idempotency_requests', 'background_jobs', 'job_attempts',
    'dead_letter_entries', 'echo_job_results', 'outbox_events', 'system_events'
  ] LOOP
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)',
      table_name
    );
  END LOOP;
END;
$policies$;

GRANT SELECT, INSERT, UPDATE, DELETE ON idempotency_requests, background_jobs, echo_job_results, outbox_events TO aivoya_app;
GRANT SELECT ON job_attempts, dead_letter_entries, system_events TO aivoya_app;
GRANT INSERT ON system_events TO aivoya_app;
GRANT SELECT, INSERT, UPDATE ON background_jobs, echo_job_results, outbox_events TO aivoya_worker;
GRANT SELECT, INSERT ON job_attempts, dead_letter_entries, system_events TO aivoya_worker;
GRANT USAGE, SELECT ON SEQUENCE system_events_stream_id_seq TO aivoya_app, aivoya_worker;
RESET ROLE;
```

Add the generated transaction namespace export used by API and Worker helper signatures:

```ts
// packages/database/src/index.ts
export { Prisma } from './generated/prisma/client.js';
```

- [ ] **Step 5: Generate, migrate, and run the integration test**

Run: `npm run db:generate && npm run db:deploy && npm run test:integration -w @aivoya/database -- reliable-schema.integration.test.ts`

Expected: all commands exit `0`; Vitest reports `2 passed`; migration output includes `20260721100000_reliable_jobs_events` after the Phase 0B identity, session, quota, and audit migrations.

- [ ] **Step 6: Commit the durable schema**

```bash
git add packages/database/prisma/schema.prisma packages/database/prisma/migrations/20260721100000_reliable_jobs_events/migration.sql packages/database/src/__tests__/reliable-schema.integration.test.ts packages/database/src/index.ts packages/database/package.json
git commit -m "feat(database): add durable jobs outbox and event schema"
```

### Task 3: Explicit transactional idempotent-command runner

**Files:**
- Create: `packages/database/src/idempotency/idempotency-errors.ts`
- Create: `packages/database/src/idempotency/canonical-request.ts`
- Create: `packages/database/src/idempotency/idempotent-command.service.ts`
- Create: `packages/database/src/idempotency/idempotent-command.service.integration.test.ts`
- Modify: `packages/database/src/index.ts`

**Interfaces:**
- Consumes: `withTenantTransaction<T>(context: TenantTransactionContext, callback: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T>` and `TenantTransactionContext { tenantId: string; actorId: string; requestId: string }` from Phase 0B.
- Produces: `IdempotentCommandService.execute<T>(input: IdempotentCommandInput, handler: (tx: Prisma.TransactionClient) => Promise<CommandResponse<T>>): Promise<IdempotentCommandResult<T>>`, `canonicalRequestHash(input)`, `IdempotencyKeyRequiredError`, `IdempotencyKeyReusedError`, and `IdempotencyInProgressError`.

- [ ] **Step 1: Write failing integration tests for replay, conflict, rollback, and concurrency**

```ts
// packages/database/src/idempotency/idempotent-command.service.integration.test.ts
import { describe, expect, it } from 'vitest';
import { createIntegrationDatabase } from '../testing/integration-database.js';
import { IdempotentCommandService } from './idempotent-command.service.js';

describe('IdempotentCommandService', () => {
  it('executes twenty concurrent copies once and replays the same response', async () => {
    const db = await createIntegrationDatabase();
    const context = await db.seedTenantContext();
    const service = new IdempotentCommandService(db.withTenantTransaction);
    let executions = 0;
    const run = () => service.execute({
      context,
      scope: 'POST /api/v1/dev/test-jobs',
      idempotencyKey: 'same-command',
      method: 'POST',
      routeTemplate: '/api/v1/dev/test-jobs',
      contentType: 'application/json',
      body: { text: 'hello' },
    }, async () => {
      executions += 1;
      return { statusCode: 202, body: { jobId: context.requestId }, headers: { location: '/jobs/one' } };
    });

    const results = await Promise.all(Array.from({ length: 20 }, run));
    expect(executions).toBe(1);
    expect(results.filter((value) => value.replayed)).toHaveLength(19);
    expect(new Set(results.map((value) => JSON.stringify(value.body))).size).toBe(1);
    await db.close();
  });

  it('rejects actor/body reuse and does not save a rolled-back 5xx result', async () => {
    const db = await createIntegrationDatabase();
    const first = await db.seedTenantContext();
    const service = new IdempotentCommandService(db.withTenantTransaction);
    const base = {
      context: first,
      scope: 'POST /api/v1/dev/test-jobs',
      idempotencyKey: 'reused-key',
      method: 'POST',
      routeTemplate: '/api/v1/dev/test-jobs',
      contentType: 'application/json',
      body: { text: 'one' },
    } as const;

    await service.execute(base, async () => ({ statusCode: 202, body: { ok: true } }));
    await expect(service.execute({ ...base, body: { text: 'two' } }, async () => ({ statusCode: 202, body: {} })))
      .rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });

    const failed = { ...base, idempotencyKey: 'failed-key' };
    await expect(service.execute(failed, async () => { throw new Error('provider failed'); })).rejects.toThrow('provider failed');
    await expect(service.execute(failed, async () => ({ statusCode: 202, body: { retried: true } })))
      .resolves.toMatchObject({ body: { retried: true }, replayed: false });
    await db.close();
  });
});
```

- [ ] **Step 2: Run the focused test and verify the service is missing**

Run: `npm run test:integration -w @aivoya/database -- idempotent-command.service.integration.test.ts`

Expected: FAIL with `Cannot find module './idempotent-command.service.js'`.

- [ ] **Step 3: Add canonical hashing and typed errors**

```ts
// packages/database/src/idempotency/canonical-request.ts
import { createHash } from 'node:crypto';

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
}

export function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function canonicalRequestHash(input: {
  method: string;
  routeTemplate: string;
  contentType: string;
  body: unknown;
}): string {
  return sha256([
    input.method.toUpperCase(),
    input.routeTemplate,
    input.contentType.toLowerCase().split(';', 1)[0]!,
    canonicalJson(input.body),
  ].join('\n'));
}
```

```ts
// packages/database/src/idempotency/idempotency-errors.ts
export class IdempotencyError extends Error {
  constructor(public readonly code: string, public readonly statusCode: number, message: string) {
    super(message);
  }
}
export class IdempotencyKeyRequiredError extends IdempotencyError {
  constructor() { super('IDEMPOTENCY_KEY_REQUIRED', 400, 'Idempotency-Key is required'); }
}
export class IdempotencyKeyReusedError extends IdempotencyError {
  constructor() { super('IDEMPOTENCY_KEY_REUSED', 409, 'Idempotency-Key was reused for a different command'); }
}
export class IdempotencyInProgressError extends IdempotencyError {
  readonly retryAfter = 1;
  constructor() { super('IDEMPOTENCY_IN_PROGRESS', 409, 'An identical command is still in progress'); }
}
```

- [ ] **Step 4: Implement one-transaction command execution and safe replay storage**

```ts
// packages/database/src/idempotency/idempotent-command.service.ts
import { idempotencyKeySchema } from '@aivoya/contracts';
import { Prisma } from '../generated/prisma/client.js';
import { withTenantTransaction, type TenantTransactionContext } from '../tenant-transaction.js';
import { canonicalRequestHash, sha256 } from './canonical-request.js';
import { IdempotencyInProgressError, IdempotencyKeyRequiredError, IdempotencyKeyReusedError } from './idempotency-errors.js';

export type CommandResponse<T> = {
  statusCode: number;
  body: T;
  headers?: { location?: string; etag?: string };
};

export type IdempotentCommandInput = {
  context: TenantTransactionContext;
  scope: string;
  idempotencyKey: string | undefined;
  method: string;
  routeTemplate: string;
  contentType: string;
  body: unknown;
};

export type IdempotentCommandResult<T> = CommandResponse<T> & {
  replayed: boolean;
  originalRequestId: string;
};

type StoredRequest = {
  id: string;
  actorId: string;
  requestHash: string;
  state: 'IN_PROGRESS' | 'COMPLETED';
  statusCode: number | null;
  responseBody: Prisma.JsonValue | null;
  responseHeaders: Prisma.JsonValue | null;
  originalRequestId: string;
};

export class IdempotentCommandService {
  constructor(private readonly runTransaction = withTenantTransaction) {}

  async execute<T>(input: IdempotentCommandInput, handler: (tx: Prisma.TransactionClient) => Promise<CommandResponse<T>>): Promise<IdempotentCommandResult<T>> {
    const parsedKey = idempotencyKeySchema.safeParse(input.idempotencyKey);
    if (!parsedKey.success) throw new IdempotencyKeyRequiredError();
    const keyHash = sha256(parsedKey.data);
    const requestHash = canonicalRequestHash(input);

    try {
      return await this.runTransaction(input.context, async (tx) => {
        await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`;
        const inserted = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          INSERT INTO idempotency_requests
            (id, tenant_id, scope, idempotency_key_hash, actor_id, request_hash, state,
             original_request_id, created_at, expires_at)
          VALUES
            (gen_random_uuid(), ${input.context.tenantId}::uuid, ${input.scope}, ${keyHash},
             ${input.context.actorId}::uuid, ${requestHash}, 'IN_PROGRESS',
             ${input.context.requestId}, now(), now() + interval '7 days')
          ON CONFLICT (tenant_id, scope, idempotency_key_hash) DO NOTHING
          RETURNING id
        `);

        if (inserted.length === 0) {
          const stored = await tx.idempotencyRequest.findFirstOrThrow({
            where: { tenantId: input.context.tenantId, scope: input.scope, idempotencyKeyHash: keyHash },
          }) as StoredRequest;
          if (stored.actorId !== input.context.actorId || stored.requestHash !== requestHash) throw new IdempotencyKeyReusedError();
          if (stored.state !== 'COMPLETED' || stored.statusCode === null || stored.responseBody === null) throw new IdempotencyInProgressError();
          return {
            statusCode: stored.statusCode,
            body: stored.responseBody as T,
            headers: (stored.responseHeaders ?? undefined) as CommandResponse<T>['headers'],
            replayed: true,
            originalRequestId: stored.originalRequestId,
          };
        }

        const response = await handler(tx);
        const encoded = Buffer.byteLength(JSON.stringify(response.body), 'utf8');
        if (encoded > 65_536) throw new RangeError('Idempotent response exceeds 64 KiB');
        await tx.idempotencyRequest.update({
          where: { id: inserted[0]!.id },
          data: {
            state: 'COMPLETED',
            statusCode: response.statusCode,
            responseBody: response.body as Prisma.InputJsonValue,
            responseHeaders: (response.headers ?? {}) as Prisma.InputJsonValue,
            completedAt: new Date(),
          },
        });
        return { ...response, replayed: false, originalRequestId: input.context.requestId };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.meta?.code === '55P03') throw new IdempotencyInProgressError();
      throw error;
    }
  }
}
```

```ts
// packages/database/src/index.ts — add exports
export * from './idempotency/canonical-request.js';
export * from './idempotency/idempotency-errors.js';
export * from './idempotency/idempotent-command.service.js';
```

- [ ] **Step 5: Run focused integration and type checks**

Run: `npm run test:integration -w @aivoya/database -- idempotent-command.service.integration.test.ts && npm run typecheck -w @aivoya/database`

Expected: both commands exit `0`; Vitest reports `2 passed`; the concurrency assertion reports exactly one handler execution.

- [ ] **Step 6: Commit explicit idempotency**

```bash
git add packages/database/src/idempotency packages/database/src/index.ts
git commit -m "feat(database): add transactional idempotent commands"
```

### Task 4: Advisory-locked system EventStore

**Files:**
- Create: `packages/database/src/events/event-store.ts`
- Create: `packages/database/src/events/event-store.integration.test.ts`
- Modify: `packages/database/src/index.ts`

**Interfaces:**
- Consumes: a caller-owned `Prisma.TransactionClient`, trusted `TenantTransactionContext`, and the six public event names from `@aivoya/contracts`.
- Produces: `EventStore.append(tx, input): Promise<SystemEventRecord>`, `EventStore.replay(tx, query): Promise<SystemEventPage>`, and `EventStore.bounds(tx, tenantId): Promise<{ oldest: bigint | null; latest: bigint | null }>`.

- [ ] **Step 1: Write failing tests for concurrent commit order and visibility**

```ts
// packages/database/src/events/event-store.integration.test.ts
import { describe, expect, it } from 'vitest';
import { createIntegrationDatabase } from '../testing/integration-database.js';
import { EventStore } from './event-store.js';

describe('EventStore', () => {
  it('assigns cursor order in the same order transactions can publish', async () => {
    const db = await createIntegrationDatabase();
    const context = await db.seedTenantContext();
    const store = new EventStore();
    const releases: Array<() => void> = [];
    const append = (index: number) => db.withTenantTransaction(context, async (tx) => {
      const record = await store.append(tx, {
        tenantId: context.tenantId,
        visibility: 'TENANT',
        name: 'job.progress',
        schemaVersion: 1,
        aggregateType: 'background_job',
        aggregateId: crypto.randomUUID(),
        resourceVersion: index,
        publicPayload: { progress: index },
        requestId: context.requestId,
        actorId: context.actorId,
        occurredAt: new Date(),
      });
      await new Promise<void>((resolve) => releases.push(resolve));
      return record;
    });
    const first = append(1);
    await db.waitFor(() => releases.length === 1);
    const second = append(2);
    releases.shift()!();
    await db.waitFor(() => releases.length === 1);
    releases.shift()!();
    const records = await Promise.all([first, second]);
    expect(records[0]!.streamId < records[1]!.streamId).toBe(true);
    await db.close();
  });

  it('returns tenant events plus only actor-targeted events for the active actor', async () => {
    const db = await createIntegrationDatabase();
    const context = await db.seedTenantContext();
    await db.seedVisibilityEvents(context);
    const page = await db.withTenantTransaction(context, (tx) => new EventStore().replay(tx, {
      tenantId: context.tenantId,
      actorId: context.actorId,
      after: 0n,
      limit: 100,
    }));
    expect(page.events.map((event) => event.publicPayload)).toEqual([
      { scope: 'tenant' }, { scope: 'active-actor' },
    ]);
    await db.close();
  });
});
```

- [ ] **Step 2: Run the focused test and verify the store is missing**

Run: `npm run test:integration -w @aivoya/database -- event-store.integration.test.ts`

Expected: FAIL with `Cannot find module './event-store.js'`.

- [ ] **Step 3: Implement append, replay, bounds, and transaction-level notification**

```ts
// packages/database/src/events/event-store.ts
import { Prisma } from '../generated/prisma/client.js';

const STREAM_ADVISORY_LOCK = 7_456_219_041;

export type AppendSystemEventInput = {
  tenantId: string;
  visibility: 'TENANT' | 'ACTOR';
  targetActorId?: string;
  name: 'job.accepted' | 'job.queued' | 'job.running' | 'job.progress' | 'job.succeeded' | 'job.failed';
  schemaVersion: 1;
  aggregateType: 'background_job';
  aggregateId: string;
  resourceVersion: number;
  publicPayload: Prisma.InputJsonObject;
  requestId: string;
  correlationId?: string;
  causationId?: string;
  actorId?: string;
  occurredAt: Date;
};

export type SystemEventRecord = {
  streamId: bigint;
  eventId: string;
  tenantId: string;
  name: AppendSystemEventInput['name'];
  schemaVersion: number;
  aggregateType: string;
  aggregateId: string;
  resourceVersion: number;
  publicPayload: Prisma.JsonValue;
  occurredAt: Date;
};

export type SystemEventPage = { events: SystemEventRecord[]; hasMore: boolean };

export class EventStore {
  async append(tx: Prisma.TransactionClient, input: AppendSystemEventInput): Promise<SystemEventRecord> {
    if ((input.visibility === 'ACTOR') !== Boolean(input.targetActorId)) throw new TypeError('ACTOR visibility requires targetActorId');
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(${STREAM_ADVISORY_LOCK}::bigint)`;
    const event = await tx.systemEvent.create({ data: {
      tenantId: input.tenantId,
      visibility: input.visibility,
      targetActorId: input.targetActorId,
      name: input.name,
      schemaVersion: input.schemaVersion,
      aggregateType: input.aggregateType,
      aggregateId: input.aggregateId,
      resourceVersion: input.resourceVersion,
      publicPayload: input.publicPayload,
      requestId: input.requestId,
      correlationId: input.correlationId,
      causationId: input.causationId,
      actorId: input.actorId,
      occurredAt: input.occurredAt,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    } });
    await tx.$executeRaw`SELECT pg_notify('aivoya_system_events', ${event.streamId.toString()})`;
    return event as SystemEventRecord;
  }

  async replay(tx: Prisma.TransactionClient, query: { tenantId: string; actorId: string; after: bigint; limit: number }): Promise<SystemEventPage> {
    if (query.limit < 1 || query.limit > 100) throw new RangeError('Replay limit must be 1..100');
    const rows = await tx.systemEvent.findMany({
      where: {
        tenantId: query.tenantId,
        streamId: { gt: query.after },
        expiresAt: { gt: new Date() },
        OR: [{ visibility: 'TENANT' }, { visibility: 'ACTOR', targetActorId: query.actorId }],
      },
      orderBy: { streamId: 'asc' },
      take: query.limit + 1,
    });
    return { events: rows.slice(0, query.limit) as SystemEventRecord[], hasMore: rows.length > query.limit };
  }

  async bounds(tx: Prisma.TransactionClient, tenantId: string): Promise<{ oldest: bigint | null; latest: bigint | null }> {
    const aggregate = await tx.systemEvent.aggregate({
      where: { tenantId, expiresAt: { gt: new Date() } },
      _min: { streamId: true },
      _max: { streamId: true },
    });
    return { oldest: aggregate._min.streamId, latest: aggregate._max.streamId };
  }
}
```

```ts
// packages/database/src/index.ts — add export
export * from './events/event-store.js';
```

- [ ] **Step 4: Run event-store tests and typecheck**

Run: `npm run test:integration -w @aivoya/database -- event-store.integration.test.ts && npm run typecheck -w @aivoya/database`

Expected: both commands exit `0`; Vitest reports `2 passed`; stream IDs increase in commit-visible order.

- [ ] **Step 5: Commit EventStore**

```bash
git add packages/database/src/events packages/database/src/index.ts
git commit -m "feat(database): add ordered system event store"
```

### Task 5: Tenant-scoped Outbox leasing and terminal failure policy

**Files:**
- Create: `packages/database/src/outbox/outbox-store.ts`
- Create: `packages/database/src/outbox/outbox-store.integration.test.ts`
- Modify: `packages/database/src/index.ts`

**Interfaces:**
- Consumes: caller-owned `Prisma.TransactionClient`; an `OutboxStoreConfig` projected from `NodeConfig.reliability`; all methods run after Phase 0B established tenant-local transaction settings.
- Produces: `new OutboxStore(config)`, `OutboxStore.enqueue(tx, input)`, `claimBatch(tx, lease): Promise<ClaimedOutbox[]>`, `markDispatched(tx, id, owner)`, and `recordFailure(tx, failure): Promise<'PENDING' | 'DEAD'>`.

- [ ] **Step 1: Write failing two-dispatcher lease and terminal-policy tests**

```ts
// packages/database/src/outbox/outbox-store.integration.test.ts
import { describe, expect, it } from 'vitest';
import { createIntegrationDatabase } from '../testing/integration-database.js';
import { OutboxStore } from './outbox-store.js';

describe('OutboxStore', () => {
  it('leases each available row to only one concurrent dispatcher', async () => {
    const db = await createIntegrationDatabase();
    const context = await db.seedTenantContext();
    await db.seedOutbox(context, 150);
    const store = new OutboxStore({ batchSize: 100, leaseMs: 30_000, maxAttempts: 20, maxAgeMs: 86_400_000, maxDelayMs: 300_000 });
    const [a, b] = await Promise.all([
      db.withTenantTransaction(context, (tx) => store.claimBatch(tx, { owner: 'dispatcher-a', now: new Date() })),
      db.withTenantTransaction(context, (tx) => store.claimBatch(tx, { owner: 'dispatcher-b', now: new Date() })),
    ]);
    expect(a).toHaveLength(100);
    expect(b).toHaveLength(50);
    expect(new Set([...a, ...b].map((row) => row.id)).size).toBe(150);
    await db.close();
  });

  it('releases expired leases and marks attempt 20 or age 24h as DEAD', async () => {
    const db = await createIntegrationDatabase();
    const context = await db.seedTenantContext();
    const store = new OutboxStore({ batchSize: 100, leaseMs: 30_000, maxAttempts: 20, maxAgeMs: 86_400_000, maxDelayMs: 300_000 });
    const [expired, exhausted, aged] = await db.seedOutboxFailureCases(context);
    const reclaimed = await db.withTenantTransaction(context, (tx) => store.claimBatch(tx, {
      owner: 'dispatcher-next', now: new Date(),
    }));
    expect(reclaimed.map((row) => row.id)).toContain(expired.id);
    await expect(db.withTenantTransaction(context, (tx) => store.recordFailure(tx, {
      id: exhausted.id, owner: 'dispatcher-next', error: new Error('redis down'), now: new Date(),
    }))).resolves.toBe('DEAD');
    await expect(db.withTenantTransaction(context, (tx) => store.recordFailure(tx, {
      id: aged.id, owner: 'dispatcher-next', error: new Error('redis down'), now: new Date(),
    }))).resolves.toBe('DEAD');
    await db.close();
  });

  it('uses configured batch, lease, terminal thresholds, and backoff cap', async () => {
    const db = await createIntegrationDatabase();
    const context = await db.seedTenantContext();
    await db.seedOutbox(context, 2);
    const now = new Date('2026-07-22T00:00:00.000Z');
    const store = new OutboxStore({ batchSize: 1, leaseMs: 25, maxAttempts: 2, maxAgeMs: 60_000, maxDelayMs: 80 });
    const claimed = await db.withTenantTransaction(context, (tx) => store.claimBatch(tx, { owner: 'override', now }));
    expect(claimed).toHaveLength(1);
    await expect(db.readOutbox(claimed[0]!.id)).resolves.toMatchObject({
      leaseUntil: new Date(now.getTime() + 25), attempts: 1,
    });
    await db.withTenantTransaction(context, (tx) => store.recordFailure(tx, {
      id: claimed[0]!.id, owner: 'override', error: new Error('redis down'), now,
    }));
    await expect(db.readOutbox(claimed[0]!.id)).resolves.toMatchObject({
      status: 'PENDING', availableAt: new Date(now.getTime() + 80),
    });
    await db.close();
  });
});
```

- [ ] **Step 2: Run the focused test and verify the store is missing**

Run: `npm run test:integration -w @aivoya/database -- outbox-store.integration.test.ts`

Expected: FAIL with `Cannot find module './outbox-store.js'`.

- [ ] **Step 3: Implement enqueue, SKIP LOCKED claims, acknowledgement, and capped backoff**

```ts
// packages/database/src/outbox/outbox-store.ts
import { Prisma } from '../generated/prisma/client.js';

export type EnqueueOutboxInput = {
  tenantId: string;
  backgroundJobId: string;
  eventType: string;
  schemaVersion: number;
  aggregateType: string;
  aggregateId: string;
  dedupeKey: string;
  internalPayload: Prisma.InputJsonObject;
  publicPayload: Prisma.InputJsonObject;
};

export type ClaimedOutbox = {
  id: string;
  tenantId: string;
  backgroundJobId: string;
  eventType: string;
  schemaVersion: number;
  internalPayload: Prisma.JsonValue;
  attempts: number;
  createdAt: Date;
};

export type OutboxStoreConfig = Readonly<{
  batchSize: number;
  leaseMs: number;
  maxAttempts: number;
  maxAgeMs: number;
  maxDelayMs: number;
}>;

export class OutboxStore {
  constructor(private readonly config: OutboxStoreConfig) {}

  enqueue(tx: Prisma.TransactionClient, input: EnqueueOutboxInput) {
    return tx.outboxEvent.create({ data: {
      ...input,
      destination: 'QUEUE',
      status: 'PENDING',
    } });
  }

  async claimBatch(tx: Prisma.TransactionClient, lease: { owner: string; now: Date }): Promise<ClaimedOutbox[]> {
    if (this.config.batchSize < 1 || this.config.batchSize > 100) throw new RangeError('Outbox batchSize must be 1..100');
    return tx.$queryRaw<ClaimedOutbox[]>(Prisma.sql`
      WITH candidates AS (
        SELECT id
        FROM outbox_events
        WHERE status IN ('PENDING', 'CLAIMED')
          AND available_at <= ${lease.now}
          AND (status = 'PENDING' OR lease_until < ${lease.now})
        ORDER BY available_at, created_at, id
        FOR UPDATE SKIP LOCKED
        LIMIT ${this.config.batchSize}
      )
      UPDATE outbox_events AS event
      SET status = 'CLAIMED',
          lease_owner = ${lease.owner},
          lease_until = ${new Date(lease.now.getTime() + this.config.leaseMs)},
          attempts = event.attempts + 1
      FROM candidates
      WHERE event.id = candidates.id
      RETURNING event.id, event.tenant_id AS "tenantId",
        event.background_job_id AS "backgroundJobId", event.event_type AS "eventType",
        event.schema_version AS "schemaVersion", event.internal_payload AS "internalPayload",
        event.attempts, event.created_at AS "createdAt"
    `);
  }

  async markDispatched(tx: Prisma.TransactionClient, id: string, owner: string, now = new Date()): Promise<void> {
    const changed = await tx.outboxEvent.updateMany({
      where: { id, status: 'CLAIMED', leaseOwner: owner },
      data: { status: 'DISPATCHED', dispatchedAt: now, leaseOwner: null, leaseUntil: null, lastError: null },
    });
    if (changed.count !== 1) throw new Error('Outbox lease was lost before acknowledgement');
  }

  async recordFailure(tx: Prisma.TransactionClient, input: { id: string; owner: string; error: Error; now: Date }): Promise<'PENDING' | 'DEAD'> {
    const row = await tx.outboxEvent.findFirstOrThrow({ where: { id: input.id, status: 'CLAIMED', leaseOwner: input.owner } });
    const terminal = row.attempts >= this.config.maxAttempts
      || input.now.getTime() - row.createdAt.getTime() >= this.config.maxAgeMs;
    const delayMs = Math.min(this.config.maxDelayMs, 1_000 * 2 ** Math.min(row.attempts - 1, 8));
    await tx.outboxEvent.update({
      where: { id: row.id },
      data: {
        status: terminal ? 'DEAD' : 'PENDING',
        availableAt: terminal ? row.availableAt : new Date(input.now.getTime() + delayMs),
        leaseOwner: null,
        leaseUntil: null,
        lastError: `${input.error.name}: ${input.error.message}`.slice(0, 1000),
      },
    });
    if (terminal && row.backgroundJobId) {
      await tx.backgroundJob.updateMany({
        where: { id: row.backgroundJobId, status: { in: ['ACCEPTED', 'QUEUED'] } },
        data: { status: 'BLOCKED', errorCode: 'OUTBOX_DELIVERY_EXHAUSTED', finishedAt: input.now, resourceVersion: { increment: 1 } },
      });
    }
    return terminal ? 'DEAD' : 'PENDING';
  }
}
```

```ts
// packages/database/src/index.ts — add export
export * from './outbox/outbox-store.js';
```

- [ ] **Step 4: Run leasing tests and typecheck**

Run: `npm run test:integration -w @aivoya/database -- outbox-store.integration.test.ts && npm run typecheck -w @aivoya/database`

Expected: both commands exit `0`; Vitest reports `3 passed`; 150 rows are leased exactly once across two dispatchers and the override test observes the configured batch, lease, terminal, and delay values.

- [ ] **Step 5: Commit Outbox persistence**

```bash
git add packages/database/src/outbox packages/database/src/index.ts
git commit -m "feat(database): add leased outbox persistence"
```

### Task 6: Durable echo job command and non-production API

**Files:**
- Create: `packages/database/src/jobs/job-store.ts`
- Create: `packages/database/src/jobs/job-quota.ts`
- Create: `packages/database/src/jobs/job-store.integration.test.ts`
- Modify: `packages/database/src/index.ts`
- Create: `apps/api/src/system-test/test-jobs.service.ts`
- Create: `apps/api/src/system-test/test-jobs.controller.ts`
- Create: `apps/api/src/system-test/system-test.module.ts`
- Create: `apps/api/src/system-test/test-jobs.e2e.test.ts`
- Modify: `apps/api/src/app.module.ts`

**Interfaces:**
- Consumes: `IdempotentCommandService`, Phase 0B `QuotaService.reserve(tx, context, input)`, `OutboxStore`, `EventStore`, `withTenantTransaction`, `NodeConfig.reliability`, Phase 0B `AuthContext`, and `requirePermission(key)`.
- Produces: `jobQuotaOperationKeys(jobId, generation)`, `JobStore.createEchoJob(tx, input)`, `JobStore.getView(tx, id)`, development-only `POST /api/v1/dev/test-jobs`, and development-only `GET /api/v1/dev/test-jobs/:id`.
- Quota identity is exact and stable: entitlement `phase0.test.jobs`, period `development`, amount `1n`, reserve key `job:{jobId}:g{generation}:reserve`, commit key `job:{jobId}:g{generation}:commit`, and release key `job:{jobId}:g{generation}:release`.
- The first reserve, durable job, Outbox row, `job.accepted`, audit/idempotency response all use the single `Prisma.TransactionClient` passed to the `IdempotentCommandService` handler; no nested transaction or post-commit reserve is allowed.

- [ ] **Step 1: Write failing store and route tests**

```ts
// packages/database/src/jobs/job-store.integration.test.ts
import { describe, expect, it } from 'vitest';
import { createIntegrationDatabase } from '../testing/integration-database.js';
import { EventStore } from '../events/event-store.js';
import { OutboxStore } from '../outbox/outbox-store.js';
import { JobStore } from './job-store.js';

describe('JobStore.createEchoJob', () => {
  it('atomically creates ACCEPTED job, queue Outbox, and job.accepted event', async () => {
    const db = await createIntegrationDatabase();
    const context = await db.seedTenantContext();
    const store = new JobStore(
      new OutboxStore({ batchSize: 100, leaseMs: 30_000, maxAttempts: 20, maxAgeMs: 86_400_000, maxDelayMs: 300_000 }),
      new EventStore(),
    );
    const jobId = crypto.randomUUID();
    const created = await db.withTenantTransaction(context, (tx) => store.createEchoJob(tx, {
      ...context,
      jobId,
      businessKey: 'echo:key-hash',
      text: 'durable hello',
      correlationId: crypto.randomUUID(),
      maxAttempts: 5,
    }));
    const state = await db.withTenantTransaction(context, async (tx) => ({
      job: await tx.backgroundJob.findUnique({ where: { id: created.id } }),
      outbox: await tx.outboxEvent.findMany({ where: { backgroundJobId: created.id } }),
      events: await tx.systemEvent.findMany({ where: { aggregateId: created.id } }),
    }));
    expect(state.job?.status).toBe('ACCEPTED');
    expect(created.id).toBe(jobId);
    expect(state.outbox).toHaveLength(1);
    expect(state.events.map((event) => event.name)).toEqual(['job.accepted']);
    await db.close();
  });
});
```

```ts
// apps/api/src/system-test/test-jobs.e2e.test.ts
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApiTestApp } from '../testing/create-api-test-app.js';

describe('development test jobs', () => {
  it('creates and reads one real job and replays the command', async () => {
    const fixture = await createApiTestApp({ appEnv: 'development', systemTestModule: true });
    const cookie = await fixture.login();
    const first = await request(fixture.server)
      .post('/api/v1/dev/test-jobs')
      .set('Cookie', cookie)
      .set('Idempotency-Key', 'echo-command')
      .send({ text: 'hello' })
      .expect(202);
    expect(first.body).toMatchObject({ jobId: expect.any(String), status: 'ACCEPTED' });
    await expect(fixture.readTestJobQuota()).resolves.toMatchObject({ used: 0n, reserved: 1n });
    await expect(fixture.readUsageLedger(first.body.jobId)).resolves.toEqual([
      { action: 'RESERVE', operationKey: `job:${first.body.jobId}:g0:reserve`, amount: 1n },
    ]);
    const replay = await request(fixture.server)
      .post('/api/v1/dev/test-jobs')
      .set('Cookie', cookie)
      .set('Idempotency-Key', 'echo-command')
      .send({ text: 'hello' })
      .expect(202)
      .expect('Idempotency-Replayed', 'true');
    expect(replay.body.jobId).toBe(first.body.jobId);
    await expect(fixture.readTestJobQuota()).resolves.toMatchObject({ used: 0n, reserved: 1n });
    await expect(fixture.readUsageLedger(first.body.jobId)).resolves.toHaveLength(1);
    await request(fixture.server)
      .get(`/api/v1/dev/test-jobs/${first.body.jobId}`)
      .set('Cookie', cookie)
      .expect(200)
      .expect(({ body }) => expect(body.status).toBe('ACCEPTED'));
    await fixture.close();
  });

  it('rolls back reserve, ledger, job, Outbox, event, and idempotency when the handler fails after reserve', async () => {
    const fixture = await createApiTestApp({
      appEnv: 'development',
      systemTestModule: true,
      testJobHook: { afterQuotaReserve: async () => { throw new Error('FAULT_AFTER_QUOTA_RESERVE'); } },
    });
    const cookie = await fixture.login();
    await request(fixture.server)
      .post('/api/v1/dev/test-jobs')
      .set('Cookie', cookie)
      .set('Idempotency-Key', 'reserve-rollback')
      .send({ text: 'rollback everything' })
      .expect(500);
    await expect(fixture.readTestJobQuota()).resolves.toMatchObject({ used: 0n, reserved: 0n });
    await expect(fixture.countCommandSideEffects('reserve-rollback')).resolves.toEqual({
      idempotency: 0, ledger: 0, jobs: 0, outbox: 0, events: 0,
    });
    await fixture.close();
  });

  it('returns QUOTA_EXCEEDED with zero command side effects', async () => {
    const fixture = await createApiTestApp({ appEnv: 'development', systemTestModule: true });
    await fixture.setTestJobQuota({ limit: 0n, used: 0n, reserved: 0n });
    const cookie = await fixture.login();
    const response = await request(fixture.server)
      .post('/api/v1/dev/test-jobs')
      .set('Cookie', cookie)
      .set('Idempotency-Key', 'quota-exceeded')
      .send({ text: 'must not exist' })
      .expect(409);
    expect(response.body).toMatchObject({ code: 'QUOTA_EXCEEDED' });
    await expect(fixture.readTestJobQuota()).resolves.toMatchObject({ used: 0n, reserved: 0n });
    await expect(fixture.countCommandSideEffects('quota-exceeded')).resolves.toEqual({
      idempotency: 0, ledger: 0, jobs: 0, outbox: 0, events: 0,
    });
    await fixture.close();
  });

  it('does not register either route in production', async () => {
    const fixture = await createApiTestApp({ appEnv: 'production', systemTestModule: false });
    await request(fixture.server).post('/api/v1/dev/test-jobs').send({ text: 'x' }).expect(404);
    await request(fixture.server).get(`/api/v1/dev/test-jobs/${crypto.randomUUID()}`).expect(404);
    await fixture.close();
  });
});
```

- [ ] **Step 2: Run focused tests and verify the job store/controller are missing**

Run: `npm run test:integration -w @aivoya/database -- job-store.integration.test.ts && npm run test:integration -w @aivoya/api -- test-jobs.e2e.test.ts`

Expected: both invocations FAIL with missing `job-store.js`, `job-quota.js`, quota reserve wiring, or `system-test.module.js`.

- [ ] **Step 3: Implement atomic job creation and tenant-safe views**

```ts
// packages/database/src/jobs/job-quota.ts
export const TEST_JOB_ENTITLEMENT_KEY = 'phase0.test.jobs';
export const TEST_JOB_PERIOD_KEY = 'development';
export const TEST_JOB_QUOTA_AMOUNT = 1n;

export function jobQuotaOperationKeys(jobId: string, generation: number) {
  const prefix = `job:${jobId}:g${generation}`;
  return {
    reserve: `${prefix}:reserve`,
    commit: `${prefix}:commit`,
    release: `${prefix}:release`,
  } as const;
}
```

```ts
// packages/database/src/jobs/job-store.ts
import type { Prisma } from '../generated/prisma/client.js';
import { EventStore } from '../events/event-store.js';
import { OutboxStore } from '../outbox/outbox-store.js';

export type CreateEchoJobInput = {
  jobId: string;
  tenantId: string;
  actorId: string;
  requestId: string;
  correlationId: string;
  businessKey: string;
  text: string;
  maxAttempts: number;
};

export class JobStore {
  constructor(private readonly outbox: OutboxStore, private readonly events: EventStore) {}

  async createEchoJob(tx: Prisma.TransactionClient, input: CreateEchoJobInput) {
    const job = await tx.backgroundJob.create({ data: {
      id: input.jobId,
      tenantId: input.tenantId,
      type: 'system.test.echo.v1',
      businessKey: input.businessKey,
      status: 'ACCEPTED',
      requestedById: input.actorId,
      requestId: input.requestId,
      correlationId: input.correlationId,
      input: { text: input.text },
      maxAttempts: input.maxAttempts,
    } });
    await this.outbox.enqueue(tx, {
      tenantId: input.tenantId,
      backgroundJobId: job.id,
      eventType: 'system.test.echo.v1',
      schemaVersion: 1,
      aggregateType: 'background_job',
      aggregateId: job.id,
      dedupeKey: `job:${job.id}:0`,
      internalPayload: {
        jobId: job.id,
        tenantId: input.tenantId,
        generation: 0,
        type: 'system.test.echo.v1',
        schemaVersion: 1,
      },
      publicPayload: {},
    });
    await this.events.append(tx, {
      tenantId: input.tenantId,
      visibility: 'TENANT',
      name: 'job.accepted',
      schemaVersion: 1,
      aggregateType: 'background_job',
      aggregateId: job.id,
      resourceVersion: 0,
      publicPayload: { jobId: job.id, type: job.type, status: job.status },
      requestId: input.requestId,
      correlationId: input.correlationId,
      actorId: input.actorId,
      occurredAt: job.createdAt,
    });
    return job;
  }

  async getView(tx: Prisma.TransactionClient, id: string) {
    const job = await tx.backgroundJob.findUniqueOrThrow({ where: { id } });
    return {
      id: job.id,
      type: job.type,
      status: job.status,
      generation: job.generation,
      attempts: job.attemptCount,
      progress: job.progress,
      result: job.result,
      errorCode: job.errorCode,
      createdAt: job.createdAt.toISOString(),
      updatedAt: job.updatedAt.toISOString(),
    };
  }
}
```

```ts
// packages/database/src/index.ts — add export
export * from './jobs/job-quota.js';
export * from './jobs/job-store.js';
```

- [ ] **Step 4: Implement the explicit idempotent command service and controller**

```ts
// apps/api/src/system-test/test-jobs.service.ts
import { Inject, Injectable } from '@nestjs/common';
import type { NodeConfig } from '@aivoya/config';
import {
  EventStore, IdempotentCommandService, JobStore, OutboxStore, QuotaService,
  TEST_JOB_ENTITLEMENT_KEY, TEST_JOB_PERIOD_KEY, TEST_JOB_QUOTA_AMOUNT,
  jobQuotaOperationKeys, sha256, withTenantTransaction,
} from '@aivoya/database';
import type { AuthContext } from '../auth/auth-context.js';

export const SYSTEM_TEST_NODE_CONFIG = Symbol('SYSTEM_TEST_NODE_CONFIG');
export const TEST_JOB_COMMAND_HOOK = Symbol('TEST_JOB_COMMAND_HOOK');
export type TestJobCommandHook = Readonly<{
  createJobId?: () => string;
  afterQuotaReserve?: () => Promise<void>;
}>;

@Injectable()
export class TestJobsService {
  private readonly jobs: JobStore;

  constructor(
    private readonly idempotency: IdempotentCommandService,
    private readonly quota: QuotaService,
    @Inject(SYSTEM_TEST_NODE_CONFIG) private readonly config: NodeConfig,
    @Inject(TEST_JOB_COMMAND_HOOK) private readonly hook: TestJobCommandHook,
  ) {
    const reliable = config.reliability;
    this.jobs = new JobStore(new OutboxStore({
      batchSize: reliable.outboxBatchSize,
      leaseMs: reliable.outboxLeaseMs,
      maxAttempts: reliable.outboxMaxAttempts,
      maxAgeMs: reliable.outboxMaxAgeHours * 60 * 60 * 1_000,
      maxDelayMs: reliable.outboxMaxDelayMs,
    }), new EventStore());
  }

  create(auth: AuthContext, requestId: string, key: string | undefined, body: { text: string }) {
    const context = { tenantId: auth.tenantId, actorId: auth.actorId, requestId };
    return this.idempotency.execute({
      context,
      scope: 'POST /api/v1/dev/test-jobs',
      idempotencyKey: key,
      method: 'POST',
      routeTemplate: '/api/v1/dev/test-jobs',
      contentType: 'application/json',
      body,
    }, async (tx) => {
      const jobId = this.hook.createJobId?.() ?? crypto.randomUUID();
      const quotaKeys = jobQuotaOperationKeys(jobId, 0);
      await this.quota.reserve(tx, context, {
        entitlementKey: TEST_JOB_ENTITLEMENT_KEY,
        periodKey: TEST_JOB_PERIOD_KEY,
        amount: TEST_JOB_QUOTA_AMOUNT,
        operationKey: quotaKeys.reserve,
      });
      await this.hook.afterQuotaReserve?.();
      const job = await this.jobs.createEchoJob(tx, {
        ...context,
        jobId,
        correlationId: crypto.randomUUID(),
        businessKey: `echo:${sha256(key!)}`,
        text: body.text,
        maxAttempts: this.config.reliability.jobAttempts,
      });
      return {
        statusCode: 202,
        body: { jobId: job.id, status: 'ACCEPTED' as const },
        headers: { location: `/api/v1/dev/test-jobs/${job.id}` },
      };
    });
  }

  get(auth: AuthContext, requestId: string, id: string) {
    return withTenantTransaction(
      { tenantId: auth.tenantId, actorId: auth.actorId, requestId },
      (tx) => this.jobs.getView(tx, id),
    );
  }
}
```

```ts
// apps/api/src/system-test/test-jobs.controller.ts
import { Body, Controller, Get, Header, Headers, HttpCode, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import { echoJobInputSchema } from '@aivoya/contracts';
import type { Request, Response } from 'express';
import type { AuthContext } from '../auth/auth-context.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { requirePermission } from '../auth/require-permission.js';
import { SessionAuthGuard } from '../auth/session-auth.guard.js';
import { TenantGuard } from '../auth/tenant.guard.js';
import { TestJobsService } from './test-jobs.service.js';

type AuthenticatedRequest = Request & { auth: AuthContext; requestId: string };

@Controller('dev/test-jobs')
@UseGuards(SessionAuthGuard, TenantGuard, PermissionGuard)
export class TestJobsController {
  constructor(private readonly service: TestJobsService) {}

  @Post()
  @HttpCode(202)
  @requirePermission('job.create')
  async create(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
    @Headers('idempotency-key') key: string | undefined,
    @Body() unknownBody: unknown,
  ) {
    const result = await this.service.create(request.auth, request.requestId, key, echoJobInputSchema.parse(unknownBody));
    if (result.replayed) response.setHeader('Idempotency-Replayed', 'true');
    if (result.headers?.location) response.setHeader('Location', result.headers.location);
    return result.body;
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  @requirePermission('job.read')
  get(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.service.get(request.auth, request.requestId, id);
  }
}
```

```ts
// apps/api/src/system-test/system-test.module.ts
import { type DynamicModule, Module } from '@nestjs/common';
import type { NodeConfig } from '@aivoya/config';
import { IdempotentCommandService, QuotaService } from '@aivoya/database';
import { TestJobsController } from './test-jobs.controller.js';
import {
  SYSTEM_TEST_NODE_CONFIG, TEST_JOB_COMMAND_HOOK,
  TestJobsService, type TestJobCommandHook,
} from './test-jobs.service.js';

@Module({})
export class SystemTestModule {
  static register(config: NodeConfig, hook: TestJobCommandHook = {}): DynamicModule {
    return {
      module: SystemTestModule,
      controllers: [TestJobsController],
      providers: [
        IdempotentCommandService,
        QuotaService,
        TestJobsService,
        { provide: SYSTEM_TEST_NODE_CONFIG, useValue: config },
        { provide: TEST_JOB_COMMAND_HOOK, useValue: hook },
      ],
    };
  }
}
```

In `apps/api/src/app.module.ts`, construct the dynamic module imports with the production exclusion at module-graph creation time:

```ts
const environmentImports = config.appEnv === 'production'
  ? []
  : [SystemTestModule.register(config)];

return {
  module: AppModule,
  imports: [...baseImports, ...environmentImports],
};
```

- [ ] **Step 5: Run store, API, production-route, and type checks**

Run: `npm run test:integration -w @aivoya/database -- job-store.integration.test.ts && npm run test:integration -w @aivoya/api -- test-jobs.e2e.test.ts && npm run typecheck -w @aivoya/api`

Expected: all commands exit `0`; database test reports `1 passed`; API test reports `4 passed`; the first command reserves exactly one unit, replay does not add a ledger row, failure after reserve rolls back every row, quota exhaustion produces zero side effects, and production receives 404 for both development routes.

- [ ] **Step 6: Commit durable command routes**

```bash
git add packages/database/src/jobs packages/database/src/index.ts apps/api/src/system-test apps/api/src/app.module.ts
git commit -m "feat(api): add idempotent development echo jobs"
```

### Task 7: Deterministic BullMQ Outbox dispatcher

**Files:**
- Create: `apps/worker/src/queues/job-queue.ts`
- Create: `apps/worker/src/outbox/outbox-dispatcher.ts`
- Create: `apps/worker/src/outbox/outbox-dispatcher.integration.test.ts`
- Create: `packages/database/src/tenants/active-tenant-catalog.ts`
- Create: `packages/database/src/tenants/active-tenant-catalog.integration.test.ts`
- Modify: `packages/database/prisma/migrations/20260721100000_reliable_jobs_events/migration.sql`
- Modify: `packages/database/src/index.ts`
- Modify: `apps/worker/src/roles.ts`
- Create: `apps/worker/src/roles.test.ts`
- Modify: `apps/worker/src/main.ts`

**Interfaces:**
- Consumes: `OutboxStore`, `EventStore`, `withTenantTransaction`, `jobEnvelopeSchema`, Phase 0B restricted `aivoya_auth_definer`, `NodeConfig.redisUrl`, and `NodeConfig.reliability`.
- Produces: `ActiveTenantCatalog.listActiveTenantIds(): Promise<string[]>`, `createJobQueue(redisUrl, reliability): Queue<JobEnvelope>`, `new OutboxDispatcher(queue, tenants, owner, reliability, hook)`, `OutboxDispatcher.tick(): Promise<DispatchSummary>`, `OutboxDispatcher.run(signal): Promise<void>`, and `createWorkerRoles(config, dependencies)`.

- [ ] **Step 1: Write failing tests for deterministic publication and the post-Redis crash window**

```ts
// apps/worker/src/outbox/outbox-dispatcher.integration.test.ts
import { describe, expect, it } from 'vitest';
import { createWorkerIntegrationFixture } from '../testing/worker-integration-fixture.js';

describe('OutboxDispatcher', () => {
  it('publishes a deterministic BullMQ ID and commits QUEUED plus job.queued', async () => {
    const fixture = await createWorkerIntegrationFixture();
    const job = await fixture.seedAcceptedEchoJob();
    await expect(fixture.dispatcher.tick()).resolves.toMatchObject({ dispatched: 1, failed: 0 });
    const queued = await fixture.queue.getJob(`${job.id}-0`);
    expect(queued?.data).toEqual({
      jobId: job.id,
      tenantId: job.tenantId,
      generation: 0,
      type: 'system.test.echo.v1',
      schemaVersion: 1,
    });
    await expect(fixture.readJob(job)).resolves.toMatchObject({ status: 'QUEUED' });
    await expect(fixture.readEventNames(job)).resolves.toContain('job.queued');
    await fixture.close();
  });

  it('retries after queue.add succeeds but database acknowledgement crashes without duplicating the queue job', async () => {
    const fixture = await createWorkerIntegrationFixture({ throwAfterQueueAddOnce: true });
    const job = await fixture.seedAcceptedEchoJob();
    await expect(fixture.dispatcher.tick()).resolves.toMatchObject({ failed: 1 });
    expect(await fixture.queue.getJob(`${job.id}-0`)).not.toBeNull();
    await fixture.releaseOutboxLease(job);
    await expect(fixture.dispatcher.tick()).resolves.toMatchObject({ dispatched: 1 });
    expect(await fixture.queue.getJobs()).toHaveLength(1);
    await expect(fixture.readEventNames(job)).resolves.toEqual(['job.accepted', 'job.queued']);
    await fixture.close();
  });

  it('uses configured queue attempts, dispatch batch, lease, and poll interval', async () => {
    const fixture = await createWorkerIntegrationFixture({
      reliability: {
        jobAttempts: 2,
        outboxBatchSize: 1,
        outboxLeaseMs: 25,
        outboxPollMs: 5,
        outboxMaxAttempts: 3,
        outboxMaxAgeHours: 2,
        outboxMaxDelayMs: 80,
      },
    });
    await fixture.seedAcceptedEchoJobs(2);
    await expect(fixture.dispatcher.tick()).resolves.toMatchObject({ claimed: 1, dispatched: 1 });
    await expect(fixture.readClaimLease()).resolves.toBe(25);
    expect(fixture.queue.defaultJobOptions.attempts).toBe(2);
    const sleeper = fixture.observeDispatcherSleeps();
    await fixture.runDispatcherIterations(2);
    expect(sleeper.delays).toContain(5);
    await fixture.close();
  });
});
```

- [ ] **Step 2: Run the dispatcher test and verify it fails before implementation**

Run: `npm run test:integration -w @aivoya/worker -- outbox-dispatcher.integration.test.ts`

Expected: FAIL with missing `outbox-dispatcher.js` and `job-queue.js`.

- [ ] **Step 3: Add the queue factory with the fixed transport policy**

Append this controlled catalog function to the reliability migration while `SET ROLE aivoya_owner` is active, then transfer only this function to the Phase 0B NOLOGIN definer:

```sql
SET ROLE aivoya_owner;
CREATE OR REPLACE FUNCTION app_private.list_active_tenant_ids()
RETURNS TABLE(tenant_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT id FROM public.tenants WHERE status = 'ACTIVE' ORDER BY id
$$;
REVOKE ALL ON FUNCTION app_private.list_active_tenant_ids() FROM PUBLIC;
RESET ROLE;
ALTER FUNCTION app_private.list_active_tenant_ids() OWNER TO aivoya_auth_definer;
GRANT EXECUTE ON FUNCTION app_private.list_active_tenant_ids() TO aivoya_worker;
```

Create `packages/database/src/tenants/active-tenant-catalog.ts`:

```ts
import { z } from 'zod';
import { getPrismaClient } from '../client.js';

const Row = z.object({ tenant_id: z.string().uuid() });

export class ActiveTenantCatalog {
  async listActiveTenantIds(): Promise<string[]> {
    const rows = await getPrismaClient().$queryRaw<Array<{ tenant_id: string }>>`
      SELECT tenant_id FROM app_private.list_active_tenant_ids()
    `;
    return rows.map((row) => Row.parse(row).tenant_id);
  }
}
```

Export it from `packages/database/src/index.ts`. Its integration test must use the `aivoya_worker` connection outside any tenant transaction and prove it returns both active tenants, omits a suspended tenant, cannot select `tenants` directly, and exposes no tenant fields other than UUID.

```ts
// apps/worker/src/queues/job-queue.ts
import type { JobEnvelope } from '@aivoya/contracts';
import type { NodeConfig } from '@aivoya/config';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';

export function createRedisConnection(redisUrl: string) {
  return new IORedis(redisUrl, { maxRetriesPerRequest: null, enableReadyCheck: true });
}

export function createJobQueue(redisUrl: string, reliability: NodeConfig['reliability']) {
  const connection = createRedisConnection(redisUrl);
  return new Queue<JobEnvelope>('background-jobs', {
    connection,
    prefix: reliability.bullmqPrefix,
    defaultJobOptions: {
      attempts: reliability.jobAttempts,
      backoff: { type: 'custom' },
      removeOnComplete: { age: 24 * 60 * 60, count: 10_000 },
      removeOnFail: { age: 7 * 24 * 60 * 60, count: 50_000 },
    },
  });
}
```

- [ ] **Step 4: Implement tenant-by-tenant lease, publish, and acknowledgement**

```ts
// apps/worker/src/outbox/outbox-dispatcher.ts
import { jobEnvelopeSchema, type JobEnvelope } from '@aivoya/contracts';
import type { NodeConfig } from '@aivoya/config';
import { ActiveTenantCatalog, EventStore, OutboxStore, withTenantTransaction } from '@aivoya/database';
import type { Queue } from 'bullmq';

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000';

export type TenantCatalog = Pick<ActiveTenantCatalog, 'listActiveTenantIds'>;
export type DispatchHook = { afterQueueAdd?(): Promise<void> };

export class OutboxDispatcher {
  private readonly store: OutboxStore;
  private readonly events = new EventStore();

  constructor(
    private readonly queue: Queue<JobEnvelope>,
    private readonly tenants: TenantCatalog,
    private readonly owner: string,
    private readonly reliability: NodeConfig['reliability'],
    private readonly hook: DispatchHook = {},
  ) {
    this.store = new OutboxStore({
      batchSize: reliability.outboxBatchSize,
      leaseMs: reliability.outboxLeaseMs,
      maxAttempts: reliability.outboxMaxAttempts,
      maxAgeMs: reliability.outboxMaxAgeHours * 60 * 60 * 1_000,
      maxDelayMs: reliability.outboxMaxDelayMs,
    });
  }

  async tick(): Promise<{ claimed: number; dispatched: number; failed: number }> {
    const summary = { claimed: 0, dispatched: 0, failed: 0 };
    for (const tenantId of await this.tenants.listActiveTenantIds()) {
      const requestId = crypto.randomUUID();
      const context = { tenantId, actorId: SYSTEM_ACTOR_ID, requestId };
      const rows = await withTenantTransaction(context, (tx) => this.store.claimBatch(tx, {
        owner: this.owner,
        now: new Date(),
      }));
      summary.claimed += rows.length;
      for (const row of rows) {
        try {
          const envelope = jobEnvelopeSchema.parse(row.internalPayload);
          const bullJobId = `${envelope.jobId}-${envelope.generation}`;
          await this.queue.add(envelope.type, envelope, { jobId: bullJobId });
          await this.hook.afterQueueAdd?.();
          await withTenantTransaction(context, async (tx) => {
            const updated = await tx.backgroundJob.updateMany({
              where: {
                id: envelope.jobId,
                generation: envelope.generation,
                status: { in: ['ACCEPTED', 'QUEUED'] },
              },
              data: { status: 'QUEUED', resourceVersion: { increment: 1 } },
            });
            if (updated.count === 1) {
              const job = await tx.backgroundJob.findUniqueOrThrow({ where: { id: envelope.jobId } });
              await this.events.append(tx, {
                tenantId,
                visibility: 'TENANT',
                name: 'job.queued',
                schemaVersion: 1,
                aggregateType: 'background_job',
                aggregateId: job.id,
                resourceVersion: job.resourceVersion,
                publicPayload: { jobId: job.id, status: job.status },
                requestId: job.requestId,
                correlationId: job.correlationId ?? undefined,
                occurredAt: new Date(),
              });
            }
            await this.store.markDispatched(tx, row.id, this.owner);
          });
          summary.dispatched += 1;
        } catch (caught) {
          const error = caught instanceof Error ? caught : new Error(String(caught));
          await withTenantTransaction(context, (tx) => this.store.recordFailure(tx, {
            id: row.id,
            owner: this.owner,
            error,
            now: new Date(),
          }));
          summary.failed += 1;
        }
      }
    }
    return summary;
  }

  async run(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      await this.tick();
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, this.reliability.outboxPollMs);
        signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
      });
    }
  }
}
```

In `apps/worker/src/roles.ts`, map `config.reliability.workerRoles` to the selected role loops, pass the same reliability object into the queue, dispatcher, runner, and reconciler, set BullMQ local concurrency to `workerConcurrency`, and call `queue.setGlobalConcurrency(workerGlobalConcurrency)` once before processors start. Reject `workerConcurrency > workerGlobalConcurrency`. The test in `apps/worker/src/roles.test.ts` loads overrides `WORKER_ROLES=processors`, `WORKER_CONCURRENCY=2`, `WORKER_GLOBAL_CONCURRENCY=3`, verifies only the processor role starts, and asserts local/global concurrency `2/3`. In `apps/worker/src/main.ts`, create one queue and close both the queue and its Redis connection during shutdown. Do not start a role absent from the parsed array.

- [ ] **Step 5: Run dispatcher tests and Worker typecheck**

Run: `npm run test:integration -w @aivoya/worker -- outbox-dispatcher.integration.test.ts && npm run typecheck -w @aivoya/worker`

Expected: both commands exit `0`; Vitest reports `3 passed`; retry leaves exactly one BullMQ job and one `job.queued` event, and override assertions observe attempts `2`, batch `1`, lease `25ms`, poll `5ms`, local concurrency `2`, and global concurrency `3`.

- [ ] **Step 6: Commit the dispatcher**

```bash
git add apps/worker/src/queues apps/worker/src/outbox apps/worker/src/roles.ts apps/worker/src/roles.test.ts apps/worker/src/main.ts
git commit -m "feat(worker): dispatch outbox jobs deterministically"
```

### Task 8: Persisted Worker attempts, timeout, retry, and dead-letter execution

**Files:**
- Create: `apps/worker/src/processors/job-errors.ts`
- Create: `apps/worker/src/processors/retry-policy.ts`
- Create: `apps/worker/src/processors/echo.processor.ts`
- Create: `apps/worker/src/processors/processor-registry.ts`
- Create: `apps/worker/src/processors/processor-registry.test.ts`
- Create: `apps/worker/src/processors/job-runner.ts`
- Create: `apps/worker/src/processors/job-runner.integration.test.ts`
- Modify: `apps/worker/src/roles.ts`

**Interfaces:**
- Consumes: `JobEnvelope`, `echoJobInputSchema`, `EventStore`, Phase 0B `QuotaService.commit/release`, `jobQuotaOperationKeys`, `withTenantTransaction`, `NodeConfig.reliability`, BullMQ `Job`, and the production environment flag.
- Produces: `classifyJobError(error): JobErrorClassification`, `retryDelay(attemptNumber, random): number`, `EchoProcessor.execute(input, context)`, `createProcessorRegistry(appEnv)`, `new JobRunner(processors, reliability, quota)`, and `JobRunner.run(job): Promise<void>`.
- A successful job calls `QuotaService.commit` in the same transaction as result/status/attempt/`job.succeeded`; a terminal failure calls `QuotaService.release` in the same transaction as DEAD/DLQ/`job.failed`. Intermediate retryable failures leave the reserve untouched. Deterministic settlement keys make duplicate delivery idempotent.

- [ ] **Step 1: Write failing retry-policy and execution tests**

```ts
// apps/worker/src/processors/job-runner.integration.test.ts
import { describe, expect, it, vi } from 'vitest';
import { createWorkerIntegrationFixture } from '../testing/worker-integration-fixture.js';
import { retryDelay } from './retry-policy.js';

function fixtureProcessorThatWaitsForAbort() {
  return {
    execute: (_input: unknown, context: { signal: AbortSignal }) => new Promise((_, reject) => {
      context.signal.addEventListener('abort', () => reject(context.signal.reason), { once: true });
    }),
  };
}

function fixtureProcessorThatFailsRetryably() {
  return {
    execute: async () => { throw Object.assign(new Error('provider unavailable'), { status: 503 }); },
  };
}

describe('JobRunner', () => {
  it('uses exponential 1/2/4/8 second delays with bounded jitter', () => {
    expect([1, 2, 3, 4].map((attempt) => retryDelay(attempt, () => 0.5)))
      .toEqual([1_000, 2_000, 4_000, 8_000]);
    expect(retryDelay(4, () => 0)).toBe(6_400);
    expect(retryDelay(4, () => 1)).toBe(9_600);
  });

  it('creates one echo result when the same BullMQ envelope is delivered twice', async () => {
    const fixture = await createWorkerIntegrationFixture();
    const job = await fixture.seedQueuedEchoJob();
    await fixture.runner.run(fixture.bullJob(job, 0));
    await fixture.runner.run(fixture.bullJob(job, 0));
    await expect(fixture.readJob(job)).resolves.toMatchObject({ status: 'SUCCEEDED', result: { echoed: 'hello' } });
    expect(await fixture.countEchoResults(job)).toBe(1);
    await expect(fixture.readTestJobQuota()).resolves.toMatchObject({ used: 1n, reserved: 0n });
    await expect(fixture.readUsageLedger(job.id)).resolves.toEqual([
      { action: 'RESERVE', operationKey: `job:${job.id}:g0:reserve` },
      { action: 'COMMIT', operationKey: `job:${job.id}:g0:commit`, reserveOperationKey: `job:${job.id}:g0:reserve` },
    ]);
    expect(await fixture.readEventNames(job)).toEqual([
      'job.accepted', 'job.queued', 'job.running', 'job.progress', 'job.succeeded',
    ]);
    await fixture.close();
  });

  it('aborts at 30 seconds and dead-letters the fifth retryable attempt', async () => {
    vi.useFakeTimers();
    const fixture = await createWorkerIntegrationFixture({ processor: fixtureProcessorThatWaitsForAbort() });
    const job = await fixture.seedQueuedEchoJob();
    const fifth = fixture.bullJob(job, 4);
    const running = fixture.runner.run(fifth);
    await vi.advanceTimersByTimeAsync(30_001);
    await expect(running).rejects.toThrow(/JOB_TIMEOUT/);
    await expect(fixture.readJob(job)).resolves.toMatchObject({ status: 'DEAD', errorCode: 'JOB_TIMEOUT' });
    expect(await fixture.countDeadLetters(job)).toBe(1);
    expect(await fixture.readEventNames(job)).toContain('job.failed');
    await expect(fixture.readTestJobQuota()).resolves.toMatchObject({ used: 0n, reserved: 0n });
    await expect(fixture.readUsageLedger(job.id)).resolves.toContainEqual({
      action: 'RELEASE', operationKey: `job:${job.id}:g0:release`, reserveOperationKey: `job:${job.id}:g0:reserve`,
    });
    vi.useRealTimers();
    await fixture.close();
  });

  it('marks validation/configuration failures DEAD without retry', async () => {
    const fixture = await createWorkerIntegrationFixture();
    const job = await fixture.seedQueuedEchoJob({ input: { text: '' } });
    await expect(fixture.runner.run(fixture.bullJob(job, 0))).rejects.toThrow(/JOB_INPUT_INVALID/);
    await expect(fixture.runner.run(fixture.bullJob(job, 0))).resolves.toBeUndefined();
    await expect(fixture.readJob(job)).resolves.toMatchObject({ status: 'DEAD', attemptCount: 1 });
    expect(await fixture.countDeadLetters(job)).toBe(1);
    await expect(fixture.readTestJobQuota()).resolves.toMatchObject({ used: 0n, reserved: 0n });
    expect((await fixture.readUsageLedger(job.id)).filter((entry) => entry.action === 'RELEASE')).toHaveLength(1);
    await fixture.close();
  });

  it('keeps the reserve during a retryable nonterminal attempt', async () => {
    const fixture = await createWorkerIntegrationFixture({ processor: fixtureProcessorThatFailsRetryably() });
    const job = await fixture.seedQueuedEchoJob();
    await expect(fixture.runner.run(fixture.bullJob(job, 0))).rejects.toThrow(/PROVIDER_TRANSIENT/);
    await expect(fixture.readJob(job)).resolves.toMatchObject({ status: 'QUEUED', attemptCount: 1 });
    await expect(fixture.readTestJobQuota()).resolves.toMatchObject({ used: 0n, reserved: 1n });
    expect((await fixture.readUsageLedger(job.id)).map((entry) => entry.action)).toEqual(['RESERVE']);
    await fixture.close();
  });

  it('honors configured timeout, heartbeat, and attempt snapshot', async () => {
    vi.useFakeTimers();
    const fixture = await createWorkerIntegrationFixture({
      reliability: { jobTimeoutMs: 75, jobHeartbeatMs: 20, jobAttempts: 2 },
      processor: fixtureProcessorThatWaitsForAbort(),
    });
    const job = await fixture.seedQueuedEchoJob({ maxAttempts: 2 });
    const running = fixture.runner.run(fixture.bullJob(job, 1));
    await vi.advanceTimersByTimeAsync(76);
    await expect(running).rejects.toThrow(/JOB_TIMEOUT after 75ms/);
    expect(fixture.observedHeartbeatIntervals()).toContain(20);
    await expect(fixture.readJob(job)).resolves.toMatchObject({ status: 'DEAD', attemptCount: 1 });
    vi.useRealTimers();
    await fixture.close();
  });
});
```

- [ ] **Step 2: Run the focused test and verify processor modules are missing**

Run: `npm run test:integration -w @aivoya/worker -- job-runner.integration.test.ts`

Expected: FAIL with missing `retry-policy.js` and `job-runner.js`.

- [ ] **Step 3: Implement explicit error classification and jittered retry delays**

```ts
// apps/worker/src/processors/job-errors.ts
export type JobErrorClassification = {
  retryable: boolean;
  code: string;
  safeMessage: string;
};

export class JobExecutionError extends Error {
  constructor(public readonly code: string, message: string, public readonly retryable: boolean) {
    super(message);
  }
}

export function classifyJobError(caught: unknown): JobErrorClassification {
  if (caught instanceof JobExecutionError) {
    return { retryable: caught.retryable, code: caught.code, safeMessage: caught.message.slice(0, 1000) };
  }
  const value = caught as { status?: number; code?: string; message?: string };
  const retryable = value.status === 429 || (value.status !== undefined && value.status >= 500)
    || ['ETIMEDOUT', 'ECONNRESET', 'EAI_AGAIN'].includes(value.code ?? '');
  return {
    retryable,
    code: retryable ? 'PROVIDER_TRANSIENT' : 'UNEXPECTED_JOB_ERROR',
    safeMessage: (value.message ?? 'Job execution failed').slice(0, 1000),
  };
}
```

```ts
// apps/worker/src/processors/retry-policy.ts
export function retryDelay(attemptNumber: number, random = Math.random): number {
  const base = 1_000 * 2 ** Math.min(Math.max(attemptNumber - 1, 0), 3);
  return Math.round(base * (0.8 + random() * 0.4));
}
```

- [ ] **Step 4: Implement the abort-aware echo processor and production-safe registry**

```ts
// apps/worker/src/processors/echo.processor.ts
import { echoJobInputSchema } from '@aivoya/contracts';
import { JobExecutionError } from './job-errors.js';

export type ProcessorContext = {
  signal: AbortSignal;
  reportProgress(progress: number): Promise<void>;
};

export class EchoProcessor {
  async execute(rawInput: unknown, context: ProcessorContext) {
    const parsed = echoJobInputSchema.safeParse(rawInput);
    if (!parsed.success) throw new JobExecutionError('JOB_INPUT_INVALID', 'JOB_INPUT_INVALID', false);
    context.signal.throwIfAborted();
    await context.reportProgress(50);
    context.signal.throwIfAborted();
    return { echoed: parsed.data.text, completedAt: new Date().toISOString() };
  }
}
```

```ts
// apps/worker/src/processors/processor-registry.ts
import type { AppEnvironment } from '@aivoya/config';
import { EchoProcessor } from './echo.processor.js';

export function createProcessorRegistry(appEnv: AppEnvironment) {
  const registry = new Map<string, EchoProcessor>();
  if (appEnv !== 'production') registry.set('system.test.echo.v1', new EchoProcessor());
  return registry;
}
```

```ts
// apps/worker/src/processors/processor-registry.test.ts
import { describe, expect, it } from 'vitest';
import { createProcessorRegistry } from './processor-registry.js';

describe('createProcessorRegistry', () => {
  it('registers echo only outside production', () => {
    expect(createProcessorRegistry('development').has('system.test.echo.v1')).toBe(true);
    expect(createProcessorRegistry('production').has('system.test.echo.v1')).toBe(false);
  });
});
```

- [ ] **Step 5: Implement persisted transitions, heartbeats, idempotent result, and DLQ**

```ts
// apps/worker/src/processors/job-runner.ts
import { jobEnvelopeSchema, type JobEnvelope } from '@aivoya/contracts';
import type { NodeConfig } from '@aivoya/config';
import {
  EventStore, QuotaService, jobQuotaOperationKeys,
  withTenantTransaction, type Prisma,
} from '@aivoya/database';
import { UnrecoverableError, type Job } from 'bullmq';
import type { EchoProcessor } from './echo.processor.js';
import { classifyJobError, JobExecutionError } from './job-errors.js';

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000';

export class JobRunner {
  private readonly events = new EventStore();

  constructor(
    private readonly processors: Map<string, EchoProcessor>,
    private readonly reliability: NodeConfig['reliability'],
    private readonly quota: QuotaService,
  ) {}

  async run(bullJob: Job<JobEnvelope>): Promise<void> {
    const envelope = jobEnvelopeSchema.parse(bullJob.data);
    const context = { tenantId: envelope.tenantId, actorId: SYSTEM_ACTOR_ID, requestId: crypto.randomUUID() };
    const attemptNumber = bullJob.attemptsMade + 1;
    const persisted = await withTenantTransaction(context, async (tx) => {
      const job = await tx.backgroundJob.findUniqueOrThrow({ where: { id: envelope.jobId } });
      if (job.generation !== envelope.generation || ['SUCCEEDED', 'DEAD', 'CANCELLED', 'BLOCKED'].includes(job.status)) return null;
      const updated = await tx.backgroundJob.update({
        where: { id: job.id },
        data: {
          status: 'RUNNING',
          startedAt: job.startedAt ?? new Date(),
          heartbeatAt: new Date(),
          progress: 0,
          resourceVersion: { increment: 1 },
        },
      });
      await this.events.append(tx, {
        tenantId: job.tenantId,
        visibility: 'TENANT',
        name: 'job.running',
        schemaVersion: 1,
        aggregateType: 'background_job',
        aggregateId: job.id,
        resourceVersion: updated.resourceVersion,
        publicPayload: { jobId: job.id, status: updated.status, attempt: attemptNumber },
        requestId: job.requestId,
        correlationId: job.correlationId ?? undefined,
        occurredAt: new Date(),
      });
      return job;
    });
    if (persisted === null) return;

    const processor = this.processors.get(envelope.type);
    if (!processor) return this.fail(envelope, persisted.requestId, persisted.correlationId, attemptNumber, persisted.maxAttempts,
      new JobExecutionError('JOB_TYPE_DISABLED', 'Job type is not enabled in this environment', false));

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(new JobExecutionError(
      'JOB_TIMEOUT', `JOB_TIMEOUT after ${this.reliability.jobTimeoutMs}ms`, true,
    )), this.reliability.jobTimeoutMs);
    const heartbeat = setInterval(() => {
      void withTenantTransaction(context, (tx) => tx.backgroundJob.updateMany({
        where: { id: envelope.jobId, generation: envelope.generation, status: 'RUNNING' },
        data: { heartbeatAt: new Date() },
      })).catch(() => undefined);
    }, this.reliability.jobHeartbeatMs);

    try {
      const result = await processor.execute(persisted.input, {
        signal: controller.signal,
        reportProgress: (progress) => this.progress(envelope, persisted.requestId, persisted.correlationId, progress),
      });
      controller.signal.throwIfAborted();
      await withTenantTransaction(context, async (tx) => {
        const quotaKeys = jobQuotaOperationKeys(envelope.jobId, envelope.generation);
        await this.quota.commit(tx, context, {
          operationKey: quotaKeys.commit,
          reserveOperationKey: quotaKeys.reserve,
        });
        await tx.echoJobResult.upsert({
          where: { backgroundJobId: envelope.jobId },
          create: {
            tenantId: envelope.tenantId,
            backgroundJobId: envelope.jobId,
            echoed: result.echoed,
            completedAt: new Date(result.completedAt),
          },
          update: {},
        });
        const changed = await tx.backgroundJob.updateMany({
          where: { id: envelope.jobId, generation: envelope.generation, status: 'RUNNING' },
          data: {
            status: 'SUCCEEDED', result, progress: 100, finishedAt: new Date(), heartbeatAt: new Date(),
            attemptCount: { increment: 1 }, resourceVersion: { increment: 1 }, errorCode: null, errorMessage: null,
          },
        });
        await this.appendAttempt(tx, envelope, attemptNumber, 'SUCCEEDED', null);
        if (changed.count === 1) {
          const job = await tx.backgroundJob.findUniqueOrThrow({ where: { id: envelope.jobId } });
          await this.events.append(tx, this.eventInput(job, 'job.succeeded', { jobId: job.id, status: job.status, result }));
        }
      });
    } catch (caught) {
      const reason = controller.signal.aborted ? controller.signal.reason : caught;
      await this.fail(envelope, persisted.requestId, persisted.correlationId, attemptNumber, persisted.maxAttempts, reason);
    } finally {
      clearTimeout(timeout);
      clearInterval(heartbeat);
    }
  }

  private async progress(envelope: JobEnvelope, requestId: string, correlationId: string | null, progress: number) {
    const context = { tenantId: envelope.tenantId, actorId: SYSTEM_ACTOR_ID, requestId: crypto.randomUUID() };
    await withTenantTransaction(context, async (tx) => {
      const job = await tx.backgroundJob.update({
        where: { id: envelope.jobId },
        data: { progress, heartbeatAt: new Date(), resourceVersion: { increment: 1 } },
      });
      await this.events.append(tx, this.eventInput(job, 'job.progress', { jobId: job.id, progress }));
    });
  }

  private async fail(envelope: JobEnvelope, requestId: string, correlationId: string | null,
    attemptNumber: number, maxAttempts: number, caught: unknown): Promise<never> {
    const classified = classifyJobError(caught);
    const terminal = !classified.retryable || attemptNumber >= maxAttempts;
    const context = { tenantId: envelope.tenantId, actorId: SYSTEM_ACTOR_ID, requestId: crypto.randomUUID() };
    await withTenantTransaction(context, async (tx) => {
      await this.appendAttempt(tx, envelope, attemptNumber, terminal ? 'DEAD' : 'RETRY', classified);
      if (terminal) {
        const quotaKeys = jobQuotaOperationKeys(envelope.jobId, envelope.generation);
        await this.quota.release(tx, context, {
          operationKey: quotaKeys.release,
          reserveOperationKey: quotaKeys.reserve,
        });
      }
      const job = await tx.backgroundJob.update({
        where: { id: envelope.jobId },
        data: {
          status: terminal ? 'DEAD' : 'QUEUED',
          attemptCount: { increment: 1 },
          errorCode: classified.code,
          errorMessage: classified.safeMessage,
          finishedAt: terminal ? new Date() : null,
          resourceVersion: { increment: 1 },
        },
      });
      if (terminal) {
        await tx.deadLetterEntry.create({ data: {
          tenantId: envelope.tenantId,
          backgroundJobId: envelope.jobId,
          generation: envelope.generation,
          reasonCode: classified.code,
          errorClass: caught instanceof Error ? caught.name : 'UnknownError',
          safeError: { code: classified.code, message: classified.safeMessage },
        } });
        await this.events.append(tx, this.eventInput(job, 'job.failed', {
          jobId: job.id, status: job.status, errorCode: classified.code,
        }));
      }
    });
    if (terminal) throw new UnrecoverableError(`${classified.code}: ${classified.safeMessage}`);
    throw new Error(`${classified.code}: ${classified.safeMessage}`);
  }

  private appendAttempt(tx: Prisma.TransactionClient, envelope: JobEnvelope, attempt: number, outcome: string, error: ReturnType<typeof classifyJobError> | null) {
    return tx.jobAttempt.createMany({ data: [{
      tenantId: envelope.tenantId,
      backgroundJobId: envelope.jobId,
      generation: envelope.generation,
      attemptNumber: attempt,
      workerId: process.env.HOSTNAME ?? `worker-${process.pid}`,
      startedAt: new Date(),
      finishedAt: new Date(),
      outcome,
      errorClass: error ? 'JobExecutionError' : null,
      errorCode: error?.code,
      errorMessage: error?.safeMessage,
      durationMs: 0,
    }], skipDuplicates: true });
  }

  private eventInput(job: { tenantId: string; id: string; resourceVersion: number; requestId: string; correlationId: string | null }, name: 'job.progress' | 'job.succeeded' | 'job.failed', publicPayload: Record<string, string | number | object>) {
    return {
      tenantId: job.tenantId,
      visibility: 'TENANT' as const,
      name,
      schemaVersion: 1 as const,
      aggregateType: 'background_job' as const,
      aggregateId: job.id,
      resourceVersion: job.resourceVersion,
      publicPayload,
      requestId: job.requestId,
      correlationId: job.correlationId ?? undefined,
      occurredAt: new Date(),
    };
  }
}
```

Configure BullMQ's processor Worker in `apps/worker/src/roles.ts` with `concurrency: config.reliability.workerConcurrency`, call `queue.setGlobalConcurrency(config.reliability.workerGlobalConcurrency)`, reject local concurrency above the configured global value, construct `JobRunner(registry, config.reliability, new QuotaService())`, and set `settings.backoffStrategy` to `retryDelay(attemptsMade)`. The processor callback is exactly `(job) => runner.run(job)`.

- [ ] **Step 6: Run Worker execution, production-registry, and type checks**

Run: `npm run test:integration -w @aivoya/worker -- job-runner.integration.test.ts && npm run test -w @aivoya/worker -- processor-registry.test.ts && npm run typecheck -w @aivoya/worker`

Expected: all commands exit `0`; integration test reports `6 passed`; the quota bucket moves reserve→used only once on duplicate success, terminal failures release only once, retryable nonterminal failures retain the reserve, configured `75ms/20ms/2 attempts` are observed, and registry test proves production has no `system.test.echo.v1` processor.

- [ ] **Step 7: Commit Worker execution policy**

```bash
git add apps/worker/src/processors apps/worker/src/roles.ts
git commit -m "feat(worker): persist retries timeouts and dead letters"
```

### Task 9: Reconciler and audited manual recovery

**Files:**
- Create: `apps/worker/src/reconciler/job-reconciler.ts`
- Create: `apps/worker/src/reconciler/job-reconciler.integration.test.ts`
- Modify: `apps/worker/src/roles.ts`
- Create: `apps/api/src/system-jobs/job-recovery.service.ts`
- Create: `apps/api/src/system-jobs/system-jobs.controller.ts`
- Create: `apps/api/src/system-jobs/system-jobs.module.ts`
- Create: `apps/api/src/system-jobs/job-recovery.e2e.test.ts`
- Modify: `apps/api/src/app.module.ts`

**Interfaces:**
- Consumes: BullMQ `Queue`, active-tenant catalog, `withTenantTransaction`, `OutboxStore`, `EventStore`, `IdempotentCommandService`, Phase 0B `QuotaService.reserve`, `AuditService.append(tx, context, input)`, and `NodeConfig.reliability`.
- Produces: `JobReconciler.tick(): Promise<ReconcileSummary>`, `JobReconciler.run(signal): Promise<void>`, `JobRecoveryService.retry(...)`, and `POST /api/v1/system/jobs/:id/retry` guarded by `job.recover`.

- [ ] **Step 1: Write failing recovery tests**

```ts
// apps/worker/src/reconciler/job-reconciler.integration.test.ts
import { describe, expect, it } from 'vitest';
import { createWorkerIntegrationFixture } from '../testing/worker-integration-fixture.js';

describe('JobReconciler', () => {
  it('requeues PostgreSQL nonterminal jobs after Redis is flushed', async () => {
    const fixture = await createWorkerIntegrationFixture();
    const job = await fixture.seedQueuedEchoJob();
    await fixture.redis.flushdb();
    await expect(fixture.reconciler.tick()).resolves.toMatchObject({ rebuilt: 1 });
    await fixture.dispatcher.tick();
    expect(await fixture.queue.getJob(`${job.id}-${job.generation}`)).not.toBeNull();
    await fixture.close();
  });

  it('repairs a RUNNING job with a stale heartbeat and no BullMQ job', async () => {
    const fixture = await createWorkerIntegrationFixture();
    const job = await fixture.seedStaleRunningEchoJob({ heartbeatAgeMs: 91_000 });
    await expect(fixture.reconciler.tick()).resolves.toMatchObject({ stale: 1, rebuilt: 1 });
    await expect(fixture.readJob(job)).resolves.toMatchObject({ status: 'QUEUED' });
    await fixture.close();
  });

  it('uses configured stale and reconcile intervals', async () => {
    const fixture = await createWorkerIntegrationFixture({
      reliability: { jobStaleAfterMs: 25, reconcileIntervalMs: 7 },
    });
    const job = await fixture.seedStaleRunningEchoJob({ heartbeatAgeMs: 26 });
    await expect(fixture.reconciler.tick()).resolves.toMatchObject({ stale: 1, rebuilt: 1 });
    const sleeper = fixture.observeReconcilerSleeps();
    await fixture.runReconcilerIterations(2);
    expect(sleeper.delays).toContain(7);
    await expect(fixture.readJob(job)).resolves.toMatchObject({ status: 'QUEUED' });
    await fixture.close();
  });
});
```

```ts
// apps/api/src/system-jobs/job-recovery.e2e.test.ts
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApiTestApp } from '../testing/create-api-test-app.js';

describe('manual job recovery', () => {
  it('increments generation once, retains DLQ, writes audit, and replays duplicate commands', async () => {
    const fixture = await createApiTestApp({ appEnv: 'development', systemTestModule: true });
    const cookie = await fixture.login({ permissions: ['job.recover'] });
    const job = await fixture.seedDeadEchoJob();
    const call = () => request(fixture.server)
      .post(`/api/v1/system/jobs/${job.id}/retry`)
      .set('Cookie', cookie)
      .set('Idempotency-Key', 'recover-once')
      .send({ reason: 'operator verified provider recovery' })
      .expect(202);
    const first = await call();
    const second = await call();
    expect(first.body).toEqual({ jobId: job.id, generation: 1, status: 'ACCEPTED' });
    expect(second.body).toEqual(first.body);
    expect(await fixture.countDeadLetters(job.id)).toBe(1);
    expect(await fixture.countRecoveryAudits(job.id)).toBe(1);
    expect(await fixture.countPendingOutbox(job.id, 1)).toBe(1);
    await expect(fixture.readTestJobQuota()).resolves.toMatchObject({ used: 0n, reserved: 1n });
    await expect(fixture.readUsageLedger(job.id, 1)).resolves.toEqual([
      { action: 'RESERVE', operationKey: `job:${job.id}:g1:reserve`, amount: 1n },
    ]);
    await fixture.close();
  });
});
```

- [ ] **Step 2: Run focused tests and verify recovery modules are missing**

Run: `npm run test:integration -w @aivoya/worker -- job-reconciler.integration.test.ts && npm run test:integration -w @aivoya/api -- job-recovery.e2e.test.ts`

Expected: both commands FAIL with missing reconciler or recovery service modules.

- [ ] **Step 3: Implement 60-second reconciliation of missing queue jobs and stale heartbeats**

```ts
// apps/worker/src/reconciler/job-reconciler.ts
import { withTenantTransaction } from '@aivoya/database';
import type { JobEnvelope } from '@aivoya/contracts';
import type { NodeConfig } from '@aivoya/config';
import type { Queue } from 'bullmq';
import type { TenantCatalog } from '../outbox/outbox-dispatcher.js';

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000';

export class JobReconciler {
  constructor(private readonly queue: Queue<JobEnvelope>, private readonly tenants: TenantCatalog,
    private readonly reliability: NodeConfig['reliability']) {}

  async tick(): Promise<{ inspected: number; rebuilt: number; stale: number }> {
    const summary = { inspected: 0, rebuilt: 0, stale: 0 };
    for (const tenantId of await this.tenants.listActiveTenantIds()) {
      const context = { tenantId, actorId: SYSTEM_ACTOR_ID, requestId: crypto.randomUUID() };
      const jobs = await withTenantTransaction(context, (tx) => tx.backgroundJob.findMany({
        where: { status: { in: ['ACCEPTED', 'QUEUED', 'RUNNING'] } },
        orderBy: { updatedAt: 'asc' },
        take: 500,
      }));
      for (const job of jobs) {
        summary.inspected += 1;
        const bullJob = await this.queue.getJob(`${job.id}-${job.generation}`);
        const heartbeatStale = job.status === 'RUNNING'
          && (job.heartbeatAt?.getTime() ?? 0) < Date.now() - this.reliability.jobStaleAfterMs;
        if (bullJob !== undefined || (job.status === 'RUNNING' && !heartbeatStale)) continue;
        await withTenantTransaction(context, async (tx) => {
          if (heartbeatStale) {
            await tx.backgroundJob.updateMany({
              where: { id: job.id, generation: job.generation, status: 'RUNNING' },
              data: { status: 'QUEUED', errorCode: 'WORKER_HEARTBEAT_EXPIRED', resourceVersion: { increment: 1 } },
            });
            summary.stale += 1;
          }
          const reset = await tx.outboxEvent.updateMany({
            where: {
              backgroundJobId: job.id,
              dedupeKey: `job:${job.id}:${job.generation}`,
              status: { in: ['DISPATCHED', 'PENDING', 'CLAIMED'] },
            },
            data: { status: 'PENDING', availableAt: new Date(), leaseOwner: null, leaseUntil: null },
          });
          if (reset.count === 1) summary.rebuilt += 1;
        });
      }
    }
    return summary;
  }

  async run(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      await this.tick();
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, this.reliability.reconcileIntervalMs);
        signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
      });
    }
  }
}
```

- [ ] **Step 4: Implement idempotent, permission-gated, audited recovery**

```ts
// apps/api/src/system-jobs/job-recovery.service.ts
import { Inject, Injectable } from '@nestjs/common';
import type { NodeConfig } from '@aivoya/config';
import {
  AuditService, EventStore, IdempotentCommandService, OutboxStore, QuotaService,
  TEST_JOB_ENTITLEMENT_KEY, TEST_JOB_PERIOD_KEY, TEST_JOB_QUOTA_AMOUNT,
  jobQuotaOperationKeys, sha256,
} from '@aivoya/database';
import type { AuthContext } from '../auth/auth-context.js';

export const SYSTEM_JOBS_NODE_CONFIG = Symbol('SYSTEM_JOBS_NODE_CONFIG');

@Injectable()
export class JobRecoveryService {
  private readonly outbox: OutboxStore;

  constructor(
    private readonly idempotency: IdempotentCommandService,
    private readonly audit: AuditService,
    private readonly events: EventStore,
    private readonly quota: QuotaService,
    @Inject(SYSTEM_JOBS_NODE_CONFIG) config: NodeConfig,
  ) {
    const reliable = config.reliability;
    this.outbox = new OutboxStore({
      batchSize: reliable.outboxBatchSize,
      leaseMs: reliable.outboxLeaseMs,
      maxAttempts: reliable.outboxMaxAttempts,
      maxAgeMs: reliable.outboxMaxAgeHours * 60 * 60 * 1_000,
      maxDelayMs: reliable.outboxMaxDelayMs,
    });
  }

  retry(auth: AuthContext, requestId: string, key: string | undefined, jobId: string, reason: string) {
    const context = { tenantId: auth.tenantId, actorId: auth.actorId, requestId };
    return this.idempotency.execute({
      context,
      scope: `POST /api/v1/system/jobs/${jobId}/retry`,
      idempotencyKey: key,
      method: 'POST',
      routeTemplate: '/api/v1/system/jobs/:id/retry',
      contentType: 'application/json',
      body: { reason },
    }, async (tx) => {
      const current = await tx.backgroundJob.findUniqueOrThrow({ where: { id: jobId } });
      if (!['DEAD', 'BLOCKED'].includes(current.status)) throw Object.assign(new Error('Job is not recoverable'), { code: 'JOB_NOT_RECOVERABLE', statusCode: 409 });
      const generation = current.generation + 1;
      const quotaKeys = jobQuotaOperationKeys(jobId, generation);
      await this.quota.reserve(tx, context, {
        entitlementKey: TEST_JOB_ENTITLEMENT_KEY,
        periodKey: TEST_JOB_PERIOD_KEY,
        amount: TEST_JOB_QUOTA_AMOUNT,
        operationKey: quotaKeys.reserve,
      });
      const job = await tx.backgroundJob.update({
        where: { id: jobId },
        data: {
          generation,
          status: 'ACCEPTED',
          attemptCount: 0,
          progress: 0,
          result: undefined,
          errorCode: null,
          errorMessage: null,
          startedAt: null,
          finishedAt: null,
          heartbeatAt: null,
          resourceVersion: { increment: 1 },
        },
      });
      await this.outbox.enqueue(tx, {
        tenantId: job.tenantId,
        backgroundJobId: job.id,
        eventType: job.type,
        schemaVersion: 1,
        aggregateType: 'background_job',
        aggregateId: job.id,
        dedupeKey: `job:${job.id}:${generation}`,
        internalPayload: { jobId: job.id, tenantId: job.tenantId, generation, type: job.type, schemaVersion: 1 },
        publicPayload: {},
      });
      await this.events.append(tx, {
        tenantId: job.tenantId, visibility: 'TENANT', name: 'job.accepted', schemaVersion: 1,
        aggregateType: 'background_job', aggregateId: job.id, resourceVersion: job.resourceVersion,
        publicPayload: { jobId: job.id, status: job.status, generation }, requestId,
        actorId: auth.actorId, occurredAt: new Date(),
      });
      await this.audit.append(tx, context, {
        action: 'background_job.manual_retry',
        resourceType: 'background_job',
        resourceId: job.id,
        before: { status: current.status, generation: current.generation },
        after: { status: job.status, generation, reasonHash: sha256(reason) },
        outcome: 'SUCCESS',
      });
      return { statusCode: 202, body: { jobId: job.id, generation, status: 'ACCEPTED' as const } };
    });
  }
}
```

```ts
// apps/api/src/system-jobs/system-jobs.controller.ts
import { Body, Controller, Headers, HttpCode, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import type { Request, Response } from 'express';
import type { AuthContext } from '../auth/auth-context.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { requirePermission } from '../auth/require-permission.js';
import { SessionAuthGuard } from '../auth/session-auth.guard.js';
import { TenantGuard } from '../auth/tenant.guard.js';
import { JobRecoveryService } from './job-recovery.service.js';

const retryBody = z.object({ reason: z.string().min(10).max(500) }).strict();
type AuthenticatedRequest = Request & { auth: AuthContext; requestId: string };

@Controller('system/jobs')
@UseGuards(SessionAuthGuard, TenantGuard, PermissionGuard)
export class SystemJobsController {
  constructor(private readonly recovery: JobRecoveryService) {}
  @Post(':id/retry') @HttpCode(202) @requirePermission('job.recover')
  async retry(@Req() req: AuthenticatedRequest, @Res({ passthrough: true }) res: Response,
    @Param('id') id: string, @Headers('idempotency-key') key: string | undefined, @Body() raw: unknown) {
    const result = await this.recovery.retry(req.auth, req.requestId, key, id, retryBody.parse(raw).reason);
    if (result.replayed) res.setHeader('Idempotency-Replayed', 'true');
    return result.body;
  }
}
```

```ts
// apps/api/src/system-jobs/system-jobs.module.ts
import { type DynamicModule, Module } from '@nestjs/common';
import type { NodeConfig } from '@aivoya/config';
import { AuditService, EventStore, IdempotentCommandService, QuotaService } from '@aivoya/database';
import { JobRecoveryService, SYSTEM_JOBS_NODE_CONFIG } from './job-recovery.service.js';
import { SystemJobsController } from './system-jobs.controller.js';

@Module({})
export class SystemJobsModule {
  static register(config: NodeConfig): DynamicModule {
    return {
      module: SystemJobsModule,
      controllers: [SystemJobsController],
      providers: [
        AuditService, EventStore, IdempotentCommandService, QuotaService, JobRecoveryService,
        { provide: SYSTEM_JOBS_NODE_CONFIG, useValue: config },
      ],
    };
  }
}
```

Register `SystemJobsModule.register(config)` unconditionally in `apps/api/src/app.module.ts`; unlike `SystemTestModule`, recovery exists in production. Map `WORKER_ROLES=reconciler` to `reconciler.run(signal)` in `apps/worker/src/roles.ts`.

- [ ] **Step 5: Run recovery tests and type checks**

Run: `npm run test:integration -w @aivoya/worker -- job-reconciler.integration.test.ts && npm run test:integration -w @aivoya/api -- job-recovery.e2e.test.ts && npm run typecheck -w @aivoya/worker && npm run typecheck -w @aivoya/api`

Expected: all commands exit `0`; Worker reports `3 passed`; API reports `1 passed`; duplicate recovery produces one generation increment, one generation-scoped quota reservation/ledger row, one Outbox row, and one audit row.

- [ ] **Step 6: Commit reconciliation and manual recovery**

```bash
git add apps/worker/src/reconciler apps/worker/src/roles.ts apps/api/src/system-jobs apps/api/src/app.module.ts
git commit -m "feat(jobs): reconcile and recover durable jobs"
```

### Task 10: Resumable LISTEN-plus-replay SSE with limits and session revalidation

**Files:**
- Modify: `packages/database/src/events/event-store.ts`
- Create: `apps/api/src/events/pg-event-listener.ts`
- Create: `apps/api/src/events/sse-connection-registry.ts`
- Create: `apps/api/src/events/sse-writer.ts`
- Create: `apps/api/src/events/sse-stream.service.ts`
- Create: `apps/api/src/events/events.controller.ts`
- Create: `apps/api/src/events/events.module.ts`
- Create: `apps/api/src/events/events.e2e.test.ts`
- Modify: `apps/api/src/app.module.ts`

**Interfaces:**
- Consumes: `EventStore.replay/bounds`, `withTenantTransaction`, Phase 0B `SessionService.authenticate(token)`, trusted `AuthContext`, PostgreSQL `pg.Client`, Express `Response`, and `NodeConfig.reliability`.
- Produces: authenticated `GET /api/v1/events`, `PgEventListener.open(signal)`, `SseConnectionRegistry.acquire(actorId, tenantId)`, and `SseStreamService.stream(input): Promise<void>`.

- [ ] **Step 1: Write failing SSE behavior tests**

```ts
// apps/api/src/events/events.e2e.test.ts
import { describe, expect, it } from 'vitest';
import { createApiTestApp } from '../testing/create-api-test-app.js';

describe('GET /api/v1/events', () => {
  it('replays after Last-Event-ID then receives a concurrently committed event once', async () => {
    const fixture = await createApiTestApp({ appEnv: 'development', systemTestModule: true });
    const actor = await fixture.loginActor();
    const prior = await fixture.appendJobEvent(actor, 'job.accepted');
    const stream = await fixture.openSse(actor.cookie, { lastEventId: String(prior.streamId - 1n) });
    expect(await stream.nextEvent()).toMatchObject({ id: String(prior.streamId), event: 'job.accepted' });
    const live = await fixture.appendJobEvent(actor, 'job.queued');
    expect(await stream.nextEvent()).toMatchObject({ id: String(live.streamId), event: 'job.queued' });
    await stream.close();
    await fixture.close();
  });

  it('rejects mismatched, expired, and oversized cursors with defined responses', async () => {
    const fixture = await createApiTestApp({ appEnv: 'development' });
    const actor = await fixture.loginActor();
    await fixture.expectSse(actor.cookie, { lastEventId: '2', cursor: '3' }, 400, 'EVENT_CURSOR_MISMATCH');
    await fixture.seedExpiredCursor(actor);
    await fixture.expectSse(actor.cookie, { lastEventId: '1' }, 409, 'EVENT_CURSOR_EXPIRED');
    await fixture.seedVisibleEvents(actor, 10_001);
    await fixture.expectSse(actor.cookie, { lastEventId: '0' }, 409, 'EVENT_BACKLOG_TOO_LARGE');
    await fixture.close();
  });

  it('does not leak another tenant and closes after membership revocation', async () => {
    const fixture = await createApiTestApp({ appEnv: 'development', sessionRevalidateMs: 50 });
    const [a, b] = await fixture.loginTwoTenants();
    const stream = await fixture.openSse(a.cookie, {});
    await fixture.appendJobEvent(b, 'job.succeeded');
    await expect(stream.nextEvent({ timeoutMs: 100 })).rejects.toThrow(/timeout/);
    await fixture.revokeMembership(a);
    await expect(stream.waitForClose({ timeoutMs: 200 })).resolves.toBe(true);
    await fixture.close();
  });

  it('enforces per-actor, tenant, instance, and slow-writer limits', async () => {
    const fixture = await createApiTestApp({ appEnv: 'development', sseLimits: { actor: 1, tenant: 2, instance: 2 } });
    const actor = await fixture.loginActor();
    const first = await fixture.openSse(actor.cookie, {});
    await fixture.expectSse(actor.cookie, {}, 429, 'SSE_CONNECTION_LIMIT');
    await fixture.makeWriterExceed({ frames: 257, bytes: 1_048_577, blockedMs: 10_001 });
    await expect(first.waitForClose()).resolves.toBe(true);
    await fixture.close();
  });

  it('honors configured replay, heartbeat, lifetime, session, idle, and buffer limits', async () => {
    const fixture = await createApiTestApp({
      appEnv: 'development',
      reliability: {
        eventBatchSize: 2, eventMaxReplay: 3, sseHeartbeatMs: 12,
        sseMaxLifetimeMs: 120, sseSessionRevalidateMs: 13, sseSlowClientMs: 14,
        sseMaxBufferedFrames: 4, sseMaxBufferedBytes: 512, sseIdlePollMs: 15,
        sseUserLimit: 1, sseTenantLimit: 2, sseInstanceLimit: 3,
      },
    });
    const actor = await fixture.loginActor();
    await fixture.seedVisibleEvents(actor, 4);
    await fixture.expectSse(actor.cookie, { lastEventId: '0' }, 409, 'EVENT_BACKLOG_TOO_LARGE');
    expect(fixture.observedSseConfiguration()).toMatchObject({
      batchSize: 2, maxReplay: 3, heartbeatMs: 12, lifetimeMs: 120,
      sessionRevalidateMs: 13, slowClientMs: 14, maxBufferedFrames: 4,
      maxBufferedBytes: 512, idlePollMs: 15,
      connectionLimits: { actor: 1, tenant: 2, instance: 3 },
    });
    await fixture.close();
  });
});
```

- [ ] **Step 2: Run the SSE tests and verify the endpoint is missing**

Run: `npm run test:integration -w @aivoya/api -- events.e2e.test.ts`

Expected: FAIL because `/api/v1/events` returns `404` and event streaming modules are missing.

- [ ] **Step 3: Add visible backlog counting and a dedicated PostgreSQL listener**

Add this method to `EventStore` in `packages/database/src/events/event-store.ts`:

```ts
async countVisibleAfter(tx: Prisma.TransactionClient, query: { tenantId: string; actorId: string; after: bigint }): Promise<number> {
  return tx.systemEvent.count({
    where: {
      tenantId: query.tenantId,
      streamId: { gt: query.after },
      expiresAt: { gt: new Date() },
      OR: [{ visibility: 'TENANT' }, { visibility: 'ACTOR', targetActorId: query.actorId }],
    },
  });
}
```

```ts
// apps/api/src/events/pg-event-listener.ts
import { Client } from 'pg';

export class PgEventListener {
  constructor(private readonly databaseUrl: string) {}

  async open(signal: AbortSignal) {
    const client = new Client({ connectionString: this.databaseUrl, application_name: 'aivoya-api-sse-listener' });
    await client.connect();
    await client.query('LISTEN aivoya_system_events');
    let wake: (() => void) | undefined;
    client.on('notification', () => { wake?.(); wake = undefined; });
    const close = async () => { wake?.(); wake = undefined; await client.end(); };
    signal.addEventListener('abort', () => { void close(); }, { once: true });
    return {
      wait: () => new Promise<void>((resolve) => { wake = resolve; }),
      close,
    };
  }
}
```

- [ ] **Step 4: Implement connection accounting and bounded writes**

```ts
// apps/api/src/events/sse-connection-registry.ts
import type { NodeConfig } from '@aivoya/config';

export class SseConnectionRegistry {
  private readonly actors = new Map<string, number>();
  private readonly tenants = new Map<string, number>();
  private instance = 0;
  private readonly limits: { actor: number; tenant: number; instance: number };

  constructor(reliability: NodeConfig['reliability']) {
    this.limits = {
      actor: reliability.sseUserLimit,
      tenant: reliability.sseTenantLimit,
      instance: reliability.sseInstanceLimit,
    };
  }

  acquire(actorId: string, tenantId: string): () => void {
    if ((this.actors.get(actorId) ?? 0) >= this.limits.actor
      || (this.tenants.get(tenantId) ?? 0) >= this.limits.tenant
      || this.instance >= this.limits.instance) {
      throw Object.assign(new Error('SSE connection limit reached'), { statusCode: 429, code: 'SSE_CONNECTION_LIMIT' });
    }
    this.actors.set(actorId, (this.actors.get(actorId) ?? 0) + 1);
    this.tenants.set(tenantId, (this.tenants.get(tenantId) ?? 0) + 1);
    this.instance += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.actors.set(actorId, this.actors.get(actorId)! - 1);
      this.tenants.set(tenantId, this.tenants.get(tenantId)! - 1);
      this.instance -= 1;
    };
  }
}
```

```ts
// apps/api/src/events/sse-writer.ts
import type { Response } from 'express';
import type { SystemEventEnvelope } from '@aivoya/contracts';
import type { NodeConfig } from '@aivoya/config';

export class SseWriter {
  private queuedFrames = 0;
  constructor(private readonly response: Response, private readonly reliability: NodeConfig['reliability']) {}

  async event(value: SystemEventEnvelope): Promise<void> {
    const frame = `id: ${value.streamId}\nevent: ${value.name}\ndata: ${JSON.stringify(value)}\n\n`;
    this.queuedFrames += 1;
    if (this.queuedFrames > this.reliability.sseMaxBufferedFrames
      || this.response.writableLength + Buffer.byteLength(frame) > this.reliability.sseMaxBufferedBytes) {
      throw new Error('SSE_BACKPRESSURE_LIMIT');
    }
    const writable = this.response.write(frame);
    if (!writable) await this.waitForDrain();
    this.queuedFrames -= 1;
  }

  heartbeat() { this.response.write(`: heartbeat ${Date.now()}\n\n`); }

  private async waitForDrain(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('SSE_SLOW_CLIENT')), this.reliability.sseSlowClientMs);
      this.response.once('drain', () => { clearTimeout(timer); resolve(); });
      this.response.once('close', () => { clearTimeout(timer); reject(new Error('SSE_CLOSED')); });
    });
  }
}
```

- [ ] **Step 5: Implement listen-first replay, heartbeat, lifetime, and session checks**

```ts
// apps/api/src/events/sse-stream.service.ts
import { EventStore, withTenantTransaction } from '@aivoya/database';
import type { SystemEventEnvelope } from '@aivoya/contracts';
import type { NodeConfig } from '@aivoya/config';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth-context.js';
import { SessionService } from '../auth/session.service.js';
import { PgEventListener } from './pg-event-listener.js';
import { SseConnectionRegistry } from './sse-connection-registry.js';
import { SseWriter } from './sse-writer.js';

export class SseStreamService {
  private readonly store = new EventStore();
  constructor(private readonly listener: PgEventListener, private readonly sessions: SessionService,
    private readonly registry: SseConnectionRegistry, private readonly reliability: NodeConfig['reliability']) {}

  async stream(input: { auth: AuthContext; sessionToken: string; cursor: bigint; response: Response; signal: AbortSignal }) {
    const release = this.registry.acquire(input.auth.actorId, input.auth.tenantId);
    const subscription = await this.listener.open(input.signal); // LISTEN completes before the first replay query.
    const context = { tenantId: input.auth.tenantId, actorId: input.auth.actorId, requestId: crypto.randomUUID() };
    const preflight = await withTenantTransaction(context, async (tx) => ({
      bounds: await this.store.bounds(tx, input.auth.tenantId),
      count: await this.store.countVisibleAfter(tx, { tenantId: input.auth.tenantId, actorId: input.auth.actorId, after: input.cursor }),
    }));
    if (input.cursor > 0n && preflight.bounds.oldest !== null && input.cursor < preflight.bounds.oldest - 1n)
      throw Object.assign(new Error('Event cursor expired'), { statusCode: 409, code: 'EVENT_CURSOR_EXPIRED' });
    if (preflight.count > this.reliability.eventMaxReplay)
      throw Object.assign(new Error(`Event backlog exceeds ${this.reliability.eventMaxReplay}`), { statusCode: 409, code: 'EVENT_BACKLOG_TOO_LARGE' });

    input.response.status(200).set({
      'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
    }).flushHeaders();
    const writer = new SseWriter(input.response, this.reliability);
    let cursor = input.cursor;
    let lastSessionCheck = Date.now();
    const heartbeat = setInterval(() => writer.heartbeat(), this.reliability.sseHeartbeatMs);
    const lifetime = setTimeout(() => input.response.end(), this.reliability.sseMaxLifetimeMs);
    try {
      while (!input.signal.aborted && !input.response.writableEnded) {
        let hadEvents = false;
        do {
          const page = await withTenantTransaction(context, (tx) => this.store.replay(tx, {
            tenantId: input.auth.tenantId, actorId: input.auth.actorId, after: cursor,
            limit: this.reliability.eventBatchSize,
          }));
          hadEvents = page.events.length > 0;
          for (const event of page.events) {
            const envelope: SystemEventEnvelope = {
              streamId: event.streamId.toString(), eventId: event.eventId, name: event.name,
              schemaVersion: event.schemaVersion, aggregateType: event.aggregateType,
              aggregateId: event.aggregateId, resourceVersion: event.resourceVersion,
              payload: event.publicPayload as Record<string, unknown>, occurredAt: event.occurredAt.toISOString(),
            };
            await writer.event(envelope);
            cursor = event.streamId;
          }
          if (!page.hasMore) break;
        } while (true);
        if (Date.now() - lastSessionCheck >= this.reliability.sseSessionRevalidateMs) {
          const principal = await this.sessions.authenticate(input.sessionToken);
          if (!principal || principal.tenantId !== input.auth.tenantId || principal.membershipId !== input.auth.membershipId) break;
          lastSessionCheck = Date.now();
        }
        if (!hadEvents) await Promise.race([
          subscription.wait(),
          new Promise((resolve) => setTimeout(resolve, this.reliability.sseIdlePollMs)),
        ]);
      }
    } finally {
      clearInterval(heartbeat); clearTimeout(lifetime); release(); await subscription.close();
      if (!input.response.writableEnded) input.response.end();
    }
  }
}
```

```ts
// apps/api/src/events/events.controller.ts
import { BadRequestException, Controller, Get, Query, Req, Res, UseGuards } from '@nestjs/common';
import { eventCursorSchema } from '@aivoya/contracts';
import type { Request, Response } from 'express';
import type { AuthContext } from '../auth/auth-context.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { SessionAuthGuard } from '../auth/session-auth.guard.js';
import { TenantGuard } from '../auth/tenant.guard.js';
import { SseStreamService } from './sse-stream.service.js';

type EventRequest = Request & { auth: AuthContext; sessionToken: string };
@Controller('events')
@UseGuards(SessionAuthGuard, TenantGuard, PermissionGuard)
export class EventsController {
  constructor(private readonly streams: SseStreamService) {}
  @Get()
  async events(@Req() req: EventRequest, @Res() res: Response, @Query('cursor') queryCursor?: string) {
    const headerCursor = typeof req.headers['last-event-id'] === 'string' ? req.headers['last-event-id'] : undefined;
    if (headerCursor && queryCursor && headerCursor !== queryCursor)
      throw new BadRequestException({ code: 'EVENT_CURSOR_MISMATCH' });
    const parsed = eventCursorSchema.safeParse(headerCursor ?? queryCursor ?? '0');
    if (!parsed.success) throw new BadRequestException({ code: 'EVENT_CURSOR_INVALID' });
    const controller = new AbortController();
    req.once('close', () => controller.abort());
    await this.streams.stream({ auth: req.auth, sessionToken: req.sessionToken, cursor: parsed.data, response: res, signal: controller.signal });
  }
}
```

Register `EventsModule` unconditionally in `apps/api/src/app.module.ts`. Its providers use `NodeConfig.databaseUrl`, singleton `SessionService`, and the same validated `NodeConfig.reliability` object for `SseConnectionRegistry`, `SseWriter`, and `SseStreamService`; no SSE/replay/backpressure constant may be re-declared in the API package.

- [ ] **Step 6: Run SSE tests and API typecheck**

Run: `npm run test:integration -w @aivoya/api -- events.e2e.test.ts && npm run typecheck -w @aivoya/api`

Expected: both commands exit `0`; Vitest reports `5 passed`; replay, isolation, cursor errors, revalidation, limits, backpressure, and every runtime override all pass.

- [ ] **Step 7: Commit resumable SSE**

```bash
git add packages/database/src/events/event-store.ts apps/api/src/events apps/api/src/app.module.ts
git commit -m "feat(api): add resumable tenant system events"
```

### Task 11: Process-level crash-window and fault-injection acceptance

**Files:**
- Create: `tests/integration/reliable-jobs/crash-windows.integration.test.ts`
- Create: `tests/integration/reliable-jobs/fault-process.ts`
- Create: `tests/integration/events/concurrent-sse-order.integration.test.ts`
- Modify: `tests/package.json`
- Modify: `package.json`
- Modify: `package-lock.json`

**Interfaces:**
- Consumes: real PostgreSQL 16, Redis 7, API process, Worker roles, `system.test.echo.v1`, deterministic BullMQ IDs, and the SSE test client.
- Produces: `npm run test:fault -w @aivoya/tests`, the required evidence for every documented crash window and concurrent SSE publication.

- [ ] **Step 1: Write failing process-level crash tests**

```ts
// tests/integration/reliable-jobs/crash-windows.integration.test.ts
import { afterEach, describe, expect, it } from 'vitest';
import { createPhaseZeroHarness } from '../support/phase-zero-harness.js';

describe('durable job crash windows', () => {
  const harnesses: Array<Awaited<ReturnType<typeof createPhaseZeroHarness>>> = [];
  afterEach(async () => { await Promise.all(harnesses.splice(0).map((harness) => harness.close())); });

  it('rolls back job, Outbox, event, and replay row when the command transaction crashes before commit', async () => {
    const harness = await createPhaseZeroHarness({ fault: 'api_before_command_commit' });
    harnesses.push(harness);
    const actor = await harness.login();
    await harness.createEcho(actor, 'before-commit', 'rollback').expect(500);
    await expect(harness.countCommandRows('before-commit')).resolves.toEqual({
      idempotency: 0, jobs: 0, outbox: 0, events: 0,
    });
    await harness.restartApiWithoutFault();
    await harness.createEcho(actor, 'before-commit', 'rollback').expect(202);
  });

  it('recovers when Dispatcher is killed after commit and before Redis publication', async () => {
    const harness = await createPhaseZeroHarness({ startDispatcher: false });
    harnesses.push(harness);
    const actor = await harness.login();
    const job = await harness.createEcho(actor, 'after-db-commit', 'dispatch me').expect(202);
    expect(await harness.queue.getJob(`${job.body.jobId}-0`)).toBeUndefined();
    await harness.startDispatcher();
    await expect.poll(() => harness.queue.getJob(`${job.body.jobId}-0`)).not.toBeUndefined();
  });

  it('deduplicates when Dispatcher dies after queue.add and before Outbox acknowledgement', async () => {
    const harness = await createPhaseZeroHarness({ dispatcherFault: 'pause_after_queue_add' });
    harnesses.push(harness);
    const actor = await harness.login();
    const job = await harness.createEcho(actor, 'after-redis-add', 'one queue row').expect(202);
    await harness.waitForFault('pause_after_queue_add');
    await harness.killRole('outbox', 'SIGKILL');
    await harness.advanceDatabaseClock(31_000);
    await harness.startDispatcher();
    await harness.waitForJobStatus(job.body.jobId, 'QUEUED');
    expect((await harness.queue.getJobs()).filter((item) => item.id === `${job.body.jobId}-0`)).toHaveLength(1);
  });

  it('recovers a killed Worker and does not duplicate the echo result', async () => {
    const harness = await createPhaseZeroHarness({ workerFault: 'pause_after_running' });
    harnesses.push(harness);
    const actor = await harness.login();
    const job = await harness.createEcho(actor, 'worker-kill', 'recover once').expect(202);
    await harness.waitForFault('pause_after_running');
    await harness.killRole('processors', 'SIGKILL');
    await harness.advanceDatabaseClock(91_000);
    await harness.runReconcilerOnce();
    await harness.startWorker();
    await harness.waitForJobStatus(job.body.jobId, 'SUCCEEDED');
    expect(await harness.countEchoResults(job.body.jobId)).toBe(1);
  });

  it('rebuilds nonterminal jobs after complete Redis loss', async () => {
    const harness = await createPhaseZeroHarness({ startWorker: false });
    harnesses.push(harness);
    const actor = await harness.login();
    const job = await harness.createEcho(actor, 'redis-loss', 'rebuild').expect(202);
    await harness.waitForJobStatus(job.body.jobId, 'QUEUED');
    await harness.redis.flushdb();
    await harness.runReconcilerOnce();
    await harness.runDispatcherOnce();
    await harness.startWorker();
    await harness.waitForJobStatus(job.body.jobId, 'SUCCEEDED');
    expect(await harness.countEchoResults(job.body.jobId)).toBe(1);
  });
});
```

```ts
// tests/integration/reliable-jobs/fault-process.ts
import { spawn, type ChildProcess } from 'node:child_process';

export function spawnFaultRole(input: { role: 'outbox' | 'processors' | 'reconciler'; fault?: string; env: NodeJS.ProcessEnv }) {
  const child = spawn(process.execPath, ['apps/worker/dist/main.js'], {
    env: { ...input.env, WORKER_ROLES: input.role, NODE_ENV: 'test', AIVOYA_FAULT_POINT: input.fault ?? '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return {
    child,
    waitForFault: (name: string) => waitForLine(child, `FAULT_POINT_REACHED ${name}`, 10_000),
  };
}

function waitForLine(child: ChildProcess, expected: string, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${expected}`)), timeoutMs);
    child.stdout!.on('data', (chunk: Buffer) => {
      if (chunk.toString('utf8').includes(expected)) { clearTimeout(timer); resolve(); }
    });
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`Fault role exited early: ${code}`)); });
  });
}
```

- [ ] **Step 2: Write the failing concurrent SSE order test**

```ts
// tests/integration/events/concurrent-sse-order.integration.test.ts
import { describe, expect, it } from 'vitest';
import { createPhaseZeroHarness } from '../support/phase-zero-harness.js';

describe('concurrent SSE ordering', () => {
  it('resumes after every observed cursor without a committed-event gap', async () => {
    const harness = await createPhaseZeroHarness();
    const actor = await harness.login();
    const stream = await harness.openSse(actor, 0n);
    await Promise.all(Array.from({ length: 100 }, (_, index) =>
      harness.appendConcurrentProgress(actor, index + 1)));
    const first = await stream.take(50);
    await stream.close();
    const resumed = await harness.openSse(actor, BigInt(first.at(-1)!.id));
    const second = await resumed.take(50);
    const ids = [...first, ...second].map((event) => BigInt(event.id));
    expect(new Set(ids).size).toBe(100);
    expect(ids.every((id, index) => index === 0 || id > ids[index - 1]!)).toBe(true);
    expect([...first, ...second].every((event) => event.tenantId === undefined)).toBe(true);
    await resumed.close();
    await harness.close();
  });
});
```

- [ ] **Step 3: Run the fault suite and verify at least one crash-window assertion fails**

Run: `npm run test:fault -w @aivoya/tests`

Expected: FAIL before harness fault hooks and role restart support are connected; the output names `api_before_command_commit`, `pause_after_queue_add`, or `pause_after_running`.

- [ ] **Step 4: Connect test-only fault hooks and the isolated fault script**

In the existing test harness, inject Task 7's `DispatchHook.afterQueueAdd` and Task 8's processor pause hook only when `NODE_ENV === 'test'`. `AIVOYA_FAULT_POINT` must be rejected during production configuration parsing. Configure `tests/package.json` with:

```json
{
  "name": "@aivoya/tests",
  "private": true,
  "type": "module",
  "scripts": {
    "test:fault": "vitest run integration/reliable-jobs/crash-windows.integration.test.ts integration/events/concurrent-sse-order.integration.test.ts --no-file-parallelism"
  }
}
```

Append `"tests"` to the root `workspaces` array and run `npm install` from the repository root so `npm run test:fault --workspace @aivoya/tests` resolves through the single root lockfile.

The hook implementation emits exactly `FAULT_POINT_REACHED <name>` to stdout, waits without a timeout, and is released only by process termination. It must not create marker files or write fault state to PostgreSQL.

- [ ] **Step 5: Run the complete Phase 0C evidence under Node 24**

Run:

```bash
node --version
npm run lint
npm run typecheck
npm run test
npm run test:integration
npm run test:fault -w @aivoya/tests
npm run build
```

Expected: Node prints `v24.x`; every command exits `0`; the fault suite reports `6 passed`; no unhandled rejection, open handle, duplicate echo result, cursor gap, or cross-tenant row appears.

- [ ] **Step 6: Verify production route and processor exclusion**

Run:

```bash
APP_ENV=production NODE_ENV=production DEV_LOGIN_ENABLED=false npm run test -w @aivoya/api -- src/system-test/test-jobs.e2e.test.ts
APP_ENV=production NODE_ENV=production npm run test -w @aivoya/worker -- processor-registry.test.ts
```

Expected: API assertions receive `404` for `POST /api/v1/dev/test-jobs` and `GET /api/v1/dev/test-jobs/:id`; Worker registry contains no `system.test.echo.v1` entry.

- [ ] **Step 7: Commit crash-window acceptance tests**

```bash
git add tests/integration/reliable-jobs tests/integration/events tests/package.json package.json package-lock.json
git commit -m "test(reliability): prove job and event crash recovery"
```

## Phase 0C Completion Evidence

Before handing the branch to Phase 0D, capture fresh output for:

```bash
npm run test -w @aivoya/contracts -- reliable-contracts.test.ts
npm run test:integration -w @aivoya/database -- idempotent-command.service.integration.test.ts outbox-store.integration.test.ts event-store.integration.test.ts
npm run test:integration -w @aivoya/worker -- outbox-dispatcher.integration.test.ts job-runner.integration.test.ts job-reconciler.integration.test.ts
npm run test:integration -w @aivoya/api -- test-jobs.e2e.test.ts job-recovery.e2e.test.ts events.e2e.test.ts
npm run test:fault -w @aivoya/tests
git status --short
```

Expected: every test exits `0`; the worktree is empty; repeated commands produce one job/result; Redis and process crashes recover; DLQ/manual retry retains history; SSE resumes without cursor gaps or tenant leakage.
