# Agent Memory System V1 Implementation Plan

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已转发到26，不要按旧 PATH 强制切回24。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver a tenant-safe PostgreSQL + Hindsight memory foundation and prove experience persistence across two agent tasks.

**Architecture:** Add a focused `@aivoya/memory` package containing the only public Gateway and the only Hindsight adapter. Keep business PostgreSQL authoritative, store a tenant-RLS control ledger and feedback in `@aivoya/database`, and combine source-backed business facts with bounded Hindsight recall into a `ContextPack`.

**Tech Stack:** Node.js 24, TypeScript 5.9, Zod 4, Prisma 7, PostgreSQL 16, Vitest 4, Hindsight HTTP API 0.9.

## Global Constraints

- Hindsight stores only Experience, Observation, and Mental Model memory.
- All Agent memory access goes through `MemoryGateway`.
- TASK / AGENT private data must not cross Agent boundaries.
- No tenant-bound record may cross tenant boundaries.
- Dynamic subagents cannot write permanent memory.
- Persist only corrections, real outcomes, important success/failure, anomalies, and high-value decisions.
- No automatic Skill, Prompt, or scoring-rule modification in V1.
- No Graphiti, Mem0, or additional memory system.

---

### Task 1: Public contracts and admission policy

**Files:**
- Create: `packages/memory/package.json`
- Create: `packages/memory/tsconfig.json`
- Create: `packages/memory/src/contracts.ts`
- Create: `packages/memory/src/admission-policy.ts`
- Create: `packages/memory/src/admission-policy.test.ts`
- Modify: `package.json`

**Interfaces:**
- Produces: `MemoryAccessContext`, `MemoryScope`, `ExperienceReason`, `RecordExperienceInput`, `RecallInput`, `ContextPack`, and `MemoryGateway`.
- Produces: `assertExperienceAdmitted(context, input): void`.

- [ ] Write tests proving only long-lived agents and the six high-value reasons are admitted.
- [ ] Run the focused test and confirm it fails because the package does not exist.
- [ ] Add the package, Zod-backed contracts, and minimal admission policy.
- [ ] Run focused tests, typecheck, and lint.

### Task 2: Durable control ledger and isolation

**Files:**
- Modify: `packages/database/prisma/schema.prisma`
- Create: `packages/database/prisma/migrations/20260811100000_agent_memory_v1/migration.sql`
- Create: `packages/database/src/memory/memory-store.ts`
- Create: `packages/database/src/memory/memory-store.integration.test.ts`
- Modify: `packages/database/src/index.ts`

**Interfaces:**
- Produces: `MemoryStore.createPending`, `markActive`, `markFailed`, `getAccessible`, `findSources`, `invalidate`, `archiveExpired`, `appendFeedback`, and `listConsolidationBanks`.
- Enforces tenant predicates on every call and owner predicates for TASK/AGENT records.

- [ ] Write PostgreSQL integration tests for replay, exact dedupe, tenant isolation, private-agent isolation, lifecycle transitions, and feedback.
- [ ] Run the focused integration test and confirm missing models/store fail.
- [ ] Add Prisma enums/models and migration with constraints, indexes, RLS policies, and role grants.
- [ ] Implement the smallest store that passes the integration tests.
- [ ] Regenerate Prisma and rerun focused tests.

### Task 3: Hindsight engine boundary

**Files:**
- Create: `packages/memory/src/engine.ts`
- Create: `packages/memory/src/bank-router.ts`
- Create: `packages/memory/src/hindsight-engine.ts`
- Create: `packages/memory/src/hindsight-engine.test.ts`

**Interfaces:**
- Produces: `MemoryEngine.ensureBank`, `retainExperience`, `recall`, `invalidate`, and `consolidate`.
- Produces: deterministic `MemoryBankRouter.routeWrite` and `routeRecall` with opaque bank IDs.

- [ ] Write HTTP contract tests for bank setup, retain/list, recall, soft invalidation, consolidation, auth, timeout, and safe errors.
- [ ] Run the tests and confirm the adapter is missing.
- [ ] Implement bank routing and the fetch-based Hindsight adapter with response schemas.
- [ ] Rerun focused tests, typecheck, and lint.

### Task 4: MemoryGateway and compact context

**Files:**
- Create: `packages/memory/src/business-facts.ts`
- Create: `packages/memory/src/memory-gateway.ts`
- Create: `packages/memory/src/memory-gateway.test.ts`
- Create: `packages/memory/src/index.ts`

**Interfaces:**
- Produces: `DefaultMemoryGateway.recordExperience`, `recall`, `buildContext`, `invalidate`, and `feedback`.
- Consumes: `MemoryStore`, `MemoryEngine`, `MemoryBankRouter`, and `BusinessFactSource`.

- [ ] Write unit tests for record/replay, scope fan-out, rank merge, invalidation, feedback verification, and context budgets.
- [ ] Run the tests and confirm Gateway behavior is absent.
- [ ] Implement the minimal orchestration and deterministic context trimming.
- [ ] Rerun focused tests, typecheck, and lint.

### Task 5: Business fact adapter and consolidator

**Files:**
- Create: `packages/memory/src/prisma-business-facts.ts`
- Create: `packages/memory/src/memory-consolidator.ts`
- Create: `packages/memory/src/memory-consolidator.test.ts`

**Interfaces:**
- Produces: source-backed product/knowledge/evidence facts.
- Produces: `MemoryConsolidator.runTenant(context): ConsolidationSummary`.

- [ ] Write tests for evidence-backed fact loading, bank dedupe, expiry archive, observation scopes, and partial external failures.
- [ ] Run focused tests and confirm the components are absent.
- [ ] Implement the fact adapter and consolidator.
- [ ] Rerun focused tests, typecheck, and lint.

### Task 6: Configuration, runtime boundary, and end-to-end loop

**Files:**
- Modify: `packages/config/src/node-config.ts`
- Modify: `packages/config/src/node-config.test.ts`
- Modify: `.env.example`
- Modify: `docker-compose.yml`
- Create: `packages/memory/src/memory-loop.integration.test.ts`
- Create: `scripts/verify-memory-boundary.mjs`
- Create: `scripts/verify-memory-boundary.test.mjs`
- Modify: `package.json`

**Interfaces:**
- Adds disabled-by-default Hindsight URL/token/timeout and consolidator settings.
- Proves only `@aivoya/memory` references Hindsight and only the Gateway exposes memory operations.

- [ ] Write config, boundary, and two-task integration tests first.
- [ ] Run them and confirm the missing behavior fails.
- [ ] Add configuration and a separate Hindsight service using its own PostgreSQL database.
- [ ] Implement the boundary scanner and full persistence/reconstruction acceptance test.
- [ ] Run memory tests, database integration tests, repository typecheck, lint, build, and final diff review.
