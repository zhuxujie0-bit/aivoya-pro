# TRADE-002 ImportYeti Canonical Adapter Plan

**Goal:** Map recorded ImportYeti response rows into TRADE-001 raw evidence and, only when shipment-level facts are explicitly present, provider-neutral canonical shipment evidence.

**Architecture:** Add a pure server-side adapter beside the existing ImportYeti provider integration. The adapter performs no fetch, persistence, scoring, or route mutation. Every accepted provider row becomes immutable raw evidence. Canonical shipment output requires explicit buyer, supplier, provider shipment ID, shipment date, and product description. Company-level aggregate rows remain raw evidence with machine-readable insufficiency warnings.

**Files:**
- Create: `apps/web/src/server/importyeti-canonical-trade-adapter.ts`
- Create: `apps/web/src/server/importyeti-canonical-trade-adapter.test.ts`
- Update project roadmap/state after validation.

## TDD sequence

1. Add failing recorded-fixture tests for complete shipment mapping, aggregate-only fallback, sparse optional measures, deterministic deduplication/order, and malformed/incomplete rows.
2. Implement strict field extraction against only repository-observed ImportYeti aliases.
3. Require tenant ID, caller-supplied retrieval timestamp, and caller-supplied source confidence.
4. Preserve full raw rows while emitting no fictional supplier, shipment, quantity, weight, value, or timing facts.
5. Run focused tests, relevant legacy ImportYeti provider tests, web qualification regressions, web typecheck/lint, and `git diff --check`.
6. Self-review and update durable state; select TRADE-003 automatically.
