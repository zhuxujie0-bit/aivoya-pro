# MATCH-002 Explicit Buyer Archetype Plan

**Goal:** Classify buyers into evidence-backed multi-label archetypes without website inference, LLMs, or scoring integration.

**Architecture:** Shared contracts enumerate importer, distributor, wholesaler, manufacturer, OEM, brand owner, system integrator, retailer, end user, broker, logistics provider, and unknown. A pure builder accepts explicit structured boolean assertions plus tenant-scoped evidence, applies caller-time freshness, preserves confirmed absence, UNKNOWN, STALE, and contradictions, and emits deterministic fingerprints and provenance.

**Files:**
- Create `packages/contracts/src/buyer-archetype.ts`
- Create `packages/contracts/src/__tests__/buyer-archetype-contracts.test.ts`
- Modify `packages/contracts/src/index.ts`
- Create `packages/buyer-qualification/src/buyer-archetype-classification.ts`
- Create `packages/buyer-qualification/src/buyer-archetype-classification.test.ts`
- Modify `packages/buyer-qualification/src/index.ts`

## TDD sequence

1. Add failing contract tests for multi-label output, UNKNOWN versus confirmed absence, contradictions, confidence, and evidence references.
2. Add failing builder tests for explicit multi-label facts, stale evidence, conflicting facts, unstructured-evidence rejection, cross-tenant rejection, missing labels remaining UNKNOWN, and deterministic ordering/fingerprints.
3. Implement the pure builder and run package regressions/typechecks/lint/diff check.
4. Self-review and update durable state before MATCH-003.
