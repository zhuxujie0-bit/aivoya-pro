# Xiwei Memory Runtime Integration Implementation Plan

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已转发到26，不要按旧 PATH 强制切回24。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Connect the real Xiwei product parser to `MemoryGateway`, asynchronously project human knowledge corrections into transferable Experience, and prove recalled Experience changes Xiwei's next evidence-grounded decision path.

**Architecture:** A Worker-owned `AgentMemoryRuntime` is the only adapter used by processors. Xiwei receives a bounded `ContextPack` before its LLM call. A separate durable Event projector consumes committed `knowledge.updated` revisions, loads canonical before/after versions and Evidence from PostgreSQL, and writes one Xiwei Experience through the frozen Gateway. PostgreSQL business commits never depend on Hindsight.

**Tech Stack:** TypeScript, Node.js 24, Vitest, Prisma 7, PostgreSQL 16 RLS, Hindsight 0.9, existing OpenAI-compatible LLM provider.

## Global Constraints

- Do not change the frozen `MemoryGateway` protocol or bank routing unless a reproducible kernel defect is found.
- Human knowledge revision commits and Events are business-success boundaries; Hindsight failure cannot roll them back.
- Experience stores a transferable correction method, not a canonical product fact.
- Product B conclusions must cite Product B Evidence only.
- Dynamic subagents receive a bounded read-only ContextPack and no permanent memory identity.
- No Graphiti, Mem0, self-evolution, prompt/Skill mutation, or additional Agent implementation is included.

---

### Task 1: Stable Agent catalog and bounded Runtime adapter

**Files:**
- Create: `apps/worker/src/agents/agent-catalog.ts`
- Create: `apps/worker/src/agents/agent-memory-runtime.ts`
- Test: `apps/worker/src/agents/agent-memory-runtime.test.ts`

**Interfaces:**
- Consumes: frozen `MemoryGateway.build_context()` and `ContextPack`.
- Produces: `CORE_AGENTS`, `AgentMemoryRuntime.prepare()`, and `AgentMemoryRuntime.subagentContext()`.

- [ ] Write failing tests proving Xiwei uses stable identity `xiwei`, preparation forwards tenant/task/entity with fixed budgets, memory failure safely degrades, and subagent context is bounded and exposes no Gateway.
- [ ] Run the focused test and verify RED because the catalog/runtime modules do not exist.
- [ ] Implement the minimal catalog and adapter without modifying `packages/memory`.
- [ ] Run focused Worker tests and verify GREEN.
- [ ] Commit the runtime foundation.

### Task 2: Xiwei prompt and structured decision path

**Files:**
- Modify: `apps/worker/src/processors/product-parse.processor.ts`
- Modify: `apps/worker/src/processors/product-parse.processor.test.ts`
- Modify: `apps/worker/src/main.ts`

**Interfaces:**
- Consumes: `AgentMemoryRuntime.prepare()` and current extracted segments.
- Produces: an evidence-first Xiwei prompt and bounded `XiweiDecisionTrace` whose applied memory IDs must come from the current ContextPack.

- [ ] Write failing tests proving the prompt separates current Evidence from Experience, includes recalled correction guidance, forbids memory as citation, and validates a structured tolerance-evidence check against recalled memory IDs.
- [ ] Add a counterfactual failing test proving no recalled Experience produces no learned tolerance check.
- [ ] Run the focused tests and verify RED for missing runtime preparation and decision schema.
- [ ] Implement the minimal prompt/schema/validation changes while retaining current-segment grounding.
- [ ] Wire one real Gateway-backed runtime into Worker startup and preserve facts-only execution when Hindsight is unavailable.
- [ ] Run ProductParse and Worker tests and verify GREEN.
- [ ] Commit Xiwei runtime execution integration.

### Task 3: Human revision Event provenance

**Files:**
- Modify: `packages/database/src/knowledge/knowledge-store.ts`
- Modify: `packages/database/src/knowledge/knowledge-store.integration.test.ts`

**Interfaces:**
- Consumes: existing transactional `KnowledgeStore.revise()` flow.
- Produces: committed `knowledge.updated` Event payload containing `beforeVersionId`, `versionId`, and `origin: HUMAN_REVISED`, while business success remains independent of memory.

- [ ] Write a failing database integration test that performs a real human revision and asserts one committed Event can resolve both versions and selected Evidence.
- [ ] Verify RED because the Event lacks explicit correction provenance.
- [ ] Add the bounded provenance fields to the existing Event append inside the same business transaction; add no Gateway dependency.
- [ ] Run knowledge database and API tests and verify GREEN.
- [ ] Commit revision Event provenance.

### Task 4: Durable Xiwei correction projector

**Files:**
- Create: `packages/database/prisma/migrations/20260812100000_agent_memory_event_projection/migration.sql`
- Modify: `packages/database/prisma/schema.prisma`
- Create: `packages/database/src/memory/memory-event-projection-store.ts`
- Modify: `packages/database/src/index.ts`
- Create: `apps/worker/src/agents/xiwei-correction-projector.ts`
- Test: `apps/worker/src/agents/xiwei-correction-projector.test.ts`
- Test: `apps/worker/src/agents/xiwei-correction-projector.integration.test.ts`

**Interfaces:**
- Consumes: committed human-revision Event plus canonical product, versions, and Evidence.
- Produces: one idempotent `(tenantId, sourceEventId, agentId)` projection and one `record_experience()` request with source Event/Evidence provenance.

- [ ] Write failing unit tests for AI-to-human admission, transferable wording, rejection of missing Evidence, and no universal reuse of the old numeric value.
- [ ] Write a failing PostgreSQL integration test for duplicate Event delivery and retry after a simulated Hindsight failure.
- [ ] Verify RED because the projection store and projector do not exist.
- [ ] Add the RLS-protected projection receipt/lease table and store.
- [ ] Implement the projector so the Event is claimed, canonical inputs are loaded, Gateway is called outside the human revision transaction, and completion/failure is recorded safely.
- [ ] Run migration, unit, and integration tests and verify GREEN.
- [ ] Commit the durable correction projector.

### Task 5: Asynchronous projector coordinator and Worker lifecycle

**Files:**
- Create: `apps/worker/src/agents/memory-event-projector-coordinator.ts`
- Create: `apps/worker/src/agents/memory-event-projector-runtime.ts`
- Test: `apps/worker/src/agents/memory-event-projector-coordinator.test.ts`
- Modify: `apps/worker/src/main.ts`

**Interfaces:**
- Consumes: active tenants, unprojected human-revision Events, `XiweiCorrectionProjector`.
- Produces: an abortable Worker workload with bounded batches, safe errors, and retry.

- [ ] Write failing tests proving bounded event enumeration, at-least-once retry, per-tenant failure isolation, and clean abort.
- [ ] Verify RED because no coordinator exists.
- [ ] Implement the minimal coordinator/runtime and register it only when memory is enabled.
- [ ] Run lifecycle and Worker tests and verify GREEN.
- [ ] Commit asynchronous projection wiring.

### Task 6: Formal Xiwei Memory Integration E2E

**Files:**
- Create: `apps/worker/src/agents/xiwei-memory.e2e.test.ts`
- Modify: `apps/worker/vitest.integration.config.ts` only if the live test requires existing aliases.

**Interfaces:**
- Consumes: real PostgreSQL, real Hindsight, real Xiwei processor, and conditionally enabled real LLM provider.
- Produces: the first formal Xiwei Memory Integration E2E.

- [ ] Add a deterministic integration E2E with two different products and Evidence sets. Assert Event-to-Experience provenance, Product B Context recall, changed structured check path, Product B-only citations, and the invalidation counterfactual.
- [ ] Run without production implementation pieces and verify RED at the first missing behavior.
- [ ] Complete only the minimal integration fixes required by the E2E.
- [ ] Run the deterministic E2E and verify GREEN.
- [ ] Add an opt-in live test using `HINDSIGHT_LIVE_TEST=true` and configured LLM, asserting the same structural invariants rather than free-form output text alone.
- [ ] Run the live PostgreSQL + Hindsight + LLM case and capture the result.
- [ ] Commit the formal Xiwei E2E.

### Task 7: Regression and merge-readiness verification

**Files:**
- Modify only files required by verified failures.

**Interfaces:**
- Consumes: all prior tasks.
- Produces: a clean feature branch with no Memory Kernel changes and a verified Xiwei loop.

- [ ] Run memory-boundary verification and confirm Agent code imports only `MemoryGateway` abstractions.
- [ ] Run Worker/database/memory lint, build, typecheck, unit, integration, and live Xiwei tests.
- [ ] Run repository `npm run check` under Node 24.
- [ ] Inspect `git diff` to confirm no Graphiti, Mem0, self-evolution, other Agent stubs, or Memory Kernel protocol changes.
- [ ] Use `superpowers:verification-before-completion`, then `superpowers:finishing-a-development-branch` for final handoff.
