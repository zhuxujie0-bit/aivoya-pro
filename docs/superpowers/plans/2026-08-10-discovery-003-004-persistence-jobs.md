# Discovery Persistence and Durable Jobs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Persist immutable tenant-scoped canonical discovery artifacts and submit them to the existing reliable-job substrate without altering live discovery, CRM, campaign, or sending behavior.

**Architecture:** DISCOVERY-003 maps the already-canonical raw evidence, run, candidate, identity, fact, conflict, and evidence-link graph into new PostgreSQL append-only tables with tenant-leading foreign keys, forced RLS, and immutable-row triggers. DISCOVERY-004 adds a dedicated `buyer.discovery.v1` command/job type and a worker processor boundary; it performs no provider request itself until DISCOVERY-005 supplies an explicitly bound orchestration strategy.

**Tech Stack:** TypeScript, Zod contracts, Prisma 7/PostgreSQL 16, SQL migrations/RLS, Vitest, BullMQ.

## Global Constraints

- Do not change legacy live search routes or provider behavior.
- Do not change UI/UX, CRM stages, campaigns, sending, or production qualification activation.
- Preserve D001 deterministic fingerprints, raw evidence payloads, tenant isolation, and UNKNOWN-vs-false semantics.
- Discovery evaluation and historical reads remain read-only; persistence requires explicit authoring calls.
- Do not start DISCOVERY-005 orchestration, provider polling implementation, or live-provider execution.
- All new durable discovery records are append-only except an explicit logical run head if status/progress must evolve through the existing job state machine.

---

### Task 1: Discovery persistence contract and schema

**Files:**
- Modify: `packages/database/prisma/schema.prisma`
- Create: `packages/database/prisma/migrations/20260810110000_discovery_persistence/migration.sql`
- Test: `packages/database/src/discovery/discovery-store.test.ts`

**Interfaces:**
- Consumes: `RawDiscoveryEvidence`, `DiscoveryRunDefinition`, and `CanonicalCandidateCompany` from `@aivoya/contracts`.
- Produces: Prisma models for immutable discovery evidence, runs, candidates, and normalized evidence relations.

- [ ] **Step 1: Write failing schema-shape tests**

```ts
expect(schema).toContain('model BuyerDiscoveryRun')
expect(schema).toContain('@@unique([tenantId, id])')
expect(migration).toContain('FORCE ROW LEVEL SECURITY')
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test --workspace @aivoya/database -- --run src/discovery/discovery-store.test.ts`
Expected: FAIL because the discovery store/schema do not exist.

- [ ] **Step 3: Add minimal append-only models and migration**

Create raw-evidence, discovery-run/provider-request links, candidates, provider identities, facts, conflicts, and explicit relation tables. Use tenant-leading composite keys, SQL check constraints for semantic-state/value validity, immutable triggers, RLS, and app/worker grants modeled on product qualification profiles.

- [ ] **Step 4: Generate/validate and rerun focused test**

Run: `npm run db:generate --workspace @aivoya/database && npm test --workspace @aivoya/database -- --run src/discovery/discovery-store.test.ts`
Expected: schema test advances to missing store behavior.

### Task 2: Explicit append-only discovery store

**Files:**
- Create: `packages/database/src/discovery/discovery-store.ts`
- Create: `packages/database/src/discovery/discovery-store.test.ts`
- Create: `packages/database/src/discovery/discovery-store.integration.test.ts`
- Modify: `packages/database/src/index.ts`

**Interfaces:**
- Consumes: a caller transaction, `TenantTransactionContext`, and D001 canonical artifacts.
- Produces: `DiscoveryStore.persist(...)`, `getRun(...)`, `getCandidates(...)`; same semantic fingerprint returns the pre-existing immutable graph.

- [ ] **Step 1: Write failing pure-store tests**

```ts
const result = await store.persist(tx, context, { run, evidence, candidates })
expect(result).toEqual({ replayed: false, runId: run.id, candidateIds: [candidate.id] })
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test --workspace @aivoya/database -- --run src/discovery/discovery-store.test.ts`
Expected: FAIL because `DiscoveryStore` does not exist.

- [ ] **Step 3: Implement minimal persist/read repository**

Validate canonical contracts before persistence; reject mixed tenants and stale/missing raw references; use a transaction-scoped advisory lock keyed by tenant/run fingerprint; insert graph rows with `createMany`/idempotent checks; hydrate only from the persisted graph without relying on database ordering.

- [ ] **Step 4: Add PostgreSQL behavior tests and verify**

Run: `npm test --workspace @aivoya/database -- --run src/discovery/discovery-store.test.ts src/discovery/discovery-store.integration.test.ts`
Expected: PASS for idempotency, raw payload preservation, UNKNOWN/false distinction, contradictions, evidence links, RLS, and append-only enforcement.

### Task 3: Durable discovery job creation

**Files:**
- Modify: `packages/contracts/src/jobs.ts`
- Modify: `packages/database/src/jobs/job-store.ts`
- Create: `packages/database/src/discovery/discovery-job-store.ts`
- Create: `packages/database/src/discovery/discovery-job-store.integration.test.ts`
- Modify: `packages/database/src/index.ts`

**Interfaces:**
- Consumes: persisted discovery-run ID plus explicit tenant/request/actor/job IDs.
- Produces: an idempotent `buyer.discovery.v1` `BackgroundJob`, outbox event, accepted event, and a job input containing only the discovery run ID.

- [ ] **Step 1: Write failing tests**

```ts
const result = await store.createDiscoveryJob(tx, input)
expect(result.job.type).toBe('buyer.discovery.v1')
expect(result.job.input).toEqual({ discoveryRunId: input.discoveryRunId })
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test --workspace @aivoya/database -- --run src/discovery/discovery-job-store.integration.test.ts`
Expected: FAIL because the job contract/store do not exist.

- [ ] **Step 3: Implement job type and idempotent request store**

Use the existing JobStore/Outbox/Event/Quota architecture. Lock on the tenant/run ID, verify the run is owned by the tenant, and reuse the existing job for duplicate submissions. Do not invoke any provider.

- [ ] **Step 4: Verify concurrency and tenant rejection**

Run: `npm test --workspace @aivoya/database -- --run src/discovery/discovery-job-store.integration.test.ts`
Expected: PASS; exactly one job/outbox/accepted event exists per run.

### Task 4: Worker boundary, cancellation/retry behavior, and documentation

**Files:**
- Create: `apps/worker/src/processors/buyer-discovery.processor.ts`
- Create: `apps/worker/src/processors/buyer-discovery.processor.test.ts`
- Modify: `apps/worker/src/processors/job-processor.ts`
- Modify: `apps/worker/src/processors/processor-registry.ts`
- Modify: `apps/worker/src/main.ts`
- Modify: `docs/qualification-agent-roadmap.md`
- Modify: `docs/qualification-agent-state.md`

**Interfaces:**
- Consumes: `buyerDiscoveryJobInputSchema` and injected `BuyerDiscoveryExecution` port.
- Produces: a `buyer.discovery.v1` result that reports only an already-persisted run/candidate count; absence of an enabled executor results in the existing non-retryable disabled-job boundary.

- [ ] **Step 1: Write a failing processor test**

```ts
await expect(processor.execute({ discoveryRunId }, context)).resolves.toEqual({
  type: 'buyer.discovery.v1', payload: { discoveryRunId, candidateCount: 0 },
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test --workspace @aivoya/worker -- --run src/processors/buyer-discovery.processor.test.ts`
Expected: FAIL because the processor does not exist.

- [ ] **Step 3: Implement the bounded processor and register only when explicitly configured**

The processor validates input, observes abort signals, reports bounded progress, and delegates to an injected execution port. Main has no live discovery executor, so production/runtime behavior remains disabled until DISCOVERY-005 deliberately wires one.

- [ ] **Step 4: Run focused/regression/static checks and update durable state**

Run: `npm test --workspace @aivoya/worker -- --run src/processors/buyer-discovery.processor.test.ts src/processors/processor-registry.test.ts && npm run typecheck --workspace @aivoya/database && npm run typecheck --workspace @aivoya/worker && npm run lint --workspace @aivoya/database && npm run lint --workspace @aivoya/worker && git diff --check`
Expected: PASS; record any unavailable PostgreSQL runtime validation precisely.

## Scope Review

DISCOVERY-003 covers canonical persistence, immutable provenance, append-only storage, tenant isolation, and reads. DISCOVERY-004 covers durable submission, retry/quota/cancellation compatibility through the existing JobRunner, and a deliberately unbound worker port. Provider polling and actual parallel provider orchestration remain DISCOVERY-005 and are explicitly excluded.
