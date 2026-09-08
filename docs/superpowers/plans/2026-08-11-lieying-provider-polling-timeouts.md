# Lieying Provider Polling and Timeouts Implementation Plan

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已转发到26，不要按旧 PATH 强制切回24。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add durable, provider-accurate Outscraper polling and bounded ImportYeti/Outscraper HTTP timeouts without registering or activating live discovery.

**Architecture:** A shared worker timing utility distinguishes caller cancellation from local request deadlines. A tenant-scoped PostgreSQL checkpoint stores only safe Outscraper operational state and is exposed through an explicitly constructed worker port. The shadow orchestrator runs pollable providers before synchronous providers, so pending Outscraper work resumes without repeatedly calling ImportYeti.

**Tech Stack:** TypeScript 5.9, Node 24 Fetch/Abort APIs, Vitest 4, Prisma 7, PostgreSQL 16, npm workspaces.

## Global Constraints

- Work only in `/Users/winstonsu/aivoya-pro/.worktrees/lieying-live-discovery-20260810` on `feat/lieying-live-discovery-20260810`.
- Follow `docs/superpowers/specs/2026-08-11-lieying-provider-polling-timeouts-design.md` exactly.
- Do not modify `apps/worker/src/main.ts`, `apps/worker/src/processors/processor-registry.ts`, or any file under `apps/web/src`.
- Do not add tenant flags, quotas, schedules, live-shadow invocation, company resolution, provider expansion, or activation logic.
- Never persist credentials, headers, provider request/response payloads, provider URLs, remote error prose, or caller abort reasons in checkpoint state.
- Keep provider credentials constructor-injected and header-only; keep redirects disabled.
- Preserve request-less D005 behavior for providers that do not declare `executionMode: 'POLLABLE'`.
- Do not hold a database transaction open during HTTP calls or delays.
- Write every production change test-first and commit each task only after its focused review gate passes.

## File Structure

- `apps/worker/src/discovery/live-discovery-provider-timing.ts`: abort-aware HTTP deadline and delay primitives.
- `apps/worker/src/discovery/live-discovery-provider-error.ts`: fixed polling/timeout error codes.
- `packages/database/prisma/migrations/20260811120000_buyer_discovery_provider_executions/migration.sql`: safe mutable checkpoint table, RLS, grants, and constraints.
- `packages/database/src/discovery/provider-execution-store.ts`: fenced tenant-scoped checkpoint transitions.
- `apps/worker/src/discovery/live-discovery-provider-execution-state.ts`: transaction-free worker port consumed by Outscraper.
- `apps/worker/src/discovery/postgres-live-discovery-provider-execution-state.ts`: explicit PostgreSQL adapter; never registered by production.
- `apps/worker/src/discovery/buyer-discovery-shadow-orchestrator.ts`: pollable-first execution and safe retryability propagation.
- `apps/worker/src/discovery/buyer-discovery-request-execution.ts`: conversion of shadow failures to fixed job errors.
- Existing ImportYeti and Outscraper executor files: provider-specific timeout/polling behavior.
- `docs/qualification-agent-state.md`: completion evidence and next inactive step.

---

### Task 1: Shared Timeout and Polling Error Primitives

**Files:**
- Modify: `apps/worker/src/discovery/live-discovery-provider-error.ts`
- Modify: `apps/worker/src/discovery/live-discovery-provider-error.test.ts`
- Create: `apps/worker/src/discovery/live-discovery-provider-timing.ts`
- Create: `apps/worker/src/discovery/live-discovery-provider-timing.test.ts`

**Interfaces:**
- Produces five fixed error codes: `PROVIDER_REQUEST_TIMEOUT`, `PROVIDER_POLL_DEADLINE_EXCEEDED`, `PROVIDER_POLL_STATE_INVALID`, `PROVIDER_SUBMISSION_UNKNOWN`, and `PROVIDER_REMOTE_FAILED`.
- Produces `executeWithProviderTimeout()` and `waitForProviderPoll()` for Tasks 5 and 6.

- [ ] **Step 1: Write failing fixed-error tests**

Add table-driven assertions that every new `LiveDiscoveryProviderError` serializes only its fixed fields and that only `PROVIDER_REQUEST_TIMEOUT` is retryable.

```ts
it.each([
  ['PROVIDER_REQUEST_TIMEOUT', true],
  ['PROVIDER_POLL_DEADLINE_EXCEEDED', false],
  ['PROVIDER_POLL_STATE_INVALID', false],
  ['PROVIDER_SUBMISSION_UNKNOWN', false],
  ['PROVIDER_REMOTE_FAILED', false],
] as const)('keeps %s fixed and safe', (code, retryable) => {
  const error = new LiveDiscoveryProviderError({ code, providerId: 'outscraper', retryable })
  expect(error).toMatchObject({ message: code, code, retryable })
  expect(JSON.stringify(error)).not.toContain('secret-or-remote-id')
})
```

- [ ] **Step 2: Write failing timing tests**

Using fake timers, cover successful completion, local timeout actively aborting the operation, caller abort winning without exposing its reason, cleanup after resolve/reject, and abort-aware delay cleanup.

Use these exact public signatures:

```ts
export interface LiveDiscoveryTimerScheduler {
  setTimeout(callback: () => void, delayMs: number): ReturnType<typeof setTimeout>
  clearTimeout(handle: ReturnType<typeof setTimeout>): void
}

export async function executeWithProviderTimeout<T>(input: Readonly<{
  signal?: AbortSignal
  timeoutMs: number
  scheduler?: LiveDiscoveryTimerScheduler
  timeoutError(): Error
  operation(signal: AbortSignal): Promise<T>
}>): Promise<T>

export async function waitForProviderPoll(input: Readonly<{
  signal?: AbortSignal
  delayMs: number
  scheduler?: LiveDiscoveryTimerScheduler
}>): Promise<void>
```

- [ ] **Step 3: Run RED tests**

Run:

```bash
npm test --workspace @aivoya/worker -- live-discovery-provider-error.test.ts live-discovery-provider-timing.test.ts
```

Expected: FAIL because the codes and timing module do not exist.

- [ ] **Step 4: Implement minimal safe timing behavior**

Use a local `AbortController`, a caller abort listener, and one local timer. Track whether the local timer fired so a caller abort always becomes the fixed sanitized `AbortError`, while a local deadline throws `input.timeoutError()`. In `finally`, clear the timer and remove the listener. Never pass `signal.reason` into an error or cause.

`waitForProviderPoll()` resolves after the injected delay, rejects with a fixed `DOMException('The operation was aborted.', 'AbortError')` on caller cancellation, and always clears its timer/listener.

- [ ] **Step 5: Run GREEN and static checks**

```bash
npm test --workspace @aivoya/worker -- live-discovery-provider-error.test.ts live-discovery-provider-timing.test.ts
npm run typecheck --workspace @aivoya/worker
npm run lint --workspace @aivoya/worker
git diff --check
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/worker/src/discovery/live-discovery-provider-error.ts apps/worker/src/discovery/live-discovery-provider-error.test.ts apps/worker/src/discovery/live-discovery-provider-timing.ts apps/worker/src/discovery/live-discovery-provider-timing.test.ts
git commit -m "feat(discovery): add bounded provider timing"
```

---

### Task 2: Durable Provider Execution Checkpoint

**Files:**
- Modify: `packages/database/prisma/schema.prisma`
- Create: `packages/database/prisma/migrations/20260811120000_buyer_discovery_provider_executions/migration.sql`
- Create: `packages/database/src/discovery/provider-execution-store.ts`
- Create: `packages/database/src/discovery/provider-execution-store.integration.test.ts`
- Modify: `packages/database/src/index.ts`

**Interfaces:**
- Produces `ProviderExecutionStore`, checkpoint/identity types, and fenced transition results for Task 4.
- Consumes the existing immutable `BuyerDiscoveryRequest` and its `providerPlan` as the authority for provider identity/fingerprint.

- [ ] **Step 1: Write the migration and schema model**

Add enum `BuyerDiscoveryProviderExecutionState` with exactly:

```prisma
enum BuyerDiscoveryProviderExecutionState {
  SUBMITTING
  POLLING
  READY
  FAILED
  TIMED_OUT
  SUBMISSION_UNKNOWN
}
```

Add `BuyerDiscoveryProviderExecution` with the approved fields and relations. The SQL migration must:

- use `SET ROLE aivoya_owner` / `RESET ROLE`;
- enforce the composite request foreign key and unique `(tenant_id, discovery_request_id, provider_request_id)`;
- check `provider_id = 'outscraper'`, lowercase 64-hex fingerprints, nonnegative counters/versions, lease pairing, and state/remote-ID consistency;
- index `(tenant_id, discovery_request_id)` and `(tenant_id, state, next_poll_at)`;
- enable and force tenant RLS;
- revoke all privileges from app/worker, then grant only `SELECT, INSERT, UPDATE` to `aivoya_worker`;
- grant nothing to `aivoya_app` and never grant `DELETE`.

- [ ] **Step 2: Write failing PostgreSQL store tests**

Create fixtures through the admin client, but exercise store operations through the worker role and tenant transactions. Cover:

```ts
await Promise.all(Array.from({ length: 8 }, () => reserveSameExecution()))
// exactly one result has disposition ACQUIRED

// SUBMITTING + active lease => ACTIVE_LEASE
// SUBMITTING + expired lease => SUBMISSION_UNKNOWN, never reacquired
// SUBMITTING -> POLLING -> POLLING -> READY
// stale resourceVersion and wrong leaseToken fail closed
// foreign tenant cannot see or mutate the row
// app has no privileges; worker has select/insert/update and no delete
```

Also query `information_schema.columns` to prove no payload, response, URL, header, credential, or error-message column exists.

- [ ] **Step 3: Run RED database validation**

```bash
npm run db:generate --workspace @aivoya/database
npm run db:validate --workspace @aivoya/database
npm run test:integration --workspace @aivoya/database -- --run src/discovery/provider-execution-store.integration.test.ts
```

Expected: FAIL because the store and migrated table do not exist.

- [ ] **Step 4: Implement the fenced store**

Export these public shapes:

```ts
export type ProviderExecutionIdentity = Readonly<{
  tenantId: string
  discoveryRequestId: string
  providerId: 'outscraper'
  providerRequestId: string
  requestFingerprint: string
}>

export type ProviderExecutionCheckpoint = ProviderExecutionIdentity & Readonly<{
  id: string
  state: 'SUBMITTING' | 'POLLING' | 'READY' | 'FAILED' | 'TIMED_OUT' | 'SUBMISSION_UNKNOWN'
  remoteRequestId?: string
  submittedAt?: Date
  nextPollAt?: Date
  deadlineAt?: Date
  lastPolledAt?: Date
  pollCount: number
  failureCode?: string
  submissionLeaseExpiresAt?: Date
  resourceVersion: number
}>

export class ProviderExecutionStore {
  reserveSubmission(tx: Prisma.TransactionClient, input: ProviderExecutionIdentity & {
    now: Date; leaseDurationMs: number
  }): Promise<
    | { disposition: 'ACQUIRED'; checkpoint: ProviderExecutionCheckpoint; leaseToken: string }
    | { disposition: 'ACTIVE_LEASE' | 'EXISTING'; checkpoint: ProviderExecutionCheckpoint }
  >
  load(tx: Prisma.TransactionClient, input: ProviderExecutionIdentity): Promise<ProviderExecutionCheckpoint | null>
  recordSubmitted(tx: Prisma.TransactionClient, input: RecordSubmittedInput): Promise<ProviderExecutionCheckpoint>
  recordPollPending(tx: Prisma.TransactionClient, input: RecordPollPendingInput): Promise<ProviderExecutionCheckpoint>
  recordReady(tx: Prisma.TransactionClient, input: RecordReadyInput): Promise<ProviderExecutionCheckpoint>
  recordTerminal(tx: Prisma.TransactionClient, input: RecordTerminalInput): Promise<ProviderExecutionCheckpoint>
}
```

Validate the parent request and exact provider-plan identity before insertion. Reserve with `INSERT ... ON CONFLICT DO NOTHING RETURNING`; only an inserted caller receives the generated lease token. Fence every transition on identity, fingerprint, current state, expected `resource_version`, and lease token where required. Increment the version exactly once and set `updated_at` on success. Expired submission leases transition atomically to `SUBMISSION_UNKNOWN`.

Use only fixed store error codes:

```ts
type ProviderExecutionStoreErrorCode =
  | 'PROVIDER_EXECUTION_REQUEST_NOT_FOUND'
  | 'PROVIDER_EXECUTION_SCOPE_MISMATCH'
  | 'PROVIDER_EXECUTION_IDENTITY_CONFLICT'
  | 'PROVIDER_EXECUTION_VERSION_CONFLICT'
  | 'PROVIDER_EXECUTION_TRANSITION_INVALID'
```

- [ ] **Step 5: Run GREEN database gates**

```bash
npm run db:generate --workspace @aivoya/database
npm run db:validate --workspace @aivoya/database
npm run test:integration --workspace @aivoya/database -- --run src/discovery/provider-execution-store.integration.test.ts
npm run typecheck --workspace @aivoya/database
npm run lint --workspace @aivoya/database
git diff --check
```

Expected: PASS on PostgreSQL 16.

- [ ] **Step 6: Commit**

```bash
git add packages/database/prisma/schema.prisma packages/database/prisma/migrations/20260811120000_buyer_discovery_provider_executions/migration.sql packages/database/src/discovery/provider-execution-store.ts packages/database/src/discovery/provider-execution-store.integration.test.ts packages/database/src/index.ts
git commit -m "feat(discovery): persist provider polling checkpoints"
```

---

### Task 3: Pollable-First Orchestration and Retryability

**Files:**
- Modify: `apps/worker/src/discovery/buyer-discovery-shadow-orchestrator.ts`
- Modify: `apps/worker/src/discovery/buyer-discovery-shadow-orchestrator.test.ts`
- Modify: `apps/worker/src/discovery/buyer-discovery-request-execution.ts`
- Modify: `apps/worker/src/discovery/buyer-discovery-request-execution.test.ts`

**Interfaces:**
- Adds optional `discoveryRequestId` to `BuyerDiscoveryShadowRequest` and provider execution input.
- Adds optional `executionMode: 'SYNCHRONOUS' | 'POLLABLE'` to `BuyerDiscoveryProviderPort`, defaulting to synchronous.
- Preserves fixed provider retryability through `BuyerDiscoveryShadowError` and `JobExecutionError`.

- [ ] **Step 1: Write failing pollable-first tests**

Cover:

```ts
const pollable = provider('outscraper', 'POLLABLE', pending())
const synchronous = provider('importyeti', 'SYNCHRONOUS', completedImportYeti())
const result = await orchestrator.run(requestWithDiscoveryRequestId())
expect(result.state).toBe('PENDING')
expect(pollable.execute).toHaveBeenCalledOnce()
expect(synchronous.execute).not.toHaveBeenCalled()
expect(persistence.persist).not.toHaveBeenCalled()
```

Also prove all pollable providers run concurrently; once they all complete, synchronous providers run concurrently; default-mode providers retain existing parallel D005 behavior; pending identities remain deterministically sorted; and `discoveryRequestId` is passed only when present.

- [ ] **Step 2: Write failing retryability tests**

Throw a structural sanitized provider error `{ name: 'LiveDiscoveryProviderError', code: 'PROVIDER_REQUEST_TIMEOUT', retryable: true }`. Assert the shadow error copies only fixed code/retryability, has no cause, and serializes no provider text. Assert `BuyerDiscoveryRequestExecution` converts it to:

```ts
expect(error).toMatchObject({
  name: 'Error',
  code: 'PROVIDER_REQUEST_TIMEOUT',
  message: 'PROVIDER_REQUEST_TIMEOUT',
  retryable: true,
})
```

Unknown provider exceptions must become non-retryable fixed `PROVIDER_EXECUTION_FAILED` without a cause.

- [ ] **Step 3: Run RED tests**

```bash
npm test --workspace @aivoya/worker -- buyer-discovery-shadow-orchestrator.test.ts buyer-discovery-request-execution.test.ts
```

Expected: FAIL on missing modes/fields/retryability.

- [ ] **Step 4: Implement staged orchestration**

Partition normalized provider requests by the bound provider's mode. Reuse one helper for execute, tenant validation, run-window validation, cancellation, and safe wrapping. Execute pollable requests with `Promise.all`; return the existing `PENDING` result before synchronous execution if any are pending. Otherwise execute synchronous requests with `Promise.all`, merge completions, and retain canonical deterministic ordering.

Extend `BuyerDiscoveryShadowError` with:

```ts
readonly retryable: boolean
readonly providerErrorCode: string | undefined
```

Use a strict structural guard for the five existing/new `LiveDiscoveryProviderErrorCode` values. Never retain the thrown provider object as a cause. In `BuyerDiscoveryRequestExecution`, catch shadow errors and throw a fixed `JobExecutionError(error.providerErrorCode ?? error.code, error.providerErrorCode ?? error.code, error.retryable)`.

- [ ] **Step 5: Run GREEN regression**

```bash
npm test --workspace @aivoya/worker -- buyer-discovery-shadow-orchestrator.test.ts buyer-discovery-request-execution.test.ts buyer-discovery.processor.test.ts
npm run typecheck --workspace @aivoya/worker
npm run lint --workspace @aivoya/worker
git diff --check
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/worker/src/discovery/buyer-discovery-shadow-orchestrator.ts apps/worker/src/discovery/buyer-discovery-shadow-orchestrator.test.ts apps/worker/src/discovery/buyer-discovery-request-execution.ts apps/worker/src/discovery/buyer-discovery-request-execution.test.ts
git commit -m "feat(discovery): stage pollable providers first"
```

---

### Task 4: Explicit PostgreSQL Checkpoint Adapter

**Files:**
- Create: `apps/worker/src/discovery/live-discovery-provider-execution-state.ts`
- Create: `apps/worker/src/discovery/postgres-live-discovery-provider-execution-state.ts`
- Create: `apps/worker/src/discovery/postgres-live-discovery-provider-execution-state.test.ts`

**Interfaces:**
- Produces a transaction-free `LiveDiscoveryProviderExecutionStatePort` for Outscraper.
- Adapts `ProviderExecutionStore` using one short tenant transaction per state operation.

- [ ] **Step 1: Write failing adapter tests**

Assert every port operation opens exactly one transaction with the bound `TenantTransactionContext`, calls the matching store method, and rejects a tenant mismatch before opening a transaction.

```ts
const port = createPostgresLiveDiscoveryProviderExecutionState(CONTEXT, {
  store,
  transactionRunner,
})
await port.load(identity(CONTEXT.tenantId))
expect(transactionRunner).toHaveBeenCalledWith(CONTEXT, expect.any(Function))
expect(store.load).toHaveBeenCalledWith(transaction, identity(CONTEXT.tenantId))
```

- [ ] **Step 2: Define the worker port**

Expose the same operation inputs/results as the database store but without `Prisma.TransactionClient`. Keep dates and safe checkpoint metadata typed; do not add payload/URL/error prose fields.

```ts
export interface LiveDiscoveryProviderExecutionStatePort {
  reserveSubmission(input: ReserveProviderSubmissionInput): Promise<ReserveProviderSubmissionResult>
  load(input: ProviderExecutionIdentity): Promise<ProviderExecutionCheckpoint | null>
  recordSubmitted(input: RecordSubmittedInput): Promise<ProviderExecutionCheckpoint>
  recordPollPending(input: RecordPollPendingInput): Promise<ProviderExecutionCheckpoint>
  recordReady(input: RecordReadyInput): Promise<ProviderExecutionCheckpoint>
  recordTerminal(input: RecordTerminalInput): Promise<ProviderExecutionCheckpoint>
}
```

- [ ] **Step 3: Run RED**

```bash
npm test --workspace @aivoya/worker -- postgres-live-discovery-provider-execution-state.test.ts
```

Expected: FAIL because the port/adapter do not exist.

- [ ] **Step 4: Implement the explicit adapter**

Follow the transaction-runner pattern in `buyer-discovery-shadow-persistence.ts`. Default to `new ProviderExecutionStore()` and `withTenantTransaction`, but allow both to be injected. Assert `input.tenantId === context.tenantId` for every operation before opening a transaction. Translate database store errors only by fixed code; never attach a cause.

- [ ] **Step 5: Run GREEN**

```bash
npm test --workspace @aivoya/worker -- postgres-live-discovery-provider-execution-state.test.ts
npm run typecheck --workspace @aivoya/worker
npm run lint --workspace @aivoya/worker
git diff --check
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/worker/src/discovery/live-discovery-provider-execution-state.ts apps/worker/src/discovery/postgres-live-discovery-provider-execution-state.ts apps/worker/src/discovery/postgres-live-discovery-provider-execution-state.test.ts
git commit -m "feat(discovery): adapt durable polling state"
```

---

### Task 5: Bounded Synchronous ImportYeti Requests

**Files:**
- Modify: `apps/worker/src/discovery/importyeti-live-discovery-provider.ts`
- Modify: `apps/worker/src/discovery/importyeti-live-discovery-provider.test.ts`

**Interfaces:**
- Consumes `executeWithProviderTimeout()` and the fixed provider error contract.
- Keeps `executionMode` absent/default synchronous.

- [ ] **Step 1: Write failing timeout tests**

Add constructor dependencies:

```ts
requestTimeoutMs?: number // default 8_000
scheduler?: LiveDiscoveryTimerScheduler
```

Use fake timers and an injected fetch that only rejects when its signal aborts. Assert local timeout becomes fixed retryable `PROVIDER_REQUEST_TIMEOUT`; caller cancellation remains a sanitized `AbortError`; successful/rejected fetches clear timers; no serialized error contains API key, URL, request, or abort reason.

Replace legacy pending expectations: HTTP `202` and top-level pending statuses are invalid for this synchronous provider and return non-retryable `PROVIDER_RESPONSE_INVALID`, avoiding repeated paid retries without a documented ImportYeti poll token.

- [ ] **Step 2: Run RED**

```bash
npm test --workspace @aivoya/worker -- importyeti-live-discovery-provider.test.ts live-discovery-provider-timing.test.ts
```

Expected: FAIL because fetch is not locally bounded and pending is still returned.

- [ ] **Step 3: Implement bounded execution**

Validate `requestTimeoutMs` as a positive safe integer before fetch. Wrap only the fetch call with `executeWithProviderTimeout()`, forwarding its local signal. Use:

```ts
timeoutError: () => new LiveDiscoveryProviderError({
  code: 'PROVIDER_REQUEST_TIMEOUT', providerId: 'importyeti', retryable: true,
})
```

Preserve exact completed payload, deterministic retrieval time, URL/header mapping, credential guards, and redirect behavior.

- [ ] **Step 4: Run GREEN**

```bash
npm test --workspace @aivoya/worker -- importyeti-live-discovery-provider.test.ts live-discovery-provider-error.test.ts live-discovery-provider-timing.test.ts buyer-discovery-shadow-orchestrator.test.ts
npm run typecheck --workspace @aivoya/worker
npm run lint --workspace @aivoya/worker
git diff --check
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/worker/src/discovery/importyeti-live-discovery-provider.ts apps/worker/src/discovery/importyeti-live-discovery-provider.test.ts
git commit -m "feat(discovery): bound ImportYeti requests"
```

---

### Task 6: Durable Outscraper Async Submission and Polling

**Files:**
- Modify: `apps/worker/src/discovery/outscraper-live-discovery-provider.ts`
- Modify: `apps/worker/src/discovery/outscraper-live-discovery-provider.test.ts`

**Interfaces:**
- Consumes Tasks 1, 2, and 4 state/timing interfaces.
- Produces `executionMode = 'POLLABLE'` and durable submit/poll/resume behavior.

- [ ] **Step 1: Write failing submission/state tests**

Extend dependencies with:

```ts
executionState: LiveDiscoveryProviderExecutionStatePort
pollingBase?: string
requestTimeoutMs?: number
executionBudgetMs?: number
overallDeadlineMs?: number
submissionLeaseMs?: number
now?: () => Date
scheduler?: LiveDiscoveryTimerScheduler
```

Assert:

- missing/invalid `discoveryRequestId` rejects before state/fetch;
- initial URL uses `async=true`, exact allowlisted fields, header-only key, and manual redirects;
- one acquired reservation submits exactly once;
- active lease returns `PENDING` with no fetch;
- existing `POLLING`/`READY` states poll without submitting;
- expired/ambiguous submission never resubmits;
- `202 Pending` requires a safe ID; `200 Success` requires safe ID and data;
- optional `results_location` matches the configured polling origin/path and exact decoded ID but is never persisted or followed.

- [ ] **Step 2: Write failing polling/timeout tests**

Cover pending-to-success, pending-to-failure, resume after retry, deterministic `1s/2s/4s/8s` delays from durable poll count, current 20-second budget returning `PENDING`, per-poll 8-second timeout preserving resumable state, four-minute deadline becoming terminal, caller cancellation, and timer cleanup.

Security cases must include path traversal, double decoding, cross-origin locations, credential-bearing IDs/URLs/payloads, oversized IDs, malformed JSON, redirects, and upstream prose. Test completed and pending credential echoes using raw, form-encoded, percent-encoded, malformed-neighbor, and double-encoded forms.

- [ ] **Step 3: Run RED**

```bash
npm test --workspace @aivoya/worker -- outscraper-live-discovery-provider.test.ts live-discovery-provider-timing.test.ts postgres-live-discovery-provider-execution-state.test.ts
```

Expected: FAIL because Outscraper still performs synchronous one-shot requests.

- [ ] **Step 4: Implement the state machine**

Use exact defaults:

```ts
const DEFAULT_POLLING_BASE = 'https://api.outscraper.cloud/requests'
const DEFAULT_REQUEST_TIMEOUT_MS = 8_000
const DEFAULT_EXECUTION_BUDGET_MS = 20_000
const DEFAULT_OVERALL_DEADLINE_MS = 240_000
const DEFAULT_SUBMISSION_LEASE_MS = 15_000
const pollDelayMs = (pollCount: number) => Math.min(1_000 * 2 ** pollCount, 8_000)
```

Build the execution identity from tenant, durable discovery request, provider request, and request fingerprint. Reserve before HTTP and use only the lease token returned by `reserveSubmission`; the durable store is the sole token authority. Never keep a DB transaction open across fetch or delay.

Initial submission timeout/network ambiguity must call `recordTerminal(...SUBMISSION_UNKNOWN...)` using the lease fence and throw fixed `PROVIDER_SUBMISSION_UNKNOWN`. Once a remote ID exists, never call the submission endpoint again.

Build poll URLs locally as `{validatedPollingBase}/{encodeURIComponent(remoteRequestId)}`. For each HTTP call, use the minimum remaining request, execution-budget, and durable-deadline time. Return `PENDING` before a delay/request that cannot fit the current budget. Mark deadline expiry `TIMED_OUT`; mark provider failure `FAILED`; mark success `READY` and return unchanged safe payload.

Map every database/port conflict to fixed non-retryable `PROVIDER_POLL_STATE_INVALID` without retaining a cause.

- [ ] **Step 5: Run GREEN provider gates**

```bash
npm test --workspace @aivoya/worker -- outscraper-live-discovery-provider.test.ts live-discovery-provider-security.test.ts live-discovery-provider-timing.test.ts postgres-live-discovery-provider-execution-state.test.ts buyer-discovery-shadow-orchestrator.test.ts
npm run typecheck --workspace @aivoya/worker
npm run lint --workspace @aivoya/worker
git diff --check
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/worker/src/discovery/outscraper-live-discovery-provider.ts apps/worker/src/discovery/outscraper-live-discovery-provider.test.ts
git commit -m "feat(discovery): poll Outscraper durably"
```

---

### Task 7: Combined Regression, Security Gate, and State Documentation

**Files:**
- Modify: `docs/qualification-agent-state.md`

**Interfaces:**
- Records item 3 as implemented but inactive and identifies tenant feature flags as the next slice.

- [ ] **Step 1: Run combined worker and contract regressions**

```bash
npm test --workspace @aivoya/worker -- src/discovery buyer-discovery.processor.test.ts
npm test --workspace @aivoya/contracts -- buyer-discovery-request-contracts.test.ts jobs
npm run typecheck --workspace @aivoya/worker
npm run lint --workspace @aivoya/worker
```

Expected: PASS.

- [ ] **Step 2: Run PostgreSQL 16 gates**

```bash
npm run db:generate --workspace @aivoya/database
npm run db:validate --workspace @aivoya/database
npm run test:integration --workspace @aivoya/database -- --run src/discovery/provider-execution-store.integration.test.ts src/discovery/discovery-job-store.integration.test.ts src/discovery/discovery-store.integration.test.ts
npm run typecheck --workspace @aivoya/database
npm run lint --workspace @aivoya/database
```

Expected: PASS with a fresh PostgreSQL 16 fixture. If Docker is unavailable, use the repository's approved disposable loopback PostgreSQL 16 fixture and report that environment explicitly.

- [ ] **Step 3: Run safety scans**

```bash
rg -n "ImportYetiLiveDiscoveryProvider|OutscraperLiveDiscoveryProvider|createPostgresLiveDiscoveryProviderExecutionState" apps/worker/src/main.ts apps/worker/src/processors apps/api packages/database/src/index.ts || true
rg -n "createLead|crm|campaign|outreach|send" apps/worker/src/discovery packages/database/src/discovery/provider-execution-store.ts || true
git diff --name-only 3008530..HEAD | rg '^apps/web/' || true
git diff 3008530..HEAD --check
```

Expected: no production registration, mutation, Web, or whitespace findings. The database barrel export of the store is expected; no executor or adapter registration is allowed.

- [ ] **Step 4: Update project state**

Record:

- item 3 polling/timeouts complete but inactive;
- exact worker/database test counts and PostgreSQL version;
- durable checkpoint security properties;
- no production registration or CRM/outreach capability;
- item 4 tenant feature flags as the next eligible slice;
- inherited root-gate environment failures separately from feature results.

- [ ] **Step 5: Run final review and full available regression**

Request an independent whole-range review from base `3008530` through the final implementation head. Fix all Critical and Important findings, re-review the exact fix commit, then run:

```bash
npm run test --workspaces --if-present
npm run typecheck --workspaces --if-present
npm run lint --workspaces --if-present
git status --short --branch
git diff 3008530..HEAD --check
```

Run root `npm test` and report inherited Docker/security-smoke failures honestly; do not claim the root gate is green unless it exits zero.

- [ ] **Step 6: Commit documentation**

```bash
git add docs/qualification-agent-state.md
git commit -m "docs(discovery): record polling timeout completion"
```
