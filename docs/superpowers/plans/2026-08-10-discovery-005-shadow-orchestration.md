# DISCOVERY-005 Shadow Orchestration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build an explicitly invoked, deterministic shadow orchestration service that prepares provider evidence, creates one canonical discovery run, finalizes candidates, derives only supported timing evidence, and persists the result through DISCOVERY-003.

**Architecture:** Refactor the existing D002 adapters into preparation and finalization phases while preserving their existing public wrapper outputs. Add a worker-owned backend orchestration service with injected provider, trade-normalization, and persistence ports; keep it unregistered from routes and the production worker runtime.

**Tech Stack:** TypeScript, Zod contracts, Vitest, existing buyer-qualification builders, existing PostgreSQL DiscoveryStore.

## Global Constraints

- Shadow-only; no UI, HTTP route, legacy search behavior, CRM, campaign, send, or production qualification change.
- No hard-coded tenant/profile/strategy/timestamp/provider confidence.
- No partial persistence when a provider is pending, cancelled, or failed.
- Do not merge cross-provider candidates without explicit entity-resolution evidence.
- Timing outputs require explicit canonical shipment evidence; aggregate-only payloads remain unavailable.
- Keep all work uncommitted.

---

### Task 1: Two-phase D002 adapter compatibility

**Files:**
- Modify: `apps/worker/src/discovery/importyeti-canonical-candidate-adapter.ts`
- Modify: `apps/worker/src/discovery/importyeti-canonical-candidate-adapter.test.ts`
- Modify: `apps/worker/src/discovery/outscraper-canonical-candidate-adapter.ts`
- Modify: `apps/worker/src/discovery/outscraper-canonical-candidate-adapter.test.ts`

**Interfaces:**
- Produces: `prepareImportYetiCandidateCompanies`, `finalizeImportYetiCandidateCompanies`, `prepareOutscraperCanonicalCandidates`, and `finalizeOutscraperCanonicalCandidates`.
- Compatibility: existing `adapt...` functions delegate to the new phases and retain byte-equivalent results.

- [x] Write failing tests proving preparation needs no discovery run and wrapper output equals prepare/finalize output.
- [x] Run the two adapter tests and confirm missing exports fail.
- [x] Extract provider parsing into prepared draft structures and implement finalizers through `createCanonicalCandidateCompany`.
- [x] Rerun adapter and legacy search regressions.

### Task 2: Pure orchestration contract and provider execution

**Files:**
- Create: `apps/worker/src/discovery/buyer-discovery-shadow-orchestrator.ts`
- Create: `apps/worker/src/discovery/buyer-discovery-shadow-orchestrator.test.ts`

**Interfaces:**
- Consumes: explicit `BuyerDiscoveryShadowRequest`, injected provider ports, and optional persistence port.
- Produces: `COMPLETED` report or `PENDING`; completed output contains canonical run/evidence/candidates, provider warnings, optional timing outputs, and persistence replay state.

- [x] Write failing tests for parallel provider completion, deterministic ordering, and single canonical run construction.
- [x] Run focused test and confirm the orchestrator is missing.
- [x] Implement validation, concurrent provider execution, two-phase normalization, canonical run creation, exact-ID deduplication, and deterministic report ordering.
- [x] Add failing tests for pending/no-write, failure attribution, cancellation, and tenant mismatch.
- [x] Implement the minimal error/pending/cancellation paths and rerun.

### Task 3: Optional trade timing substrate

**Files:**
- Modify: `apps/worker/src/discovery/buyer-discovery-shadow-orchestrator.ts`
- Modify: `apps/worker/src/discovery/buyer-discovery-shadow-orchestrator.test.ts`

**Interfaces:**
- Consumes: completed ImportYeti payload and explicit timing configuration.
- Produces: per-explicit-buyer relationship-timeline input and explicit data-gap warnings. It deliberately withholds “relevant import” timing signals until seller-product relevance is deterministically established.

- [x] Write failing tests for shipment-level timeline inputs and aggregate-only no-invention behavior.
- [x] Normalize shipment rows through an explicitly injected ImportYeti trade-normalization port, group by `tradePartyKey`, build caller-time-bound relationship timelines, and emit explicit wiring/product-relevance gaps instead of unsupported timing signals.
- [x] Rerun focused tests and relevant trade regressions.

### Task 4: DISCOVERY-003 persistence integration and durable state

**Files:**
- Modify: `apps/worker/src/discovery/buyer-discovery-shadow-orchestrator.ts`
- Modify: `apps/worker/src/discovery/buyer-discovery-shadow-orchestrator.test.ts`
- Modify: `docs/qualification-agent-roadmap.md`
- Modify: `docs/qualification-agent-state.md`

**Interfaces:**
- Consumes: a persistence port implemented by `DiscoveryStore.persist` inside an explicit tenant transaction.
- Produces: atomic persistence replay metadata; evaluation itself has no other side effects.

- [x] Write a failing test proving one atomic store call and zero calls for pending/failure/cancellation.
- [x] Implement the narrow persistence port and completed-result metadata.
- [x] Run web, contracts, buyer-qualification, database, worker, PostgreSQL integration, typecheck, lint, and `git diff --check` gates.
- [x] Self-review for runtime registration, current-time, hard-coded tenant/profile/strategy, and production-action leaks; fix any defect.
- [x] Mark DISCOVERY-005 passed in durable project state without beginning the next roadmap phase.
