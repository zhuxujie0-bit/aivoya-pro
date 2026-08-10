# TRADE-003 Buyer/Supplier Relationship Timeline Plan

**Goal:** Derive deterministic, auditable buyer–supplier–product history from canonical shipment evidence without persistence or qualification changes.

**Architecture:** Shared contracts describe a versioned relationship timeline and its exact shipment references. A pure builder filters by caller-supplied evaluation time, rejects tenant/buyer mixtures, deduplicates shipment evidence, groups suppliers/products, and derives first/last observed purchase, shipment counts, cadence, count-based supplier share/concentration, observed supplier tenure, first-observed/inactivity events, and sourcing-country history.

**Safety semantics:** “First observed” is not claimed as the real first commercial purchase. “Inactive in observed data” is not claimed as a confirmed supplier drop. Count-based shares are labeled and never presented as value/volume share. Shipments retrieved after the evaluation timestamp are excluded and explained.

**Files:**
- Create: `packages/contracts/src/trade-relationship-timeline.ts`
- Create: `packages/contracts/src/__tests__/trade-relationship-timeline-contracts.test.ts`
- Modify: `packages/contracts/src/index.ts`
- Create: `packages/buyer-qualification/src/trade-relationship-timeline.ts`
- Create: `packages/buyer-qualification/src/trade-relationship-timeline.test.ts`
- Modify: `packages/buyer-qualification/src/index.ts`

## TDD sequence

1. Add failing contract tests for version binding, auditable references, labeled share basis, and conservative event names.
2. Add failing pure-builder tests for grouping, cadence, supplier concentration, country history, ordering/deduplication, temporal cutoff, tenant mismatch, and buyer mismatch.
3. Implement the minimum canonical builder with deterministic fingerprint.
4. Run package regressions, typechecks, lint, and `git diff --check`.
5. Self-review derived claims and update durable roadmap/state before selecting TRADE-004.
