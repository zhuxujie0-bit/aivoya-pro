# Lieying Scheduled and Recurring Discovery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add durable, tenant-scoped one-time, daily, and weekly discovery schedules that materialize the existing request-first admission path without activating live discovery.

**Architecture:** PostgreSQL stores mutable schedule control rows and immutable occurrence history. A leased materializer derives deterministic identities, revalidates the original requester, and invokes `DiscoveryJobStore` at occurrence time so feature and quota policy remain atomic with request/job creation. The implementation is exported for explicit construction but remains absent from production roles and registries.

**Tech Stack:** TypeScript, Zod, Prisma 7, PostgreSQL 16, `cron-parser` 4.9, Vitest, existing BackgroundJob/Outbox/Quota/JobRunner infrastructure.

## Global Constraints

- Schedule kinds are exactly `ONCE`, `DAILY`, and `WEEKLY`; arbitrary cron input is forbidden.
- Recurring schedules use validated IANA time zones and exact `HH:mm` local time.
- Missed recurring slots are skipped, never backfilled; calculate the next occurrence strictly after the materializer clock.
- Every occurrence uses the original human requester and revalidates an active same-tenant membership.
- Deterministic occurrence/request/job IDs bind tenant, schedule, revision, and exact scheduled instant.
- Admission occurs only through the existing `DiscoveryJobStore`; do not duplicate feature or quota logic.
- Capacity exhaustion records a skipped occurrence; disabled/unconfigured/requester policy pauses; uncertain infrastructure retains the lease until expiry.
- `aivoya_worker` receives SELECT only on scheduling tables in this inactive slice.
- Do not add a production worker role, processor registration, provider construction, route, UI, numeric entitlement provisioning, CRM, campaign, outreach, or send capability.
- PostgreSQL occurrence history is immutable and both tables use forced RLS.

---

### Task 1: Strict Schedule Contracts, Recurrence, and Deterministic Identities

**Files:**
- Create: `packages/contracts/src/buyer-discovery-schedule.ts`
- Create: `packages/contracts/src/buyer-discovery-schedule.test.ts`
- Modify: `packages/contracts/src/index.ts`
- Create: `packages/database/src/discovery/discovery-schedule-time.ts`
- Create: `packages/database/src/discovery/discovery-schedule-time.test.ts`
- Modify: `packages/database/src/index.ts`
- Modify: `packages/database/package.json`
- Modify: `package-lock.json`

**Interfaces:**
- Produces `buyerDiscoveryScheduleRequestTemplateSchema`, `buyerDiscoveryScheduleDefinitionSchema`, `buyerDiscoveryScheduleCreateSchema`, and their inferred types.
- Produces `nextDiscoveryScheduleOccurrence(definition, after): Date | null`.
- Produces `materializeDiscoverySchedulePayload(template, scheduledFor): BuyerDiscoveryRequestPayload`.
- Produces `discoveryScheduleOccurrenceIdentities(input): { occurrenceId: string; discoveryRequestId: string; jobId: string }`.

- [ ] **Step 1: Write strict contract RED tests**

Cover literal fixtures for:

```ts
const daily = { kind: 'DAILY', timeZone: 'Asia/Shanghai', localTime: '09:30' }
const weekly = { kind: 'WEEKLY', timeZone: 'America/New_York', localTime: '08:15', isoWeekdays: [1, 3, 5] }
const once = { kind: 'ONCE', runAt: '2026-08-20T01:00:00.000Z' }
```

Assert strict-object rejection, invalid IANA zones, invalid times, duplicate/unsorted/out-of-range weekdays, past/invalid instant syntax, max-attempt bounds, tenant mismatch, provider count bounds, and credential-shaped nested keys. Assert the canonical weekly output has sorted unique weekdays.

- [ ] **Step 2: Run contracts RED**

```bash
npm test --workspace @aivoya/contracts -- buyer-discovery-schedule.test.ts
```

Expected: FAIL because the module and schemas do not exist.

- [ ] **Step 3: Implement and export the contracts**

Use `Intl.DateTimeFormat(undefined, { timeZone })` inside a Zod refinement. Reuse the existing discovery fingerprint, provider payload, trade-timeline, and credential validation by exporting/refactoring only the minimum schemas from `buyer-discovery-request.ts`; do not fork their logic. `buyerDiscoveryScheduleCreateSchema` must contain:

```ts
{
  id: UUID,
  tenantId: UUID,
  createdById: UUID,
  definition: ONCE | DAILY | WEEKLY,
  requestTemplate: BuyerDiscoveryScheduleRequestTemplate,
  maxAttempts: integer 1..20,
}
```

Canonicalize weekly days with a transform before fingerprint use.

- [ ] **Step 4: Write recurrence and identity RED tests**

Assert exact UTC results for:

- Shanghai daily `09:30` after `2026-08-12T00:00:00Z` → `2026-08-12T01:30:00Z`;
- New York weekdays across a normal week;
- New York spring-forward nonexistent `02:30` advances according to `cron-parser`'s next valid occurrence;
- New York fall-back `01:30` is deterministic;
- `ONCE` returns the future instant and returns null once `after >= runAt`;
- materialized request and every provider request use the exact `scheduledFor.toISOString()`;
- identical identity inputs return three stable RFC-4122 UUIDs, while revision or instant changes alter all three.

- [ ] **Step 5: Run recurrence RED**

```bash
npm test --workspace @aivoya/database -- src/discovery/discovery-schedule-time.test.ts
```

Expected: FAIL because helpers and the direct dependency do not exist.

- [ ] **Step 6: Add the direct dependency and minimal implementation**

```bash
npm install cron-parser@4.9.0 --workspace @aivoya/database
```

Generate only internal cron strings:

```ts
DAILY  -> `${minute} ${hour} * * *`
WEEKLY -> `${minute} ${hour} * * ${isoWeekdays.map(toCronWeekday).join(',')}`
```

Use a domain-separated SHA-256 digest for each identity kind, copy the first 16 bytes, set UUID version bits to 5 and RFC variant bits, then format as a UUID. Reject invalid dates before hashing.

- [ ] **Step 7: Run Task 1 GREEN gates**

```bash
npm test --workspace @aivoya/contracts -- buyer-discovery-schedule.test.ts buyer-discovery-request-contracts.test.ts
npm run build --workspace @aivoya/contracts
npm test --workspace @aivoya/database -- src/discovery/discovery-schedule-time.test.ts
npm run typecheck --workspace @aivoya/contracts
npm run lint --workspace @aivoya/contracts
npm run typecheck --workspace @aivoya/database
npm run lint --workspace @aivoya/database
git diff --check
```

- [ ] **Step 8: Commit**

```bash
git add packages/contracts/src/buyer-discovery-schedule.ts \
  packages/contracts/src/buyer-discovery-schedule.test.ts packages/contracts/src/index.ts \
  packages/database/src/discovery/discovery-schedule-time.ts \
  packages/database/src/discovery/discovery-schedule-time.test.ts packages/database/src/index.ts \
  packages/database/package.json package-lock.json
git commit -m "feat(discovery): define durable schedules"
```

### Task 2: PostgreSQL Schedule Lifecycle, Leasing, and Privileges

**Files:**
- Modify: `packages/database/prisma/schema.prisma`
- Create: `packages/database/prisma/migrations/20260812150000_buyer_discovery_schedules/migration.sql`
- Create: `packages/database/src/discovery/discovery-schedule-store.ts`
- Create: `packages/database/src/discovery/discovery-schedule-store.test.ts`
- Create: `packages/database/src/discovery/discovery-schedule-store.integration.test.ts`
- Modify: `packages/database/src/index.ts`

**Interfaces:**
- Consumes Task 1 contracts, recurrence, payload fingerprinting, and canonical hashing.
- Produces `DiscoveryScheduleStore`, `DiscoveryScheduleRecord`, `DiscoveryScheduleClaim`, and `DiscoveryScheduleStoreError`.
- Store methods:

```ts
create(tx, context, input, now): Promise<{ created: boolean; schedule: DiscoveryScheduleRecord }>
findById(tx, { tenantId, scheduleId }): Promise<DiscoveryScheduleRecord | null>
claimDue(tx, { tenantId, owner, now, leaseMs, limit }): Promise<DiscoveryScheduleClaim[]>
assertActiveRequester(tx, claim): Promise<void>
recordAdmitted(tx, claim, identities, now): Promise<void>
settlePolicyFailure(tx, claim, code, now): Promise<'SKIPPED' | 'PAUSED'>
pause(tx, input): Promise<DiscoveryScheduleRecord>
resume(tx, input, now): Promise<DiscoveryScheduleRecord>
disable(tx, input): Promise<DiscoveryScheduleRecord>
```

- [ ] **Step 1: Add Prisma models and write store unit RED tests**

Add enums `BuyerDiscoveryScheduleStatus`, `BuyerDiscoveryScheduleKind`, and `BuyerDiscoveryScheduleOccurrenceOutcome`. Add the two models exactly as specified in the design, including relations to tenant, creator, admitted request, and admitted background job.

Unit tests must assert:

- create validates tenant/context/requester and rejects past `ONCE`;
- same ID plus same canonical fingerprints replays, different content conflicts;
- claim bounds are `limit 1..100`, positive lease, finite clock;
- resume rejects `COMPLETED`/`DISABLED`, validates requester, and recomputes recurring next time;
- pause/disable clear leases; disable clears next occurrence;
- stable errors expose codes only and retain no database cause.

- [ ] **Step 2: Run store unit RED**

```bash
npm run db:generate --workspace @aivoya/database
npm test --workspace @aivoya/database -- src/discovery/discovery-schedule-store.test.ts
```

Expected: FAIL because the migration/store behavior is absent.

- [ ] **Step 3: Write migration with forced RLS and immutable occurrences**

The migration must:

- create the three enums and two tables;
- enforce all tenant-composite foreign keys and admitted outcome/reference checks;
- create due, tenant-list, and occurrence-history indexes;
- create an occurrence immutability trigger function scoped to this table;
- force RLS on both tables with current-tenant policies;
- revoke all from `PUBLIC`, `aivoya_app`, and `aivoya_worker` before grants;
- grant app `SELECT, INSERT, UPDATE` on schedules and `SELECT, INSERT` on occurrences;
- grant worker `SELECT` only on both tables;
- grant no DELETE privilege.

- [ ] **Step 4: Implement store lifecycle and lease fencing**

Use `SELECT ... FOR UPDATE SKIP LOCKED` plus one UPDATE/RETURNING statement for `claimDue`. Every mutation after claiming must require exact tenant, schedule, revision, owner, token, scheduled instant, and unexpired lease. `assertActiveRequester` must require active tenant, active user, and active same-tenant membership.

`settlePolicyFailure` mappings are exact:

```ts
DISCOVERY_QUOTA_EXCEEDED -> SKIPPED_CAPACITY
DISCOVERY_RATE_LIMITED -> SKIPPED_RATE_LIMIT
DISCOVERY_FEATURE_DISABLED -> pause FEATURE_DISABLED
DISCOVERY_QUOTA_NOT_CONFIGURED -> pause ADMISSION_NOT_CONFIGURED
DISCOVERY_RATE_LIMIT_NOT_CONFIGURED -> pause ADMISSION_NOT_CONFIGURED
REQUESTER_INACTIVE -> pause REQUESTER_INACTIVE
```

For skipped recurring occurrences, compute next strictly after `now`; for skipped one-time, mark completed. Do not accept `DISCOVERY_ADMISSION_UNAVAILABLE` here.

- [ ] **Step 5: Run store unit GREEN**

```bash
npm test --workspace @aivoya/database -- src/discovery/discovery-schedule-store.test.ts
```

- [ ] **Step 6: Write PostgreSQL privilege/lifecycle RED tests**

On a fresh PostgreSQL 16 fixture assert:

- app create/replay/conflict and same-tenant lifecycle;
- active requester required at create and resume;
- missing/inactive/foreign membership rejection;
- app has exact table privileges, worker SELECT only, PUBLIC none;
- forced RLS and cross-tenant reads/updates/claims are denied or invisible;
- occurrences reject UPDATE/DELETE and malformed admitted/skip combinations;
- concurrent claimers return one matching tokenized claim;
- an expired lease is reclaimed, but a stale owner/token cannot settle;
- pause/resume/disable and one-time completion produce exact state.

- [ ] **Step 7: Run PostgreSQL RED then GREEN**

```bash
npm run test:integration --workspace @aivoya/database -- --run src/discovery/discovery-schedule-store.integration.test.ts
```

Use the existing disposable PostgreSQL 16 fallback when Docker is unavailable. Expected final result: PASS with version, port, migration count, and teardown recorded.

- [ ] **Step 8: Run Task 2 gates and commit**

```bash
npm run db:validate --workspace @aivoya/database
npm test --workspace @aivoya/database -- src/discovery/discovery-schedule-store.test.ts
npm run typecheck --workspace @aivoya/database
npm run lint --workspace @aivoya/database
git diff --check
git add packages/database/prisma/schema.prisma \
  packages/database/prisma/migrations/20260812150000_buyer_discovery_schedules/migration.sql \
  packages/database/src/discovery/discovery-schedule-store.ts \
  packages/database/src/discovery/discovery-schedule-store.test.ts \
  packages/database/src/discovery/discovery-schedule-store.integration.test.ts \
  packages/database/src/index.ts
git commit -m "feat(discovery): persist scheduled discovery"
```

### Task 3: Leased Admission Materializer and Coordinator

**Files:**
- Create: `apps/worker/src/discovery/discovery-schedule-materializer.ts`
- Create: `apps/worker/src/discovery/discovery-schedule-materializer.test.ts`
- Create: `apps/worker/src/discovery/discovery-schedule-coordinator.ts`
- Create: `apps/worker/src/discovery/discovery-schedule-coordinator.test.ts`

**Interfaces:**
- Consumes `DiscoveryScheduleStore`, `DiscoveryScheduleClaim`, `DiscoveryJobStore`, `ActiveTenantCatalog`, `withTenantTransaction`, Task 1 identity/payload helpers.
- Produces:

```ts
class DiscoveryScheduleMaterializer {
  materialize(claim: DiscoveryScheduleClaim): Promise<'ADMITTED' | 'SKIPPED' | 'PAUSED' | 'RETRY'>
}

class DiscoveryScheduleCoordinator {
  tick(): Promise<{ claimed: number; admitted: number; skipped: number; paused: number; retry: number }>
  run(signal: AbortSignal): Promise<void>
}
```

- [ ] **Step 1: Write materializer RED tests**

Use specific fakes at transaction boundaries and assert observable behavior:

- active requester + admission success calls `createDiscoveryJob` once with deterministic IDs/timestamps, then `recordAdmitted` in the same transaction;
- duplicate/replayed claim returns admitted without a second quota/admission call when occurrence already exists;
- requester inactive settles `REQUESTER_INACTIVE` without calling admission;
- each stable admission code maps to exact skip/pause settlement;
- `DISCOVERY_ADMISSION_UNAVAILABLE`, unknown errors, lease loss, invalid clock, and transaction failure return `RETRY`, do not settle, and retain no cause/prose;
- aborted signal stops before new materialization work.

- [ ] **Step 2: Run materializer RED**

```bash
npm test --workspace @aivoya/worker -- src/discovery/discovery-schedule-materializer.test.ts
```

Expected: FAIL because the materializer is absent.

- [ ] **Step 3: Implement the two-transaction failure boundary**

The admission transaction must let `DiscoveryJobStoreError` escape so quota writes roll back. Catch it outside, and open a second transaction only for the stable settlement mappings from Task 2. Never settle unexpected errors. Use only stable result labels; do not expose caught messages.

- [ ] **Step 4: Write coordinator RED tests**

Assert:

- active tenant IDs are processed independently;
- claim limit and lease parameters are passed exactly;
- all claimed schedules are materialized and summary counts are exact;
- one tenant/materialization failure does not suppress later active tenants but increments retry;
- abortable run exits without another tick and uses an injected delay hook/interval.

- [ ] **Step 5: Implement coordinator without production registration**

The coordinator may be explicitly constructed by tests. Do not edit `apps/worker/src/main.ts`, `apps/worker/src/roles.ts`, config `WORKER_ROLES`, or the production processor registry.

- [ ] **Step 6: Run Task 3 GREEN gates and commit**

```bash
npm test --workspace @aivoya/worker -- src/discovery/discovery-schedule-materializer.test.ts src/discovery/discovery-schedule-coordinator.test.ts
npm run typecheck --workspace @aivoya/worker
npm run lint --workspace @aivoya/worker
git diff --check
git add apps/worker/src/discovery/discovery-schedule-materializer.ts \
  apps/worker/src/discovery/discovery-schedule-materializer.test.ts \
  apps/worker/src/discovery/discovery-schedule-coordinator.ts \
  apps/worker/src/discovery/discovery-schedule-coordinator.test.ts
git commit -m "feat(discovery): materialize due schedules"
```

### Task 4: Real PostgreSQL Admission, Concurrency, and Recovery

**Files:**
- Create: `apps/worker/src/discovery/discovery-schedule-materializer.integration.test.ts`
- Modify only if a real regression is found: Task 1–3 production/test files containing that defect.

**Interfaces:**
- Uses real schedule store, discovery store, feature predicate, quota service, JobStore, OutboxStore, EventStore, transaction runner, materializer, and PostgreSQL roles.
- Adds no runtime registration.

- [ ] **Step 1: Build a fresh PostgreSQL 16 fixture**

Provision two active tenants, users/memberships, exact tenant flags, plan/subscription, monthly/hourly buckets, and strict schedule templates. Construct the real store/materializer with a fixed clock. If Docker is unavailable, use `/opt/homebrew/opt/postgresql@16/bin` in a disposable loopback cluster and record exact cleanup.

- [ ] **Step 2: Write end-to-end RED tests**

Assert exact durable state for:

- one due schedule → one occurrence/request/job/Outbox/event, monthly `{used: 0n, reserved: 1n}`, hourly committed provider count, schedule advanced;
- eight concurrent claim/materialize loops → one occurrence and one admission effect;
- same occurrence replay → no new ledger/artifact effect;
- expired lease recovery → one eventual admission; stale owner cannot settle;
- monthly exhaustion → `SKIPPED_CAPACITY`, no quota/artifacts, recurring advances;
- hourly exhaustion → `SKIPPED_RATE_LIMIT`, no partial monthly reservation/artifacts;
- feature or missing buckets → pause with exact code and no occurrence/artifacts;
- requester suspension between creation and due time → requester pause and no admission;
- downtime across multiple slots → one due occurrence then next strictly future, with no backfill rows;
- one-time admission/skip → completed;
- tenant B cannot see, claim, or materialize tenant A schedules.

- [ ] **Step 3: Run integration RED and make only defect-driven fixes**

```bash
npm run test:integration --workspace @aivoya/worker -- --run src/discovery/discovery-schedule-materializer.integration.test.ts
```

For every production defect, first add a focused failing unit regression in its owning Task 1–3 test, then implement the smallest fix.

- [ ] **Step 4: Run combined PostgreSQL GREEN gates**

```bash
npm run test:integration --workspace @aivoya/database -- --run \
  src/discovery/discovery-schedule-store.integration.test.ts \
  src/discovery/discovery-job-store.integration.test.ts \
  src/discovery/tenant-feature-flag-store.integration.test.ts \
  src/quota/quota.service.integration.test.ts
npm run test:integration --workspace @aivoya/worker -- --run \
  src/discovery/discovery-schedule-materializer.integration.test.ts \
  src/discovery/buyer-discovery-quota.integration.test.ts
npm run typecheck --workspace @aivoya/database
npm run lint --workspace @aivoya/database
npm run typecheck --workspace @aivoya/worker
npm run lint --workspace @aivoya/worker
git diff --check
```

- [ ] **Step 5: Commit**

```bash
git add apps/worker/src/discovery/discovery-schedule-materializer.integration.test.ts \
  packages/database/src/discovery/discovery-schedule-store.integration.test.ts \
  packages/database/src/discovery/discovery-schedule-store.test.ts \
  packages/database/src/discovery/discovery-schedule-store.ts \
  apps/worker/src/discovery/discovery-schedule-materializer.test.ts \
  apps/worker/src/discovery/discovery-schedule-materializer.ts
git commit -m "test(discovery): verify scheduled admission"
```

Add only files actually changed.

### Task 5: Regression, Safety Gate, and Project State

**Files:**
- Modify: `docs/qualification-agent-state.md`

**Interfaces:**
- Records scheduling complete but inactive and identifies richer progress/cancellation as the next Lieying slice.

- [ ] **Step 1: Run package regressions**

```bash
npm test --workspace @aivoya/contracts -- buyer-discovery
npm test --workspace @aivoya/database
npm test --workspace @aivoya/worker -- src/discovery buyer-discovery.processor.test.ts
npm run db:generate --workspace @aivoya/database
npm run db:validate --workspace @aivoya/database
npm run typecheck --workspace @aivoya/contracts
npm run lint --workspace @aivoya/contracts
npm run typecheck --workspace @aivoya/database
npm run lint --workspace @aivoya/database
npm run typecheck --workspace @aivoya/worker
npm run lint --workspace @aivoya/worker
```

- [ ] **Step 2: Run safety scans**

```bash
grep -RInE "DiscoveryScheduleCoordinator|DiscoveryScheduleMaterializer|BuyerDiscoveryRequestExecution|ImportYetiLiveDiscoveryProvider|OutscraperLiveDiscoveryProvider" \
  apps/worker/src/main.ts apps/worker/src/bootstrap.ts apps/worker/src/processors apps/api || true
grep -RInE "createLead|crm|campaign|outreach|send" \
  apps/worker/src/discovery packages/database/src/discovery || true
git diff --name-only 5e398ac..HEAD | grep '^apps/web/' || true
git diff 5e398ac..HEAD --check
```

Expected: no production scheduling/discovery/provider registration, no CRM/campaign/outreach/send mutation, no Web source changes, and no whitespace errors.

- [ ] **Step 3: Update project state**

Record exact schedule kinds, requester policy, timezone/DST semantics, leasing, deterministic IDs, missed-run behavior, admission outcomes, PostgreSQL version/test counts, RLS/grants, inactive registration, and no CRM/outreach capability. Set progress and cancellation as next.

- [ ] **Step 4: Commit documentation**

```bash
git add docs/qualification-agent-state.md
git commit -m "docs(discovery): record scheduling completion"
```

- [ ] **Step 5: Whole-range review and final verification**

Request independent whole-branch review from `5e398ac` through final head. Fix all Critical and Important findings in one fix wave and re-review that exact range. Then run:

```bash
PHASE_ONE_BASE_REF=origin/main npm test
npm run build
npm run typecheck
npm run lint
git status --short --branch
git diff 5e398ac..HEAD --check
```

Report every non-green gate honestly. Do not push or merge this scheduling branch without a separate finishing decision.
