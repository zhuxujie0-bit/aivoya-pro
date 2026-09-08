# Phase 1E Recovery and Acceptance Implementation Plan

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已转发到26，不要按旧 PATH 强制切回24。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prove Phase 1 fails closed, survives infrastructure/process interruption without duplicate side effects, preserves tenant isolation/provenance, and passes one reproducible Node 24 acceptance command.

**Architecture:** Fault-injection E2E tests exercise real PostgreSQL, Redis, MinIO, API, and Worker boundaries. Static gates enforce Web immutability, provider/config production behavior, direct-queue prohibition, secret redaction, and migration safety. One root verification script serializes Docker-heavy suites to avoid port races.

**Tech Stack:** Node.js test runner, Vitest, Testcontainers, PostgreSQL 16, Redis 7, MinIO, BullMQ, Supertest, shell-free Node verification scripts.

## Global Constraints

- Phase 1A–1D completion evidence must pass first.
- Fault tests must assert durable domain state and quota effect, not merely HTTP/job status.
- Docker-heavy integration suites run serially; do not hide port races with unbounded retries.
- Verification scripts never modify Git state and never require production credentials.

---

### Task 1: Cross-tenant and permission matrix acceptance

**Files:**
- Create: `apps/api/src/phase-one/phase-one-security.e2e.test.ts`
- Create: `packages/database/src/phase-one-rls.integration.test.ts`

**Interfaces:**
- Produces: complete API and raw/runtime-role isolation evidence.
- Consumes: every Phase 1 route/store and PostgreSQL fixture roles.

- [ ] **Step 1: Write the complete failing matrix**

Seed two tenants with admin/sales/reviewer identities and product/upload/file/knowledge/evidence/folder/asset/generation rows. For every list/detail/command/download/job route, assert allowed role behavior and wrong tenant 404. At DB level assert row, relation, count, aggregate, raw SQL, and composite-link isolation under app and Worker roles.

- [ ] **Step 2: Run and capture any gaps**

```bash
npm run test:integration --workspace @aivoya/database -- --run src/phase-one-rls.integration.test.ts
npm run test:integration --workspace @aivoya/api -- --run src/phase-one/phase-one-security.e2e.test.ts
```

Expected: tests either pass immediately or fail on a concrete uncovered guard/policy.

- [ ] **Step 3: Fix each gap through a smaller failing regression test**

For every matrix failure, add the minimal focused test beside the owning module, observe it fail, then change only the owning policy/guard/store. Do not weaken 404 non-disclosure.

- [ ] **Step 4: Rerun full security matrix**

Run the two commands from Step 2. Expected: pass.

- [ ] **Step 5: Commit security acceptance**

```bash
git add apps/api/src/phase-one packages/database/src/phase-one-rls.integration.test.ts apps/api/src packages/database
git commit -m "test(security): prove phase one tenant isolation"
```

---

### Task 2: Parse crash and Redis-loss recovery

**Files:**
- Create: `apps/worker/src/recovery/product-parse-recovery.integration.test.ts`
- Modify: test-only fault hooks in `apps/worker/src/processors/product-parse.processor.ts` and `apps/worker/src/processors/job-runner.ts` only through injected interfaces already forbidden in production.

**Interfaces:**
- Produces: evidence for retry after provider response, before commit, after commit, and after queue acknowledgement boundaries.
- Consumes: real durable job/Outbox/Redis/Worker fixture and deterministic LLM/storage fakes.

- [ ] **Step 1: Write failing crash-boundary scenarios**

Scenarios:

```text
A committed DB request while Redis is unavailable -> Outbox remains pending -> later dispatch succeeds
B Worker killed after extraction/LLM before knowledge transaction -> retry creates one knowledge set
C Worker killed after knowledge commit before BullMQ ack -> redelivery observes one terminal effect
D Dispatcher killed after queue.add before Outbox ack -> same BullMQ job ID, one execution result
```

Assert one parse row, one current version per extracted entry, one evidence set, one quota commit, no release after success, and correct job generation/attempt history.

- [ ] **Step 2: Run and observe missing recovery hooks/evidence**

```bash
npm run test:integration --workspace @aivoya/worker -- --run src/recovery/product-parse-recovery.integration.test.ts
```

- [ ] **Step 3: Implement only required idempotent commit/fencing fixes**

Use stable business keys, existing execution fencing, unique version constraints, and transaction retries. Test hooks are constructor-injected and never selected from production environment except existing guarded `AIVOYA_FAULT_POINT` test paths.

- [ ] **Step 4: Run parse recovery plus Phase 0 job regression**

```bash
npm run test:integration --workspace @aivoya/worker -- --run src/recovery/product-parse-recovery.integration.test.ts src/processors/job-runner.integration.test.ts src/outbox/outbox-dispatcher.integration.test.ts src/reconciler/job-reconciler.integration.test.ts
```

- [ ] **Step 5: Commit parse recovery evidence**

```bash
git add apps/worker/src/recovery apps/worker/src/processors
git commit -m "test(recovery): prove durable product parsing"
```

---

### Task 3: Generation crash, invalid output, and quota recovery

**Files:**
- Create: `apps/worker/src/recovery/text-generation-recovery.integration.test.ts`
- Modify: focused generation/JobRunner code only when a failing test proves a gap.

**Interfaces:**
- Produces: exactly-once generated asset/provenance and quota compensation evidence.
- Consumes: deterministic LLM fake with success/malformed/timeout/rate-limit modes.

- [ ] **Step 1: Write failing generation recovery scenarios**

Assert:

- kill after frozen inputs before provider leaves reusable exact inputs;
- kill after provider response before asset commit creates no partial record and retry succeeds once;
- kill after asset commit before ack yields one asset/version/generation result;
- malformed JSON, unknown citation, unsupported numeric claim, timeout, and terminal provider failure create no asset;
- retryable failures retain reservation between attempts; terminal failure releases once; success commits once;
- audit/events never contain prompt, output body, signed URL, or API key sentinel.

- [ ] **Step 2: Run and observe failures**

```bash
npm run test:integration --workspace @aivoya/worker -- --run src/recovery/text-generation-recovery.integration.test.ts
```

- [ ] **Step 3: Implement smallest fencing/compensation fixes**

Use generation-record state compare-and-swap, immutable input uniqueness, asset-version uniqueness, and Phase 0 quota operation keys. Never catch and convert infrastructure errors into false job success.

- [ ] **Step 4: Run generation recovery and focused processor suites**

```bash
npm run test:integration --workspace @aivoya/worker -- --run src/recovery/text-generation-recovery.integration.test.ts src/processors/text-generation.integration.test.ts
npm run test --workspace @aivoya/worker -- --run src/processors/text-generation.processor.test.ts src/generation/generation-policy.test.ts
```

- [ ] **Step 5: Commit generation recovery evidence**

```bash
git add apps/worker/src/recovery apps/worker/src/processors apps/worker/src/generation
git commit -m "test(recovery): prove exactly-once content generation"
```

---

### Task 4: Production gates and static security scans

**Files:**
- Create: `scripts/verify-phase-one-production.mjs`
- Create: `scripts/verify-phase-one-production.test.mjs`
- Create: `scripts/verify-phase-one-security.mjs`
- Create: `scripts/verify-phase-one-security.test.mjs`
- Modify: `package.json`

**Interfaces:**
- Produces: `verify:phase-one:production` and `verify:phase-one:security`.
- Consumes: compiled/config source, Git diff, tracked file content.

- [ ] **Step 1: Write failing verifier tests with synthetic trees/files**

Production verifier asserts Phase 1 enabled + missing storage/LLM fails, test providers cannot register in production, dev/test routes remain 404, and valid injected production configuration loads without network access. Security verifier rejects direct `queue.add` under `apps/api`, credential-like literals, logged signed URLs/prompts/content, unguarded Phase 1 controllers, mutable history writes, and `apps/web/src` changes.

- [ ] **Step 2: Run and observe missing scripts**

```bash
node --test scripts/verify-phase-one-production.test.mjs scripts/verify-phase-one-security.test.mjs
```

- [ ] **Step 3: Implement read-only Node verifiers and root scripts**

Add:

```json
"verify:phase-one:production": "node scripts/verify-phase-one-production.mjs",
"verify:phase-one:security": "node scripts/verify-phase-one-security.mjs"
```

Use explicit allowlists for known `queue.add` in Worker only and known environment variable names; do not print matched secret values.

- [ ] **Step 4: Run gates against repository**

```bash
npm run verify:phase-one:scope
npm run verify:phase-one:production
npm run verify:phase-one:security
```

- [ ] **Step 5: Commit static gates**

```bash
git add scripts/verify-phase-one-* package.json
git commit -m "test: gate phase one production security"
```

---

### Task 5: One-command Phase 1 acceptance

**Files:**
- Create: `scripts/verify-phase-one.mjs`
- Create: `scripts/verify-phase-one.test.mjs`
- Modify: `package.json`
- Modify: `README.md` with backend-only verification commands; do not change Web README/page code.

**Interfaces:**
- Produces: root `npm run verify:phase-one` with bounded child processes and clear failing-step output.
- Consumes: all Phase 1 focused/root scripts.

- [ ] **Step 1: Write failing orchestration tests**

Inject a fake process runner and assert exact serial order, Node 24 preflight, timeout/termination, first-failure exit, and no Docker integration parallelism.

```ts
expect(steps.map((step) => step.name)).toEqual([
  'runtime', 'scope', 'security', 'production', 'prisma', 'lint', 'typecheck',
  'unit', 'database-integration', 'storage-integration', 'api-e2e',
  'worker-recovery', 'build', 'clean-diff',
])
```

- [ ] **Step 2: Run and observe missing orchestrator**

```bash
node --test scripts/verify-phase-one.test.mjs
```

- [ ] **Step 3: Implement bounded serial orchestrator**

Use `spawn` with argument arrays, no shell interpolation, per-step timeout, SIGTERM then SIGKILL fallback, and inherited safe environment. Add:

```json
"verify:phase-one": "node scripts/verify-phase-one.mjs"
```

- [ ] **Step 4: Run complete fresh acceptance under Node 24**

```bash
export PATH=/opt/homebrew/opt/node@24/bin:$PATH
npm run verify:phase-one
git diff --quiet feat/phase-0-core-foundation -- apps/web/src
git status --short
```

Expected: all acceptance steps exit 0; only intended uncommitted verification artifacts are absent; status is empty after commit.

- [ ] **Step 5: Commit acceptance command and documentation**

```bash
git add scripts/verify-phase-one.mjs scripts/verify-phase-one.test.mjs package.json README.md
git commit -m "test: add phase one acceptance command"
```

## Final Handoff Evidence

```bash
export PATH=/opt/homebrew/opt/node@24/bin:$PATH
npm run verify:phase-one
git diff --name-only feat/phase-0-core-foundation...HEAD | rg '^apps/web/src/' && exit 1 || true
git log --oneline feat/phase-0-core-foundation..HEAD
git diff --stat feat/phase-0-core-foundation...HEAD
git status --short
```

Expected: verification passes, the Web-source search produces no paths, commits are task-scoped, and the worktree is clean.
