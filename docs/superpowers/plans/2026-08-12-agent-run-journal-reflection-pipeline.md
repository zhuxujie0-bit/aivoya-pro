# Agent Run Journal and Reflection Pipeline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a provenance-first Run Journal, bounded Summary, eligibility-gated Reflection, and Generic Projector path for Xiwei without changing the frozen Memory Kernel.

**Architecture:** PostgreSQL owns append-only Run audit data and immutable Reflection candidates. Worker Runtime records execution references, a deterministic post-run pipeline creates FINAL/PHASE summaries and gates Reflection, and `agent.reflection.completed` is translated by a generic Adapter into the existing Profile-controlled Event Projector.

**Tech Stack:** TypeScript, Prisma/PostgreSQL RLS, Vitest/Testcontainers, existing Worker Runtime, Generic Agent Memory Projector, Hindsight through the unchanged MemoryGateway.

## Global Constraints

- Do not modify `packages/memory/src` public or implementation contracts.
- Never persist chain-of-thought, complete prompts, provider raw responses, secrets, or uncontrolled Tool Result bodies.
- Mutable Context references include the strongest available version/resourceVersion/contentHash/capturedAt fields.
- Tool Results affecting decisions must first resolve to a controlled business Artifact/Evidence.
- Summary and Reflection are separate; ordinary successful Runs never invoke Reflection.
- FINAL Summary is the default Reflection source; PHASE Reflection requires a major event.
- Journal is append-only while live and has a checksummed Object Store archive boundary.
- Reflection only stages candidates; Profile, Admission Rule, Evidence Authority, and Generic Projector remain mandatory.

---

### Task 1: Run and Journal persistence

**Files:** Prisma schema and migration; focused database Run Journal store and integration test.

- [x] Write an integration test covering Run uniqueness, ordered idempotent append, tenant/Agent isolation, immutable entries, and archive metadata.
- [x] Run it and verify failure because the models/store do not exist.
- [x] Add enums, tables, constraints, RLS, lifecycle triggers, and `AgentRunJournalStore`.
- [x] Generate Prisma and run the focused integration test to green.

### Task 2: Context Manifest

**Files:** Worker Context Manifest builder and unit test; database store extensions.

- [x] Write failing tests requiring content hashes and capture timestamps on every business fact and recalled memory, plus available version fields on typed refs.
- [x] Implement a bounded canonical manifest and persist it with a `CONTEXT_PREPARED` Journal entry.
- [x] Verify tests and typecheck.

### Task 3: Summary and retention boundary

**Files:** Run Summary contracts, deterministic builder, persistence store, unit/integration tests.

- [x] Write failing tests for bounded PHASE/FINAL summaries, source manifest hashing, FINAL idempotency, fallback behavior, and archive eligibility.
- [x] Implement deterministic Summary generation from a bounded Journal range.
- [x] Verify ordinary successful Runs receive Summary without Reflection side effects.

### Task 4: Reflection gate and staging

**Files:** Eligibility Gate, Reflection generator contract/coordinator, stores, tests.

- [x] Write failing tests for ordinary-success rejection, important failure acceptance, FINAL-only default, and major PHASE flush.
- [x] Add immutable Reflection/Candidate receipts and stable candidate-key validation.
- [x] Verify a generator is never called for an ineligible Run.

### Task 5: Generic Projector bridge

**Files:** Reflection Event Adapter, Run Journal Evidence Authority, Prisma infrastructure, registration tests.

- [x] Write failing tests proving the Adapter only translates stored candidates and cannot choose authority.
- [x] Write failing authority tests for tenant, Agent, source Event, Summary, and candidate provenance.
- [x] Add `agent.reflection.completed`/`agent_reflection` contracts and emit the Event transactionally after Reflection completion.
- [x] Register the Adapter/rule/authority for Xiwei and verify startup validation.

### Task 6: Xiwei Runtime and E2E

**Files:** ProductParseProcessor, Worker wiring, Xiwei reflection generator, E2E tests.

- [x] Write a failing E2E for failed evidence validation -> Journal -> FINAL Summary -> eligible Reflection -> Candidate -> Generic Projector -> Experience -> next task Recall -> evidence-grounded behavior change.
- [x] Add Xiwei Run lifecycle recording without allowing post-run failures to roll back committed business data.
- [x] Capture input, Context, output/Event/Outcome references and safe failure state.
- [x] Run the E2E, Memory/Worker suites, lint, build, and typecheck.

### Task 7: Crash recovery hardening

- [x] Recover immutable terminal eligibility signals rather than reconstructing them from defaults.
- [x] Require stable Event/Outcome provenance for explicit success-side Reflection signals.
- [x] Add multi-Worker lease claiming, per-tenant fairness, bounded exponential backoff, and tenant-failure isolation.
- [x] Verify concurrent claim and retry behavior against PostgreSQL.

### Task 8: Post-terminal human-correction Reflection

- [x] Persist the exact Xiwei source Run on generated KnowledgeVersions.
- [x] Emit a strict authorization Event in the human-revision business transaction.
- [x] Re-evaluate the existing FINAL Summary under an independent `signal:<eventId>` key.
- [x] Add a durable signal receipt ledger with concurrent claim, backoff, terminal failure, and tenant isolation.
- [x] Verify exact Run provenance, completed-event exclusion, poison-event progress, and multi-Worker claiming against PostgreSQL.
- [x] Reconcile the post-business-commit/pre-Run-terminal crash window from exact successful job-attempt and KnowledgeVersion facts.
- [x] Enforce rotating per-tenant signal batch quotas so a noisy tenant cannot starve others.
- [x] Materialize RUNNING-Run signals with an immutable provenance snapshot before Event replay TTL expiry.
