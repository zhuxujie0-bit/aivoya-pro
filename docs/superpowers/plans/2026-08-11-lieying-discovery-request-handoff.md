# Lieying Discovery Request Handoff Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the run-first `buyer.discovery.v1` handoff with an immutable request-first lifecycle that creates a canonical discovery run only after execution completes.

**Architecture:** A strict shared contract defines the durable discovery request. PostgreSQL accepts that request atomically with its BackgroundJob, Outbox row, and accepted event; the job carries only the request UUID. The worker validates and loads the request through an injected boundary, while D001–D005 remain unchanged except for an optional request link on persisted runs.

**Tech Stack:** TypeScript 5.9, Zod 4, Prisma 7/PostgreSQL 16, BullMQ durable jobs, Vitest 4, npm workspaces.

## Global Constraints

- Work only in `/Users/winstonsu/aivoya-pro/.worktrees/lieying-live-discovery-20260810` on `feat/lieying-live-discovery-20260810`.
- Preserve commit `7b8f159` and do not modify `20260810110000_discovery_persistence`.
- Keep legacy search, public HTTP routes, provider registration, CRM, leads, campaigns, outreach, and sends unchanged.
- Keep standalone D005 shadow orchestration capable of persisting request-less shadow runs.
- Never place provider credentials in a discovery request or background-job input.
- Add one forward PostgreSQL migration with forced RLS, tenant-leading foreign keys, append-only enforcement, and least-privilege grants.
- Use test-driven development and commit after every focused task passes.

---

## File Structure

- `packages/contracts/src/buyer-discovery-request.ts`: strict request/provider schemas and recursive secret-key rejection.
- `packages/database/src/discovery/discovery-request-store.ts`: request persistence, hydration, and execution-ownership checks.
- `packages/database/src/discovery/discovery-job-store.ts`: atomic request/job acceptance and replay.
- `packages/database/src/discovery/discovery-store.ts`: optional request binding for completed runs.
- `apps/worker/src/processors/buyer-discovery.processor.ts`: request-scoped durable processor.
- `apps/worker/src/discovery/buyer-discovery-request-execution.ts`: validated request loading and provider-neutral delegation.
- `apps/worker/src/discovery/buyer-discovery-shadow-persistence.ts`: optional durable-request binding without changing request-less shadow use.

---

### Task 1: Durable Discovery Request Contracts

**Files:**
- Create: `packages/contracts/src/buyer-discovery-request.ts`
- Create: `packages/contracts/src/__tests__/buyer-discovery-request-contracts.test.ts`
- Modify: `packages/contracts/src/jobs.ts:31-34`
- Modify: `packages/contracts/src/index.ts:1-25`

**Interfaces:**
- Consumes: Zod and existing job discriminators.
- Produces: `buyerDiscoveryRequestPayloadSchema`, `BuyerDiscoveryRequestPayload`, `buyerDiscoveryProviderRequestSchema`, and request-scoped `BuyerDiscoveryJobInput`.

- [ ] **Step 1: Write failing request-contract tests**

Use this valid fixture and add cases for duplicate provider identities, malformed fingerprints/timestamps/confidence, unknown providers, extra properties, and nested credential keys:

```ts
const VALID_REQUEST = {
  schemaVersion: 'buyer-discovery/request-v1',
  tenantId: '11111111-1111-4111-8111-111111111111',
  requestedAt: '2026-08-11T01:00:00.000Z',
  productProfile: { version: 'profile/1', fingerprint: 'a'.repeat(64) },
  searchStrategy: { version: 'buyer-search/1', fingerprint: 'b'.repeat(64) },
  providerRequests: [{
    providerId: 'importyeti',
    providerRequestId: 'iy-request-1',
    requestFingerprint: 'c'.repeat(64),
    requestedAt: '2026-08-11T01:00:00.000Z',
    sourceConfidence: 0.9,
    request: { product_description: 'industrial bearing', supplier_country: 'China' },
  }],
}

expect(buyerDiscoveryRequestPayloadSchema.parse(VALID_REQUEST)).toEqual(VALID_REQUEST)
expect(() => buyerDiscoveryRequestPayloadSchema.parse({
  ...VALID_REQUEST,
  providerRequests: [{ ...VALID_REQUEST.providerRequests[0], request: { nested: { apiKey: 'secret' } } }],
})).toThrow()
expect(buyerDiscoveryJobInputSchema.parse({ discoveryRequestId: REQUEST_ID }))
  .toEqual({ discoveryRequestId: REQUEST_ID })
expect(() => buyerDiscoveryJobInputSchema.parse({ discoveryRunId: RUN_ID })).toThrow()
```

- [ ] **Step 2: Run tests to verify RED**

Run: `npm test --workspace @aivoya/contracts -- buyer-discovery-request-contracts.test.ts jobs`

Expected: FAIL because the request schema does not exist and the job input still expects `discoveryRunId`.

- [ ] **Step 3: Implement the strict request schema**

Create these public shapes:

```ts
export const buyerDiscoveryProviderRequestSchema = z.object({
  providerId: z.enum(['importyeti', 'outscraper']),
  providerRequestId: z.string().trim().min(1).max(256),
  requestFingerprint: fingerprintSchema,
  requestedAt: dateTimeSchema,
  sourceConfidence: z.number().min(0).max(1),
  request: safeProviderPayloadSchema,
  sourceUri: z.string().url().max(2000).optional(),
  license: z.string().trim().min(1).max(4000).optional(),
}).strict()

export const buyerDiscoveryRequestPayloadSchema = z.object({
  schemaVersion: z.literal('buyer-discovery/request-v1'),
  tenantId: z.string().uuid(),
  requestedAt: dateTimeSchema,
  productProfile: versionFingerprintSchema,
  searchStrategy: versionFingerprintSchema,
  providerRequests: z.array(buyerDiscoveryProviderRequestSchema).min(1).max(20),
  tradeTimeline: z.object({
    additionWindowDays: z.number().int().positive().max(3650),
    inactivityThresholdDays: z.number().int().positive().max(3650),
  }).strict().optional(),
}).strict().superRefine(rejectDuplicateProviderRequests)
```

Implement `safeProviderPayloadSchema` with `z.json().superRefine(...)`. Recursively reject case-insensitive normalized keys matching `apiKey`, `token`, `secret`, `password`, `authorization`, `cookie`, `session`, `credential`, or `privateKey`. Do not reject ordinary values containing those words.

Change `buyerDiscoveryJobInputSchema` to a strict object containing only `discoveryRequestId: z.string().uuid()`. Keep `buyerDiscoveryJobResultSchema` unchanged and export the new module.

- [ ] **Step 4: Run focused validation**

Run:
- `npm test --workspace @aivoya/contracts -- buyer-discovery-request-contracts.test.ts jobs`
- `npm run typecheck --workspace @aivoya/contracts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/contracts/src/buyer-discovery-request.ts packages/contracts/src/__tests__/buyer-discovery-request-contracts.test.ts packages/contracts/src/jobs.ts packages/contracts/src/index.ts
git commit -m "feat(discovery): add durable request contracts"
```

---

### Task 2: Atomic Request and Durable Job Acceptance

**Files:**
- Modify: `packages/database/prisma/schema.prisma:224-254,515-551,980-1000`
- Create: `packages/database/prisma/migrations/20260811090000_buyer_discovery_requests/migration.sql`
- Create: `packages/database/src/discovery/discovery-request-store.ts`
- Modify: `packages/database/src/discovery/discovery-job-store.ts:1-45`
- Modify: `packages/database/src/discovery/discovery-job-store.integration.test.ts:1-85`
- Modify: `packages/database/src/idempotency/canonical-request.ts:1-30`
- Modify: `packages/database/src/jobs/job-store.ts:39-48,92-97`
- Modify: `packages/database/src/index.ts:25-40`

**Interfaces:**
- Consumes: `BuyerDiscoveryRequestPayload`, `JobStore`, tenant transactions, Outbox, and EventStore.
- Produces: `DiscoveryRequestStore.getForExecution()` and `DiscoveryJobStore.createDiscoveryJob()` returning `{ created, request, job }`.

- [ ] **Step 1: Rewrite integration tests for request-first acceptance**

Replace canonical-run seeding with a request payload. Assert eight concurrent calls create one request, job, Outbox row, and accepted event and zero runs:

```ts
const discoveryRequestId = randomUUID()
const results = await Promise.all(Array.from({ length: 8 }, () =>
  withTenantTransaction({ ...context, requestId: randomUUID() }, (tx) => jobs.createDiscoveryJob(tx, {
    ...context,
    requestId: randomUUID(),
    jobId: randomUUID(),
    discoveryRequestId,
    payload: requestPayload(context.tenantId),
    correlationId: randomUUID(),
    maxAttempts: 5,
  })),
))

expect(new Set(results.map(({ request }) => request.id))).toEqual(new Set([discoveryRequestId]))
expect(await admin.buyerDiscoveryRequest.count({ where: { tenantId: context.tenantId } })).toBe(1)
expect(await admin.buyerDiscoveryRun.count({ where: { tenantId: context.tenantId } })).toBe(0)
expect(await admin.backgroundJob.findUniqueOrThrow({ where: { id: results[0]!.job.id } }))
  .toMatchObject({
    input: { discoveryRequestId },
    businessKey: `buyer-discovery-request:${discoveryRequestId}`,
  })
```

Add tests for payload tenant mismatch, rollback when request insertion fails after job creation, append-only enforcement, RLS isolation, app `SELECT/INSERT` grants, worker `SELECT`-only grants, and wrong-job rejection by `getForExecution()`.

- [ ] **Step 2: Run integration test to verify RED**

Run: `npm run test:integration --workspace @aivoya/database -- discovery-job-store.integration.test.ts`

Expected: FAIL because the request table and request-scoped store inputs do not exist.

- [ ] **Step 3: Add the Prisma request model**

Add `BuyerDiscoveryRequest` with UUID ID, tenant/job/actor IDs, schema version, request fingerprint, profile/strategy versions and fingerprints, requested timestamp, provider-plan JSON, optional trade-policy JSON, and creation timestamp. Add reverse relations to `Tenant`, `User`, and `BackgroundJob`.

Required indexes and constraints in Prisma:

```prisma
@@unique([tenantId, id])
@@unique([tenantId, backgroundJobId])
@@index([tenantId, requestedAt(sort: Desc), id(sort: Desc)])
@@map("buyer_discovery_requests")
```

- [ ] **Step 4: Write the forward migration**

Create `buyer_discovery_requests` with tenant-leading foreign keys to tenants and background jobs, a requested-user foreign key, 64-character lowercase fingerprint checks, JSON-array checks for provider plans, unique tenant/job identity, and the requested-at index.

Add append-only, RLS, and grants:

```sql
CREATE TRIGGER buyer_discovery_requests_append_only
BEFORE UPDATE OR DELETE ON buyer_discovery_requests
FOR EACH ROW EXECUTE FUNCTION app_private.reject_immutable_buyer_discovery_change();

ALTER TABLE buyer_discovery_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE buyer_discovery_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON buyer_discovery_requests
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());

REVOKE ALL ON buyer_discovery_requests FROM aivoya_app, aivoya_worker;
GRANT SELECT, INSERT ON buyer_discovery_requests TO aivoya_app;
GRANT SELECT ON buyer_discovery_requests TO aivoya_worker;
```

Use the repository's `SET ROLE aivoya_owner` / `RESET ROLE` convention.

- [ ] **Step 5: Implement request persistence and atomic acceptance**

`DiscoveryRequestStore` exposes:

```ts
create(tx: Prisma.TransactionClient, input: {
  id: string
  tenantId: string
  backgroundJobId: string
  requestedById: string
  payload: BuyerDiscoveryRequestPayload
}): Promise<BuyerDiscoveryRequestRecord>

getForExecution(tx: Prisma.TransactionClient, input: {
  tenantId: string
  discoveryRequestId: string
  backgroundJobId: string
}): Promise<BuyerDiscoveryRequestRecord>
```

`getForExecution()` throws `DISCOVERY_REQUEST_NOT_FOUND` or `DISCOVERY_REQUEST_JOB_MISMATCH`. `create()` rejects payload tenant mismatches. Add `canonicalValueHash(value)` beside `canonicalRequestHash()` and compute the stored fingerprint from the parsed request.

Change `DiscoveryJobStore.createDiscoveryJob()` to lock `buyer-discovery-request:<UUID>`, replay an existing request/job pair, create the background job with `discoveryRequestId`, then create the immutable request in the same transaction. Remove the run existence check and `DISCOVERY_RUN_NOT_FOUND`.

- [ ] **Step 6: Run focused validation**

Run:
- `npm run db:validate`
- `npm run typecheck --workspace @aivoya/database`
- `npm test --workspace @aivoya/database -- discovery-job-store.test.ts`
- `npm run test:integration --workspace @aivoya/database -- discovery-job-store.integration.test.ts`

Expected: PASS, including zero runs after acceptance.

- [ ] **Step 7: Commit**

```bash
git add packages/database/prisma/schema.prisma packages/database/prisma/migrations/20260811090000_buyer_discovery_requests packages/database/src/discovery/discovery-request-store.ts packages/database/src/discovery/discovery-job-store.ts packages/database/src/discovery/discovery-job-store.integration.test.ts packages/database/src/idempotency/canonical-request.ts packages/database/src/jobs/job-store.ts packages/database/src/index.ts
git commit -m "feat(discovery): accept durable requests before runs"
```

---

### Task 3: Bind Completed Runs to Durable Requests

**Files:**
- Modify: `packages/database/prisma/schema.prisma:980-1000`
- Modify: `packages/database/prisma/migrations/20260811090000_buyer_discovery_requests/migration.sql`
- Modify: `packages/database/src/discovery/discovery-store.ts:20-145`
- Modify: `packages/database/src/discovery/discovery-store.integration.test.ts:1-120`
- Modify: `apps/worker/src/discovery/buyer-discovery-shadow-persistence.ts:20-65`
- Modify: `apps/worker/src/discovery/buyer-discovery-shadow-persistence.test.ts:1-65`

**Interfaces:**
- Consumes: a persisted request and complete D003 evidence/run/candidate graph.
- Produces: optional `discoveryRequestId` on `PersistDiscoveryInput` and at most one request-linked run.

- [ ] **Step 1: Add failing binding tests**

Persist a completed graph with `discoveryRequestId` and assert the stored run points to that request. Add tests rejecting a foreign-tenant request, a second distinct run for the same request, a changed binding during replay, and a request binding added to a previously request-less run.

Extend shadow-persistence tests to prove a configured request ID is forwarded and an unbound port preserves its existing input.

- [ ] **Step 2: Run tests to verify RED**

Run:
- `npm test --workspace @aivoya/worker -- buyer-discovery-shadow-persistence.test.ts`
- `npm run test:integration --workspace @aivoya/database -- discovery-store.integration.test.ts`

Expected: FAIL because run persistence has no request binding.

- [ ] **Step 3: Add the optional relation**

Add nullable `discoveryRequestId` and a tenant-leading relation to `BuyerDiscoveryRun` plus `@@unique([tenantId, discoveryRequestId])`. Extend the new migration with a nullable column, tenant-leading request foreign key, and tenant/request uniqueness. Do not edit the D003 migration.

- [ ] **Step 4: Persist and validate the link**

Add `discoveryRequestId?: string` to `PersistDiscoveryInput`. Verify the request exists in the same tenant before evidence writes. Include the ID only when inserting a new run. Reject replay with a different binding or an attempt to convert a request-less existing run into a bound run.

Add optional `discoveryRequestId` to `PostgresDiscoveryShadowPersistenceDependencies` and forward it to `DiscoveryStore.persist()`. Existing calls without it remain unchanged.

- [ ] **Step 5: Run focused validation**

Run:
- `npm run db:validate`
- `npm test --workspace @aivoya/worker -- buyer-discovery-shadow-persistence.test.ts buyer-discovery-shadow-orchestrator.test.ts`
- `npm run test:integration --workspace @aivoya/database -- discovery-store.integration.test.ts discovery-job-store.integration.test.ts`

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/database/prisma/schema.prisma packages/database/prisma/migrations/20260811090000_buyer_discovery_requests/migration.sql packages/database/src/discovery/discovery-store.ts packages/database/src/discovery/discovery-store.integration.test.ts apps/worker/src/discovery/buyer-discovery-shadow-persistence.ts apps/worker/src/discovery/buyer-discovery-shadow-persistence.test.ts
git commit -m "feat(discovery): bind completed runs to requests"
```

---

### Task 4: Make the Worker Processor Request-Scoped

**Files:**
- Modify: `apps/worker/src/processors/buyer-discovery.processor.ts:1-35`
- Modify: `apps/worker/src/processors/buyer-discovery.processor.test.ts:1-50`
- Modify: `apps/worker/src/processors/processor-registry.test.ts:35-55`

**Interfaces:**
- Consumes: job input containing `discoveryRequestId`.
- Produces: `BuyerDiscoveryExecution.run({ discoveryRequestId, tenantId, jobId, signal })`; completed results remain `{ discoveryRunId, candidateCount }`.

- [ ] **Step 1: Rewrite processor tests**

Assert the exact execution call:

```ts
expect(execution.run).toHaveBeenCalledWith({
  discoveryRequestId: REQUEST_ID,
  tenantId: TENANT_ID,
  jobId: JOB_ID,
  signal: expect.any(AbortSignal),
})
```

Retain malformed-input and retryable-`PENDING` tests. Add completed-result rejection for a malformed run ID and negative candidate count. Do not require the output run ID to equal the input request ID.

- [ ] **Step 2: Run tests to verify RED**

Run: `npm test --workspace @aivoya/worker -- buyer-discovery.processor.test.ts processor-registry.test.ts`

Expected: FAIL because the processor still forwards `discoveryRunId`.

- [ ] **Step 3: Change the processor interface**

Implement:

```ts
export interface BuyerDiscoveryExecution {
  run(input: Readonly<{
    discoveryRequestId: string
    tenantId: string
    jobId: string
    signal: AbortSignal
  }>): Promise<
    | Readonly<{ state: 'COMPLETED'; discoveryRunId: string; candidateCount: number }>
    | Readonly<{ state: 'PENDING' }>
  >
}
```

Forward `context.jobId`. Validate output run IDs against `/^discovery-run:[a-f0-9]{64}$/` and candidate counts as nonnegative integers. Preserve progress, cancellation, and retryable pending behavior.

- [ ] **Step 4: Run focused validation**

Run:
- `npm test --workspace @aivoya/worker -- buyer-discovery.processor.test.ts processor-registry.test.ts`
- `npm run typecheck --workspace @aivoya/worker`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/worker/src/processors/buyer-discovery.processor.ts apps/worker/src/processors/buyer-discovery.processor.test.ts apps/worker/src/processors/processor-registry.test.ts
git commit -m "feat(worker): process discovery requests before runs"
```

---

### Task 5: Validate Request Loading Before Execution

**Files:**
- Create: `apps/worker/src/discovery/buyer-discovery-request-execution.ts`
- Create: `apps/worker/src/discovery/buyer-discovery-request-execution.test.ts`

**Interfaces:**
- Consumes: `BuyerDiscoveryExecution`, `BuyerDiscoveryRequestPayload`, and a source backed by `DiscoveryRequestStore.getForExecution()`.
- Produces: provider-neutral `BuyerDiscoveryRequestExecution`; production bootstrap remains unregistered.

- [ ] **Step 1: Write failing boundary tests**

Cover successful delegation, missing request, cross-tenant return, wrong job ownership, `PENDING`, cancellation before load, and cancellation after delegate completion.

Use:

```ts
export interface BuyerDiscoveryRequestSource {
  load(input: {
    discoveryRequestId: string
    tenantId: string
    jobId: string
  }): Promise<Readonly<{
    id: string
    tenantId: string
    backgroundJobId: string
    payload: BuyerDiscoveryRequestPayload
  }> | null>
}

export interface BuyerDiscoveryRequestDelegate {
  run(input: {
    request: BuyerDiscoveryRequestPayload
    discoveryRequestId: string
    tenantId: string
    signal: AbortSignal
  }): ReturnType<BuyerDiscoveryExecution['run']>
}
```

Assert the delegate is never called for missing, cross-tenant, wrong-job, or cancelled input.

- [ ] **Step 2: Run test to verify RED**

Run: `npm test --workspace @aivoya/worker -- buyer-discovery-request-execution.test.ts`

Expected: FAIL because the boundary does not exist.

- [ ] **Step 3: Implement the validated boundary**

`BuyerDiscoveryRequestExecution.run()` must:

1. call `signal.throwIfAborted()`;
2. load by request, tenant, and job identity;
3. throw non-retryable `JobExecutionError('DISCOVERY_REQUEST_NOT_FOUND', ...)` when absent;
4. reject returned tenant/job/payload mismatch with `DISCOVERY_REQUEST_SCOPE_INVALID`;
5. delegate the parsed immutable payload;
6. call `signal.throwIfAborted()` before returning.

Do not import concrete providers or production-action modules. Do not add it to `main.ts` or the default registry.

- [ ] **Step 4: Run focused validation and safety scan**

Run:
- `npm test --workspace @aivoya/worker -- buyer-discovery-request-execution.test.ts buyer-discovery.processor.test.ts src/discovery`
- `npm run typecheck --workspace @aivoya/worker`
- `rg -n "crm|lead|campaign|outreach|send" apps/worker/src/discovery/buyer-discovery-request-execution.ts`

Expected: tests/typecheck PASS and the scan returns no matches.

- [ ] **Step 5: Commit**

```bash
git add apps/worker/src/discovery/buyer-discovery-request-execution.ts apps/worker/src/discovery/buyer-discovery-request-execution.test.ts
git commit -m "feat(worker): validate discovery request execution"
```

---

### Task 6: Regression Gate and State Documentation

**Files:**
- Modify: `docs/qualification-agent-state.md:1-10,30-35,134-170`
- Modify: `docs/qualification-agent-roadmap.md:40-49`

**Interfaces:**
- Consumes: Tasks 1–5.
- Produces: verified request-first shadow substrate with live provider registration still disabled.

- [ ] **Step 1: Update state documentation**

Record atomic request/job acceptance and run creation only after completion. Keep provider executors, polling policy, flags, quotas, schedules, legacy shadow invocation, real-tenant validation, entity resolution, and activation reporting as remaining work. State that CRM and outreach remain unreachable.

- [ ] **Step 2: Run regression tests**

Run:
- `npm test --workspace @aivoya/contracts`
- `npm test --workspace @aivoya/buyer-qualification`
- `npm test --workspace @aivoya/database`
- `npm test --workspace @aivoya/worker`
- `npm test --workspace @aivoya/web -- buyer-discovery search-leads buyer-intelligence`

Expected: PASS.

- [ ] **Step 3: Run static validation**

Run:
- `npm run typecheck --workspace @aivoya/contracts`
- `npm run typecheck --workspace @aivoya/buyer-qualification`
- `npm run typecheck --workspace @aivoya/database`
- `npm run typecheck --workspace @aivoya/worker`
- `npm run typecheck --workspace @aivoya/web`
- `npm run lint --workspace @aivoya/contracts`
- `npm run lint --workspace @aivoya/buyer-qualification`
- `npm run lint --workspace @aivoya/database`
- `npm run lint --workspace @aivoya/worker`
- `npm run lint --workspace @aivoya/web`
- `npm run db:validate`
- `git diff --check`

Expected: zero exits; unchanged baseline web warnings may remain.

- [ ] **Step 4: Run PostgreSQL 16 integration verification**

Run: `npm run test:integration --workspace @aivoya/database -- discovery-job-store.integration.test.ts discovery-store.integration.test.ts`

Expected: PASS on a clean PostgreSQL 16 migration chain.

- [ ] **Step 5: Verify scope and safety**

Run:
- `git status -sb`
- `git diff --stat feat/buyer-acquisition-engine-v2-20260807...HEAD`
- `rg -n "createLead|crm|campaign|outreach|send" packages/contracts/src/buyer-discovery-request.ts packages/database/src/discovery apps/worker/src/discovery/buyer-discovery-request-execution.ts apps/worker/src/processors/buyer-discovery.processor.ts`

Expected: only request-first files changed and no production-action dependency.

- [ ] **Step 6: Commit**

```bash
git add docs/qualification-agent-state.md docs/qualification-agent-roadmap.md
git commit -m "docs(discovery): record request-first handoff"
```
