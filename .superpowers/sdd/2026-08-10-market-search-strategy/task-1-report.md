# Task 1 Report: Market brief and search strategy contracts

## Result

Implemented the provider-neutral contract boundary for market briefs, buyer search strategies, and market signal change proposals.

## Files changed

- `packages/contracts/src/market-search.ts`
  - Added strict Zod schemas and inferred TypeScript types for:
    - `marketBriefSchema` / `MarketBrief`
    - `buyerSearchStrategySchema` / `BuyerSearchStrategy`
    - `marketSignalChangeProposalSchema` / `MarketSignalChangeProposal`
  - Added stable schema-version literals and SHA-256 fingerprint formats.
  - Added tenant, product, product-profile, and market-brief bindings.
  - Added freshness, evidence references, assumptions, inclusion/exclusion rules, query families, evidence requirements, budgets, deduplication keys, and review-required signal proposals.
  - Preserved `UNKNOWN` as a distinct state and required evidence for confirmed statements/hypotheses.
  - Kept canonical artifacts strict so raw provider payload fields are rejected.
- `packages/contracts/src/__tests__/market-search-contracts.test.ts`
  - Added 7 focused contract tests covering valid strict artifacts, bindings, version/fingerprint validation, UNKNOWN preservation, evidence rules, budgets, query families, review-only proposals, and raw-provider-payload rejection.
- `packages/contracts/src/index.ts`
  - Exported the new market/search contracts.

## Test-driven development evidence

RED run before implementation:

```text
npm test --workspace @aivoya/contracts -- --run src/__tests__/market-search-contracts.test.ts
7 tests failed because the three schemas were not defined/exported.
```

GREEN run after implementation:

```text
npm test --workspace @aivoya/contracts -- --run src/__tests__/market-search-contracts.test.ts
1 test file passed, 7 tests passed.
```

Additional validation:

```text
npm run typecheck --workspace @aivoya/contracts  # passed
npm run lint --workspace @aivoya/contracts       # passed
git diff --check                                # passed
```

## Commit

- `b64dec9` — `feat(contracts): add market search strategy schemas`

## Concerns

- This task intentionally does not implement deterministic builders, persistence, runtime adapters, agent schemas/fixtures, UI, provider calls, or feedback lineage.
- The schema uses version strings in the existing repository style (`name/x.y.z`) and validates fingerprint shape, not cryptographic derivation. Deterministic fingerprint computation belongs to Task 2 builders.
- The market-search plan file was pre-existing and untracked; it was not included in the implementation commit.

## Review fixes

The Task 1 review identified three contract-boundary gaps. The fixes were limited to the Task 1 schema and focused test files.

- Change proposals now reject evidence-free transitions whose `changedAssumption.after` state is `CONFIRMED` or `CONTRADICTED`.
- Artifact references now use namespace-specific version schemas:
  - `market-brief/x.y.z`
  - `buyer-search-strategy/x.y.z`
  - `product-profile/x.y.z`
- Freshness validation now rejects impossible calendar dates, inverted `observedFrom`/`observedTo` ranges, and future `capturedAt` values. Runtime staleness evaluation remains explicit through the declared freshness window; the schema does not silently classify an artifact as stale.
- Search strategies now explicitly declare `executionMode` as `DRAFT` or `EXECUTABLE`. Executable strategies require non-empty evidence references, required evidence types, and a positive minimum evidence-reference requirement. Draft strategies may remain evidence-free.

## Review-fix TDD evidence

RED run after adding the regression tests and before applying the fixes:

```text
npm test --workspace @aivoya/contracts -- --run src/__tests__/market-search-contracts.test.ts
5 tests failed, covering the missing proposal evidence gate, generic artifact namespaces, invalid freshness metadata, and executable-strategy evidence requirements.
```

Final validation after the fixes:

```text
npm test --workspace @aivoya/contracts -- --run src/__tests__/market-search-contracts.test.ts
1 test file passed, 11 tests passed.

npm run typecheck --workspace @aivoya/contracts  # passed
npm run lint --workspace @aivoya/contracts       # passed
git diff --check                                # passed
```

Review-fix commit:

- `a0a4608` — `fix(contracts): tighten market strategy validation`

## Follow-up freshness fix

The scoped re-review found that syntactically shaped invalid dates such as `2026-00-00` could make the freshness refinement call `toISOString()` on an invalid `Date`, causing `safeParse` to throw `RangeError` instead of returning a validation failure.

The parser now checks `Date.getTime()` for `NaN` before calling `toISOString()`. No other freshness or runtime-staleness behavior changed.

Regression tests cover both invalid fields:

- `observedFrom: 2026-00-00`
- `observedTo: 2026-00-00`

RED evidence:

```text
npm test --workspace @aivoya/contracts -- --run src/__tests__/market-search-contracts.test.ts
2 regression tests failed because safeParse threw RangeError: Invalid time value.
```

Final evidence after the fix:

```text
npm test --workspace @aivoya/contracts -- --run src/__tests__/market-search-contracts.test.ts
1 test file passed, 13 tests passed.

npm run typecheck --workspace @aivoya/contracts  # passed
npm run lint --workspace @aivoya/contracts       # passed
git diff --check                                # passed
```

Follow-up code commit:

- `191ebe9` — `fix(contracts): safely reject invalid freshness dates`
