# MATCH-001 Deterministic Product Normalization Plan

**Goal:** Provide a provider-neutral, versioned taxonomy that deterministically maps raw product descriptions and explicit identifiers to normalized products, families, applications, and HS candidates.

**Architecture:** Shared strict contracts represent taxonomy entries and typed relationships. A pure normalizer canonicalizes text/HS/model identifiers, validates referential integrity and cycles, indexes exact aliases/synonyms/model numbers/HS codes, and emits ranked explainable candidates with exact matched fields and taxonomy fingerprint.

**Constraints:** No LLM, embeddings, fuzzy/probabilistic matching, provider calls, persistence, scoring integration, or inference from product prose. An unmatched input remains explicitly unmatched.

**Files:**
- Create: `packages/contracts/src/product-taxonomy.ts`
- Create: `packages/contracts/src/__tests__/product-taxonomy-contracts.test.ts`
- Modify: `packages/contracts/src/index.ts`
- Create: `packages/buyer-qualification/src/product-normalization.ts`
- Create: `packages/buyer-qualification/src/product-normalization.test.ts`
- Modify: `packages/buyer-qualification/src/index.ts`

## TDD sequence

1. Add failing contract tests for versioned entries, aliases/synonyms/model numbers, families/applications/HS codes, component/final-product relationships, and explainable results.
2. Add failing normalizer tests for Unicode/case/spacing canonicalization, exact name/alias/model/HS matching, deterministic ranking/order, family/application propagation, component relationships, ambiguous candidates, unmatched inputs, and stable fingerprints.
3. Implement the minimum pure taxonomy validator/index and normalizer.
4. Run contracts/buyer regressions, typechecks, lint, and `git diff --check`.
5. Self-review false-positive behavior and update durable state before selecting MATCH-002.
