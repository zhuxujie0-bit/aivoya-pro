# Lieying Tenant Feature Flags Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a fail-closed, tenant-scoped live buyer discovery rollout flag that is enforced before discovery delegation while all production discovery composition remains inactive.

**Architecture:** A dedicated forced-RLS `tenant_feature_flags` table holds operational rollout state independently of commercial entitlements. A database store performs one tenant-bound read; a worker adapter wraps it in a short tenant transaction and sanitizes failures; `BuyerDiscoveryRequestExecution` checks the gate after durable request validation and before calling the discovery delegate.

**Tech Stack:** TypeScript, Prisma 7, PostgreSQL 16, Vitest, existing tenant transaction and JobExecutionError infrastructure.

## Global Constraints

- The feature key is exactly `lieying.live_buyer_discovery`.
- Missing, disabled, inactive-tenant, mismatched, or ambiguous state must fail closed.
- The disabled job code is exactly `DISCOVERY_FEATURE_DISABLED` and is non-retryable.
- The unavailable job code is exactly `DISCOVERY_FEATURE_GATE_UNAVAILABLE` and is retryable.
- The table stores no provider credentials, headers, payloads, URLs, remote identifiers, error prose, abort reasons, or discovery inputs.
- Forced RLS and tenant/request identity checks must prevent cross-tenant reads.
- `aivoya_worker` receives `SELECT` only; `aivoya_app` and `PUBLIC` receive no access.
- No flag mutation API, Web UI, production registration, provider construction, quota, schedule, live-shadow execution, or real provider call is added.
- This phase remains incapable of CRM mutation, campaign enrollment, outreach, or sending.
- All behavior changes use test-first RED/GREEN evidence.

---

### Task 1: Durable Tenant Feature Flag Store

**Files:**
- Modify: `packages/database/prisma/schema.prisma`
- Create: `packages/database/prisma/migrations/20260812100000_tenant_feature_flags/migration.sql`
- Create: `packages/database/src/discovery/tenant-feature-flag-store.ts`
- Create: `packages/database/src/discovery/tenant-feature-flag-store.integration.test.ts`
- Modify: `packages/database/src/index.ts`

**Interfaces:**
- Produces: `LIVE_BUYER_DISCOVERY_FEATURE_KEY`, `TenantFeatureFlagStore.isEnabled(tx, { tenantId, key }): Promise<boolean>`.
- Produces: Prisma model `TenantFeatureFlag` with composite identity `(tenantId, key)`.
- Consumes: `Prisma.TransactionClient` and the existing PostgreSQL 16 integration fixture conventions.

- [ ] **Step 1: Write the failing store and migration integration tests**

Add tests that exercise the real migrated database and real store:

```ts
expect(await store.isEnabled(txFor(tenantA), {
  tenantId: tenantA,
  key: LIVE_BUYER_DISCOVERY_FEATURE_KEY,
})).toBe(false)

await admin.tenantFeatureFlag.create({ data: {
  tenantId: tenantA,
  key: LIVE_BUYER_DISCOVERY_FEATURE_KEY,
  enabled: true,
} })

expect(await store.isEnabled(txFor(tenantA), {
  tenantId: tenantA,
  key: LIVE_BUYER_DISCOVERY_FEATURE_KEY,
})).toBe(true)
expect(await store.isEnabled(txFor(tenantB), {
  tenantId: tenantB,
  key: LIVE_BUYER_DISCOVERY_FEATURE_KEY,
})).toBe(false)
```

Also assert explicit false, inactive tenant denial, RLS forced/enabled, cross-tenant invisibility, worker `SELECT` success, worker write denial, API read denial, invalid tenant/key rejection, and the complete migration chain.

- [ ] **Step 2: Run the integration test to verify RED**

Run with the repository's PostgreSQL 16 integration environment:

```bash
npm run test:integration --workspace @aivoya/database -- --run src/discovery/tenant-feature-flag-store.integration.test.ts
```

Expected: FAIL because `TenantFeatureFlag`, its migration, and store do not exist.

- [ ] **Step 3: Add the Prisma model and relation**

Add the tenant relation and model using the repository's naming conventions:

```prisma
model TenantFeatureFlag {
  tenantId  String   @map("tenant_id") @db.Uuid
  key       String   @db.VarChar(96)
  enabled   Boolean  @default(false)
  createdAt DateTime @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt DateTime @updatedAt @map("updated_at") @db.Timestamptz(6)
  tenant    Tenant   @relation(fields: [tenantId], references: [id], onDelete: Restrict)

  @@id([tenantId, key])
  @@map("tenant_feature_flags")
}
```

- [ ] **Step 4: Add the migration with forced RLS and least privilege**

The migration must create the table, composite primary key, tenant foreign key, tenant policy, and exact grants:

```sql
ALTER TABLE tenant_feature_flags ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_feature_flags FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenant_feature_flags
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());

REVOKE ALL ON tenant_feature_flags FROM PUBLIC, aivoya_app, aivoya_worker;
GRANT SELECT ON tenant_feature_flags TO aivoya_worker;
```

- [ ] **Step 5: Implement the store and export it**

Create:

```ts
import { z } from 'zod'
import type { Prisma } from '../generated/prisma/client.js'

export const LIVE_BUYER_DISCOVERY_FEATURE_KEY = 'lieying.live_buyer_discovery' as const

const inputSchema = z.object({
  tenantId: z.string().uuid(),
  key: z.string().min(1).max(96),
}).strict()

export class TenantFeatureFlagStore {
  async isEnabled(
    tx: Prisma.TransactionClient,
    input: Readonly<{ tenantId: string; key: string }>,
  ): Promise<boolean> {
    const parsed = inputSchema.parse(input)
    const flag = await tx.tenantFeatureFlag.findFirst({
      where: {
        tenantId: parsed.tenantId,
        key: parsed.key,
        enabled: true,
        tenant: { status: 'ACTIVE' },
      },
      select: { enabled: true },
    })
    return flag?.enabled === true
  }
}
```

Export the store from `packages/database/src/index.ts`.

- [ ] **Step 6: Generate Prisma and run GREEN gates**

```bash
npm run db:generate --workspace @aivoya/database
npm run db:validate --workspace @aivoya/database
npm run test:integration --workspace @aivoya/database -- --run src/discovery/tenant-feature-flag-store.integration.test.ts
npm run typecheck --workspace @aivoya/database
npm run lint --workspace @aivoya/database
git diff --check
```

Expected: PASS on PostgreSQL 16 with pristine focused output.

- [ ] **Step 7: Commit**

```bash
git add packages/database/prisma/schema.prisma \
  packages/database/prisma/migrations/20260812100000_tenant_feature_flags/migration.sql \
  packages/database/src/discovery/tenant-feature-flag-store.ts \
  packages/database/src/discovery/tenant-feature-flag-store.integration.test.ts \
  packages/database/src/index.ts
git commit -m "feat(discovery): persist tenant rollout flags"
```

### Task 2: PostgreSQL-Backed Worker Feature Gate

**Files:**
- Create: `apps/worker/src/discovery/live-buyer-discovery-feature-gate.ts`
- Create: `apps/worker/src/discovery/postgres-live-buyer-discovery-feature-gate.ts`
- Create: `apps/worker/src/discovery/postgres-live-buyer-discovery-feature-gate.test.ts`

**Interfaces:**
- Consumes: Task 1 `LIVE_BUYER_DISCOVERY_FEATURE_KEY` and `TenantFeatureFlagStore.isEnabled`.
- Produces: `LiveBuyerDiscoveryFeatureGate.isEnabled(input): Promise<boolean>`.
- Produces: `createPostgresLiveBuyerDiscoveryFeatureGate(context, dependencies)`.
- Produces: `LiveBuyerDiscoveryFeatureGateError` with only `DISCOVERY_FEATURE_GATE_UNAVAILABLE`.

- [ ] **Step 1: Write failing adapter tests**

Test the real adapter boundary with an injected transaction runner and store:

```ts
const gate = createPostgresLiveBuyerDiscoveryFeatureGate(CONTEXT, {
  store: { isEnabled },
  transactionRunner,
})

await expect(gate.isEnabled(input())).resolves.toBe(true)
expect(isEnabled).toHaveBeenCalledWith(transaction, {
  tenantId: TENANT_ID,
  key: 'lieying.live_buyer_discovery',
})
```

Cover false, cancellation before lookup, cancellation triggered during lookup, tenant/context mismatch failing closed without a transaction, and a hostile throwing/getter error translated without retaining its message or cause.

- [ ] **Step 2: Run focused test to verify RED**

```bash
npm test --workspace @aivoya/worker -- src/discovery/postgres-live-buyer-discovery-feature-gate.test.ts
```

Expected: FAIL because the gate and adapter modules do not exist.

- [ ] **Step 3: Define the provider-neutral gate**

```ts
export interface LiveBuyerDiscoveryFeatureGate {
  isEnabled(input: Readonly<{
    tenantId: string
    discoveryRequestId: string
    jobId: string
    signal: AbortSignal
  }>): Promise<boolean>
}
```

- [ ] **Step 4: Implement the short-transaction adapter**

Use the same injected transaction-runner style as `postgres-live-discovery-provider-execution-state.ts`. The factory receives a `TenantTransactionContext`, optionally a `Pick<TenantFeatureFlagStore, 'isEnabled'>`, and optionally a transaction runner. The operation must:

```ts
input.signal.throwIfAborted()
if (context.tenantId !== input.tenantId) return false
const enabled = await transactionRunner(context, (tx) => store.isEnabled(tx, {
  tenantId: input.tenantId,
  key: LIVE_BUYER_DISCOVERY_FEATURE_KEY,
}))
input.signal.throwIfAborted()
return enabled
```

Do not retain the original database error as `cause`. Preserve genuine `AbortError`; translate all other lookup failures to the stable sanitized availability error.

- [ ] **Step 5: Run GREEN gates**

```bash
npm test --workspace @aivoya/worker -- src/discovery/postgres-live-buyer-discovery-feature-gate.test.ts
npm run typecheck --workspace @aivoya/worker
npm run lint --workspace @aivoya/worker
git diff --check
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/worker/src/discovery/live-buyer-discovery-feature-gate.ts \
  apps/worker/src/discovery/postgres-live-buyer-discovery-feature-gate.ts \
  apps/worker/src/discovery/postgres-live-buyer-discovery-feature-gate.test.ts
git commit -m "feat(discovery): adapt tenant rollout gate"
```

### Task 3: Enforce the Gate Before Discovery Delegation

**Files:**
- Modify: `apps/worker/src/discovery/buyer-discovery-request-execution.ts`
- Modify: `apps/worker/src/discovery/buyer-discovery-request-execution.test.ts`

**Interfaces:**
- Consumes: Task 2 `LiveBuyerDiscoveryFeatureGate` and `LiveBuyerDiscoveryFeatureGateError`.
- Changes: `BuyerDiscoveryRequestExecution` dependencies require `featureGate` with no permissive default.
- Preserves: existing request validation, pending result, provider error retryability, and cancellation behavior.

- [ ] **Step 1: Update existing test construction with an explicit enabled gate**

Add a test helper only in the test file:

```ts
function enabledFeatureGate() {
  return { isEnabled: vi.fn().mockResolvedValue(true) }
}
```

Pass it explicitly to existing execution instances. This is setup for the required dependency, not the behavior assertion.

- [ ] **Step 2: Write failing enforcement tests**

Add tests proving observable behavior:

```ts
await expect(executionWith({ featureEnabled: false }).run(input())).rejects.toMatchObject({
  code: 'DISCOVERY_FEATURE_DISABLED',
  message: 'DISCOVERY_FEATURE_DISABLED',
  retryable: false,
})
expect(delegateRun).not.toHaveBeenCalled()
```

Cover missing/false equivalently at this boundary, feature-gate unavailability as retryable and sanitized, cancellation during gate lookup, invalid request scope rejected before gate invocation, enabled delegation exactly once, and existing PENDING/provider-error paths behind the enabled gate.

- [ ] **Step 3: Run focused test to verify RED**

```bash
npm test --workspace @aivoya/worker -- src/discovery/buyer-discovery-request-execution.test.ts
```

Expected: FAIL because the constructor does not accept/enforce the gate and the new codes are not emitted.

- [ ] **Step 4: Enforce the gate**

Require `featureGate` in dependencies. After the existing request scope validation and before delegate invocation:

```ts
input.signal.throwIfAborted()
let enabled: boolean
try {
  enabled = await this.dependencies.featureGate.isEnabled({
    discoveryRequestId: input.discoveryRequestId,
    tenantId: input.tenantId,
    jobId: input.jobId,
    signal: input.signal,
  })
} catch (caught) {
  input.signal.throwIfAborted()
  if (caught instanceof LiveBuyerDiscoveryFeatureGateError) {
    throw new JobExecutionError(
      'DISCOVERY_FEATURE_GATE_UNAVAILABLE',
      'DISCOVERY_FEATURE_GATE_UNAVAILABLE',
      true,
    )
  }
  throw caught
}
input.signal.throwIfAborted()
if (!enabled) {
  throw new JobExecutionError(
    'DISCOVERY_FEATURE_DISABLED',
    'DISCOVERY_FEATURE_DISABLED',
    false,
  )
}
```

Do not catch or serialize arbitrary thrown values. The PostgreSQL adapter is the database-error sanitization boundary.

- [ ] **Step 5: Run GREEN and regression gates**

```bash
npm test --workspace @aivoya/worker -- src/discovery/buyer-discovery-request-execution.test.ts
npm test --workspace @aivoya/worker -- src/discovery buyer-discovery.processor.test.ts
npm run typecheck --workspace @aivoya/worker
npm run lint --workspace @aivoya/worker
git diff --check
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/worker/src/discovery/buyer-discovery-request-execution.ts \
  apps/worker/src/discovery/buyer-discovery-request-execution.test.ts
git commit -m "feat(discovery): enforce tenant rollout gate"
```

### Task 4: Combined PostgreSQL Regression, Safety Gate, and State Documentation

**Files:**
- Modify: `docs/qualification-agent-state.md`

**Interfaces:**
- Records tenant flags complete but inactive and identifies rate limits and quotas as the next Lieying slice.

- [ ] **Step 1: Run combined worker and contract gates**

```bash
npm test --workspace @aivoya/worker -- src/discovery buyer-discovery.processor.test.ts
npm test --workspace @aivoya/contracts -- buyer-discovery-request-contracts.test.ts jobs
npm run typecheck --workspace @aivoya/worker
npm run lint --workspace @aivoya/worker
```

Expected: PASS.

- [ ] **Step 2: Run database unit and PostgreSQL 16 gates**

```bash
npm run db:generate --workspace @aivoya/database
npm run db:validate --workspace @aivoya/database
npm test --workspace @aivoya/database
npm run test:integration --workspace @aivoya/database -- --run src/discovery/tenant-feature-flag-store.integration.test.ts src/discovery/provider-execution-store.integration.test.ts src/discovery/discovery-job-store.integration.test.ts src/discovery/discovery-store.integration.test.ts
npm run typecheck --workspace @aivoya/database
npm run lint --workspace @aivoya/database
```

Expected: PASS with a fresh PostgreSQL 16 fixture. If Docker is unavailable, use a disposable loopback PostgreSQL 16 fixture and record the exact version/environment.

- [ ] **Step 3: Run safety scans**

```bash
rg -n "BuyerDiscoveryRequestExecution|createPostgresLiveBuyerDiscoveryFeatureGate|ImportYetiLiveDiscoveryProvider|OutscraperLiveDiscoveryProvider" apps/worker/src/main.ts apps/worker/src/bootstrap.ts apps/worker/src/processors apps/api || true
rg -n "createLead|crm|campaign|outreach|send" apps/worker/src/discovery packages/database/src/discovery/tenant-feature-flag-store.ts || true
git diff --name-only 1779a9f..HEAD | rg '^apps/web/' || true
git diff 1779a9f..HEAD --check
```

Expected: no production registration, mutation capability, Web, or whitespace findings.

- [ ] **Step 4: Update project state**

Record:

- tenant feature flags implemented but inactive;
- exact worker/database/PostgreSQL test counts and version;
- default-deny behavior, forced RLS, worker read-only and API no-access grants;
- no production registration or CRM/outreach capability;
- rate limits and quotas as the next eligible Lieying slice;
- inherited root-gate failures separately from feature results.

- [ ] **Step 5: Commit documentation**

```bash
git add docs/qualification-agent-state.md
git commit -m "docs(discovery): record tenant flag completion"
```

- [ ] **Step 6: Run whole-range review and final available regression**

Request an independent review from base `1779a9f` through final implementation head. Fix all Critical and Important findings in one final fix wave, re-review the exact fix commit, then run:

```bash
npm run test --workspaces --if-present
npm run typecheck --workspaces --if-present
npm run lint --workspaces --if-present
npm test
git status --short --branch
git diff 1779a9f..HEAD --check
```

Report inherited Docker, base-ref, `.env.example`, or resource-contention failures honestly. Do not claim the root gate is green unless it exits zero.
