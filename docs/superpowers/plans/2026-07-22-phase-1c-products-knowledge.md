# Phase 1C Products and Knowledge Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver product/file APIs, durable parsing, safe document extraction, evidence-backed seven-dimension knowledge, and the complete human review/version lifecycle.

**Architecture:** Product commands use tenant stores and Phase 0 idempotency/audit. Parse acceptance creates one domain parse request plus shared durable job/Outbox/event rows. Worker extractors produce bounded located segments; a structured LLM result may cite only those segments; one final transaction writes immutable knowledge versions and evidence.

**Tech Stack:** NestJS, Prisma/PostgreSQL, BullMQ durable jobs, Zod, PDF.js, ZIP/XML parsing, OpenAI-compatible structured completion, Vitest, Testcontainers, Supertest.

## Global Constraints

- Phase 1A and 1B completion evidence must pass first.
- Extension never selects extractor; verified MIME does.
- Phase 1 images/video produce metadata only. Do not add OCR, speech recognition, or transcription.
- No partial knowledge persists when extraction, provider validation, evidence validation, or final commit fails.
- A later AI parse never replaces a current human-revised version automatically.

---

### Task 1: LLM provider contract and validated configuration

**Files:**
- Create: `packages/provider-sdk/src/llm/llm-provider.ts`
- Create: `packages/provider-sdk/src/llm/openai-compatible-llm-provider.ts`
- Create: `packages/provider-sdk/src/llm/llm-provider.test.ts`
- Modify: `packages/provider-sdk/src/index.ts`
- Modify: `packages/config/src/node-config.ts`
- Modify: `packages/config/src/node-config.test.ts`
- Modify: `.env.example`

**Interfaces:**
- Produces: `LlmProvider.completeStructured<T>`, typed token usage, stable `LlmProviderError`, and `NodeConfig['llm']`.
- Consumes: native fetch, `ProviderExecutionContext`, server-only config.

- [ ] **Step 1: Write failing provider/config tests**

Test JSON-schema request shape, timeout/abort, 401, 429, 5xx, non-JSON, schema mismatch, token usage, and production missing-config failure.

```ts
await expect(provider.completeStructured(input, context)).resolves.toMatchObject({
  value: { entries: [] }, usage: { inputTokens: 10, outputTokens: 4 },
})
```

- [ ] **Step 2: Run and observe missing modules**

```bash
npm run test --workspace @aivoya/provider-sdk -- --run src/llm/llm-provider.test.ts
npm run test --workspace @aivoya/config -- --run src/node-config.test.ts
```

Expected: FAIL on missing LLM interface/config.

- [ ] **Step 3: Implement provider and config**

Add base URL, API key, model, timeout, max input characters, and max output tokens. Use native fetch to `/chat/completions`; require `response_format.type = 'json_schema'`; parse only the assistant JSON content; never include API key or raw prompt in thrown errors.

- [ ] **Step 4: Run focused checks**

```bash
npm run test --workspace @aivoya/provider-sdk
npm run test --workspace @aivoya/config
npm run typecheck --workspace @aivoya/provider-sdk
npm run typecheck --workspace @aivoya/config
```

- [ ] **Step 5: Commit LLM boundary**

```bash
git add packages/provider-sdk/src/llm packages/provider-sdk/src/index.ts packages/config/src .env.example
git commit -m "feat(provider): add structured llm adapter"
```

---

### Task 2: Product/file stores and REST module

**Files:**
- Create: `packages/database/src/products/product-store.ts`
- Create: `packages/database/src/products/product-store.integration.test.ts`
- Modify: `packages/database/src/index.ts`
- Create: `apps/api/src/products/products.errors.ts`
- Create: `apps/api/src/products/products.service.ts`
- Create: `apps/api/src/products/products.controller.ts`
- Create: `apps/api/src/products/products.module.ts`
- Create: `apps/api/src/products/products.e2e.test.ts`
- Modify: `apps/api/src/app.module.ts`

**Interfaces:**
- Produces: product CRUD, product-file attach/list, cursor pagination, and `ProductStore` methods used by parse acceptance.
- Consumes: upload store `consume`, product/upload contracts, auth context, idempotency, audit.

- [ ] **Step 1: Write failing store and E2E tests**

Cover create/list/detail/update/archive, stable cursor order, stale version 409, permission matrix, wrong tenant 404, archive behavior, completed-upload attach, attach replay, and second consumer rejection.

```ts
await request(server).post('/api/v1/products').set(cookie).set('Idempotency-Key', 'product-a')
  .send({ name: 'Precision Gear', description: 'Fineblanked recliner gear' }).expect(201)
```

- [ ] **Step 2: Run and observe missing store/routes**

```bash
npm run test:integration --workspace @aivoya/database -- --run src/products/product-store.integration.test.ts
npm run test:integration --workspace @aivoya/api -- --run src/products/products.e2e.test.ts
```

Expected: missing module failures/404.

- [ ] **Step 3: Implement minimal store, services, and controllers**

Use `(createdAt,id)` cursor for products and product files. Attach consumes upload and creates product file in the same tenant transaction with audit. Archive is logical and idempotent; archived products reject new files/parse requests.

- [ ] **Step 4: Run focused and API regression**

```bash
npm run test:integration --workspace @aivoya/database -- --run src/products/product-store.integration.test.ts
npm run test:integration --workspace @aivoya/api -- --run src/products/products.e2e.test.ts
npm run test --workspace @aivoya/api
npm run typecheck --workspace @aivoya/api
```

- [ ] **Step 5: Commit product/file API**

```bash
git add packages/database/src/products packages/database/src/index.ts apps/api/src/products apps/api/src/app.module.ts
git commit -m "feat(product): persist products and source files"
```

---

### Task 3: Safe document extractor registry

**Files:**
- Create: `apps/worker/src/extractors/extractor.types.ts`
- Create: `apps/worker/src/extractors/extractor-registry.ts`
- Create: `apps/worker/src/extractors/text.extractor.ts`
- Create: `apps/worker/src/extractors/pdf.extractor.ts`
- Create: `apps/worker/src/extractors/office.extractor.ts`
- Create: `apps/worker/src/extractors/archive.extractor.ts`
- Create: `apps/worker/src/extractors/metadata.extractor.ts`
- Create: `apps/worker/src/extractors/extractor-registry.test.ts`
- Modify: `apps/worker/package.json`
- Modify: `package-lock.json`

**Interfaces:**
- Produces: `DocumentExtractorRegistry.extract(input,signal): Promise<ExtractedDocument>` where every segment has `id`, `text`, and a typed locator.
- Consumes: verified MIME and bounded object stream; no filename routing.

- [ ] **Step 1: Write failing real-fixture tests**

Add small checked-in fixtures or programmatic byte fixtures for PDF pages, DOCX paragraphs/tables, PPTX slides, XLSX cells, CSV/TXT, PNG metadata, MP4 metadata, safe ZIP, traversal ZIP, compression bomb metadata, unsupported MIME, and abort.

```ts
expect((await registry.extract(pdfInput, signal)).segments.map((s) => s.locator)).toEqual([
  { type: 'PAGE', pageNumber: 1 }, { type: 'PAGE', pageNumber: 2 },
])
```

- [ ] **Step 2: Run and observe missing extractors**

```bash
npm run test --workspace @aivoya/worker -- --run src/extractors/extractor-registry.test.ts
```

Expected: FAIL on missing registry.

- [ ] **Step 3: Implement bounded extractors**

Use `pdfjs-dist` for PDF and `fflate` plus direct XML text extraction for DOCX/PPTX/XLSX to keep parsers bounded and auditable. Normalize whitespace, cap each segment and total characters, sort sheet/slide/page output deterministically, and reject encrypted/password-protected packages. Images/video return only validated metadata from signatures/container headers.

- [ ] **Step 4: Run extractor checks**

```bash
npm run test --workspace @aivoya/worker -- --run src/extractors/extractor-registry.test.ts
npm run typecheck --workspace @aivoya/worker
npm run lint --workspace @aivoya/worker
```

- [ ] **Step 5: Commit extractors**

```bash
git add apps/worker/src/extractors apps/worker/package.json package-lock.json
git commit -m "feat(worker): extract bounded product documents"
```

---

### Task 4: Parse job acceptance and shared job view

**Files:**
- Create: `packages/database/src/products/product-job-store.ts`
- Create: `packages/database/src/products/product-job-store.integration.test.ts`
- Modify: `packages/database/src/jobs/job-store.ts`
- Modify: `packages/database/src/events/event-store.ts`
- Create: `apps/api/src/jobs/jobs.controller.ts`
- Create: `apps/api/src/jobs/jobs.service.ts`
- Create: `apps/api/src/jobs/jobs.module.ts`
- Create: `apps/api/src/jobs/jobs.e2e.test.ts`
- Modify: `apps/api/src/products/products.service.ts`
- Modify: `apps/api/src/products/products.controller.ts`
- Modify: `apps/api/src/app.module.ts`

**Interfaces:**
- Produces: parse acceptance endpoint, `ProductJobStore.createParseJob`, and tenant `GET /jobs/:id`.
- Consumes: shared job/outbox/event primitives, quota, audit, parse-job contracts.

- [ ] **Step 1: Write failing atomicity/idempotency/E2E tests**

Assert one transaction produces parse request, background job, quota reservation, Outbox, accepted event, audit, and idempotency record; injected post-reserve failure rolls all back; 20 identical requests yield one job; wrong tenant job read is 404.

- [ ] **Step 2: Run and observe missing parse command**

```bash
npm run test:integration --workspace @aivoya/database -- --run src/products/product-job-store.integration.test.ts
npm run test:integration --workspace @aivoya/api -- --run src/jobs/jobs.e2e.test.ts src/products/products.e2e.test.ts
```

- [ ] **Step 3: Generalize JobStore and implement parse acceptance**

Replace echo-specific creation internals with a private generic `createJob` while preserving `createEchoJob`. Add parse input `{ parseJobId }`, business key `product-parse:{fileId}:{pipelineVersion}`, result union parsing, domain event aggregate support, and `/products/:id/files/:fileId/parse` returning 202 Location `/api/v1/jobs/{id}`.

- [ ] **Step 4: Run focused and reliability regression**

```bash
npm run test:integration --workspace @aivoya/database -- --run src/products/product-job-store.integration.test.ts src/jobs/job-store.integration.test.ts
npm run test:integration --workspace @aivoya/api -- --run src/products/products.e2e.test.ts src/jobs/jobs.e2e.test.ts
npm run test --workspace @aivoya/database
npm run test --workspace @aivoya/api
```

- [ ] **Step 5: Commit parse acceptance/job view**

```bash
git add packages/database/src apps/api/src/products apps/api/src/jobs apps/api/src/app.module.ts
git commit -m "feat(product): accept durable parse jobs"
```

---

### Task 5: Knowledge store and human review lifecycle

**Files:**
- Create: `packages/database/src/knowledge/knowledge-store.ts`
- Create: `packages/database/src/knowledge/knowledge-store.integration.test.ts`
- Modify: `packages/database/src/index.ts`
- Create: `apps/api/src/knowledge/knowledge.errors.ts`
- Create: `apps/api/src/knowledge/knowledge.service.ts`
- Create: `apps/api/src/knowledge/knowledge.controller.ts`
- Create: `apps/api/src/knowledge/knowledge.module.ts`
- Create: `apps/api/src/knowledge/knowledge.e2e.test.ts`
- Modify: `apps/api/src/app.module.ts`

**Interfaces:**
- Produces: knowledge reads, revise/doubt/delete/restore/history/rollback APIs and `KnowledgeStore.commitExtraction` used by Worker.
- Consumes: immutable schema, knowledge contracts, idempotency/audit.

- [ ] **Step 1: Write failing lifecycle tests**

Cover evidence-backed extraction commit, human version, stale conflict, doubt exclusion flag, delete/restore, rollback as new monotonic version, immutable old rows, pagination, wrong tenant, and concurrent identical revisions.

```ts
expect(versions.map((v) => v.versionNumber)).toEqual([4, 3, 2, 1])
expect(versions[0]).toMatchObject({ origin: 'ROLLBACK', restoredFromVersionId: versions[2].id })
```

- [ ] **Step 2: Run and observe missing store/routes**

```bash
npm run test:integration --workspace @aivoya/database -- --run src/knowledge/knowledge-store.integration.test.ts
npm run test:integration --workspace @aivoya/api -- --run src/knowledge/knowledge.e2e.test.ts
```

- [ ] **Step 3: Implement store and API through tenant transactions**

Use logical-entry optimistic version and immutable row inserts. Human revise retains explicitly selected evidence only; rollback copies content/evidence into new rows. Restore status comes from the most recent non-delete audit metadata. Every command writes audit in the same transaction.

- [ ] **Step 4: Run focused and database immutability regression**

```bash
npm run test:integration --workspace @aivoya/database -- --run src/knowledge/knowledge-store.integration.test.ts src/phase-one-schema.integration.test.ts
npm run test:integration --workspace @aivoya/api -- --run src/knowledge/knowledge.e2e.test.ts
npm run typecheck --workspace @aivoya/database
npm run typecheck --workspace @aivoya/api
```

- [ ] **Step 5: Commit knowledge review lifecycle**

```bash
git add packages/database/src/knowledge packages/database/src/index.ts apps/api/src/knowledge apps/api/src/app.module.ts
git commit -m "feat(knowledge): add immutable human review history"
```

---

### Task 6: Product parse Worker processor and recovery evidence

**Files:**
- Create: `apps/worker/src/processors/product-parse.processor.ts`
- Create: `apps/worker/src/processors/product-parse.processor.test.ts`
- Create: `apps/worker/src/processors/product-parse.integration.test.ts`
- Modify: `apps/worker/src/processors/processor-registry.ts`
- Modify: `apps/worker/src/processors/echo.processor.ts` to move shared `JobProcessor` type into `job-processor.ts`
- Create: `apps/worker/src/processors/job-processor.ts`
- Modify: `apps/worker/src/processors/job-runner.ts`
- Modify: `apps/worker/src/main.ts`

**Interfaces:**
- Produces: `ProductParseProcessor` registered as `product.parse.v1` and typed parse result.
- Consumes: storage provider, extractor registry, LLM provider, product/knowledge stores, reportProgress.

- [ ] **Step 1: Write failing processor behavior tests**

Assert stage progress, strict LLM schema, cited segment validation, unknown citations rejected, no-evidence entries rejected, human-current precedence, atomic commit, duplicate delivery, provider timeout classification, and no content in logs/events.

- [ ] **Step 2: Run and observe missing processor**

```bash
npm run test --workspace @aivoya/worker -- --run src/processors/product-parse.processor.test.ts
npm run test:integration --workspace @aivoya/worker -- --run src/processors/product-parse.integration.test.ts
```

- [ ] **Step 3: Implement processor and dependency injection**

Load parse row/file after durable claim, read object, extract segments, invoke `completeStructured` with opaque segment IDs, validate citations, and call `KnowledgeStore.commitExtraction` once. Progress milestones: 5 inspection, 25 extraction, 45 structuring, 60 LLM, 85 evidence validation, 95 commit. Return `{ productId, productFileId, knowledgeVersionCount }`.

- [ ] **Step 4: Run Phase 1C completion evidence**

```bash
npm run test --workspace @aivoya/worker
npm run test:integration --workspace @aivoya/worker -- --run src/processors/product-parse.integration.test.ts
npm run test:integration --workspace @aivoya/api -- --run src/products/products.e2e.test.ts src/knowledge/knowledge.e2e.test.ts src/jobs/jobs.e2e.test.ts
npm run test:integration --workspace @aivoya/database -- --run src/products/product-job-store.integration.test.ts src/knowledge/knowledge-store.integration.test.ts
npm run verify:phase-one:scope
```

- [ ] **Step 5: Commit parse processor**

```bash
git add apps/worker/src/processors apps/worker/src/main.ts
git commit -m "feat(worker): extract evidence-backed product knowledge"
```
