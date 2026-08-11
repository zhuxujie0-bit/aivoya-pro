# Task 2 Report — Deterministic Competitive-Displacement Comparator

## Delivered

- Added a pure `resolveCompetitiveDisplacement` resolver and its public input/error exports in `@aivoya/buyer-qualification`.
- Added the package-barrel export.
- Added comparator tests covering all five comparison rules, constraints, gaps, evidence validation, stability, canonical ordering, fingerprint sensitivity, and absence of activation/probability fields.

## Comparator behavior

- Normalizes and sorts evidence, criteria, fact set values, and evidence references before comparison or fingerprinting.
- Rejects duplicate evidence IDs; cross-tenant, unstructured, future, invalid-confidence, offset-less/malformed, reversed-freshness, and unresolved-reference evidence.
- Applies the reviewed rules exactly: boolean true is better; numeric comparison uses exact matching units; seller set/range coverage is compared against incumbent requirements; equal compatible values are parity.
- Produces `GAP` for unresolved, stale, contradicted, not-applicable, or unit-incompatible sides. Missing incumbent evidence is a gap, never a seller disadvantage.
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
