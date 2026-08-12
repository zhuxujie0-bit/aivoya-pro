# VALUE-002 Competitive Displacement Intelligence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Add a pure, versioned, evidence-backed comparison between structured seller capabilities and incumbent sourcing facts without activating qualification, outreach, or commercial action.

**Architecture:** Strict shared Zod contracts represent typed boolean, numeric, set, and range facts, comparison findings, four-factor incumbent stability, evidence gaps, and explicit constraints. A deterministic buyer-qualification comparator validates same-tenant structured evidence at a caller-supplied timestamp, applies exact comparison rules, preserves UNKNOWN/STALE/CONTRADICTED states, and emits stable fingerprints. The result is a shadow model only; it has no provider, persistence, UI, CRM, campaign, send, or production-scoring path.

**Tech Stack:** TypeScript, Zod, Vitest, Node `crypto`, existing `@aivoya/contracts` and `@aivoya/buyer-qualification` packages.

## Global Constraints

- No LLM, provider call, persistence, production scoring, UI, campaign, CRM, lifecycle, outreach, or send behavior.
- `evaluatedAt` is caller supplied and is the only clock used by the comparator.
- Seller profile version and fingerprint are mandatory inputs and bind the result identity.
- Facts are structured only; prose, unstructured evidence, cross-tenant evidence, future evidence, malformed timestamps, and unresolved references are rejected.
- Exact units/bases are required. No currency conversion, unit conversion, fuzzy matching, semantic inference, or probabilistic ranking is allowed.
- UNKNOWN, STALE, CONTRADICTED, and NOT_APPLICABLE remain distinct; UNKNOWN or incompatible facts become gaps, never disadvantages.
- Every ADVANTAGE, DISADVANTAGE, PARITY, or CONSTRAINT finding carries same-tenant structured evidence. No win probability, recommendation, action, or outreach eligibility field may be emitted.
- Output arrays, evidence references, values, warnings, and fingerprints are deterministic and independent of input ordering.

---

### Task 1: Strict competitive-displacement contracts

**Files:**
- Create: `packages/contracts/src/competitive-displacement.ts`
- Create: `packages/contracts/src/__tests__/competitive-displacement-contracts.test.ts`
- Modify: `packages/contracts/src/index.ts`

**Interfaces:**
- Export `COMPETITIVE_DISPLACEMENT_COMPARISON_RULES`, `COMPETITIVE_DISPLACEMENT_FINDING_KINDS`, and `COMPETITIVE_DISPLACEMENT_STABILITY_FACTORS` as readonly literal arrays.
- Export strict schemas and inferred types named `competitiveDisplacementFactSchema`, `competitiveDisplacementCriterionSchema`, `competitiveDisplacementFindingSchema`, `competitiveDisplacementStabilitySchema`, `competitiveDisplacementResultSchema`, `CompetitiveDisplacementFact`, `CompetitiveDisplacementCriterion`, `CompetitiveDisplacementFinding`, `CompetitiveDisplacementStability`, and `CompetitiveDisplacementResult`.
- A fact supports `BOOLEAN`, `NUMBER`, `SET`, and `RANGE` kinds, an explicit semantic state, typed value, exact unit and basis for `NUMBER` and `RANGE` facts, evidence references, reason, and optional deterministic derivation/contradiction metadata.
- A criterion binds one seller fact and one incumbent fact to exactly one comparison rule: `BOOLEAN_TRUE_IS_BETTER`, `HIGHER_IS_BETTER`, `LOWER_IS_BETTER`, `SET_COVERAGE`, or `RANGE_COVERAGE`.
- A finding reports only `ADVANTAGE`, `DISADVANTAGE`, `PARITY`, `GAP`, or `CONSTRAINT`, with criterion key, rule, states, optional typed values, evidence references, explanation, and explicit gap/constraint metadata where applicable.
- Stability contains exactly four named boolean factors, their evidence, a `STABLE`/`NOT_STABLE`/`UNKNOWN` state, and an explanation; it must not expose a probability or action.
- The result binds `modelVersion`, `modelFingerprint`, `inputFingerprint`, tenant, buyer/company, product profile version/fingerprint, evaluated timestamp, findings, stability, evidence gaps, and warnings.

- [ ] **Step 1: Write failing strict-contract tests.** Cover every fact kind, required state/value combinations, exact unit and basis requirements for numeric/range facts, boolean/set/range comparison rules, evidence requirements for confirmed findings, contradiction/stability metadata, exact four-factor stability, tenant/profile bindings, and rejection of win-probability/action fields.
- [ ] **Step 2: Run the focused contract test and verify the expected RED state.** Run `npm test --workspace @aivoya/contracts -- competitive-displacement-contracts.test.ts`; it must fail because the new module and exports do not exist.
- [ ] **Step 3: Implement the smallest strict schemas and public exports.** Reuse the existing qualification semantic-state schema and SHA-256 shape conventions; keep all objects `.strict()` and enforce cross-field semantics with `superRefine`.
- [ ] **Step 4: Run the focused contract test, package build, typecheck, lint, and `git diff --check`.** Confirm the new contract suite passes without weakening existing exports.
- [ ] **Step 5: Commit the contract slice.** Use `git add packages/contracts/src/competitive-displacement.ts packages/contracts/src/__tests__/competitive-displacement-contracts.test.ts packages/contracts/src/index.ts && git commit -m "feat: add competitive displacement contracts"`.

### Task 2: Deterministic competitive-displacement comparator

**Files:**
- Create: `packages/buyer-qualification/src/competitive-displacement.ts`
- Create: `packages/buyer-qualification/src/competitive-displacement.test.ts`
- Modify: `packages/buyer-qualification/src/index.ts`

**Interfaces:**
- Export `CompetitiveDisplacementEvidence`, `CompetitiveDisplacementFactInput`, `CompetitiveDisplacementCriterionInput`, `CompetitiveDisplacementStabilityFactorInput`, `ResolveCompetitiveDisplacementInput`, and `CompetitiveDisplacementError`.
- Export `resolveCompetitiveDisplacement(input: ResolveCompetitiveDisplacementInput): CompetitiveDisplacementResult`.
- The input contains tenant, buyer/company, mandatory seller product profile identity, caller `evaluatedAt`, structured evidence, criteria, and exactly four stability factors.
- The comparator normalizes and validates all evidence before resolving references; it rejects duplicate IDs, tenant mismatch, unstructured evidence, future observations, invalid confidence, malformed or reversed freshness, and unresolved references.
- `BOOLEAN_TRUE_IS_BETTER` treats seller `true` versus incumbent `false` as ADVANTAGE and the inverse as DISADVANTAGE; `HIGHER_IS_BETTER` and `LOWER_IS_BETTER` compare exact-unit numbers; `SET_COVERAGE` requires seller values to cover incumbent values; `RANGE_COVERAGE` requires seller bounds to cover incumbent bounds. Equal compatible values produce PARITY.
- Any unknown/stale/contradicted/not-applicable side or incompatible unit produces a GAP unless an explicit seller `false` under a satisfied comparison criterion produces a CONSTRAINT. No missing incumbent evidence becomes a seller disadvantage.
- The comparator emits a deterministic stability assessment only from the four explicit boolean factors and carries all contributing evidence references.

- [ ] **Step 1: Write failing comparator tests.** Cover boolean advantage/disadvantage/parity, higher/lower numeric rules, set superset/partial coverage, range coverage, seller constraints, sparse and unknown gaps, stale and contradicted evidence, exact unit/basis mismatch, tenant/prose/future/malformed evidence rejection, four-factor stability outcomes, input-order invariance, evidence metadata changes, and absence of action/probability outputs.
- [ ] **Step 2: Run the focused comparator test and verify RED.** Run `npm test --workspace @aivoya/buyer-qualification -- competitive-displacement.test.ts`; it must fail because the resolver and module export do not exist.
- [ ] **Step 3: Implement canonical normalization and comparison rules.** Use caller time only, sort/deduplicate set and evidence references deterministically, preserve semantic states, calculate confidence from supporting evidence without inventing scores, and fingerprint the normalized model/input including profile identity and evidence metadata.
- [ ] **Step 4: Run focused comparator tests and package typecheck/lint.** Fix failures with additional failing tests first; do not add persistence, provider calls, route wiring, or production scoring.
- [ ] **Step 5: Commit the comparator slice.** Use `git add packages/buyer-qualification/src/competitive-displacement.ts packages/buyer-qualification/src/competitive-displacement.test.ts packages/buyer-qualification/src/index.ts && git commit -m "feat: add competitive displacement comparator"`.

### Task 3: Regression, documentation, and review gate

**Files:**
- Modify: `docs/qualification-agent-roadmap.md`
- Modify: `docs/qualification-agent-state.md`
- Modify: `.superpowers/sdd/2026-08-11-value-002-competitive-displacement-implementation/progress.md`

- [ ] Run the complete contracts and buyer-qualification suites, all workspace builds/typechecks/lints, and `git diff --check`.
- [ ] Run prohibited-behavior scans for current-time/randomness, provider calls, persistence writes, action fields, win probabilities, UI/CRM/campaign/send wiring, and point estimates.
- [ ] Self-review every contract invariant and comparator output against the Global Constraints; add failing tests before correcting any defect.
- [ ] Update the roadmap to `VALUE-002 | PASSED` and document the model boundary, exact test evidence, limitations, and the next action `CAL-001`.
- [ ] Perform a whole-branch code review and resolve all Critical/Important findings before claiming completion.
- [ ] Commit the documentation and verification evidence.

## Human calibration boundary

Stop after VALUE-002 is verified. Do not implement `CAL-001` or `CAL-002` without the user's human-reviewed dataset and real attributed outcomes, respectively.
