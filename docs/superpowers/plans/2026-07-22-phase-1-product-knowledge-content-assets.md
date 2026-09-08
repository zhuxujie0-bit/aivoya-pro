# Phase 1 Product Knowledge and Content Assets Backend Implementation Plan

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已转发到26，不要按旧 PATH 强制切回24。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver the complete multi-tenant backend for products, uploads, evidence-backed seven-dimension knowledge, immutable content assets, and traceable text generation without changing any existing Web page or component.

**Architecture:** Five dependency-ordered sub-plans extend the Phase 0 PostgreSQL/RLS, durable job, Outbox, BullMQ, SSE, audit, idempotency, and quota foundation. S3-compatible storage holds immutable file objects; OpenAI-compatible structured completion produces knowledge and text; PostgreSQL stores all domain state and provenance.

**Tech Stack:** Node.js 24, npm 11 workspaces, TypeScript 5.9, NestJS 11, Prisma 7, PostgreSQL 16, Redis 7, BullMQ 5, MinIO/S3, Zod 4, AWS SDK v3, OpenAI-compatible HTTP API, Vitest 4, Testcontainers, Supertest.

## Global Constraints

- Work only in the isolated worktree at `/Users/ljp/Downloads/aivoyaui/app/.worktrees/phase1-product-knowledge-content-assets` on `feat/phase-1-product-knowledge-content-assets`.
- Do not modify any file under `apps/web/src`; Phase 1 may modify `packages/api-client` but does not wire the client into Web pages.
- Rebase or merge new Phase 0 foundation commits only at explicit checkpoints with a clean worktree and fresh verification.
- Node must be `>=24 <25`; use `/opt/homebrew/opt/node@24/bin` when the interactive shell resolves Node 26.
- PostgreSQL is the source of truth; API code never calls `queue.add`, and BullMQ payloads never contain file text, prompts, or generated content.
- Every new tenant table contains trustworthy `tenant_id`, uses composite tenant foreign keys, and has `ENABLE/FORCE ROW LEVEL SECURITY`.
- Every command uses the Phase 0 trusted actor/request context; caller-supplied tenant, actor, object key, provider, model, or cost is ignored or rejected.
- All write endpoints use `Idempotency-Key` where the design marks them idempotent and use optimistic `version` where the design marks them optimistic.
- Knowledge, evidence, brand-profile versions, generation inputs, and content-asset versions are immutable at the database layer.
- Storage and LLM providers are explicit dependencies; production startup fails when a registered Phase 1 capability lacks configuration.
- Generated content remains `DRAFT` until an explicit audited approval command.
- Doubted or deleted knowledge is visible according to filters but excluded from text-generation inputs by default.
- All implementation follows TDD: write one failing behavior test, observe the expected failure, implement the smallest change, rerun focused and affected suites, then commit.
- No secrets, signed URLs, full prompts, extracted text, or generated bodies enter logs, SSE events, audit metadata, or error reporting.
- Use one root lockfile; do not create workspace lockfiles or commit generated Prisma client/build output.

---

## Dependency Graph

```text
1A Domain Schema and Contracts
  |  browser-safe DTOs, job/event unions, Prisma schema, migration, RLS,
  |  immutability, seed permissions, database acceptance
  v
1B Storage and Uploads
  |  storage config/provider, multipart lifecycle, verification, upload API
  v
1C Products and Knowledge
  |  product/file APIs, parse job, extractors, LLM knowledge processor,
  |  evidence, review lifecycle, history and rollback
  v
1D Content Assets and Generation
  |  folders, assets/versions, brand profile, text generation, provenance,
  |  approval, signed download, typed API client
  v
1E Recovery and Acceptance
     kill/retry and Redis-loss evidence, full cross-tenant E2E, production
     gates, scope/secret scans, one-command verification
```

## Required Sub-plans

1. `docs/superpowers/plans/2026-07-22-phase-1a-domain-schema-contracts.md`
2. `docs/superpowers/plans/2026-07-22-phase-1b-storage-uploads.md`
3. `docs/superpowers/plans/2026-07-22-phase-1c-products-knowledge.md`
4. `docs/superpowers/plans/2026-07-22-phase-1d-content-assets-generation.md`
5. `docs/superpowers/plans/2026-07-22-phase-1e-recovery-acceptance.md`

Design authority: `docs/superpowers/specs/2026-07-22-phase-1-product-knowledge-content-assets-design.md`. If a sub-plan conflicts with the design, stop and correct the plan before implementation.

## Cross-plan Interfaces

The following names are stable across sub-plans:

```ts
export type PhaseOneJobType = 'product.parse.v1' | 'content.generate-text.v1'

export interface ObjectStorageProvider {
  createMultipart(input: CreateMultipartInput, context: ProviderExecutionContext): Promise<MultipartHandle>
  signPart(input: SignPartInput, context: ProviderExecutionContext): Promise<SignedPart>
  completeMultipart(input: CompleteMultipartInput, context: ProviderExecutionContext): Promise<StoredObject>
  abortMultipart(input: AbortMultipartInput, context: ProviderExecutionContext): Promise<void>
  headObject(input: ObjectRef, context: ProviderExecutionContext): Promise<StoredObject>
  getObject(input: ObjectRef, context: ProviderExecutionContext): Promise<ReadableStream<Uint8Array>>
  signDownload(input: SignDownloadInput, context: ProviderExecutionContext): Promise<SignedDownload>
  deleteObject(input: ObjectRef, context: ProviderExecutionContext): Promise<void>
}

export interface LlmProvider {
  completeStructured<T>(input: StructuredCompletionInput<T>, context: ProviderExecutionContext): Promise<StructuredCompletionResult<T>>
}
```

API response pagination is always:

```ts
type CursorPage<T> = Readonly<{ items: readonly T[]; nextCursor: string | null }>
```

Durable job acceptance is always HTTP 202 with:

```ts
type AcceptedJob = Readonly<{ jobId: string; status: 'ACCEPTED' }>
```

## Execution Protocol

- [ ] **Step 1: Confirm isolated branch and clean baseline**

Run:

```bash
export PATH=/opt/homebrew/opt/node@24/bin:$PATH
git branch --show-current
git status --short
node --version
npm test
```

Expected: Phase 1 branch, empty status, Node 24, and all non-integration tests pass.

- [ ] **Step 2: Execute Phase 1A task-by-task**

Follow `2026-07-22-phase-1a-domain-schema-contracts.md`. Do not start storage code until contracts, migration, RLS, immutability, and PostgreSQL 16 acceptance pass.

- [ ] **Step 3: Run Phase 1A completion evidence**

```bash
npm run db:validate
npm run typecheck
npm run test --workspace @aivoya/contracts
npm run test:integration --workspace @aivoya/database -- --run src/phase-one-schema.integration.test.ts
git diff --quiet 092b03e -- apps/web/src
```

Expected: all commands exit 0 and the Web source diff is empty.

- [ ] **Step 4: Execute and verify Phase 1B**

Follow `2026-07-22-phase-1b-storage-uploads.md`. Require real MinIO multipart evidence; a pure mock test is insufficient.

- [ ] **Step 5: Execute and verify Phase 1C**

Follow `2026-07-22-phase-1c-products-knowledge.md`. Require duplicate-delivery and human-revision precedence tests.

- [ ] **Step 6: Execute and verify Phase 1D**

Follow `2026-07-22-phase-1d-content-assets-generation.md`. Require exact immutable knowledge-version provenance for every generated asset.

- [ ] **Step 7: Execute Phase 1E recovery and acceptance**

Follow `2026-07-22-phase-1e-recovery-acceptance.md`, including crash boundaries, production configuration, scope guard, and secret scans.

- [ ] **Step 8: Run final local acceptance under Node 24**

```bash
export PATH=/opt/homebrew/opt/node@24/bin:$PATH
npm run verify:phase-one
git diff --quiet 092b03e -- apps/web/src
git status --short
```

Expected: verification exits 0, Web source is unchanged, and the worktree is clean.

- [ ] **Step 9: Review the whole branch**

Review `git diff feat/phase-0-core-foundation...HEAD` against the design. Report requirement gaps, cross-tenant paths, mutable-history paths, duplicate side effects, unbounded file reads, SSRF, secret leakage, direct queue writes, production fake fallback, and missing recovery tests by severity.

- [ ] **Step 10: Apply accepted findings through TDD and rerun acceptance**

For each accepted issue, first add a failing focused test, observe the failure, implement the smallest fix, rerun the focused test, then rerun `npm run verify:phase-one`.

## Global Completion Evidence

- contracts and typed API client cover every Phase 1 API without importing server-only code;
- product, upload, product file, knowledge, evidence, folder, asset, generation, and job data survive process restarts;
- RLS and composite foreign keys block cross-tenant reads and links under real runtime roles;
- MinIO multipart upload verifies signature, size, and SHA-256 before attachment;
- durable parse and generation jobs survive Redis/Worker failure and do not duplicate side effects;
- every AI knowledge version has immutable evidence and every generated asset has immutable knowledge-version inputs;
- human revisions remain current after later parsing; doubted/deleted knowledge never enters default generation;
- retries and 20-way identical commands create one business result and one quota effect;
- production fails closed without providers and exposes no fake/test route;
- no Phase 1 commit changes `apps/web/src`;
- `npm run verify:phase-one` passes under Node 24 with a clean worktree.
