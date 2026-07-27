# Phase 1D Content Assets and Text Generation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver folders, logical assets, immutable asset versions, brand profile history, traceable asynchronous text generation, approval, signed downloads, and typed API-client methods without touching Web pages.

**Architecture:** Asset identity/lifecycle is separate from immutable content versions. Text generation first freezes ordered knowledge-version inputs in PostgreSQL, then invokes the LLM; success creates one draft asset version linked to the generation record. API-client domain modules mirror Zod contracts but remain unused by `apps/web/src`.

**Tech Stack:** NestJS, Prisma/PostgreSQL, durable jobs/BullMQ, S3 provider, structured LLM provider, Zod, Vitest, Testcontainers, Supertest.

## Global Constraints

- Phase 1A–1C completion evidence must pass first.
- Generated text is never auto-approved.
- Every AI-created asset version has one generation record and at least one immutable knowledge-version input.
- `DOUBTED` and `DELETED` knowledge is excluded; numeric claims must cite selected knowledge.
- Binary download authorization happens before signing and returns a TTL-bounded URL only.

---

### Task 1: Brand profile and asset stores

**Files:**
- Create: `packages/database/src/assets/brand-profile-store.ts`
- Create: `packages/database/src/assets/asset-store.ts`
- Create: `packages/database/src/assets/asset-store.integration.test.ts`
- Modify: `packages/database/src/index.ts`

**Interfaces:**
- Produces: `BrandProfileStore.getCurrent/revise`, `AssetStore` folder/asset/version/list/approve/archive methods, and `selectGenerationKnowledge`.
- Consumes: Phase 1 schema, optimistic versions, tenant transaction.

- [ ] **Step 1: Write failing database lifecycle tests**

Cover folder root uniqueness, depth 5, cycle rejection, nonempty archive rejection, text asset creation, completed-upload binary asset, immutable versions, optimistic edits, approval preconditions, archive, wrong tenant links, stable pagination, and generation knowledge exclusion.

```ts
expect((await store.selectGenerationKnowledge(tx, productId)).every((row) => row.status === 'ACTIVE')).toBe(true)
await expect(store.moveFolder(tx, parentId, childId, version)).rejects.toMatchObject({ code: 'FOLDER_CYCLE' })
```

- [ ] **Step 2: Run and observe missing stores**

```bash
npm run test:integration --workspace @aivoya/database -- --run src/assets/asset-store.integration.test.ts
```

Expected: FAIL because stores are absent.

- [ ] **Step 3: Implement stores with immutable version inserts**

Folder ancestry checks run inside the write transaction with a recursive CTE and row locks. Content edits insert `versionNumber + 1` and advance logical current pointer. Approval requires `PENDING_REVIEW` or `DRAFT`, a nonempty current version, and expected logical version.

- [ ] **Step 4: Run store and schema regression**

```bash
npm run test:integration --workspace @aivoya/database -- --run src/assets/asset-store.integration.test.ts src/phase-one-schema.integration.test.ts
npm run typecheck --workspace @aivoya/database
```

- [ ] **Step 5: Commit asset persistence**

```bash
git add packages/database/src/assets packages/database/src/index.ts
git commit -m "feat(asset): persist folders and immutable versions"
```

---

### Task 2: Folder and asset REST APIs

**Files:**
- Create: `apps/api/src/assets/assets.errors.ts`
- Create: `apps/api/src/assets/asset-folders.service.ts`
- Create: `apps/api/src/assets/asset-folders.controller.ts`
- Create: `apps/api/src/assets/assets.service.ts`
- Create: `apps/api/src/assets/assets.controller.ts`
- Create: `apps/api/src/assets/assets.module.ts`
- Create: `apps/api/src/assets/assets.e2e.test.ts`
- Modify: `apps/api/src/app.module.ts`

**Interfaces:**
- Produces: all folder/asset/version/approval/archive routes except generation.
- Consumes: asset/upload stores, storage provider for signed download, contracts, auth/idempotency/audit.

- [ ] **Step 1: Write failing E2E tests**

Cover permission matrix, folder lifecycle, text and binary asset creation, replay, edit creates version, stale conflict, approval, archive, filters/cursors, wrong tenant 404, download only for current binary version, 10-minute TTL, and audit redaction.

- [ ] **Step 2: Run and observe 404 routes**

```bash
npm run test:integration --workspace @aivoya/api -- --run src/assets/assets.e2e.test.ts
```

- [ ] **Step 3: Implement guarded modules and stable error mapping**

Read routes require `content.read`; commands/download signing require `content.manage`. Manual binary creation consumes a completed upload once. Download service fetches the authorized asset/version inside a tenant transaction, then signs exactly that persisted key after transaction success.

- [ ] **Step 4: Run API regression**

```bash
npm run test:integration --workspace @aivoya/api -- --run src/assets/assets.e2e.test.ts
npm run test --workspace @aivoya/api
npm run typecheck --workspace @aivoya/api
npm run lint --workspace @aivoya/api
```

- [ ] **Step 5: Commit asset APIs**

```bash
git add apps/api/src/assets apps/api/src/app.module.ts
git commit -m "feat(api): expose content asset lifecycle"
```

---

### Task 3: Generation record store and durable command

**Files:**
- Create: `packages/database/src/generation/generation-store.ts`
- Create: `packages/database/src/generation/generation-store.integration.test.ts`
- Modify: `packages/database/src/products/product-job-store.ts`
- Modify: `packages/database/src/index.ts`
- Create: `apps/api/src/content-generation/content-generation.service.ts`
- Create: `apps/api/src/content-generation/content-generation.controller.ts`
- Create: `apps/api/src/content-generation/content-generation.module.ts`
- Create: `apps/api/src/content-generation/content-generation.e2e.test.ts`
- Modify: `apps/api/src/app.module.ts`

**Interfaces:**
- Produces: pending generation record, durable `content.generate-text.v1` job, HTTP 202 generation endpoint, and atomic generation-input snapshot methods.
- Consumes: asset/product/knowledge stores, quota, audit, idempotency, job/outbox/event primitives.

- [ ] **Step 1: Write failing atomicity and E2E tests**

Assert request transaction creates one generation record/job/quota/Outbox/event/audit/idempotency effect; 20 concurrent repeats create one; wrong product/folder is 404; insufficient active evidence is rejected before quota; provider/model fields from client are rejected by strict contract.

- [ ] **Step 2: Run and observe missing command/routes**

```bash
npm run test:integration --workspace @aivoya/database -- --run src/generation/generation-store.integration.test.ts
npm run test:integration --workspace @aivoya/api -- --run src/content-generation/content-generation.e2e.test.ts
```

- [ ] **Step 3: Implement generation acceptance**

Use business key derived from tenant, idempotency key hash, product, purpose, channel, locale, role, tone, and optional target asset. Persist sanitized request snapshot only. Background input is `{ generationRecordId }`; response is HTTP 202 Location `/api/v1/jobs/{id}`.

- [ ] **Step 4: Run focused/reliability regression**

```bash
npm run test:integration --workspace @aivoya/database -- --run src/generation/generation-store.integration.test.ts
npm run test:integration --workspace @aivoya/api -- --run src/content-generation/content-generation.e2e.test.ts src/jobs/jobs.e2e.test.ts
npm run test --workspace @aivoya/database
npm run test --workspace @aivoya/api
```

- [ ] **Step 5: Commit generation command**

```bash
git add packages/database/src/generation packages/database/src/products/product-job-store.ts packages/database/src/index.ts apps/api/src/content-generation apps/api/src/app.module.ts
git commit -m "feat(content): accept traceable text generation"
```

---

### Task 4: Deterministic generation policy and prompt builder

**Files:**
- Create: `apps/worker/src/generation/prompt-builder.ts`
- Create: `apps/worker/src/generation/generation-policy.ts`
- Create: `apps/worker/src/generation/generation-policy.test.ts`

**Interfaces:**
- Produces: `buildGenerationPrompt(input)` and `validateGeneratedText(output,inputs,brand,purpose)`.
- Consumes: exact ordered knowledge versions, current brand profile version, generation request.

- [ ] **Step 1: Write failing policy tests**

Cover stable ordering, purpose/channel length, missing citations, unknown citations, unsupported numeric claims, forbidden brand claims, required disclaimer, blank output, locale mismatch, and deterministic hashes.

```ts
expect(() => validateGeneratedText({ body: 'Tolerance is ±0.001mm', citations: [] }, inputs, brand, 'EMAIL'))
  .toThrowErrorMatchingObject({ code: 'GENERATION_POLICY_REJECTED' })
```

- [ ] **Step 2: Run and observe missing policy**

```bash
npm run test --workspace @aivoya/worker -- --run src/generation/generation-policy.test.ts
```

- [ ] **Step 3: Implement prompt and deterministic checks**

Prompt uses opaque knowledge-version IDs, bounded content, explicit locale/channel constraints, and JSON schema. Numeric tokens in output must occur in at least one cited knowledge body unless in an allowlist of dates/contact formatting. Never log returned prompt.

- [ ] **Step 4: Run policy checks**

```bash
npm run test --workspace @aivoya/worker -- --run src/generation/generation-policy.test.ts
npm run typecheck --workspace @aivoya/worker
```

- [ ] **Step 5: Commit generation policy**

```bash
git add apps/worker/src/generation
git commit -m "feat(content): validate evidence-bound generated text"
```

---

### Task 5: Text generation Worker processor

**Files:**
- Create: `apps/worker/src/processors/text-generation.processor.ts`
- Create: `apps/worker/src/processors/text-generation.processor.test.ts`
- Create: `apps/worker/src/processors/text-generation.integration.test.ts`
- Modify: `apps/worker/src/processors/processor-registry.ts`
- Modify: `apps/worker/src/main.ts`

**Interfaces:**
- Produces: processor for `content.generate-text.v1` returning `{ assetId, assetVersionNumber, generationRecordId }`.
- Consumes: generation/asset stores, prompt builder/policy, LLM provider, reportProgress.

- [ ] **Step 1: Write failing processor/recovery tests**

Assert exact input-version freeze before provider call, provider/model/prompt metadata, token usage, draft asset creation, new version of explicit asset, duplicate delivery, malformed output, policy rejection, provider timeout, quota release, and no partial asset.

- [ ] **Step 2: Run and observe missing processor**

```bash
npm run test --workspace @aivoya/worker -- --run src/processors/text-generation.processor.test.ts
npm run test:integration --workspace @aivoya/worker -- --run src/processors/text-generation.integration.test.ts
```

- [ ] **Step 3: Implement processor with one final commit**

Progress: 10 loading inputs, 25 freezing provenance, 40 prompt, 60 provider, 80 policy, 95 commit. Insert generation inputs before external call with idempotent ordinal uniqueness; success transaction writes sanitized response snapshot/hash, asset/version, audit/event, and typed job result. Retry reuses frozen inputs.

- [ ] **Step 4: Run Worker and API generation evidence**

```bash
npm run test --workspace @aivoya/worker
npm run test:integration --workspace @aivoya/worker -- --run src/processors/text-generation.integration.test.ts
npm run test:integration --workspace @aivoya/api -- --run src/content-generation/content-generation.e2e.test.ts src/assets/assets.e2e.test.ts
```

- [ ] **Step 5: Commit text-generation processor**

```bash
git add apps/worker/src/processors apps/worker/src/main.ts
git commit -m "feat(worker): generate provenance-linked content assets"
```

---

### Task 6: Typed API client without Web integration

**Files:**
- Modify: `packages/api-client/src/client.ts`
- Modify: `packages/api-client/src/client.test.ts`
- Create: `packages/api-client/src/uploads.ts`
- Create: `packages/api-client/src/products.ts`
- Create: `packages/api-client/src/knowledge.ts`
- Create: `packages/api-client/src/assets.ts`
- Create: `packages/api-client/src/jobs.ts`
- Create: `packages/api-client/src/phase-one-client.test.ts`
- Modify: `packages/api-client/src/index.ts`
- Modify: `packages/api-client/package.json`
- Modify: `package-lock.json`

**Interfaces:**
- Produces: `createPhaseOneClient(baseClient)` with upload/product/knowledge/asset/generation/job methods.
- Consumes: contracts package at runtime for response validation.

- [ ] **Step 1: Write failing generic and domain-client tests**

Test PATCH/PUT/DELETE bodies, 204, idempotency headers, optimistic body, multipart part signing, query/cursor encoding, abort/timeout, schema mismatch, and exact route paths. Assert no `apps/web/src` import or edit.

- [ ] **Step 2: Run and observe missing methods/modules**

```bash
npm run test --workspace @aivoya/api-client -- --run src/client.test.ts src/phase-one-client.test.ts
```

- [ ] **Step 3: Implement client methods using public contracts**

Extend generic method union and expose focused domain objects rather than one monolithic class. Encode query values with `URLSearchParams`; never serialize undefined; pass idempotency key only for command methods. Add `@aivoya/contracts: 0.0.0` as the API-client runtime dependency.

- [ ] **Step 4: Run Phase 1D completion evidence**

```bash
npm run test --workspace @aivoya/api-client
npm run typecheck --workspace @aivoya/api-client
npm run test:integration --workspace @aivoya/database -- --run src/assets/asset-store.integration.test.ts src/generation/generation-store.integration.test.ts
npm run test:integration --workspace @aivoya/api -- --run src/assets/assets.e2e.test.ts src/content-generation/content-generation.e2e.test.ts
npm run test:integration --workspace @aivoya/worker -- --run src/processors/text-generation.integration.test.ts
npm run verify:phase-one:scope
```

- [ ] **Step 5: Commit typed client**

```bash
git add packages/api-client package-lock.json
git commit -m "feat(client): expose phase one typed APIs"
```
