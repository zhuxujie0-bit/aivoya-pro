# VALUE-002 Competitive Displacement Intelligence Plan

**Goal:** Produce a pure, versioned, evidence-backed comparison between structured seller capabilities and incumbent sourcing facts, including advantages, disadvantages, gaps, incumbent stability, and displacement constraints.

**Architecture:** Shared contracts define typed boolean, numeric, set, and range facts plus explicit comparison rules. A pure comparator evaluates only compatible structured facts at a caller-supplied timestamp, preserves UNKNOWN/STALE/CONTRADICTED states, and emits exact provenance and deterministic fingerprints. A separate transparent incumbent-stability policy summarizes four explicit boolean factors only when all factors are known; it does not predict a win or trigger any action.

**Constraints:** No LLM, prose interpretation, provider call, persistence, currency/unit conversion, qualification activation, UI, CRM, campaign, outreach, or sending. The seller profile version/fingerprint is mandatory. Unknown or incompatible facts become gaps, not disadvantages. Every advantage, disadvantage, parity result, or constraint requires same-tenant structured evidence.

1. Add failing shared-contract tests and strict schemas for typed facts, comparison results, stability factors, constraints, gaps, and absence of win-probability/action fields.
2. Add failing pure-comparator tests for boolean, higher/lower numeric, required-set coverage, required-range coverage, sparse facts, contradictions, stale evidence, tenant/future/prose rejection, stability assessment, ordering, and fingerprint determinism.
3. Implement canonical normalization and explicit comparison rules. Units must match exactly; mismatches remain UNKNOWN gaps. Seller confirmed failures may become constraints; UNKNOWN never becomes a disadvantage.
4. Run complete contracts and buyer-qualification regressions, builds, typechecks, lint, and `git diff --check`; self-review and update durable roadmap/state.
