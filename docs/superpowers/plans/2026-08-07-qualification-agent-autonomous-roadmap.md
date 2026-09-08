# Qualification Agent Autonomous Roadmap Implementation Plan

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已转发到26，不要按旧 PATH 强制切回24。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Advance the backend buyer-intelligence and qualification agent from its existing V2–V2.2 shadow implementation to the explicit production-activation boundary without changing customer-facing or production decision behavior.

**Architecture:** Preserve deterministic qualification and immutable replay boundaries. Add capabilities as provider-neutral domain contracts, pure deterministic services, explicit tenant-scoped persistence, and read-only shadow consumers. Each task is independently versioned, provenance-preserving, and activated only when its dependencies and validation gates pass.

**Tech Stack:** Node.js 24, npm workspaces, TypeScript 5.9, Zod, Prisma 7, PostgreSQL 16, Vitest, Testcontainers.

## Global Constraints

- Work only in `.worktrees/buyer-acquisition-engine-v2` on `feat/buyer-acquisition-engine-v2-20260807`.
- Preserve all existing uncommitted V2, V2.1, and V2.2 work; do not commit, merge, push, reset, or discard it.
- No UI/UX, CRM-stage, lead-lifecycle, campaign, send, or production qualification behavior changes.
- No LLM-derived structured facts or scores.
- Qualification evaluation remains read-only and tenant-scoped.
- Historical replay uses caller-supplied time and immutable version/fingerprint boundaries.
- Follow the task order and dependency rules in `docs/qualification-agent-roadmap.md`.
- Use one observable red-green-refactor cycle for every behavior change.

---

### Task 1: Reconcile and verify QUAL-001 through QUAL-003

**Files:**
- Modify: `docs/qualification-agent-state.md`
- Inspect: `packages/contracts/src/qualification-v2*.ts`
- Inspect: `packages/buyer-qualification/src/*.ts`
- Inspect: `packages/database/src/qualification/*.ts`
- Inspect: `packages/database/prisma/schema.prisma`
- Inspect: `packages/database/prisma/migrations/20260807160000_product_qualification_profiles/migration.sql`
- Inspect: `apps/web/src/server/qualification-v2-*.ts`

**Interfaces:** Preserve all current V2, V2.1, and V2.2 exports and fingerprints.

- [ ] Run contracts, buyer-qualification, database unit, and relevant web qualification suites.
- [ ] Run touched-package typechecks and lint.
- [ ] Run Prisma validation and `git diff --check`.
- [ ] Review the diff against the historical/evidence invariants.
- [ ] Mark QUAL-001–003 `PASSED` only if their acceptance evidence is complete.

### Task 2: QUAL-004 PostgreSQL 16 runtime validation

**Files:**
- Test: `packages/database/src/qualification/product-qualification-profile-store.integration.test.ts`
- Modify narrowly if defects require it: V2.2 migration/store/read-path files.
- Modify: `docs/qualification-agent-state.md`

**Interfaces:** Exercise `ProductQualificationProfileStore.append`, `getExact`, `getEffectiveAt`, `getLatest`, tenant transactions, application/worker roles, and the read-only historical runner against PostgreSQL 16.

- [ ] Locate a repository-supported PostgreSQL 16 runtime or safely provision a disposable local instance.
- [ ] Write failing integration cases for any uncovered acceptance behaviors, starting with concurrent semantic idempotency and immutable child graphs.
- [ ] Run each new test and observe the expected failure before implementation.
- [ ] Make the smallest migration/store correction needed for each failing behavior.
- [ ] Validate clean migration deployment, RLS/grants/triggers, lookup plans with `EXPLAIN`, and deterministic replay.
- [ ] Run full touched-scope regression/typecheck/lint/schema checks and `git diff --check`.
- [ ] Mark QUAL-004 `PASSED` or `BLOCKED_EXTERNAL_ENVIRONMENT` with exact evidence.

### Task 3: QUAL-005 explicit structured seller-profile ingestion

**Files:**
- Create: a focused ingestion service and colocated test under `packages/buyer-qualification/src/` or the established application-service package selected after inspection.
- Modify: package exports.
- Modify: `docs/qualification-agent-state.md`.

**Interfaces:** Accept explicit typed facts and evidence descriptors, validate semantic states and tenant ownership, canonicalize into `ProductQualificationProfileDraft`, then invoke the existing pure version builder and explicit persistence store. It must not accept prose as structured truth and must not expose HTTP/UI behavior.

- [ ] Write RED tests for full structured input, partial UNKNOWN facts, explicit false, contradiction/stale metadata, provenance, tenant mismatch, deterministic ordering, identical replay, and changed version creation.
- [ ] Implement strict structured-input validation and pure normalization.
- [ ] Add a narrow application service that delegates persistence only when explicitly invoked.
- [ ] Run focused and full regression/typecheck/lint/schema checks and self-review.
- [ ] Update state and select TRADE-001 when dependencies permit.

### Task 4: Continue dependency-eligible roadmap slices

For each remaining task in `docs/qualification-agent-roadmap.md`, create a task-specific plan before implementation. The plan must identify exact contracts, files, literal failure expectations, version boundaries, validation commands, and dependency gates. Never skip directly to provider integration, scoring activation, or production behavior.

### Task 5: Activation boundary

When ACT-002 becomes eligible, produce only the activation-readiness proposal specified in the roadmap. Mark the state `HARD_STOP` and request explicit user approval; do not activate production behavior.
