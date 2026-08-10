# TRADE-001 Canonical Trade Evidence Implementation Plan

**Goal:** Define and validate provider-neutral, tenant-scoped trade evidence that preserves immutable raw provider records separately from canonical shipment facts, without changing qualification scoring or production behavior.

**Architecture:** Public Zod contracts in `@aivoya/contracts` define a raw evidence envelope and canonical shipment fact. A pure builder in `@aivoya/buyer-qualification` validates tenant/provenance relationships, canonicalizes set-like fields, and derives deterministic raw and canonical identities/fingerprints. No database, provider, route, scorer, or UI integration is included in this slice.

**Constraints:** No LLM; no ImportYeti adapter; no score changes; no persistence migration; caller-supplied timestamps only; unsupported quantity, weight, or value remains absent rather than inferred.

---

## Task 1: Contract boundary

**Files:**
- Create: `packages/contracts/src/trade-evidence.ts`
- Create: `packages/contracts/src/__tests__/trade-evidence-contracts.test.ts`
- Modify: `packages/contracts/src/index.ts`

1. Write failing tests for tenant/provider identity, raw payload separation, shipment/product/route fields, supported measurement/value provenance, and strict rejection of malformed or provider-specific top-level fields.
2. Implement the smallest strict schemas and exported TypeScript types.
3. Run contracts tests, typecheck, and lint.

## Task 2: Deterministic canonical builder

**Files:**
- Create: `packages/buyer-qualification/src/canonical-trade-evidence.ts`
- Create: `packages/buyer-qualification/src/canonical-trade-evidence.test.ts`
- Modify: `packages/buyer-qualification/src/index.ts`

1. Write failing tests for deterministic identities, irrelevant ordering, raw/canonical separation, cross-tenant rejection, evidence-link validation, and omission of unsupported measures.
2. Implement pure validation/canonicalization and SHA-256 identity generation using existing package conventions.
3. Run focused and full package regressions, typecheck, lint, and `git diff --check`.

## Task 3: Close the slice

1. Self-review for tenant leakage, accidental inference, provider coupling, wall-clock use, and scoring imports.
2. Update roadmap/state with exact validation evidence and select TRADE-002 automatically.
