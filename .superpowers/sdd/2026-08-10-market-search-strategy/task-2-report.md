# Task 2 report: deterministic market/search builders

## Status

DONE

Implemented only Task 2 in the isolated `feat/market-search-strategy-20260810` worktree.

## Changes

- Added `packages/buyer-qualification/src/market-search-strategy.ts` with pure builders:
  - `createMarketBrief(input)`
  - `createBuyerSearchStrategy(input)`
  - `createMarketSignalChangeProposal(input)`
- Added `packages/buyer-qualification/src/market-search-strategy.test.ts`.
- Exported the builders and their input/draft types from `packages/buyer-qualification/src/index.ts`.

## Behavior implemented

- Consumes `ProductQualificationProfile`, typed evidence descriptors, and provider-neutral drafts.
- Returns artifacts parsed through the stabilized public contracts from `@aivoya/contracts`.
- Binds every market brief to the exact product-profile version and fingerprint.
- Binds every search strategy to the product profile plus the exact market-brief version and fingerprint.
- Binds signal proposals to the profile, market brief, and strategy identities and keeps status `REVIEW_REQUIRED`.
- Rejects cross-tenant evidence, duplicate evidence descriptors, unresolved evidence references, and profile/brief/strategy scope mismatches.
- Trims scalar text and canonicalizes set-like arrays by trimming, deduplicating, and sorting.
- Preserves opaque array ordering for timing hypotheses, constraints, assumptions, and query families.
- Preserves `UNKNOWN`, `STALE`, and boolean `false` as distinct values; no state coercion is performed.
- Computes SHA-256 fingerprints from recursively key-sorted canonical JSON while preserving array order.
- Performs no provider calls, persistence, UI work, wall-clock reads, or runtime side effects.

Stale evidence is preserved as the explicit `STALE` state in canonical hypotheses/statements. The public Task 1 artifacts do not expose a separate warnings field, so the builder does not invent one or add non-contract fields.

## TDD evidence

1. Added the focused tests before the implementation.
2. Initial RED run, after building the existing contracts package for its local `dist` entry, failed with `createMarketBrief is not a function` for all six tests.
3. Implemented the builders.
4. Focused suite became green.

## Verification

- `npm test --workspace @aivoya/buyer-qualification -- --run src/market-search-strategy.test.ts` — 1 file, 6 tests passed.
- `npm test --workspace @aivoya/buyer-qualification` — 19 files, 127 tests passed.
- `npm run typecheck --workspace @aivoya/buyer-qualification` — passed.
- `npm run lint --workspace @aivoya/buyer-qualification` — passed.
- `git diff --check` — passed.

## Freshness-gap fixes

- Added strict ISO evidence timestamp validation with calendar round-tripping, so normalized invalid dates such as `2026-02-30` fail closed.
- Added `observedAt` support and reject future `observedAt`, `observedFrom`, or `observedTo` references for EXECUTABLE strategies when compared with explicit `asOf`.
- Kept future observation behavior explicit for DRAFT strategies: drafts can be created for review, but cannot be activated as executable strategies.
- Added regression tests for invalid calendar dates, future observation periods, and the DRAFT/EXECUTABLE distinction.

## Latest verification

- `npm test --workspace @aivoya/buyer-qualification -- --run src/market-search-strategy.test.ts` — 1 file, 16 tests passed.
- `npm test --workspace @aivoya/buyer-qualification` — 19 files, 137 tests passed.
- `npm test --workspace @aivoya/contracts -- --run src/__tests__/market-search-contracts.test.ts` — 13 tests passed.
- Buyer-qualification and contracts typechecks — passed.
- Buyer-qualification and contracts lint — passed.
- `git diff --check` — passed.

## Additional review fixes

- Removed the public freshness validator's implicit system-clock comparison. Structural freshness validation remains in the public schema, while future capture checks use the builder's required caller-supplied `asOf`; the explicit `freshnessSchemaAt(asOf)` helper preserves contract-level contextual safety.
- Enforced executable `minimumEvidenceRefs` against unique referenced evidence IDs.
- Executable strategies now fail closed for referenced evidence with expired, future, inverted, or malformed timestamps, and for any stale required evidence.
- Added replay coverage proving explicit `asOf` inputs produce identical output while evidence remains fresh.

## Latest verification

- `npm test --workspace @aivoya/buyer-qualification -- --run src/market-search-strategy.test.ts` — 1 file, 14 tests passed.
- `npm test --workspace @aivoya/buyer-qualification` — 19 files, 135 tests passed.
- `npm test --workspace @aivoya/contracts -- --run src/__tests__/market-search-contracts.test.ts` — 13 tests passed.
- Buyer-qualification and contracts typechecks — passed.
- Buyer-qualification and contracts lint — passed.
- `git diff --check` — passed.

The pre-existing untracked plan file `docs/superpowers/plans/2026-08-10-market-search-strategy.md` was not modified or committed.

## Review fixes

The follow-up review findings were addressed without changing the Task 2 scope:

- Recompute the upstream `ProductQualificationProfile` fingerprint from its canonical draft and reject forged profile fingerprints.
- Recompute MarketBrief and BuyerSearchStrategy fingerprints from canonical artifact content before using them as bindings.
- Add caller-supplied deterministic `asOf` timestamps to builder inputs. Evidence expiry and max-age checks use only those supplied timestamps; stale referenced claims are represented as `STALE` in the public contract state.
- Validate every executable strategy `requiredTypes` entry against the `evidenceType` of a referenced supplied descriptor.
- Merge duplicate local-language entries, deduplicate their terms, and sort with a locale-independent UTF-16 code-unit comparator.
- Added regression coverage for forged profile/brief/strategy fingerprints, caller-controlled freshness replay, required evidence-type mismatch, duplicate local-language entries, and canonical output equality.

## Review-fix verification

- `npm test --workspace @aivoya/buyer-qualification -- --run src/market-search-strategy.test.ts` — 1 file, 11 tests passed.
- `npm test --workspace @aivoya/buyer-qualification` — 19 files, 132 tests passed.
- `npm run typecheck --workspace @aivoya/buyer-qualification` — passed.
- `npm run lint --workspace @aivoya/buyer-qualification` — passed.
- `git diff --check` — passed.
