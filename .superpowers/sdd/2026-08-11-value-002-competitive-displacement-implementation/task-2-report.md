# Task 2 Report — Deterministic Competitive-Displacement Comparator

## Delivered

- Added a pure `resolveCompetitiveDisplacement` resolver and its public input/error exports in `@aivoya/buyer-qualification`.
- Added the package-barrel export.
- Added comparator tests covering all five comparison rules, constraints, gaps, evidence validation, stability, canonical ordering, fingerprint sensitivity, and absence of activation/probability fields.

## Comparator behavior

- Normalizes and sorts evidence, criteria, fact set values, and evidence references before comparison or fingerprinting.
- Rejects duplicate evidence IDs; cross-tenant, unstructured, future, invalid-confidence, offset-less/malformed, reversed-freshness, and unresolved-reference evidence.
- Applies the reviewed rules exactly: boolean true is better; individually valid numeric/range facts with differing units or bases remain valid criterion inputs for comparator GAP classification, while compatible numeric/range comparison requires exact matching units and bases; seller set/range coverage is compared against incumbent requirements; equal compatible values are parity.
- Produces `GAP` for unresolved, stale, contradicted, not-applicable, or unit/basis-incompatible sides. Missing incumbent evidence is a gap, never a seller disadvantage.
- Produces `CONSTRAINT` only for an explicit seller `false` when the boolean comparison is otherwise satisfied.
- Uses the contract's exact four factor names — `incumbentDetected`, `incumbentEvidenceFresh`, `incumbentSwitchingFriction`, and `incumbentRelationshipStrength` — to derive `STABLE`, `NOT_STABLE`, or `UNKNOWN`, while retaining all factor evidence references.
- Uses only the supplied `evaluatedAt`; minimum supporting evidence confidence is retained in canonical normalized facts for deterministic fingerprinting without emitting a score or activating any downstream workflow.

## TDD evidence

1. RED: `npm test --workspace @aivoya/buyer-qualification -- competitive-displacement.test.ts` failed because `./competitive-displacement.js` did not exist.
2. GREEN: after the resolver/export implementation, the focused suite passed.
3. Self-review identified that the timestamp parser allowed an offset-less timestamp. A focused RED test then failed with "expected function to throw an error, but it didn't".
4. GREEN: the parser now requires `Z` or an explicit numeric offset; the focused suite passed again.

## Verification

- `npm test --workspace @aivoya/buyer-qualification -- competitive-displacement.test.ts` — 8 tests passed.
- `npm test --workspace @aivoya/buyer-qualification` — 21 files / 172 tests passed.
- `npm run typecheck --workspace @aivoya/buyer-qualification` — passed.
- `npm run lint --workspace @aivoya/buyer-qualification` — passed.
- `git diff --check` — passed before staging; final staged-diff check is performed immediately before commit.

## Scope review

Only the comparator, its test, the buyer-qualification export, and this requested task report are changed. No persistence, provider, route, UI, CRM, campaign, send, production-score activation, probability, or unrelated documentation changes were made.

## Fix Round 1 — Reviewer Findings

### 1. Stability freshness

- **Root cause:** `normalizeStability` received evidence metadata but not the caller's evaluation timestamp, so it treated every explicit factor value as current even after its supporting evidence had expired.
- **RED:** Added a resolver regression with `ev-stability` expiring exactly at `evaluatedAt`. The focused test failed with `STABLE` and `incumbentEvidenceFresh.value === true`.
- **Fix:** Threaded `evaluatedAt` into stability normalization. A factor with any evidence reference expired at evaluation is emitted without a value; contract validation therefore produces stability `UNKNOWN`, never `STABLE`.
- **GREEN:** The factor retains its evidence reference, has no known value, and the overall stability state is `UNKNOWN`.

### 2. Provenance closure

- **Root cause:** `resolveCriterion` built finding provenance from direct `fact.evidenceRefs` only, while valid inferred and contradicted facts can have their support exclusively in derivation or contradiction metadata.
- **RED:** Added an inferred seller fact with only `derivation.inputEvidenceRefs`; the finding omitted `ev-derived` and failed. Added a contradicted seller fact with only contradiction references and mutation-tested the regression: removing contradiction references from the closure helper made the focused test fail with only `ev-incumbent` present.
- **Fix:** Added `factEvidenceRefs`, which canonically combines direct, derivation, and contradiction references for both sides before every finding is created.
- **GREEN:** Resolved findings include derivation-only evidence; gap findings include contradiction provenance, both in code-unit canonical order.

### 3. Contract-canonical ordering

- **Root cause:** Evidence and criterion keys used `localeCompare`, whose locale-sensitive order can disagree with the shared contract's JavaScript code-unit order. For `a` and `A`, the result schema rejected findings as unordered.
- **RED:** Added a mixed-case criterion test. It failed during result-schema validation with `findings must be unique and sorted in ascending order`.
- **Fix:** Replaced the resolver's contract-ordering `localeCompare` calls with an explicit code-unit comparator and made `uniqueSorted` use the same comparator.
- **GREEN:** Criteria `a` and `A` resolve to findings ordered `A`, then `a`, which the result schema accepts.

### Fix-round verification

- Focused comparator tests: 12 passed after all three fixes.
- Full buyer-qualification regression, package typecheck, package lint, and final diff checks are run immediately before the fix-round commit.

## Task 3 Review Fix — Exact Numeric/Range Bases

### Finding

The approved comparison boundary requires exact compatible units and bases. The first implementation modeled only `unit`; numeric and range facts had no explicit basis, so same-unit facts from different measurement bases could be compared as if compatible.

### TDD evidence

- Updated numeric/range test fixtures to include explicit basis identifiers and added contract assertions for missing/empty bases, basis mismatch rejection, and valid matching bases.
- Added a comparator regression with a same-unit NUMBER basis mismatch and a matching-basis RANGE comparison. Before the fix, the focused comparator test returned `ADVANTAGE` for both cases instead of `ADVANTAGE` plus an `INCOMPATIBLE` `GAP`.
- The focused contract suite initially failed with basis reported as an unrecognized strict-schema key; after implementation it passed.

### Fix

- Added required non-empty `basis` fields to NUMBER and RANGE contract schemas.
- Kept numeric and range criterion inputs individually valid when seller/incumbent units or bases differ; the comparator retains the exact unit/basis compatibility check and emits an `INCOMPATIBLE` gap for those valid mismatches, without conversion.
- Made numeric/range comparator inputs require `basis` and preserve it through normalization.
- Extended incompatible-measurement handling so a basis mismatch produces an `INCOMPATIBLE` gap without numeric comparison or conversion. Matching unit and basis continue through the existing comparison rules.

### Verification

- `npm test --workspace @aivoya/contracts -- competitive-displacement-contracts.test.ts` — 15 passed.
- `npm test --workspace @aivoya/buyer-qualification -- competitive-displacement.test.ts` — 13 passed.
- Rebuilt `@aivoya/contracts` before the buyer focused run so the comparator exercised the updated contract package.
- Full contracts regression: 19 files / 92 tests passed.
- Full buyer-qualification regression: 21 files / 177 tests passed.
- Contracts and buyer-qualification typechecks and lints passed; `git diff --check` passed.

## Final Whole-Branch Review Fix — Runtime Boundary and State Semantics

- Expired `INFERRED` facts now normalize to `STALE`, move derivation input references into the stale fact's required `evidenceRefs`, and omit INFERRED-only derivation metadata so the shared result contract accepts the fact. Findings remain `GAP` with closed provenance.
- `dateTime` now validates the complete offset-bearing timestamp shape and calendar/time components, rejecting dates such as `2026-02-30T00:00:00.000Z` before JavaScript can normalize them.
- Evidence normalization now requires `structured === true`, distinguishes an omitted `expiresAt` from an explicitly supplied empty/null/non-string value, and routes malformed runtime values through `CompetitiveDisplacementError`.
- Added direct regressions for lower-direction non-equality, `NOT_APPLICABLE` gaps, and RANGE basis mismatch.
- Expanded the model fingerprint descriptor to bind exact unit/basis compatibility, all six fact states, seller-false constraint semantics, and expired-factor `UNKNOWN` stability semantics.
- Aligned the comparator's constraint branch and existing boolean fixture with the reviewed shared invariant: `CONSTRAINT` is seller `false` against incumbent `true`; no contract source was changed.

## Final Comparator-Layer Review Fix — Runtime Key Closure and GAP Semantics

### Scope

This fix is limited to the buyer-qualification comparator and its direct tests. Contract source, roadmap/state files, and the SDD ledger were not edited.

### TDD evidence

- Added a direct regression that supplies `prose` on a runtime fact and on a runtime criterion. Before the fix, both fields were silently discarded and resolution succeeded; the focused suite failed because no `CompetitiveDisplacementError` was raised.
- Added a regression for a seller `UNKNOWN` numeric fact with an incompatible incumbent unit. Before the fix, the comparator emitted `affectedSide: INCOMPATIBLE`; the shared semantic contract requires the unresolved seller scope to win.
- Strengthened the expired inferred-fact regression to exercise the shared contract's STALE finding requirement. The stale value remains present, while derivation support remains closed into finding provenance.

### Implementation

- Runtime fact and criterion objects now reject unknown top-level keys with `CompetitiveDisplacementError`. Derivation and contradiction metadata are also checked for unknown keys, so prose cannot be silently discarded at nested boundaries.
- GAP scope now prioritizes unresolved seller/incumbent state. `INCOMPATIBLE` is emitted only when both typed facts are resolved and their unit or basis is incompatible. This preserves the existing exact unit/basis compatibility rule and keeps `UNKNOWN`, `STALE`, `CONTRADICTED`, and `NOT_APPLICABLE` gaps semantically scoped.
- The model fingerprint descriptor now binds the runtime input-validation and finding-scope/value semantics. Existing basis-only fingerprint sensitivity, strict malformed/prose rejection, code-unit canonical ordering, boolean constraint semantics, and set/range parity coverage remain intact.

### Verification

- Focused comparator suite: `21/21` tests passed.
- Full buyer-qualification suite: `21` files, `185` tests passed.
- Buyer-qualification typecheck: passed.
- Buyer-qualification lint: passed.
- `git diff --check`: passed.

## Final Stability-Value Validation Fix

### TDD evidence

- Added a regression with a string stability-factor value supported only by evidence expiring at `evaluatedAt`. Before the fix, expiry removed the invalid value and the resolver incorrectly returned `UNKNOWN`.
- The focused suite went RED on that case, then GREEN after validation was placed before expired-evidence transformation.

### Implementation

- `normalizeStability` now requires every supplied factor value to be an actual boolean before checking evidence freshness. Invalid values consistently raise `CompetitiveDisplacementError` and cannot be hidden by stale-to-`UNKNOWN` normalization.
- Existing valid expired boolean factors still resolve to `UNKNOWN`, preserving the reviewed freshness behavior.

### Verification

- Focused comparator suite: `28/28` tests passed.
- Full buyer-qualification suite: `21` files, `192` tests passed.
- Buyer-qualification typecheck: passed.
- Buyer-qualification lint: passed.
- `git diff --check`: passed.

## Final Timestamp-Precision Review Fix

### TDD evidence

- Added resolver regressions for `evaluatedAt`, evidence `observedAt`, and evidence `expiresAt` with four or more fractional-second digits. Before the fix, JavaScript accepted these values and silently truncated them to milliseconds.
- The focused suite went RED on the newly added malformed timestamp cases, then GREEN after tightening the timestamp grammar.

### Implementation

- `dateTime` now accepts an optional fractional component of one to three digits only, preserving the existing offset, calendar, and clock validation. Four-plus fractional digits now raise `CompetitiveDisplacementError` at every timestamp boundary.
- Added the millisecond-precision validation rule to the model fingerprint descriptor.
- Corrected the basis-mismatch report wording: numeric/range facts may each be individually valid with differing units or bases; the comparator, rather than the criterion schema, emits an `INCOMPATIBLE` GAP for those mismatches.

### Verification

- Focused comparator suite: `27/27` tests passed.
- Full buyer-qualification suite: `21` files, `191` tests passed.
- Buyer-qualification typecheck: passed.
- Buyer-qualification lint: passed.
- `git diff --check`: passed.

## Final Runtime-Array Hardening Fix — Dense Own Indices and Enumerable-Key Closure

### TDD evidence

- Added sparse-array regressions for evidence, criteria, SET values, direct evidence references, derivation references, contradiction references, and stability references. Before the fix, sparse evidence reached item property access and produced native `TypeError`.
- Added enumerable `array.prose` regressions for each of those runtime array boundaries. Before the fix, the extra property was silently ignored.
- The focused suite went RED with the expected native error before production changes, then GREEN after the shared validator was applied.

### Implementation

- Added reusable `strictArray`, which requires an actual array, verifies every index from `0` through `length - 1` is an own property, and rejects enumerable own properties that are not canonical in-range numeric indices.
- Applied it before map/iteration for evidence, criteria, SET values, direct references, derivation references, contradiction references, and stability references. Malformed arrays now consistently raise `CompetitiveDisplacementError`.
- Existing object-key, nested-shape, timestamp, evidence, provenance, compatibility, ordering, semantic, and exact-fingerprint behavior is unchanged.

### Verification

- Focused comparator suite: `27/27` tests passed.
- Full buyer-qualification suite: `21` files, `191` tests passed.
- Buyer-qualification typecheck: passed.
- Buyer-qualification lint: passed.
- `git diff --check`: passed.

## Final Boundary-Hardening Review Fix — Runtime Shapes and Fingerprint Precision

### TDD evidence

- Added regressions for unknown RANGE value keys and unknown stability-factor object keys. Before the fix, those fields were discarded and resolution succeeded.
- Added regressions for null/string reference collections across direct facts, derivations, contradictions, and stability factors. Before the fix, malformed collections reached `.map` and produced native `TypeError`.
- Added regressions for null input, invalid profile shapes, and non-array evidence/criteria/stability values. Before the fix, malformed outer shapes produced native property-access or `.map` errors.
- Added a precision regression using two finite confidence values that collide under 12-decimal rounding. Before the fix, both inputs produced the same fingerprint.
- Added direct basis-only fingerprint sensitivity with matching numeric bases changed together; findings remain equivalent while the input fingerprint changes.

### Implementation

- Added runtime shape/key guards for the outer input, product profile, evidence/criteria collections, facts, nested derivation/contradiction metadata, RANGE values, and all four stability-factor objects. Invalid runtime data now consistently raises `CompetitiveDisplacementError`.
- Reference normalization now validates that every reference collection is an array before mapping it.
- Evidence normalization retains the exact finite confidence supplied by the caller; the previous 12-decimal rounding step was removed. The model fingerprint descriptor records this precision semantics.
- Existing strict evidence, timestamp, unit/basis, canonical ordering, provenance closure, stale-state, and comparator semantic behavior is preserved.

### Verification

- Focused comparator suite: `27/27` tests passed.
- Full buyer-qualification suite: `21` files, `191` tests passed.
- Buyer-qualification typecheck: passed after the runtime-array guard narrowing correction.
- Buyer-qualification lint: passed.
- `git diff --check`: passed.
