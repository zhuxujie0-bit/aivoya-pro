# Xiwei Standalone Agent Runtime Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Every production change follows RED → observed expected failure → minimal GREEN → regression.

**Goal:** Make all three Xiwei skills independently executable against strict versioned contracts, canonical KnowledgeEvidence, V2.2 product profiles, and the Agent Runtime Foundation without production activation.

**Architecture:** Provider reads happen outside the commit transaction; deterministic normalization produces provider-neutral evidence and profile drafts. Canonical knowledge/profile writes and Agent artifacts/results commit atomically in tenant transactions. The worker processor is dependency-injected and test-only unless a later activation task explicitly registers it.

**Tech Stack:** TypeScript, Zod 4, Prisma 7, PostgreSQL 16, Vitest, existing ObjectStorage/DocumentExtractor/LlmProvider/KnowledgeStore/ProductQualificationProfileStore/AgentRunStore/BackgroundJob infrastructure.

## Global Constraints

- Work only in `.worktrees/xiwei-runtime-20260813` on `codex/xiwei-runtime-20260813`.
- Do not implement Memory, vector retrieval, Radix Cache, self-improvement, UI, API routes, CRM, campaign, outreach, send, or Agent-to-Agent dispatch.
- Do not construct Xiwei in `apps/worker/src/main.ts`; production/default registry remains unchanged.
- Do not access `.env`, real tenant data, credentials, or live Providers.
- Use opaque profile versions of 1–128 trimmed characters; never force SemVer.
- Preserve all six V2.2 fact states and `UNKNOWN != FALSE`.
- Agent artifacts are receipts/references; domain tables remain the business source of truth.
- `completed` may commit canonical domain state; `needs_review`, `stopped`, and `failed` may not.
- Every new function is introduced by a failing focused test that is run and observed before implementation.
- Commit each task separately; Kimi owns implementation files, Spark later performs read-only narrow review, and SOL alone accepts/integrates.

---

### Task 1: Xiwei Runtime Contracts and Agent Manifest V2.2 Schemas

**Files:**
- Create: `packages/contracts/src/xiwei-runtime.ts`
- Create: `packages/contracts/src/xiwei-runtime.test.ts`
- Modify: `packages/contracts/src/jobs.ts`
- Modify: `packages/contracts/src/__tests__/reliable-contracts.test.ts`
- Modify: `packages/contracts/src/index.ts`
- Create: `packages/agent-contracts/contracts/xiwei-product-evidence-bundle.schema.json`
- Create: `packages/agent-contracts/contracts/product-qualification-profile-v2-2.schema.json`
- Modify: `packages/agent-contracts/agents/xiwei/skills/extract-product-evidence/input.schema.json`
- Modify: `packages/agent-contracts/agents/xiwei/skills/extract-product-evidence/output.schema.json`
- Modify: `packages/agent-contracts/agents/xiwei/skills/build-product-profile/input.schema.json`
- Modify: `packages/agent-contracts/agents/xiwei/skills/build-product-profile/output.schema.json`
- Modify: `packages/agent-contracts/agents/xiwei/skills/refresh-product-profile/input.schema.json`
- Modify: `packages/agent-contracts/agents/xiwei/skills/refresh-product-profile/output.schema.json`
- Modify: Xiwei skill success/stop fixtures under their three `fixtures/` directories
- Create: `packages/agent-contracts/test/xiwei-runtime-schemas.test.mjs`

**Interfaces:**
- Produces `XIWEI_SKILL_IDS`, `XIWEI_PRODUCT_CRITERIA`, and their Zod schemas/types.
- Produces `xiweiExtractDataSchema`, `xiweiBuildDataSchema`, `xiweiRefreshDataSchema`.
- Produces `xiweiProductObservationSchema`, `xiweiProductEvidenceBundleSchema`, `xiweiProfileProposalSchema`, `xiweiProfileDiffSchema`, and exact artifact-reference schemas.
- Produces `xiweiSkillInputSchema` and `xiweiSkillResultSchema`, which first parse the Foundation envelope and then validate data against the exact skill/status pair.
- Adds `agent.xiwei.v1` to `jobTypeSchema` and `jobViewSchema`, with job input `{ agentRunId, skillRunId }` and result `{ agentRunId, skillRunId, status, primaryArtifactId }`. The worker-owned `JobProcessorResult` union is extended later in Task 5.

- [ ] **Step 1: Write contract RED tests**

Start with exact registries:

```ts
expect(XIWEI_SKILL_IDS).toEqual([
  'xiwei/extract-product-evidence',
  'xiwei/build-product-profile',
  'xiwei/refresh-product-profile',
])
expect(XIWEI_PRODUCT_CRITERIA).toContain('identity.canonicalName')
expect(XIWEI_PRODUCT_CRITERIA).toContain('disqualifiers.other')
```

Add inline contract cases for all four statuses for every skill, and update the manifest-required success/stop fixtures. Reject unknown criteria, wrong criterion value types, missing segment/evidence refs, duplicate evidence IDs, tenant mismatch, flat legacy profiles, SemVer-only assumptions, recursive credentials/prompts/provider payloads, secret URL queries, non-JSON values, and UTF-8 payloads over 1 MiB. Assert reordered facts/evidence normalize to the same fingerprint input.

- [ ] **Step 2: Run RED**

```bash
npm test --workspace @aivoya/contracts -- xiwei-runtime.test.ts reliable-contracts.test.ts
node packages/agent-contracts/scripts/validate-agent-contracts.mjs
```

Expected: focused tests fail because Xiwei runtime contracts/job type do not exist; existing Agent validation remains otherwise green.

- [ ] **Step 3: Implement strict schemas and exports**

Use the exact tagged inputs:

```ts
type XiweiExtractData = {
  operation: 'extract-product-evidence'
  productId: string
  productFileId: string
  parseJobId: string
  bundleVersion: string
  extractionSchemaVersion: 'xiwei-product-observations/1'
}

type XiweiBuildData = {
  operation: 'build-product-profile'
  productId: string
  evidenceBundle: XiweiArtifactRef
  targetProfileVersion: string
  effectiveAt: string
  reviewPolicy: 'AUTO_COMMIT_IF_UNAMBIGUOUS' | 'PROPOSE_ONLY'
}

type XiweiRefreshData = {
  operation: 'refresh-product-profile'
  productId: string
  predecessor: XiweiProfileVersionRef
  evidenceBundles: XiweiArtifactRef[]
  targetProfileVersion: string
  effectiveAt: string
  reviewPolicy: 'AUTO_COMMIT_IF_UNAMBIGUOUS' | 'PROPOSE_ONLY'
  approvedRecalibration?: XiweiArtifactRef
}
```

`XiweiProductObservation` contains criterion, `assertionKind: 'VALUE' | 'NOT_APPLICABLE'`, a criterion-typed value only for `VALUE`, reason, confidence, non-empty segment IDs, and optional observed/expiry instants when applicable. `XiweiProductEvidenceBundle` contains deterministic V2.2 facts and normalized `AgentEvidenceRef` values; it contains no LLM/provider payload.

- [ ] **Step 4: Version Agent JSON Schemas**

Keep the old `product-qualification-profile.schema.json` unchanged for legacy consumers. Point Xiwei build output to the new V2.2 schema. Each skill schema must constrain its `data` object and completed/needs-review result artifact references instead of relying only on the generic envelope.

- [ ] **Step 5: Run GREEN gates**

```bash
npm test --workspace @aivoya/contracts -- xiwei-runtime.test.ts reliable-contracts.test.ts agent-runtime-contracts.test.ts
npm run typecheck --workspace @aivoya/contracts
npm run lint --workspace @aivoya/contracts
npm run validate --workspace @aivoya/agent-contracts
node --test packages/agent-contracts/test/xiwei-runtime-schemas.test.mjs
git diff --check
```

- [ ] **Step 6: Commit**

```bash
git add packages/contracts/src packages/agent-contracts
git commit -m "feat(xiwei): define runtime contracts"
```

### Task 2: Deterministic Product Evidence Normalization and Profile Assembly

**Files:**
- Create: `packages/buyer-qualification/src/xiwei-product-evidence.ts`
- Create: `packages/buyer-qualification/src/xiwei-product-evidence.test.ts`
- Create: `packages/buyer-qualification/src/xiwei-profile-assembly.ts`
- Create: `packages/buyer-qualification/src/xiwei-profile-assembly.test.ts`
- Modify: `packages/buyer-qualification/src/product-qualification-profile.ts`
- Modify: `packages/buyer-qualification/src/product-qualification-profile.test.ts`
- Modify: `packages/buyer-qualification/src/structured-profile-ingestion.ts`
- Modify: `packages/buyer-qualification/src/structured-profile-ingestion.test.ts`
- Modify: `packages/buyer-qualification/src/index.ts`

**Interfaces:**
- Produces `normalizeXiweiObservations(input): XiweiProductEvidenceBundleDraft`.
- Produces `assembleXiweiProfile(input): XiweiProfileAssemblyDecision`.
- Produces `assembleXiweiRefresh(input): XiweiProfileAssemblyDecision`, accepting the exact predecessor and one-to-twenty `{ bundle, sourceBundle }` pairs.
- Produces `diffXiweiProfiles(previous, next): XiweiProfileDiff`.
- `XiweiProfileAssemblyDecision` is exactly `{ status: 'COMMITTABLE'; draft; evidence; warnings } | { status: 'REVIEW_REQUIRED'; proposal; reasons } | { status: 'STOPPED'; reasonCode; summary }`.
- All functions are pure: no database, Provider, clock, random ID, environment, or model access.

- [ ] **Step 1: Write observation normalization RED tests**

Cover all criteria and value classes. Assert:

```ts
normalizeXiweiObservations({ observations: [], asOf, evidenceBySegment })
  .facts['capabilities.oem'].state === 'UNKNOWN'
```

Assert identical compatible observations become `OBSERVED`, conflicting values become `CONTRADICTED`, expired evidence becomes `STALE`, and ungrounded or cross-tenant segment/evidence references fail. Only explicitly registered deterministic rules may produce `INFERRED`; absence never produces `NOT_APPLICABLE`.

Extend the existing profile fact validator compatibly so `NOT_APPLICABLE` may carry cited evidence references, confidence, and observation/expiry timestamps while still forbidding a value, derivation, or contradiction. Existing legacy callers with an empty evidence list remain valid; Xiwei's assembler applies the stricter rule that a Xiwei-produced `NOT_APPLICABLE` fact must have at least one normalized evidence reference. If its cited evidence is already expired at `effectiveAt`, normalize the fact to `STALE` instead of preserving `NOT_APPLICABLE`.

- [ ] **Step 2: Run normalization RED**

```bash
npm test --workspace @aivoya/buyer-qualification -- xiwei-product-evidence.test.ts
```

Expected: FAIL because the module is absent.

- [ ] **Step 3: Implement minimal deterministic normalization**

Canonicalize strings with the existing profile helpers, sort/dedupe lists, preserve specification units, group by criterion, and compute a lowercase SHA-256 fingerprint over canonical JSON excluding no evidence-bearing field.

- [ ] **Step 4: Write profile assembly/diff RED tests**

Assert the exact gate:

```ts
AUTO_COMMIT_IF_UNAMBIGUOUS + observed canonical name + no contradictions + valid closure
  -> COMMITTABLE
PROPOSE_ONLY -> REVIEW_REQUIRED
any contradiction -> REVIEW_REQUIRED
changed predecessor fingerprint -> STOPPED
```

Assert V2.2 `prepareStructuredProductQualificationProfileIngestion` accepts a committable draft. Assert every missing criterion remains `UNKNOWN`. Assert refresh diff emits exact criterion changes and is stable under input reordering.

- [ ] **Step 5: Implement assembly and diff**

Build the complete `ProductQualificationProfileDraft`; never create a partial object. Translate `knowledge_evidence`, `canonical_external`, and `legacy_scoped` references to the existing domain descriptor kinds without collapsing tenant or source identity. Do not mutate the predecessor.

- [ ] **Step 6: Run GREEN gates and commit**

```bash
npm test --workspace @aivoya/buyer-qualification -- xiwei-product-evidence.test.ts xiwei-profile-assembly.test.ts structured-profile-ingestion.test.ts product-qualification-profile.test.ts
npm run typecheck --workspace @aivoya/buyer-qualification
npm run lint --workspace @aivoya/buyer-qualification
git diff --check
git add packages/buyer-qualification/src
git commit -m "feat(xiwei): assemble evidence backed profiles"
```

### Task 2A: Deterministic Multi-Bundle Refresh Overlay

**Files:**
- Modify: `packages/contracts/src/xiwei-runtime.ts`
- Modify: `packages/contracts/src/xiwei-runtime.test.ts`
- Modify: `packages/agent-contracts/agents/xiwei/skills/refresh-product-profile/input.schema.json`
- Modify: `packages/agent-contracts/agents/xiwei/skills/build-product-profile/output.schema.json`
- Modify: `packages/agent-contracts/agents/xiwei/skills/refresh-product-profile/output.schema.json`
- Create: `packages/agent-contracts/scripts/ajv-keywords.mjs`
- Modify: `packages/agent-contracts/scripts/validate-agent-contracts.mjs`
- Modify: `packages/agent-contracts/test/guanlan-market-schemas.test.mjs`
- Modify: `packages/agent-contracts/test/runtime-parity.test.mjs`
- Modify: `packages/agent-contracts/test/xiwei-runtime-schemas.test.mjs`
- Modify: `packages/buyer-qualification/src/xiwei-profile-assembly.ts`
- Modify: `packages/buyer-qualification/src/xiwei-profile-assembly.test.ts`
- Modify: `packages/buyer-qualification/src/index.ts`

**Interfaces:**
- Changes the proposal contract to an exact build/refresh discriminated union.
- Build proposals carry `operation: 'build-product-profile'` and exactly one `sourceBundles` entry.
- Refresh proposals carry `operation: 'refresh-product-profile'`, required predecessor, all one-to-twenty unique `sourceBundles`, and optional `approvedRecalibration` lineage.
- Produces the pure `assembleXiweiRefresh` overlay; `assembleXiweiProfile` remains the single-bundle build core and is reused rather than copied.

- [x] **Step 1: Write contract RED tests**

Require unique refresh bundle references and exact source lineage. Reject refresh proposals without predecessor, with a subset/reordered-mismatch of source bundle identities, or with duplicate bundle identities. Assert build and refresh proposal variants cannot be confused. Assert the optional approved-recalibration reference round-trips without being interpreted as content.

- [x] **Step 2: Run contract RED**

```bash
npm test --workspace @aivoya/contracts -- xiwei-runtime.test.ts
node --test packages/agent-contracts/test/xiwei-runtime-schemas.test.mjs
```

Expected: FAIL because the proposal is still single-source and the refresh bundle list is not uniqueness-checked.

- [x] **Step 3: Write pure overlay RED tests**

Cover one, two, and twenty bundles; reordered-bundle stability; cross-tenant/product/reference/fingerprint mismatch; identical duplicate evidence versus conflicting duplicate evidence; `UNKNOWN` preserving predecessor; active predecessor versus stale new evidence; compatible scalar merge; incompatible scalar contradiction; canonical set union; keyed specification conflict; observed versus inferred precedence; `NOT_APPLICABLE` conflict; conservative confidence/time; target/exclusion overlap; hard-exclusion weakening; exact proposal lineage; and no predecessor mutation.

When `approvedRecalibration` is present but no typed payload is available, assert `REVIEW_REQUIRED`, reason `RECALIBRATION_CONTENT_UNAVAILABLE`, exact lineage preservation, and zero committable domain mutation.

- [x] **Step 4: Run overlay RED**

```bash
npm test --workspace @aivoya/buyer-qualification -- xiwei-profile-assembly.test.ts
```

Expected: FAIL because only single-bundle assembly exists.

- [x] **Step 5: Implement the minimum deterministic overlay**

Validate and sort each `{ bundle, sourceBundle }` pair; never fabricate one aggregate bundle. Merge facts through an explicit criterion merge registry. Use no input-order precedence. Preserve the exact predecessor and source list. Any semantic state the V2.2 fact shape cannot represent without loss returns review rather than guessing.

- [x] **Step 6: Run GREEN gates and commit**

```bash
npm test --workspace @aivoya/contracts -- xiwei-runtime.test.ts
node --test packages/agent-contracts/test/xiwei-runtime-schemas.test.mjs
npm run validate --workspace @aivoya/agent-contracts
npm test --workspace @aivoya/buyer-qualification -- xiwei-profile-assembly.test.ts xiwei-product-evidence.test.ts structured-profile-ingestion.test.ts product-qualification-profile.test.ts
npm run typecheck --workspace @aivoya/contracts
npm run lint --workspace @aivoya/contracts
npm run typecheck --workspace @aivoya/buyer-qualification
npm run lint --workspace @aivoya/buyer-qualification
git diff --check
git add packages/contracts/src/xiwei-runtime.ts packages/contracts/src/xiwei-runtime.test.ts \
  packages/agent-contracts/agents/xiwei packages/agent-contracts/test/xiwei-runtime-schemas.test.mjs \
  packages/buyer-qualification/src
git commit -m "feat(xiwei): merge refresh evidence bundles"
```

### Task 3: Transactional Build and Refresh Runtime

**Files:**
- Create: `packages/database/prisma/migrations/20260813100000_xiwei_profile_worker_permissions/migration.sql`
- Create: `packages/database/src/agents/xiwei-profile-runtime.ts`
- Create: `packages/database/src/agents/xiwei-profile-runtime.test.ts`
- Create: `packages/database/src/agents/xiwei-profile-runtime.integration.test.ts`
- Modify: `packages/database/src/index.ts`

**Interfaces:**
- Produces `XiweiProfileRuntime.execute(tx, trustedContext, execution): Promise<XiweiTerminalReceipt>`.
- `execution` contains exact Run/Skill IDs plus the persisted safe snapshot; the runtime never accepts tenant/actor/request from job payload.
- Consumes `AgentRunStore`, `ProductQualificationProfileIngestionService`, and pure Task 2 functions through injectable interfaces.

- [ ] **Step 1: Write build/refresh unit RED tests**

Use poison transaction doubles to prove invalid references and non-completed paths fail before any write. Cover artifact type/schema/version/fingerprint/product mismatch, evidence closure mismatch, stale predecessor, PROPOSE_ONLY, contradiction review, completed append/replay, stopped, and sanitized failed receipts.

- [ ] **Step 2: Run unit RED**

```bash
npm test --workspace @aivoya/database -- src/agents/xiwei-profile-runtime.test.ts
```

Expected: FAIL because the runtime does not exist.

- [ ] **Step 3: Implement reference loading and transaction order**

For completed build/refresh, preserve this order inside one caller-owned transaction:

```ts
const source = await loadAndValidateBundle(tx, context, reference)
const decision = assembleXiweiProfile(source)
const profile = await profiles.ingest(tx, tenantContext, decision.input)
const referenceArtifact = await runs.appendArtifact(tx, context, profileArtifact(profile))
const primary = await runs.finishSkillRun(tx, context, resultReferencing(referenceArtifact))
await runs.finishRun(tx, context, terminalRun(primary))
```

For needs-review, append the proposal/diff and finish Skill/Run without calling `profiles.ingest`. For stopped/failed, create only the Foundation primary result receipt. `nextHandoffs` is empty for needs-review/stopped/failed; completed values remain intent only.

- [ ] **Step 4: Run unit GREEN, then write PostgreSQL RED tests**

PostgreSQL tests must first prove the current worker role cannot author a profile. Add an ACL-only migration granting worker `SELECT, INSERT, UPDATE` on `product_qualification_profiles` and `SELECT, INSERT` on `product_qualification_profile_versions`, `product_qualification_profile_assertions`, and `product_qualification_profile_assertion_evidence`; retain forced RLS, no DELETE, and no UPDATE on historical tables. Then verify exact canonical profile and Agent graph read-back, claim-derived provenance, wrong/stale claim rejection, one-transaction rollback, unchanged replay, changed-content conflict, cross-tenant denial, predecessor fencing, concurrent same-version behavior, and unchanged profile current version for every needs-review/stopped/failed case.

- [ ] **Step 5: Run PostgreSQL RED then GREEN**

```bash
npm run test:integration --workspace @aivoya/database -- --run src/agents/xiwei-profile-runtime.integration.test.ts
```

Use a disposable loopback PostgreSQL 16 cluster if Docker remains unavailable. Never connect to a non-loopback or existing database.

- [ ] **Step 6: Regression and commit**

```bash
npm test --workspace @aivoya/database -- src/agents/xiwei-profile-runtime.test.ts src/agents/agent-run-store.test.ts
npm run test:integration --workspace @aivoya/database -- --run src/agents/xiwei-profile-runtime.integration.test.ts src/agents/agent-run-store.integration.test.ts src/qualification/product-qualification-profile-store.integration.test.ts
npm run db:validate --workspace @aivoya/database
npm run typecheck --workspace @aivoya/database
npm run lint --workspace @aivoya/database
git diff --check
git add packages/database/prisma/migrations/20260813100000_xiwei_profile_worker_permissions \
  packages/database/src/agents packages/database/src/index.ts
git commit -m "feat(xiwei): persist profile runtime outcomes"
```

### Task 4: Raw Document Extraction to KnowledgeEvidence and Product Evidence Bundle

**Files:**
- Create: `apps/worker/src/agents/xiwei-product-evidence-extractor.ts`
- Create: `apps/worker/src/agents/xiwei-product-evidence-extractor.test.ts`
- Create: `apps/worker/src/agents/xiwei-product-evidence-extractor.integration.test.ts`
- Modify: `packages/database/src/knowledge/knowledge-store.ts`
- Create: `packages/database/src/knowledge/knowledge-store.test.ts`
- Modify: `packages/database/src/knowledge/knowledge-store.integration.test.ts`
- Modify: `packages/database/src/index.ts`

**Interfaces:**
- Produces `XiweiProductEvidenceExtractor.extract(source, providerContext): Promise<PreparedXiweiExtraction>`.
- Produces `XiweiProductEvidenceExtractor.commit(tx, trustedContext, prepared): Promise<XiweiEvidenceCommit>`.
- Adds `KnowledgeStore.readExtractionEvidence(tx, { parseJobId, productId, productFileId })`, returning exact version/evidence IDs, locators, excerpts or excerpt hashes, confidence, and timestamps.
- Reuses `ObjectStorageProvider`, `DocumentExtractorRegistry.extract`, `LlmProvider.completeStructured`, and `KnowledgeStore.commitExtraction` through injected interfaces.

- [ ] **Step 1: Write extractor RED tests**

Test a synthetic product document with two cited facts. Assert the structured completion uses schema `xiwei-product-observations/1`, every model segment ID must exist, source text is carried only in a user/data message, no prompt/provider response appears in output, and observations normalize deterministically.

Negative tests cover unsupported MIME, size/page/archive limits, deleted/mismatched file, empty segments, unknown criterion, wrong value shape, ungrounded segment, duplicate observations, LLM invalid response, timeout/throttle/unavailable mapping, and cancellation.

- [ ] **Step 2: Run extractor RED**

```bash
npm test --workspace @aivoya/worker -- src/agents/xiwei-product-evidence-extractor.test.ts
```

Expected: FAIL because the extractor is absent.

- [ ] **Step 3: Implement provider phase**

Copy no provider payload. Reuse the existing extraction limits and provider context. The strict model result is:

```ts
{ observations: Array<{
  criterion: XiweiProductCriterion
  assertionKind: 'VALUE' | 'NOT_APPLICABLE'
  value?: XiweiCriterionValue
  reason: string
  confidence: number
  segmentIds: string[]
  observedAt?: string
  expiresAt?: string
}> }
```

Map observations to bounded `ExtractionKnowledgeInput` values so `KnowledgeStore` creates human-readable knowledge versions and cited evidence. Do not let model prose select tenant, product, entry ID, locator, or state.

- [ ] **Step 4: Add extraction evidence read-back RED/GREEN**

`readExtractionEvidence` must lock/validate same-tenant parse/product/file identity and return only evidence created by that parse job. It must replay the same stable set and reject cross-source references. Add direct PostgreSQL tests for tenant isolation and exact locator/timestamp read-back.

- [ ] **Step 5: Implement atomic commit**

After the provider phase, commit `KnowledgeStore.commitExtraction`, read the created evidence, replace segment references with canonical knowledge-evidence IDs, create the strict bundle, append its secondary Agent artifact, then finish Skill/Run in one transaction. If artifact/result creation fails, knowledge versions/evidence and ProductFile status roll back.

- [ ] **Step 6: Run GREEN gates and commit**

```bash
npm test --workspace @aivoya/worker -- src/agents/xiwei-product-evidence-extractor.test.ts src/processors/product-parse.processor.test.ts
npm test --workspace @aivoya/database -- src/knowledge/knowledge-store.test.ts
npm run test:integration --workspace @aivoya/worker -- --run src/agents/xiwei-product-evidence-extractor.integration.test.ts
npm run test:integration --workspace @aivoya/database -- --run src/knowledge/knowledge-store.integration.test.ts
npm run typecheck --workspace @aivoya/worker
npm run lint --workspace @aivoya/worker
npm run typecheck --workspace @aivoya/database
npm run lint --workspace @aivoya/database
git diff --check
git add apps/worker/src/agents packages/database/src/knowledge packages/database/src/index.ts
git commit -m "feat(xiwei): extract canonical product evidence"
```

### Task 5: Standalone Xiwei Job Submission, Processor, and Inactive Registry Hook

**Files:**
- Create: `packages/database/src/agents/xiwei-agent-job-store.ts`
- Create: `packages/database/src/agents/xiwei-agent-job-store.test.ts`
- Create: `packages/database/src/agents/xiwei-agent-job-store.integration.test.ts`
- Modify: `packages/database/src/jobs/job-store.ts`
- Modify: `packages/database/src/index.ts`
- Create: `apps/worker/src/agents/xiwei-agent.processor.ts`
- Create: `apps/worker/src/agents/xiwei-agent.processor.test.ts`
- Create: `apps/worker/src/agents/xiwei-agent.processor.integration.test.ts`
- Modify: `apps/worker/src/processors/job-processor.ts`
- Modify: `apps/worker/src/processors/processor-registry.ts`
- Modify: `apps/worker/src/processors/processor-registry.test.ts`
- Modify: `apps/worker/src/processors/job-runner.ts`
- Modify: `apps/worker/src/processors/job-runner.integration.test.ts`

**Interfaces:**
- Produces `XiweiAgentJobStore.submit(tx, trustedContext, input): Promise<{ replayed; jobId; agentRunId; skillRunId }>`.
- Produces `XiweiAgentProcessor implements JobProcessor` for `agent.xiwei.v1`.
- Extends `ProcessorRegistryOptions` with optional `xiweiAgent?: JobProcessor` but never supplies it in `main.ts`.

- [ ] **Step 1: Write submission RED tests**

Assert one transaction creates BackgroundJob, Outbox, accepted event, AgentRun, initial SkillRun, and—only for extraction—the ParseJob bound to the same BackgroundJob. Exact replay returns the existing job/run/skill before creating a second BackgroundJob. Changed business input with the same idempotency identity conflicts. Cross-tenant actor/file/profile references fail closed.

Use stable internal UUIDs derived from tenant, skill, and hashed idempotency identity; do not persist the plaintext idempotency key outside the transient validated input.

- [ ] **Step 2: Run submission RED, implement, then GREEN**

```bash
npm test --workspace @aivoya/database -- src/agents/xiwei-agent-job-store.test.ts
npm run test:integration --workspace @aivoya/database -- --run src/agents/xiwei-agent-job-store.integration.test.ts
```

Implement replay preflight before `JobStore.createXiweiAgentJob`; do not create an orphan replay job. Use the original persisted job timestamp for SkillRun replay identity.

- [ ] **Step 3: Write processor/registry RED tests**

Assert routing of all three skills, exact claim-derived tenant/actor/request/correlation, retry reuse of a running SkillRun, stale generation/attempt rejection, compact job result, and terminal status propagation. Assert:

```ts
createProcessorRegistry('production').has('agent.xiwei.v1') === false
createProcessorRegistry('test', { xiweiAgent }).get('agent.xiwei.v1') === xiweiAgent
```

Also assert `apps/worker/src/main.ts` contains no Xiwei processor construction or option.

- [ ] **Step 4: Implement minimal processor and JobRunner result parsing**

The processor loads persisted Run/Skill snapshots after `jobExecutionContext` succeeds. It never accepts identity from `BackgroundJob.input` beyond Run/Skill IDs. Retryable Provider errors throw while attempts remain; on the final attempt they become a sanitized failed skill/run receipt. Stopped and needs-review return a successful job execution whose business status remains in the compact result.

- [ ] **Step 5: Run worker GREEN gates and commit**

```bash
npm test --workspace @aivoya/worker -- src/agents/xiwei-agent.processor.test.ts src/processors/processor-registry.test.ts
npm run test:integration --workspace @aivoya/worker -- --run src/agents/xiwei-agent.processor.integration.test.ts src/processors/job-runner.integration.test.ts
npm run typecheck --workspace @aivoya/worker
npm run lint --workspace @aivoya/worker
git diff --check
git add packages/database/src/agents packages/database/src/jobs/job-store.ts packages/database/src/index.ts \
  apps/worker/src/agents apps/worker/src/processors packages/contracts/src/jobs.ts packages/contracts/src/index.ts
git commit -m "feat(xiwei): add standalone agent processor"
```

### Task 6: Portable File Module and File-to-PostgreSQL Parity

**Prerequisite:** Foundation portable runtime at `d393f40` or later is merged into this branch after its implementation commits; do not copy shared runner/path/replay/parity code into Xiwei.

**Files:**
- Create: `packages/buyer-qualification/src/xiwei-portable-module.ts`
- Create: `packages/buyer-qualification/src/xiwei-portable-module.test.ts`
- Create: `packages/buyer-qualification/test/fixtures/xiwei-portable/`
- Modify: `packages/buyer-qualification/src/index.ts`
- Modify: `packages/database/src/agents/xiwei-profile-runtime.integration.test.ts`

**Interfaces:**
- Produces `XiweiPortableModule implements PortableAgentModule` for all three Skills.
- File and PostgreSQL adapters consume the same prepared extraction/profile/refresh decisions.
- The module writes profile domain objects under `domain/product-qualification-profile/` and never dispatches handoffs.

- [ ] **Step 1: Write file-run RED cases**

Cover completed extraction/build/refresh; multi-bundle contradiction review; recalibration-content-unavailable review; stale/insufficient stopped; sanitized failed; exact replay; changed-input conflict; and build output consumed by a downstream synthetic artifact reader. Use only synthetic bounded sources and deterministic Provider fixtures.

- [ ] **Step 2: Run RED, implement the thin adapter, and run GREEN**

```bash
npm test --workspace @aivoya/buyer-qualification -- xiwei-portable-module.test.ts
portable_run_dir="$(mktemp -d)"
npm run agent:run-file -- --module xiwei --case packages/buyer-qualification/test/fixtures/xiwei-portable/build-completed --out "$portable_run_dir"
```

Keep the task-scoped output for inspection. Do not add a `fileMode` branch or duplicate a Xiwei business rule.

- [ ] **Step 3: Write and run PostgreSQL semantic parity**

Run the same business cases through the real Xiwei PostgreSQL runtime with synthetic tenant/worker provenance. Compare prepared semantics before generated IDs, storage paths, transaction timestamps, and telemetry.

```bash
npm run test:integration --workspace @aivoya/database -- --run src/agents/xiwei-profile-runtime.integration.test.ts
```

- [ ] **Step 4: Commit**

```bash
git add packages/buyer-qualification packages/database/src/agents/xiwei-profile-runtime.integration.test.ts
git commit -m "test(xiwei): prove portable database parity"
```

### Task 7: Full Xiwei Four-Status, Security, Replay, and Regression Acceptance

**Files:**
- Create: `apps/worker/src/agents/xiwei-agent.acceptance.integration.test.ts`
- Modify: `docs/qualification-agent-roadmap.md`
- Modify: `docs/qualification-agent-state.md`
- Modify: `docs/superpowers/specs/2026-08-13-xiwei-runtime-design.md` only if verified implementation details differ without changing product intent

**Interfaces:**
- Produces one synthetic standalone acceptance harness that submits and executes all three skills without routes or production registration.
- Produces durable state/roadmap evidence that distinguishes implemented, inactive, untested, and deferred behavior.

- [ ] **Step 1: Write end-to-end acceptance RED**

Use synthetic tenants, users, product files, object storage, document extractor, and LLM output. Cover:

1. raw document → completed extraction → KnowledgeEvidence → strict bundle;
2. bundle → completed build → canonical V2.2 profile;
3. changed bundle + exact predecessor → completed refresh → new canonical version and semantic diff;
4. PROPOSE_ONLY/contradiction → needs-review with unchanged domain current version;
5. missing/deleted/stale source → stopped with no domain write;
6. non-retryable and exhausted retryable failure → sanitized failed receipt with no domain write;
7. replay, changed-input conflict, crash rollback, stale claim, concurrent execution, and terminal immutability;
8. real app/worker-role tenant isolation for Run/Skill/Artifact/Evidence/Knowledge/Profile;
9. recursive secret/prompt/provider-payload absence in all four runtime tables, job result, and domain projections;
10. no production/default registry, API, UI, CRM, campaign, send, Memory, or external-provider activation.

- [ ] **Step 2: Run RED then implement only missing acceptance behavior**

Do not weaken assertions. For each failure, identify the smallest responsible layer, add a focused RED there, implement the minimum correction, rerun the focused test, then rerun acceptance.

- [ ] **Step 3: Run full package verification**

```bash
npm run build --workspaces --if-present
npm test --workspace @aivoya/contracts
npm test --workspace @aivoya/agent-portable-runtime
npm test --workspace @aivoya/buyer-qualification
npm test --workspace @aivoya/database
npm run test:integration --workspace @aivoya/database
npm test --workspace @aivoya/worker
npm run test:integration --workspace @aivoya/worker
npm run validate --workspace @aivoya/agent-contracts
npm run typecheck --workspaces --if-present
npm run lint --workspaces --if-present
npm run db:validate --workspace @aivoya/database
npm run db:generate --workspace @aivoya/database
git diff --check
```

Record PostgreSQL version, loopback endpoint, migration count, pass/fail/skip totals, and teardown. External-fixture skips remain skips and must not be reported as passes.

- [ ] **Step 4: Update durable project state**

Record Xiwei as implemented but production-inactive. State explicitly that no UI, dispatcher, production registry, Memory framework, CRM, campaign, outreach, or send path was added. Do not mark Guanlan or another Agent complete.

- [ ] **Step 5: Adversarial review and fixes**

Provide the bounded diff and acceptance commands to a read-only Codex Spark worker. SOL independently checks all findings, reruns affected tests, reviews the complete branch diff against the spec, and rejects completion while any Critical or Important finding remains.

- [ ] **Step 6: Commit**

```bash
git add apps/worker/src/agents/xiwei-agent.acceptance.integration.test.ts \
  docs/qualification-agent-roadmap.md docs/qualification-agent-state.md \
  docs/superpowers/specs/2026-08-13-xiwei-runtime-design.md
git commit -m "test(xiwei): verify standalone agent runtime"
```

### Task 8: GitHub Delivery Record

**Files:**
- No production files; only branch/PR metadata and the ignored personal verification ledger.

**Acceptance:**
- Branch history contains small task commits and no unrelated changes.
- `git diff codex/agents-runtime-foundation-20260813...HEAD` contains only Xiwei runtime scope.
- The branch is pushed without force.
- Create a Draft PR with base `codex/agents-runtime-foundation-20260813`, clearly marked as stacked on Foundation PR #16.
- PR body separates verified results, skipped external fixtures, inactive production boundary, and deferred generic handoff/UI work.
- Update `.aivoya-agent-dev/verification-ledger.md` with branch, commits, PR URL, model/session identifiers, test counts, PostgreSQL evidence, and remaining risks.

## Self-Review Checklist

- [ ] Every design requirement maps to a task above.
- [ ] No `TODO`, `TBD`, placeholder implementation, lossy legacy mapping, or unspecified error-handling step remains.
- [ ] Contract names, artifact types, status semantics, and method signatures match across tasks.
- [ ] No task constructs production Xiwei, sends externally, or expands into UI/Memory/dispatcher work.
- [ ] Build/refresh completed and all non-completed transaction semantics are explicitly tested.
- [ ] Raw document extraction—not merely reuse of existing evidence—is part of completion.
- [ ] Kimi implementation ownership and Spark read-only review ownership do not overlap.
