# Phase 1A Domain Schema and Contracts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Establish browser-safe Phase 1 contracts and the PostgreSQL schema, constraints, RLS, immutability, permissions, and migration evidence required by every later Phase 1 sub-plan.

**Architecture:** Zod contracts define public API/job/event shapes before persistence. Prisma models express relations while one reviewed SQL migration adds composite tenant constraints, partial/functional indexes, RLS, grants, and immutable-row triggers that Prisma cannot express.

**Tech Stack:** TypeScript 5.9, Zod 4, Prisma 7, PostgreSQL 16, Vitest 4, Testcontainers.

## Global Constraints

- Inherit every constraint from `2026-07-22-phase-1-product-knowledge-content-assets.md`.
- Do not add storage SDK, LLM code, API controllers, Worker processors, or Web changes in 1A.
- Contract enums and Prisma enums must use identical uppercase persisted values and explicit lowercase public mappings where required.
- The migration must run as `aivoya_owner`, end with `RESET ROLE`, and grant only required privileges to `aivoya_app` and `aivoya_worker`.

---

### Task 1: Product, upload, knowledge, asset, and cursor contracts

**Files:**
- Create: `packages/contracts/src/cursor.ts`
- Create: `packages/contracts/src/uploads.ts`
- Create: `packages/contracts/src/products.ts`
- Create: `packages/contracts/src/assets.ts`
- Create: `packages/contracts/src/__tests__/phase-one-contracts.test.ts`
- Modify: `packages/contracts/src/index.ts`

**Interfaces:**
- Produces: `cursorPageSchema`, `upload*Schema`, `product*Schema`, `knowledge*Schema`, `asset*Schema`, `generateText*Schema`.
- Consumes: Zod only; no server imports.

- [ ] **Step 1: Write failing strict-contract tests**

Add tests that parse one valid value per public DTO and reject unknown keys, invalid UUIDs, confidence outside 0..100, unsupported MIME types, invalid optimistic versions, overlong strings, non-UTC datetimes, and a cursor page with more than 100 items.

```ts
it('accepts an evidence-backed knowledge view and rejects unknown fields', () => {
  const value = knowledgeEntryViewSchema.parse(validKnowledgeView)
  expect(value.currentVersion.confidence).toBe(96)
  expect(() => knowledgeEntryViewSchema.parse({ ...validKnowledgeView, tenantId: TENANT_ID })).toThrow()
})

it('requires optimistic versions on mutable commands', () => {
  expect(() => reviseKnowledgeRequestSchema.parse({ title: 'x', body: 'y' })).toThrow()
  expect(reviseKnowledgeRequestSchema.parse({ version: 3, title: 'x', body: 'y' }).version).toBe(3)
})
```

- [ ] **Step 2: Run the contract test and observe missing exports**

```bash
npm run test --workspace @aivoya/contracts -- --run src/__tests__/phase-one-contracts.test.ts
```

Expected: FAIL because the four new modules and exports do not exist.

- [ ] **Step 3: Implement exact browser-safe schemas**

Use strict Zod objects, ISO datetime strings with offsets, UUID IDs, bounded fields, cursor list limit 1..100, and these public enums:

```ts
export const knowledgeDimensionSchema = z.enum([
  'FACTS', 'ADVANTAGES', 'BENEFITS', 'ROLES', 'SCENARIOS', 'LIMITS', 'CREDIBILITY',
])
export const knowledgeStatusSchema = z.enum(['ACTIVE', 'DOUBTED', 'DELETED'])
export const assetKindSchema = z.enum(['COPY', 'IMAGE', 'POSTER', 'VIDEO', 'DIGITAL_HUMAN', 'DOCUMENT'])
export const assetStatusSchema = z.enum(['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'ARCHIVED'])
export const generateTextPurposeSchema = z.enum([
  'VALUE_PROPOSITION', 'EMAIL', 'LINKEDIN', 'WHATSAPP', 'PRODUCT_INTRODUCTION',
])
```

Model mutation bodies separately from response views so trusted fields cannot be accepted accidentally. Export every new module from `index.ts`.

- [ ] **Step 4: Run focused tests, typecheck, and build**

```bash
npm run test --workspace @aivoya/contracts -- --run src/__tests__/phase-one-contracts.test.ts
npm run typecheck --workspace @aivoya/contracts
npm run build --workspace @aivoya/contracts
```

Expected: all pass.

- [ ] **Step 5: Commit the public domain contracts**

```bash
git add packages/contracts/src
git commit -m "feat(contracts): define phase one domain APIs"
```

---

### Task 2: Durable job and event discriminated unions

**Files:**
- Modify: `packages/contracts/src/jobs.ts`
- Modify: `packages/contracts/src/events.ts`
- Modify: `packages/contracts/src/__tests__/reliable-contracts.test.ts`
- Test: `packages/contracts/src/__tests__/phase-one-contracts.test.ts`

**Interfaces:**
- Produces: `phaseOneJobTypeSchema`, `productParseJobInputSchema`, `generateTextJobInputSchema`, typed result schemas, expanded `jobViewSchema`, and domain event names.
- Preserves: `system.test.echo.v1` contracts and existing event payload compatibility.

- [ ] **Step 1: Add failing union tests**

```ts
it('discriminates parse and text-generation job results', () => {
  expect(jobViewSchema.parse(parseJobView).result).toEqual({
    productId: PRODUCT_ID, productFileId: FILE_ID, knowledgeVersionCount: 7,
  })
  expect(() => jobViewSchema.parse({ ...parseJobView, result: { assetId: ASSET_ID } })).toThrow()
})
```

Also assert the existing echo view still parses and an unknown job/event name fails.

- [ ] **Step 2: Run and observe union failures**

```bash
npm run test --workspace @aivoya/contracts -- --run src/__tests__/reliable-contracts.test.ts src/__tests__/phase-one-contracts.test.ts
```

Expected: FAIL because current `jobTypeSchema` is a literal echo type.

- [ ] **Step 3: Implement discriminated unions without weakening strictness**

```ts
export const jobTypeSchema = z.enum([
  'system.test.echo.v1', 'product.parse.v1', 'content.generate-text.v1',
])

export const productParseJobInputSchema = z.object({ parseJobId: z.string().uuid() }).strict()
export const generateTextJobInputSchema = z.object({ generationRecordId: z.string().uuid() }).strict()
```

Build `jobViewSchema` as a discriminated union on `type`, with type-specific nullable result schemas. Add domain event names while retaining `job.*` names. Aggregate type becomes a strict enum covering `background_job`, `product`, `product_file`, `knowledge_entry`, and `content_asset`.

- [ ] **Step 4: Run contracts regression**

```bash
npm run test --workspace @aivoya/contracts
npm run typecheck --workspace @aivoya/contracts
```

Expected: all existing and new tests pass.

- [ ] **Step 5: Commit job/event contracts**

```bash
git add packages/contracts/src/jobs.ts packages/contracts/src/events.ts packages/contracts/src/__tests__
git commit -m "feat(contracts): add phase one jobs and events"
```

---

### Task 3: Prisma domain schema

**Files:**
- Modify: `packages/database/prisma/schema.prisma`
- Create: `packages/database/src/phase-one-schema.test.ts`

**Interfaces:**
- Produces: Prisma enums/models for every table in design section 5 and generated relation types used by 1B–1D.
- Consumes: existing `User`, `Tenant`, and `BackgroundJob` models.

- [ ] **Step 1: Write a failing schema-structure test**

Read `schema.prisma` and assert all required models, tenant fields, immutable version models, and composite `@@unique([tenantId,id])` declarations exist.

```ts
for (const model of ['Product', 'FileUpload', 'ProductFile', 'ParseJob', 'KnowledgeEntry',
  'KnowledgeVersion', 'KnowledgeEvidence', 'BrandProfile', 'BrandProfileVersion',
  'AssetFolder', 'ContentAsset', 'ContentAssetVersion', 'GenerationRecord', 'GenerationInput']) {
  expect(schema).toContain(`model ${model} {`)
}
```

- [ ] **Step 2: Run and observe missing models**

```bash
npm run test --workspace @aivoya/database -- --run src/phase-one-schema.test.ts
```

Expected: FAIL listing missing Phase 1 models.

- [ ] **Step 3: Add enums and models with explicit mappings**

Add all fields from design section 5, timestamps as `Timestamptz(6)`, content hashes as `Char(64)`, sizes as `BigInt`, object keys as `Text`, bounded labels as `VarChar`, and JSON snapshots only where designed. Use tenant-composite relations such as:

```prisma
model KnowledgeVersion {
  id            String         @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  tenantId      String         @map("tenant_id") @db.Uuid
  entryId       String         @map("entry_id") @db.Uuid
  versionNumber Int            @map("version_number")
  title         String         @db.VarChar(240)
  body          String         @db.Text
  confidence    Int
  origin        KnowledgeOrigin
  createdById   String         @map("created_by_id") @db.Uuid
  createdAt     DateTime       @default(now()) @map("created_at") @db.Timestamptz(6)
  entry          KnowledgeEntry @relation(fields: [tenantId, entryId], references: [tenantId, id], onDelete: Restrict)

  @@unique([tenantId, id])
  @@unique([tenantId, entryId, versionNumber])
  @@map("knowledge_versions")
}
```

Update `Tenant`, `User`, and `BackgroundJob` relations without changing existing column semantics.

- [ ] **Step 4: Generate and validate Prisma**

```bash
npm run db:generate
npm run db:validate
npm run test --workspace @aivoya/database -- --run src/phase-one-schema.test.ts
```

Expected: generation/validation pass and the structure test is green.

- [ ] **Step 5: Commit the Prisma model graph**

```bash
git add packages/database/prisma/schema.prisma packages/database/src/phase-one-schema.test.ts
git commit -m "feat(database): model product knowledge and assets"
```

---

### Task 4: PostgreSQL migration, RLS, constraints, and immutability

**Files:**
- Create: `packages/database/prisma/migrations/20260722110000_phase_one_domain/migration.sql`
- Create: `packages/database/src/phase-one-schema.integration.test.ts`
- Modify: `packages/database/vitest.integration.config.ts` only if the existing glob does not include the test.

**Interfaces:**
- Produces: physical schema, composite foreign keys, checks, functional indexes, RLS policies, runtime grants, and immutable-row enforcement.
- Consumes: Phase 0 role/bootstrap and Testcontainers fixture.

- [ ] **Step 1: Write failing PostgreSQL 16 acceptance tests**

Test with migrator, `aivoya_app`, and `aivoya_worker` connections. Assertions must cover:

```ts
it('forces RLS and blocks cross-tenant relations and aggregates', async () => { /* seed A/B; runtime A sees only A */ })
it('rejects mutation of immutable knowledge and asset history', async () => { /* expect SQLSTATE 55000 */ })
it('enforces evidence locator and asset payload checks', async () => { /* invalid rows rejected */ })
it('keeps every phase-one table owned by aivoya_owner', async () => { /* pg_tables query */ })
```

- [ ] **Step 2: Run the focused integration test and observe missing tables**

```bash
npm run test:integration --workspace @aivoya/database -- --run src/phase-one-schema.integration.test.ts
```

Expected: FAIL during migration or table lookup because the migration is absent.

- [ ] **Step 3: Generate a draft migration and replace it with reviewed SQL**

Use Prisma migration diff only to obtain ordered DDL, then edit the migration to include:

```sql
SET ROLE aivoya_owner;
-- Prisma-generated enum/table/index/foreign-key DDL
ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE products FORCE ROW LEVEL SECURITY;
CREATE POLICY products_isolation ON products
  USING (tenant_id = app_private.current_tenant_id())
  WITH CHECK (tenant_id = app_private.current_tenant_id());
```

Repeat RLS for every tenant table. Add locator checks, asset text/binary checks, root-folder normalized uniqueness, cross-tenant composites, and a single `app_private.reject_immutable_row_change()` trigger function attached to immutable tables. Grant sequence usage and least-privilege table operations to app/worker roles. End with `RESET ROLE;`.

- [ ] **Step 4: Run migration acceptance and Prisma validation**

```bash
npm run db:validate
npm run test:integration --workspace @aivoya/database -- --run src/phase-one-schema.integration.test.ts
```

Expected: all tests pass under PostgreSQL 16 runtime roles.

- [ ] **Step 5: Commit migration and evidence**

```bash
git add packages/database/prisma/migrations/20260722110000_phase_one_domain packages/database/src/phase-one-schema.integration.test.ts packages/database/vitest.integration.config.ts
git commit -m "feat(database): enforce phase one tenant schema"
```

---

### Task 5: Permission/seed coverage and Phase 1A verification

**Files:**
- Modify: `packages/database/prisma/seed.ts`
- Modify: `packages/database/prisma/seed.integration.test.ts`
- Create: `scripts/verify-phase-one-scope.mjs`
- Create: `scripts/verify-phase-one-scope.test.mjs`
- Modify: `package.json`

**Interfaces:**
- Produces: deterministic local seed records for product/content permissions and a reusable scope guard.
- Preserves: existing three roles and all Phase 0 entitlements.

- [ ] **Step 1: Add failing seed and scope-guard tests**

Assert tenant admin receives all existing permissions, sales receives product/content reads plus allowed manages, reviewer receives product/content reads/manages according to the current role matrix, and seed reruns idempotently. Scope tests pass an injected changed-file list and require rejection of `apps/web/src/pages/Products.tsx` but acceptance of `packages/api-client/src/products.ts`.

```js
assert.throws(() => assertPhaseOneScope(['apps/web/src/pages/Products.tsx']), /apps\/web\/src/)
assert.doesNotThrow(() => assertPhaseOneScope(['packages/api-client/src/products.ts']))
```

- [ ] **Step 2: Run and observe the missing verifier/export**

```bash
node --test scripts/verify-phase-one-scope.test.mjs
npm run test:integration --workspace @aivoya/database -- --run prisma/seed.integration.test.ts
```

Expected: scope test fails because script is absent; seed expectations fail until the Phase 1 seed matrix is explicit.

- [ ] **Step 3: Implement deterministic seed updates and scope script**

The script compares a configurable base ref (default `feat/phase-0-core-foundation`) with `HEAD`, rejects any `apps/web/src/` path, and exits nonzero with the exact offending paths. Add root command:

```json
"verify:phase-one:scope": "node scripts/verify-phase-one-scope.mjs"
```

- [ ] **Step 4: Run Phase 1A completion evidence**

```bash
npm run verify:phase-one:scope
npm run db:validate
npm run lint --workspace @aivoya/contracts
npm run lint --workspace @aivoya/database
npm run typecheck --workspace @aivoya/contracts
npm run typecheck --workspace @aivoya/database
npm run test --workspace @aivoya/contracts
npm run test --workspace @aivoya/database
npm run test:integration --workspace @aivoya/database -- --run src/phase-one-schema.integration.test.ts prisma/seed.integration.test.ts
```

Expected: all exit 0.

- [ ] **Step 5: Commit Phase 1A verification**

```bash
git add packages/database/prisma/seed.ts packages/database/prisma/seed.integration.test.ts scripts/verify-phase-one-scope.mjs scripts/verify-phase-one-scope.test.mjs package.json
git commit -m "test: gate phase one schema and web scope"
```

## Phase 1A Completion Evidence

```bash
git status --short
git diff --check feat/phase-0-core-foundation...HEAD
npm run verify:phase-one:scope
npm run db:validate
npm run typecheck
npm run test --workspace @aivoya/contracts
npm run test --workspace @aivoya/database
npm run test:integration --workspace @aivoya/database -- --run src/phase-one-schema.integration.test.ts
```

Expected: all commands pass, Web source is unchanged, and only intentional plan/schema/contract files are present.
