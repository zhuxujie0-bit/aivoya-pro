# MATCH-003 Evidence-Weighted Product Fit Plan

**Goal:** Add a separate versioned shadow model that explains seller–buyer product fit using only structured deterministic evidence.

**Architecture:** A pure assembler/model consumes an immutable ProductQualificationProfile, MATCH-001 normalization result, MATCH-002 archetype classification, and explicit buyer application/technical facts. Criteria retain semantic state, weight, evidence, coverage, and confidence. Qualification strength normalizes only over known applicable criteria; UNKNOWN reduces coverage but is not a confirmed negative. Confirmed mismatches remain zero-strength facts. The result is not wired into Qualification V2.1 or any production decision.

**Criteria:** normalized product identity, HS compatibility, product family, application, structured technical/certification compatibility, and explicit buyer archetype. Every criterion includes exact supporting/contradicting references.

**Files:**
- Create `packages/contracts/src/evidence-weighted-product-fit.ts`
- Create `packages/contracts/src/__tests__/evidence-weighted-product-fit-contracts.test.ts`
- Modify `packages/contracts/src/index.ts`
- Create `packages/buyer-qualification/src/evidence-weighted-product-fit.ts`
- Create `packages/buyer-qualification/src/evidence-weighted-product-fit.test.ts`
- Modify `packages/buyer-qualification/src/index.ts`

## TDD sequence

1. Add failing contracts for independent strength/coverage/confidence, UNKNOWN versus mismatch, evidence references, and version fingerprints.
2. Add adversarial builder tests for exact HS/product match, family-only fit, keyword ambiguity, application mismatch, unsupported technical requirements, missing facts, archetype conflicts, stale evidence, tenant mismatch, and stable ordering.
3. Implement the smallest pure model using explicit weights fixed at a new model boundary; do not tune against fixtures.
4. Run full contracts/buyer regressions, typechecks, lint, and diff check.
5. Self-review non-compensating structured mismatches and update durable state before ACCOUNT-001.
