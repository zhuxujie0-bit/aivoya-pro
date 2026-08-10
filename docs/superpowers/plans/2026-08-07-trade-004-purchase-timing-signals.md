# TRADE-004 Purchase Timing Signals Plan

**Goal:** Produce versioned, deterministic, evidence-linked timing signals from TRADE-003 timelines without wiring them into qualification or production behavior.

**Architecture:** Shared contracts distinguish `DETECTED`, `NOT_DETECTED`, and `UNKNOWN`. A pure builder consumes a current timeline, an optional earlier non-overlapping comparison timeline, and explicit versioned thresholds. Signals bind timeline/policy fingerprints and caller-supplied evaluation time.

**Safety semantics:** Absence is not evidence. Signals requiring a historical comparison remain `UNKNOWN` when no valid baseline exists. Supplier “added/dropped” explanations remain scoped to observed windows; confirmed commercial relationship changes are not asserted. Cadence predictions are deterministic estimates, not purchase intent.

**Files:**
- Create: `packages/contracts/src/trade-purchase-timing.ts`
- Create: `packages/contracts/src/__tests__/trade-purchase-timing-contracts.test.ts`
- Modify: `packages/contracts/src/index.ts`
- Create: `packages/buyer-qualification/src/trade-purchase-timing.ts`
- Create: `packages/buyer-qualification/src/trade-purchase-timing.test.ts`
- Modify: `packages/buyer-qualification/src/index.ts`

## TDD sequence

1. Add failing contract tests proving UNKNOWN differs from NOT_DETECTED and all detected signals require evidence.
2. Add failing builder tests for recency/recurrence, acceleration/deceleration, supplier concentration/diversification, country/China changes, cadence windows/overdue behavior, missing/overlapping baseline, isolation, and deterministic output.
3. Implement the pure versioned policy and signal builder.
4. Run package regressions, typechecks, lint, and `git diff --check`.
5. Self-review overclaiming and update durable state before selecting MATCH-001.
