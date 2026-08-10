# QUAL-005 Structured Seller Profile Ingestion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an explicit backend-only ingestion boundary that validates structured seller/product qualification facts and creates or reuses immutable ProductQualificationProfile versions through the existing V2.2 store.

**Architecture:** Add a pure preparation service to `@aivoya/buyer-qualification` that reuses `ProductQualificationProfileDraft`, validates authoring-only semantic invariants, prevents unstructured prose evidence from supporting structured assertions, and returns canonical data. Add a transaction-scoped database application service that delegates only to the existing append-only store. No HTTP route, UI, provider call, LLM, or automatic activation is introduced.

**Tech Stack:** TypeScript 5.9, existing ProductQualificationProfile domain contracts, Prisma 7/PostgreSQL 16, Vitest.

## Global Constraints

- Preserve V2/V2.1/V2.2 scoring, fingerprints, read paths, and production behavior.
- Reuse existing profile facts and evidence descriptors rather than duplicating the qualification model.
- Explicit structured input only; unstructured evidence may be retained but cannot support a structured fact.
- Keep the pure preparation service free of database/provider/LLM calls.
- Keep persistence inside the explicit application service and existing store.
- Use caller-supplied `effectiveAt`; never read wall-clock time.

---

### Task 1: Pure explicit structured-input preparation

**Files:**
- Create: `packages/buyer-qualification/src/structured-profile-ingestion.ts`
- Create: `packages/buyer-qualification/src/structured-profile-ingestion.test.ts`
- Modify: `packages/buyer-qualification/src/index.ts`

**Interfaces:**

```ts
interface StructuredProductQualificationProfileIngestionInput {
  profile: ProductQualificationProfileDraft
  evidence: ProductQualificationEvidenceDescriptor[]
  effectiveAt: string
}

interface PreparedStructuredProductQualificationProfileIngestion {
  draft: ProductQualificationProfileDraft
  evidence: ProductQualificationEvidenceDescriptor[]
  effectiveAt: string
  semanticFingerprint: string
}

prepareStructuredProductQualificationProfileIngestion(input): PreparedStructuredProductQualificationProfileIngestion
```

- [ ] Write RED tests for canonical ordering, explicit false, UNKNOWN, NOT_APPLICABLE, contradiction/stale/derivation metadata, tenant mismatch, invalid state metadata, unstructured evidence used as a structured source, and deterministic equivalence.
- [ ] Run the focused test and confirm failures are caused by the missing preparation API.
- [ ] Implement authoring-only semantic validation and canonical preparation through the existing profile builder.
- [ ] Run focused tests and the complete buyer-qualification suite.

### Task 2: Explicit transaction-scoped ingestion application service

**Files:**
- Create: `packages/database/src/qualification/product-qualification-profile-ingestion.service.ts`
- Create: `packages/database/src/qualification/product-qualification-profile-ingestion.service.test.ts`
- Create: `packages/database/src/qualification/product-qualification-profile-ingestion.service.integration.test.ts`
- Modify: `packages/database/src/index.ts`

**Interfaces:**

```ts
class ProductQualificationProfileIngestionService {
  ingest(
    tx: Prisma.TransactionClient,
    context: TenantTransactionContext,
    input: StructuredProductQualificationProfileIngestionInput,
  ): Promise<{ replayed: boolean; version: HydratedProductQualificationProfileVersion }>
}
```

- [ ] Write a RED unit test proving malformed/unstructured-backed input is rejected before persistence capability is invoked.
- [ ] Implement the minimal service: prepare purely, then call `ProductQualificationProfileStore.append` inside the caller-owned transaction.
- [ ] Write PostgreSQL RED/characterization tests proving first creation, semantic replay, changed immutable version, cross-tenant rejection, and exact historical retrieval.
- [ ] Run focused database unit and PostgreSQL 16 integration tests.

### Task 3: Acceptance and state transition

**Files:**
- Modify: `docs/qualification-agent-roadmap.md`
- Modify: `docs/qualification-agent-state.md`

- [ ] Run contracts, buyer-qualification, database unit/integration, and relevant web qualification regressions.
- [ ] Run touched typechecks, lint, Prisma validation, and `git diff --check`.
- [ ] Self-review for accidental prose inference, writes during evaluation, tenant leakage, or model/fingerprint changes.
- [ ] Mark QUAL-005 `PASSED` only with complete evidence and select TRADE-001 automatically.
