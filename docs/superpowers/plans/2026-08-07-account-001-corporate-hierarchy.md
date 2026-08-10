# ACCOUNT-001 Corporate Hierarchy Resolution Plan

**Goal:** Represent explicit, tenant-scoped corporate relationships while preserving provenance, freshness, contradictions, and role ambiguity.

**Model:** Versioned graph nodes and edges for parent, subsidiary, DBA, brand, importer of record, operating company, and logistics intermediary. Edges are evidence-backed assertions; importer/logistics roles never imply `TRUE_BUYER`. Conflicting endpoints and ownership cycles are warnings, not silently resolved facts.

**TDD:** Add contracts and pure resolver tests for all relationship types, inverse parent/subsidiary normalization, tenant isolation, stale/conflicting evidence, cycles, deterministic fingerprints, and importer/logistics non-equivalence. Run full package validation before ACCOUNT-002.
