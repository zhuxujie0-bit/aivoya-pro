# Lieying Discovery Quotas and Rate Limits Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enforce a monthly discovery-run quota and hourly provider-request admission limit atomically before creating durable buyer-discovery work.

**Architecture:** Reuse `QuotaService` for both controls. `DiscoveryJobStore` checks the tenant rollout flag, reserves the monthly run unit, reserves and commits hourly provider-request units, and only then creates the job/request/outbox/event in the caller transaction. Existing JobRunner settlement owns only the monthly reservation.

**Tech Stack:** TypeScript, Prisma 7, PostgreSQL 16, Vitest, existing quota ledger, tenant transactions, BackgroundJob/Outbox/Event/JobRunner infrastructure.

## Global Constraints

- Monthly entitlement key is exactly `buyer.discovery.runs`; amount is exactly `1n`; period is UTC `YYYY-MM`.
- Hourly entitlement key is exactly `buyer.discovery.provider_requests`; amount is validated `providerRequests.length`; period is UTC `YYYY-MM-DDTHH`.
- Hourly capacity is reserved and committed in the acceptance transaction; monthly capacity is reserved for existing JobRunner settlement.
- Missing, disabled, inactive, cross-tenant, unconfigured, exhausted, invalid-clock, or uncertain state fails closed before durable artifacts.
- Exact stable errors are `DISCOVERY_FEATURE_DISABLED`, `DISCOVERY_QUOTA_NOT_CONFIGURED`, `DISCOVERY_QUOTA_EXCEEDED`, `DISCOVERY_RATE_LIMIT_NOT_CONFIGURED`, `DISCOVERY_RATE_LIMITED`, and `DISCOVERY_ADMISSION_UNAVAILABLE`.
- Error objects retain no SQL, database messages, balance data, plan data, payloads, or original causes.
- Replays, retries, polling, duplicate delivery, and manual recovery do not consume a second hourly admission allocation.
- No numeric tenant limits, entitlement/plan/bucket provisioning API, production registration, provider construction, Web route, live call, CRM mutation, campaign enrollment, outreach, or sending is added.
- All production behavior changes follow strict RED/GREEN TDD.

---

### Task 1: Discovery Quota Keys, Periods, and Operation Identities

**Files:**
- Modify: `packages/database/src/jobs/job-quota.ts`
- Create: `packages/database/src/jobs/job-quota.test.ts`

**Interfaces:**
- Produces: `BUYER_DISCOVERY_RUN_ENTITLEMENT_KEY`, `BUYER_DISCOVERY_RATE_ENTITLEMENT_KEY`, and `BUYER_DISCOVERY_RUN_QUOTA_AMOUNT`.
- Produces: `buyerDiscoveryMonthPeriodKey(date?): string`, `buyerDiscoveryHourPeriodKey(date?): string`, and `buyerDiscoveryRateLimitOperationKeys(jobId)`.
- Consumes: UUID job IDs and valid `Date` values; invalid dates throw before persistence.

- [ ] **Step 1: Write failing pure behavior tests**

Add literal assertions:

```ts
expect(BUYER_DISCOVERY_RUN_ENTITLEMENT_KEY).toBe('buyer.discovery.runs')
expect(BUYER_DISCOVERY_RATE_ENTITLEMENT_KEY).toBe('buyer.discovery.provider_requests')
expect(BUYER_DISCOVERY_RUN_QUOTA_AMOUNT).toBe(1n)
expect(buyerDiscoveryMonthPeriodKey(new Date('2026-12-31T23:59:59.999Z'))).toBe('2026-12')
expect(buyerDiscoveryHourPeriodKey(new Date('2027-01-01T00:00:00.000Z'))).toBe('2027-01-01T00')
expect(buyerDiscoveryRateLimitOperationKeys('11111111-1111-4111-8111-111111111111')).toEqual({
  reserve: 'job:11111111-1111-4111-8111-111111111111:g0:discovery-rate:reserve',
  commit: 'job:11111111-1111-4111-8111-111111111111:g0:discovery-rate:commit',
})
```

Also assert an invalid `Date` throws and both UUID-based operation keys remain at most 128 characters.

- [ ] **Step 2: Run RED**

```bash
npm test --workspace @aivoya/database -- src/jobs/job-quota.test.ts
```

Expected: FAIL because the discovery exports do not exist.

- [ ] **Step 3: Implement the pure helpers**

Add exactly:

```ts
export const BUYER_DISCOVERY_RUN_ENTITLEMENT_KEY = 'buyer.discovery.runs'
export const BUYER_DISCOVERY_RATE_ENTITLEMENT_KEY = 'buyer.discovery.provider_requests'
export const BUYER_DISCOVERY_RUN_QUOTA_AMOUNT = 1n

export function buyerDiscoveryMonthPeriodKey(date = new Date()): string {
  return date.toISOString().slice(0, 7)
}

export function buyerDiscoveryHourPeriodKey(date = new Date()): string {
  return date.toISOString().slice(0, 13)
}

export function buyerDiscoveryRateLimitOperationKeys(jobId: string) {
  const prefix = `job:${jobId}:g0:discovery-rate`
  return { reserve: `${prefix}:reserve`, commit: `${prefix}:commit` } as const
}
```

- [ ] **Step 4: Run GREEN and static gates**

```bash
npm test --workspace @aivoya/database -- src/jobs/job-quota.test.ts
npm run typecheck --workspace @aivoya/database
npm run lint --workspace @aivoya/database
git diff --check
```

Expected: PASS with pristine focused output.

- [ ] **Step 5: Commit**

```bash
git add packages/database/src/jobs/job-quota.ts packages/database/src/jobs/job-quota.test.ts
git commit -m "feat(discovery): define quota admission keys"
```

### Task 2: Atomic Discovery Admission Policy

**Files:**
- Modify: `packages/database/src/discovery/discovery-job-store.ts`
- Modify: `packages/database/src/discovery/discovery-job-store.test.ts`

**Interfaces:**
- Consumes: Task 1 helpers, `TenantFeatureFlagStore.isEnabled`, `QuotaService.reserve/commit`, and `jobQuotaOperationKeys`.
- Changes: `DiscoveryJobStore` requires explicit request store, feature-flag store, quota service, and supports injected `now(): Date`.
- Produces: expanded `DiscoveryJobStoreErrorCode` stable admission failures.
- Preserves: strict payload validation, advisory-lock replay, request/job identity conflict behavior, and the existing `beforeCreate` rollback hook.

- [ ] **Step 1: Write failing admission-order and success tests**

Use strict fakes with a call-order array. For a two-provider request, assert:

```ts
expect(order).toEqual([
  'lock', 'find-request', 'feature',
  'monthly-reserve', 'hourly-reserve', 'hourly-commit',
  'before-create', 'create-job', 'create-request',
])
expect(quota.reserve).toHaveBeenNthCalledWith(1, transaction, context, {
  entitlementKey: 'buyer.discovery.runs',
  periodKey: '2026-08',
  amount: 1n,
  operationKey: `job:${JOB_ID}:g0:reserve`,
})
expect(quota.reserve).toHaveBeenNthCalledWith(2, transaction, context, {
  entitlementKey: 'buyer.discovery.provider_requests',
  periodKey: '2026-08-12T13',
  amount: 2n,
  operationKey: `job:${JOB_ID}:g0:discovery-rate:reserve`,
})
expect(quota.commit).toHaveBeenCalledWith(transaction, context, {
  operationKey: `job:${JOB_ID}:g0:discovery-rate:commit`,
  reserveOperationKey: `job:${JOB_ID}:g0:discovery-rate:reserve`,
})
```

Assert `now()` is called exactly once.

- [ ] **Step 2: Write failing replay, denial, and sanitization tests**

Cover these observable outcomes:

- exact valid replay returns the original request/job without feature, clock, or quota calls;
- conflicting replay retains `DISCOVERY_REQUEST_CONFLICT` and no admission calls;
- false feature returns `DISCOVERY_FEATURE_DISABLED` before clock/quota/job/request calls;
- feature lookup failure returns `DISCOVERY_ADMISSION_UNAVAILABLE` without retaining the hostile value;
- invalid clock returns `DISCOVERY_ADMISSION_UNAVAILABLE` before quota calls;
- monthly `QUOTA_BUCKET_NOT_FOUND` and `QUOTA_EXCEEDED` map to monthly stable codes;
- hourly `QUOTA_BUCKET_NOT_FOUND` and `QUOTA_EXCEEDED` map to rate stable codes;
- every other `QuotaError` and arbitrary hostile throw maps to `DISCOVERY_ADMISSION_UNAVAILABLE` without reading getters;
- any failure prevents `beforeCreate`, job creation, and request creation.

For hostile errors, use throwing `code`, `message`, and `cause` getters and assert their counters remain zero.

- [ ] **Step 3: Run RED**

```bash
npm test --workspace @aivoya/database -- src/discovery/discovery-job-store.test.ts
```

Expected: FAIL because admission dependencies and behavior are absent.

- [ ] **Step 4: Require explicit dependencies**

Use a focused dependencies type:

```ts
export type DiscoveryJobStoreDependencies = Readonly<{
  jobs: Pick<JobStore, 'createBuyerDiscoveryJob'>
  requests: Pick<DiscoveryRequestStore, 'findById' | 'create'>
  featureFlags: Pick<TenantFeatureFlagStore, 'isEnabled'>
  quota: Pick<QuotaService, 'reserve' | 'commit'>
  now?: () => Date
}>

export class DiscoveryJobStore {
  constructor(private readonly dependencies: DiscoveryJobStoreDependencies) {}
}
```

Only `now` may default to `() => new Date()`; feature and quota dependencies have no permissive default.

- [ ] **Step 5: Implement the new-request admission sequence**

After the existing replay branch and before `beforeCreate`, call a private admission method with the parsed payload and the same caller transaction/context. Use the first clock value for both periods. Reserve monthly first, then hourly, then commit hourly. Pass the validated provider request count as a `BigInt`.

Keep the existing job/request creation logic after admission. Do not open a transaction inside the store.

- [ ] **Step 6: Implement stable error mapping without hostile inspection**

Use `instanceof QuotaError` only. Map known codes based on the explicit phase argument:

```ts
function quotaFailure(phase: 'MONTHLY' | 'HOURLY', error: unknown): DiscoveryJobStoreError {
  if (!(error instanceof QuotaError)) return new DiscoveryJobStoreError('DISCOVERY_ADMISSION_UNAVAILABLE')
  if (error.code === 'QUOTA_BUCKET_NOT_FOUND') {
    return new DiscoveryJobStoreError(
      phase === 'MONTHLY' ? 'DISCOVERY_QUOTA_NOT_CONFIGURED' : 'DISCOVERY_RATE_LIMIT_NOT_CONFIGURED',
    )
  }
  if (error.code === 'QUOTA_EXCEEDED') {
    return new DiscoveryJobStoreError(
      phase === 'MONTHLY' ? 'DISCOVERY_QUOTA_EXCEEDED' : 'DISCOVERY_RATE_LIMITED',
    )
  }
  return new DiscoveryJobStoreError('DISCOVERY_ADMISSION_UNAVAILABLE')
}
```

Feature-store and clock failures become fresh `DISCOVERY_ADMISSION_UNAVAILABLE` errors. Never attach `cause`.

- [ ] **Step 7: Run GREEN and database regression gates**

```bash
npm test --workspace @aivoya/database -- src/discovery/discovery-job-store.test.ts src/jobs/job-quota.test.ts
npm test --workspace @aivoya/database
npm run typecheck --workspace @aivoya/database
npm run lint --workspace @aivoya/database
git diff --check
```

Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add packages/database/src/discovery/discovery-job-store.ts packages/database/src/discovery/discovery-job-store.test.ts
git commit -m "feat(discovery): enforce atomic admission budgets"
```

### Task 3: PostgreSQL Admission and JobRunner Settlement

**Files:**
- Create: `packages/database/prisma/migrations/20260812130000_discovery_admission_feature_read/migration.sql`
- Modify: `packages/database/src/discovery/tenant-feature-flag-store.ts`
- Modify: `packages/database/src/discovery/tenant-feature-flag-store.integration.test.ts`
- Modify: `packages/database/src/discovery/discovery-job-store.ts`
- Modify: `packages/database/src/discovery/discovery-job-store.test.ts`
- Modify: `packages/database/src/discovery/discovery-job-store.integration.test.ts`
- Create: `apps/worker/src/discovery/buyer-discovery-quota.integration.test.ts`

**Interfaces:**
- Consumes: Tasks 1–2 real `DiscoveryJobStore`, `TenantFeatureFlagStore`, `QuotaService`, and exact keys.
- Verifies: atomic admission, concurrency, rollback, tenant isolation, and existing JobRunner monthly settlement.
- Adds one exact boolean database capability but no runtime registration.

- [ ] **Step 0: Add the least-privilege admission flag reader test-first**

The integration fixture exposed a real role mismatch: `aivoya_app` owns atomic admission but cannot directly select from `tenant_feature_flags`, while `aivoya_worker` cannot create the request. Add `app_private.live_buyer_discovery_enabled()` as a no-argument, `STABLE SECURITY DEFINER` function with a controlled search path. It must derive only `app_private.current_tenant_id()`, hard-code `lieying.live_buyer_discovery`, require an active tenant, and return only a boolean. Revoke execution from `PUBLIC`; grant it to `aivoya_app` and `aivoya_worker`; do not grant either role new table privileges.

Add `TenantFeatureFlagStore.isLiveBuyerDiscoveryEnabled(tx): Promise<boolean>` backed by the function. Update `DiscoveryJobStore` to depend on this exact method instead of the generic `isEnabled`. First add focused failing store/unit and PostgreSQL privilege tests, then implement. Assert own-tenant true/false/inactive behavior, cross-tenant isolation, app table denial, worker SELECT-only behavior, and PUBLIC function denial.

- [ ] **Step 1: Update the real discovery-store integration fixture**

For each test tenant, provision with the admin client:

```ts
await admin.entitlementDefinition.createMany({ data: [
  { key: BUYER_DISCOVERY_RUN_ENTITLEMENT_KEY, kind: 'QUOTA', description: 'Buyer discovery runs', unit: 'run' },
  { key: BUYER_DISCOVERY_RATE_ENTITLEMENT_KEY, kind: 'QUOTA', description: 'Buyer discovery provider admissions', unit: 'provider request' },
] })
```

Create an active plan/subscription and current month/hour buckets with explicit test limits. Create the tenant feature flag as enabled. Construct the store with real `JobStore`, `DiscoveryRequestStore`, `TenantFeatureFlagStore`, `QuotaService`, and a fixed clock.

- [ ] **Step 2: Write failing PostgreSQL admission tests**

Assert exact durable state for:

- one successful two-provider admission: request/job/outbox/event counts `1/1/1/1`, monthly balance `{used: 0n, reserved: 1n}`, hourly `{used: 2n, reserved: 0n}`, and ledger actions `RESERVE`, `RESERVE`, `COMMIT` with exact operation keys;
- eight concurrent identical requests: one created result, one monthly reservation, one hourly reserve/commit pair;
- a different request exceeding monthly limit: `DISCOVERY_QUOTA_EXCEEDED`, no new artifacts/ledger effects;
- a different request exceeding hourly capacity: `DISCOVERY_RATE_LIMITED`, no new artifacts or partial monthly reservation;
- missing monthly/hourly bucket maps to its exact configuration code and rolls back;
- false/missing/inactive/cross-tenant flag and buckets cannot admit;
- 20 provider requests create hourly ledger amount `20n` but monthly amount `1n`;
- `beforeCreate` failure after admissions rolls back bucket balances and every ledger/artifact row.

- [ ] **Step 3: Run PostgreSQL admission RED**

```bash
npm run test:integration --workspace @aivoya/database -- --run src/discovery/discovery-job-store.integration.test.ts
```

Expected: FAIL until the updated real fixture and Task 2 behavior align.

- [ ] **Step 4: Make only scoped corrections needed for GREEN**

The approved role-boundary correction in Step 0 is in scope. Do not add other production behavior unless an integration failure exposes a real Task 2 defect. For another real defect, first add a focused failing unit regression to `discovery-job-store.test.ts`, then fix it and include that file in this task's commit/report.

- [ ] **Step 5: Write failing JobRunner settlement tests**

Create discovery jobs through the real admitted store, then run `JobRunner` with a registry containing a test `buyer.discovery.v1` processor. Assert:

```ts
// success
expect(monthly).toMatchObject({ usedValue: 1n, reservedValue: 0n })
expect(hourly).toMatchObject({ usedValue: BigInt(providerCount), reservedValue: 0n })

// retryable nonterminal failure
expect(monthly).toMatchObject({ usedValue: 0n, reservedValue: 1n })

// terminal failure
expect(monthly).toMatchObject({ usedValue: 0n, reservedValue: 0n })
```

Also run duplicate success delivery and assert one monthly commit and no second hourly ledger entry.

- [ ] **Step 6: Run JobRunner settlement RED, then GREEN**

```bash
npm run test:integration --workspace @aivoya/worker -- --run src/discovery/buyer-discovery-quota.integration.test.ts
```

Expected RED: fail before the test fixture constructs the admitted discovery job correctly. Expected GREEN: success, retryable retention, terminal release, and duplicate idempotency all pass on PostgreSQL 16.

- [ ] **Step 7: Run combined Task 3 gates**

```bash
npm run test:integration --workspace @aivoya/database -- --run src/discovery/discovery-job-store.integration.test.ts src/discovery/tenant-feature-flag-store.integration.test.ts src/quota/quota.service.integration.test.ts
npm run test:integration --workspace @aivoya/worker -- --run src/discovery/buyer-discovery-quota.integration.test.ts
npm run typecheck --workspace @aivoya/database
npm run lint --workspace @aivoya/database
npm run typecheck --workspace @aivoya/worker
npm run lint --workspace @aivoya/worker
git diff --check
```

Expected: PASS on PostgreSQL 16 with exact counts recorded.

- [ ] **Step 8: Commit**

```bash
git add packages/database/src/discovery/discovery-job-store.integration.test.ts \
  apps/worker/src/discovery/buyer-discovery-quota.integration.test.ts \
  packages/database/prisma/migrations/20260812130000_discovery_admission_feature_read/migration.sql \
  packages/database/src/discovery/tenant-feature-flag-store.integration.test.ts \
  packages/database/src/discovery/tenant-feature-flag-store.ts \
  packages/database/src/discovery/discovery-job-store.test.ts \
  packages/database/src/discovery/discovery-job-store.ts
git commit -m "test(discovery): verify quota admission settlement"
```

Only add the two production files if the TDD integration cycle exposed and fixed a real defect.

### Task 4: Combined Regression, Safety Gate, and State Documentation

**Files:**
- Modify: `docs/qualification-agent-state.md`

**Interfaces:**
- Records quotas/rate limits complete but inactive and identifies scheduled/recurring discovery as the next Lieying slice.

- [ ] **Step 1: Run database and discovery regressions**

```bash
npm test --workspace @aivoya/database
npm test --workspace @aivoya/worker -- src/discovery buyer-discovery.processor.test.ts
npm test --workspace @aivoya/contracts -- buyer-discovery-request-contracts.test.ts jobs
npm run typecheck --workspace @aivoya/database
npm run lint --workspace @aivoya/database
npm run typecheck --workspace @aivoya/worker
npm run lint --workspace @aivoya/worker
```

Expected: PASS.

- [ ] **Step 2: Run fresh PostgreSQL 16 gates**

```bash
npm run db:generate --workspace @aivoya/database
npm run db:validate --workspace @aivoya/database
npm run test:integration --workspace @aivoya/database -- --run src/discovery/discovery-job-store.integration.test.ts src/discovery/tenant-feature-flag-store.integration.test.ts src/discovery/provider-execution-store.integration.test.ts src/discovery/discovery-store.integration.test.ts src/quota/quota.service.integration.test.ts
npm run test:integration --workspace @aivoya/worker -- --run src/discovery/buyer-discovery-quota.integration.test.ts
```

Expected: PASS on a fresh PostgreSQL 16 fixture. If Docker is unavailable, use `/opt/homebrew/opt/postgresql@16/bin` with a disposable loopback cluster and record version, port, migration count, and teardown.

- [ ] **Step 3: Run safety scans**

```bash
rg -n "DiscoveryJobStore|BuyerDiscoveryRequestExecution|ImportYetiLiveDiscoveryProvider|OutscraperLiveDiscoveryProvider" apps/worker/src/main.ts apps/worker/src/bootstrap.ts apps/worker/src/processors apps/api || true
rg -n "createLead|crm|campaign|outreach|send" apps/worker/src/discovery packages/database/src/discovery/discovery-job-store.ts packages/database/src/jobs/job-quota.ts || true
git diff --name-only c03e378..HEAD | rg '^apps/web/' || true
git diff c03e378..HEAD --check
```

Expected: no production registration, mutation, Web, or whitespace findings.

- [ ] **Step 4: Update project state**

Record exact keys, UTC periods, admission/settlement semantics, test counts, PostgreSQL version, default-deny provisioning, inactive registration, and no CRM/outreach capability. Record scheduled and recurring discovery as next. Keep inherited root-gate failures separate.

- [ ] **Step 5: Commit documentation**

```bash
git add docs/qualification-agent-state.md
git commit -m "docs(discovery): record quota admission completion"
```

- [ ] **Step 6: Run whole-range review and final available regression**

Request independent review from `c03e378` through final head. Fix all Critical and Important findings in one final fix wave, re-review the exact fix commit, then run:

```bash
npm run test --workspaces --if-present
npm run typecheck --workspaces --if-present
npm run lint --workspaces --if-present
npm test
git status --short --branch
git diff c03e378..HEAD --check
```

Report Docker, base-ref, inherited `.env.example`, or resource-contention failures honestly. Do not claim the root gate is green unless it exits zero.
