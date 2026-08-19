# Agent Memory Profile Registration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Replace Xiwei-specific memory wiring with a static, versioned Agent Memory Profile registry, profile-scoped context preparation, and a generic multi-candidate Event projector without changing Memory System V1 protocols.

**Architecture:** Worker-owned registration validates immutable security Profiles separately from runtime Tuning and domain Event Adapters. A Profile-scoped router prunes banks before the unchanged `DefaultMemoryGateway` retrieves them. A generic projector uses Evaluation and Candidate receipts, Profile admission rules, and Worker-owned Evidence Authorities; Xiwei becomes the first ordinary registration and Adapter.

**Tech Stack:** TypeScript, Zod, Vitest, Prisma 7, PostgreSQL 16 RLS, existing `@aivoya/memory` and Worker Runtime.

## Global Constraints

- Do not change `MemoryGateway`, Memory System V1 contracts, default bank derivation, Hindsight API behavior, or Kernel repository semantics.
- Profile identity, permissions, Evidence authority, shared-memory permissions, and Subagent policy are static and versioned.
- Tuning is separate and can only narrow Profile permissions.
- Recall must prune unauthorized banks before retrieval; post-filtering is defense-in-depth.
- Event Adapters return deterministic zero-to-many candidates and never access MemoryGateway or projection receipts.
- Dynamic Subagents have a temporary `subagentRunId` for audit but no permanent memory identity or write capability.
- Do not add new concrete Agent integrations beyond migrating Xiwei to the generic path.

---

### Task 1: Static Profile Registry and Runtime Tuning

**Files:**
- Create: `apps/worker/src/agents/memory-profile.ts`
- Create: `apps/worker/src/agents/memory-profile-registry.ts`
- Test: `apps/worker/src/agents/memory-profile-registry.test.ts`

**Interfaces:**
- Produces: `AgentMemoryProfile`, `AgentMemoryRuntimeTuning`, `AgentMemoryEventAdapter`, `ExperienceCandidate`, `AgentMemoryRegistration`, `AgentMemoryRegistry`, `RegisteredAgentMemoryProfile`.
- Produces: `AgentMemoryRegistry.get(agentId)` and `AgentMemoryRegistry.registrations()` immutable lookups.

- [x] Write failing Registry tests for valid frozen registration, duplicate Agent/Adapter/rule/selector rejection, missing Adapter/Authority, Scope contradiction, GLOBAL write, and Profile digest/version mismatch.
- [x] Run `npm test --workspace @aivoya/worker -- src/agents/memory-profile-registry.test.ts` and verify failures are caused by missing Registry behavior.
- [x] Implement strict Zod schemas, canonical Profile digest/version validation, deep freezing, and Authority ID validation.
- [x] Re-run the focused tests and refactor only after green.
- [x] Commit `feat(agent-runtime): register versioned memory profiles`.

### Task 2: Profile-Scoped Recall and Subagent Audit Context

**Files:**
- Create: `apps/worker/src/agents/profile-scoped-memory-router.ts`
- Modify: `apps/worker/src/agents/agent-memory-runtime.ts`
- Modify: `apps/worker/src/agents/agent-memory-runtime.test.ts`
- Test: `apps/worker/src/agents/profile-scoped-memory-router.test.ts`

**Interfaces:**
- Consumes: immutable Registry snapshots from Task 1.
- Produces: `ProfileScopedMemoryBankRouter` that delegates canonical bank derivation then removes disallowed banks before engine calls.
- Produces: `AgentMemoryRuntime.prepare({ agentId, ... })` and `subagentContext(parent, { subagentRunId, delegationDepth, ... })`.

- [x] Write failing tests proving forbidden project/tenant/global banks are absent before engine Recall and malicious returned banks are removed after Recall.
- [x] Write failing tests proving Tuning caps context tokens/Top-K, unknown Agents and irrelevant Entities reject, and degraded telemetry includes Profile/Tuning versions.
- [x] Write failing tests proving Subagent audit requires `subagentRunId`, enforces delegation depth and budgets, and exposes no Gateway or long-lived identity.
- [x] Run focused Runtime/router tests and verify expected red failures.
- [x] Implement the scoped router, Registry-based Runtime lookup, telemetry callback, defense-in-depth filtering, and audited Subagent ContextPack envelope.
- [x] Re-run focused tests and existing ProductParse tests; refactor after green.
- [x] Commit `feat(agent-runtime): enforce profile-scoped memory context`.

### Task 3: Evaluation and Candidate Projection Ledgers

**Files:**
- Create: `packages/database/prisma/migrations/20260812130000_generic_agent_memory_projection/migration.sql`
- Modify: `packages/database/prisma/schema.prisma`
- Create: `packages/database/src/memory/memory-event-evaluation-store.ts`
- Modify: `packages/database/src/memory/memory-event-projection-store.ts`
- Modify: `packages/database/src/index.ts`
- Create: `packages/database/src/memory/memory-event-evaluation-store.integration.test.ts`
- Modify: `packages/database/src/memory/memory-event-projection-store.integration.test.ts`

**Interfaces:**
- Produces: Evaluation key `(tenantId, sourceEventId, agentId, adapterId, adapterVersion)` with `PROCESSING/ENUMERATED/FAILED` states and manifest provenance.
- Produces: Candidate key `(tenantId, sourceEventId, agentId, admissionRuleId, candidateKey)` with independent `PROCESSING/COMPLETED/IGNORED/FAILED` lifecycle and policy provenance.

- [x] Write failing integration tests for Evaluation lease/retry/enumeration and Candidate sibling isolation/retry/idempotency.
- [x] Run the two focused database integration tests and verify schema/store failures.
- [x] Add the additive migration, Prisma models/enums/RLS, regenerate Prisma, and implement both stores.
- [x] Re-run focused integration tests plus schema/RLS tests.
- [x] Commit `feat(database): add generic memory projection ledgers`.

### Task 4: Generic Multi-Candidate Projector and Admission Engine

**Files:**
- Create: `apps/worker/src/agents/agent-memory-admission.ts`
- Create: `apps/worker/src/agents/agent-memory-event-projector.ts`
- Create: `apps/worker/src/agents/agent-memory-event-projector.test.ts`
- Modify: `apps/worker/src/agents/memory-event-projector-coordinator.ts`
- Modify: `apps/worker/src/agents/memory-event-projector-coordinator.test.ts`

**Interfaces:**
- Produces: `EvidenceAuthorityRegistry`, `AgentMemoryAdmission.evaluate(...)`, and `AgentMemoryEventProjector.project(registration, adapter, event)`.
- Projector owns trusted provenance metadata, receipt transitions, duplicate Candidate detection, manifest verification, and isolated Candidate retries.
- Coordinator iterates Registry registrations/Adapters without importing concrete Agent constants.

- [x] Write failing tests for zero/one/multiple candidates, order-independent manifest, duplicate keys, completed/ignored/failed siblings, failed-only retry, and Adapter output drift.
- [x] Write failing tests for Profile-owned Evidence Authority, Scope/Reason/Entity/shared permission/guidance/importance enforcement, and trusted metadata collision.
- [x] Run focused projector tests and verify red failures.
- [x] Implement minimal admission and projector behavior using only `MemoryGateway.record_experience()`.
- [x] Generalize coordinator and verify tenant/Event failure isolation telemetry carries dynamic Agent/Profile/Adapter versions.
- [x] Run focused tests and refactor after green.
- [x] Commit `feat(agent-runtime): project registered memory experiences`.

### Task 5: Xiwei Registration, Adapter, Evidence Authority, and Worker Wiring

**Files:**
- Create: `apps/worker/src/agents/xiwei-memory-registration.ts`
- Create: `apps/worker/src/agents/knowledge-correction-memory-adapter.ts`
- Create: `apps/worker/src/agents/knowledge-evidence-authority.ts`
- Create: `apps/worker/src/agents/prisma-agent-memory-event-source.ts`
- Modify: `apps/worker/src/main.ts`
- Modify: `apps/worker/src/processors/product-parse.processor.ts`
- Modify: `apps/worker/src/agents/xiwei-memory.e2e.test.ts`
- Delete after migration: `apps/worker/src/agents/xiwei-correction-projector.ts`
- Delete after migration: `apps/worker/src/agents/xiwei-correction-projection-dependencies.ts`
- Delete after migration: `apps/worker/src/agents/prisma-human-correction-event-source.ts`
- Migrate/delete their dedicated tests after equivalent generic coverage exists.

**Interfaces:**
- Xiwei registration exports Profile, Tuning, and `knowledge.updated` Adapter.
- Worker startup constructs Registry, Worker-owned Evidence Authorities, profile-scoped Gateways, generic Event source/projector/coordinator, and Runtime.

- [x] Port Xiwei correction tests first so they fail against the missing generic Adapter/Authority path.
- [x] Implement Xiwei Profile, Adapter candidate translation, and knowledge Evidence validation without Gateway access.
- [x] Generalize Prisma Event scanning by registered selectors and retryable receipt state.
- [x] Wire Registry and generic components in Worker startup; change processors to pass `agentId` only.
- [x] Remove dedicated Xiwei Projector infrastructure after all equivalent tests are green.
- [x] Run Worker unit/integration tests and commit `refactor(xiwei): register generic memory integration`.

### Task 6: Acceptance, Boundary, and Regression Verification

**Files:**
- Modify only tests or defects discovered by verification.
- Update: `docs/superpowers/plans/2026-08-12-agent-memory-profile-registration.md` checklist state.

**Interfaces:**
- Acceptance requires a synthetic second Agent registration to work without changing Runtime or projector algorithms.
- Xiwei E2E must use the same generic registration path.

- [x] Add the synthetic second-Agent acceptance test for Profile registration, pre-retrieval bank pruning, and multi-candidate projection.
- [x] Run `npm run verify:memory-boundary` and confirm no Adapter or Agent directly accesses Hindsight.
- [x] Run a protocol diff against `9e648ce` for `packages/memory/src/contracts.ts`, `memory-gateway.ts`, and default `bank-router.ts`.
- [x] Run Worker unit tests, Worker integration tests, database integration tests, and full `npm run check`.
- [x] Run deterministic Xiwei E2E; if Docker/Hindsight is available, run the opt-in real Hindsight controlled-boundary E2E.
- [x] Run `git diff --check`, inspect scope for prohibited systems or Agent-specific projectors, and commit any test-backed fixes.
- [x] Use `verification-before-completion`, then `finishing-a-development-branch` for handoff.
