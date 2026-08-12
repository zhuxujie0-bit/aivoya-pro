# Qualification Agent Project State

- Last updated: 2026-08-12 (Asia/Shanghai)
- Branch: `feat/value-002-competitive-displacement-20260811`
- Worktree: `.worktrees/value-002-competitive-displacement`
- Current phase: Competitive displacement intelligence verified in backend shadow mode
- Current task: None — `VALUE-002` passed.
- Next eligible task: `CAL-001 — Human-reviewed qualification dataset`; CAL-001 requires that human-reviewed dataset. CAL-002 is a separate later boundary and additionally requires sufficient real attributed outcomes.

## Parallel market/search strategy slice

Implemented and review-approved in the isolated worktree `/Users/winstonsu/aivoya-pro/.worktrees/market-search-strategy` on branch `feat/market-search-strategy-20260810`. This branch is intentionally separate from the active Discovery 001 worktree.

| Deliverable | Status | Evidence |
| --- | --- | --- |
| Market brief/search strategy/signal proposal contracts | PASSED | Strict schemas, fingerprint bindings, evidence/freshness rules, and 60 contract tests passed. |
| Deterministic market/search builders | PASSED | Focused builder tests 23/23 and full buyer-qualification suite 144/144 passed; nested evidence closure is enforced. |
| Guanlan domain boundary | PASSED | 16 agent-contract tests passed; 8 agents, 24 skills, and 48 fixtures validated. |
| Durable market/search persistence | PASSED | Prisma-backed append-only version repository tests 2/2 passed; migration diff is empty and Prisma schema validates. |
| Discovery handoff | PASSED | Compiler/handoff tests 16/16 passed; strict freshness/evidence/budget/lineage gates and no-provider-fetch handoff verified. |
| Feedback lineage | PASSED | Domain/repository tests 5/5 passed; all 13 normalized outcome types including `UNKNOWN`, raw payload preservation, tenant isolation, and append-only database guards verified. |

This slice is not production learning. Feedback records are append-only evidence for future human-reviewed calibration; no live scoring, campaign, CRM, send, or automatic recalibration path consumes them.

## Completed tasks

| Task | Status | Evidence |
| --- | --- | --- |
| QUAL-001 | PASSED | V2 deterministic scorer, assembler, shadow comparison, historical execution, and hard-gate tests passed in the fresh foundation gate. |
| QUAL-002 | PASSED | V2.1 semantic states, UNKNOWN/false distinction, coverage/confidence, gaps, deterministic fingerprints, and regression tests passed. |
| QUAL-003 | PASSED | V2.2 pure builder, append-only schema/store, durable read resolution, reconstructed fallback, and unit/read-model replay tests passed; its runtime persistence/security acceptance was validated separately under QUAL-004. |
| QUAL-004 | PASSED | Clean PostgreSQL 16.14 migration and complete external-runtime integration run passed: 31 files, 152 tests passed, six Testcontainers-only lifecycle tests skipped. Focused qualification persistence: 7/7 passed, including concurrency, RLS, roles, immutability, semantic round trips, historical cutoffs, and EXPLAIN index use. |
| QUAL-005 | PASSED | Pure structured-ingestion validation and a caller-transaction application service reuse the V2.2 builder/store. Explicit false, UNKNOWN, NOT_APPLICABLE, CONTRADICTED, STALE, INFERRED, tenant ownership, prose exclusion, idempotency, and immutable v1→v2 behavior are covered without HTTP/UI or inference. |
| TRADE-001 | PASSED | Strict raw and provider-neutral canonical shipment contracts plus a pure deterministic builder preserve opaque payloads separately, bind tenant/provenance identity, reject unresolved or cross-tenant evidence, and leave unsupported measures absent. No scorer/provider/runtime path changed. |
| TRADE-002 | PASSED | A pure server-side ImportYeti adapter emits raw evidence for recorded rows and canonical shipments only when buyer, supplier, shipment ID/date, and product description are explicit. Aggregate rows yield machine-readable gaps; optional measures are never synthesized. Legacy provider behavior is untouched. |
| TRADE-003 | PASSED | A versioned pure relationship timeline derives first/last observed activity, cadence, supplier tenure/count-share/concentration, product history, conservative supplier events, and sourcing-country history from canonical shipment evidence. Tenant/buyer mixtures and post-cutoff evidence are rejected or ignored explicitly. |
| TRADE-004 | PASSED | Versioned pure purchase-timing derivation reports all roadmap signals as DETECTED, NOT_DETECTED, or UNKNOWN with exact evidence. Comparison-only signals require non-overlapping history; cadence estimates and count-based source/supplier changes remain explicitly qualified. No qualification wiring changed. |
| MATCH-001 | PASSED | A versioned provider-neutral taxonomy and pure exact normalizer support canonical names, aliases, synonyms, model numbers, HS codes, families, applications, and typed component/final-product relationships. Results are MATCHED, AMBIGUOUS, or UNMATCHED with exact match types and deterministic fingerprints. |
| MATCH-002 | PASSED | A pure explicit multi-label classifier covers all roadmap archetypes with PRESENT, ABSENT, UNKNOWN, STALE, and CONTRADICTED states. It rejects unstructured, unresolved, future, and cross-tenant evidence and preserves current plus stale-conflicting provenance without inference. |
| MATCH-003 | PASSED | A separate versioned shadow fit model reports independent qualification strength, evidence coverage, and confidence over fixed product identity/HS/family/application/technical/archetype criteria. UNKNOWN is not zero, stale/conflicts remain gaps, and confirmed hard mismatches are non-compensating outputs. |
| ACCOUNT-001 | PASSED | A versioned explicit corporate graph represents parent, DBA, brand, importer-of-record, operating-company, and logistics roles with tenant-scoped evidence, freshness, contradictions, cycle warnings, and deterministic identity. It never selects a true buyer. |
| ACCOUNT-002 | PASSED | A versioned explicit buying-committee map assigns canonical contacts to procurement, economic, technical, operations, quality/compliance, and executive roles with current-employment evidence, multiple roles, gaps, stale/conflicting facts, and deterministic provenance. No outreach state exists. |
| ACCOUNT-003 | PASSED | A versioned explicit account-accessibility model separates known contact reachability, channel breadth, procurement access, suppression/vendor friction, and incumbent lock-in. Sparse contacts and missing suppression remain UNKNOWN; stale/conflicting evidence stays visible; no outreach eligibility or execution state is produced. |
| VALUE-001 | PASSED | A versioned pure range model reports annual category demand, probable order size, repeat-purchase frequency, and seller-addressable share using explicit same-tenant structured evidence. Compatible intervals intersect conservatively; incompatible bases or disjoint ranges remain contradictions; UNKNOWN never becomes zero and no point estimate is emitted. |
| VALUE-002 | PASSED | A pure `competitive-displacement/v1` comparator and strict contracts compare explicit structured seller/incumbent facts with caller-supplied time, exact units and bases, same-tenant structured evidence, deterministic fingerprints, canonical output order, provenance, gaps, constraints, and four-factor stability. Fresh 2026-08-12 focused evidence: contracts 19 files/100 tests and buyer qualification 21 files/192 tests. The latest tests include contract finding/state semantic invariants, runtime comparator rejection of unknown evidence keys, strict nested-array hardening that rejects sparse and enumerable-augmented arrays, and rejection of sub-millisecond timestamp precision; millisecond timestamp semantics are fingerprint-bound. The most recent controller workspace verification remains contracts 96, config 14, observability 25, database 49, API client 20, agent contracts 16, buyer qualification 183, web 960, API 82, and worker 199, with build/typechecks/lints/diff checks green; workspace aggregate counts have not been rerun after the latest focused tests. Root `npm test` limitations remain separately recorded: Docker ENOENT and `SECURITY_BASE_REF_INVALID`. |
| DISCOVERY-001 | PASSED | Pure provider-neutral contracts/builders now create immutable raw discovery evidence, discovery runs, and candidate-company snapshots with deterministic fingerprints, strict tenant/evidence provenance, collision-safe canonical ordering, explicit UNKNOWN/false semantics, stale/contradicted facts, and no runtime side effects. |
| DISCOVERY-002 | PASSED | Pure ImportYeti and Outscraper/Google Maps adapters normalize only explicit provider facts into D001 raw evidence and candidate snapshots. Legacy route behavior is unchanged because it lacks the product-profile/search-strategy binding required for a truthful canonical run. |
| DISCOVERY-003 | PASSED | Append-only PostgreSQL persistence now retains tenant-scoped raw evidence, canonical runs/requests, candidates, provider identities, facts, conflicts, and explicit evidence/provenance links. Forced RLS, composite tenant foreign keys, role grants, and immutable-row triggers protect the graph. |
| DISCOVERY-004 | PASSED | `buyer.discovery.v1` now uses the existing BackgroundJob/Outbox/JobRunner reliability substrate with an idempotent run-scoped submitter and an injected provider-neutral worker port. Pending provider work retries using the existing durable cadence; no provider is registered or called by the production runtime. |
| DISCOVERY-005 | PASSED | Explicitly constructed shadow orchestration executes ImportYeti and Outscraper concurrently, creates one deterministic tenant/profile/strategy-scoped run, preserves empty responses, attributes provider/normalization failures, withholds unsupported product-relevance timing, and optionally persists one complete graph through a tenant transaction. No route or worker registration changed. |

## In progress

| Task | Status | Evidence |
| --- | --- | --- |
| — | NOT_STARTED | No backend task is currently in progress. |

## Blocked tasks

None. A disposable loopback PostgreSQL 16.14 cluster is available for this autonomous run; no persistent service was installed or started.

## Validation ledger

| Timestamp | Scope | Result |
| --- | --- | --- |
| 2026-08-07 | Worktree/branch reconciliation | Correct linked worktree and requested feature branch; accumulated V2–V2.2 changes preserved and uncommitted. |
| 2026-08-07 | Initial infrastructure inspection | PostgreSQL client/server 17.10 present; PostgreSQL 16 and supported container runtimes absent. |
| 2026-08-07 | Contracts tests | 6 files, 26 tests passed. |
| 2026-08-07 | Buyer qualification tests | 7 files, 56 tests passed; package build passed. |
| 2026-08-07 | Database unit tests | 8 files, 44 tests passed. |
| 2026-08-07 | Web qualification tests | 4 files, 16 tests passed. |
| 2026-08-07 | Static validation | Contracts/buyer/database/web typechecks passed; touched lint passed; Prisma schema valid; `git diff --check` passed. |
| 2026-08-07 | PostgreSQL 16 provisioning | Installed keg-only PostgreSQL 16.14 tooling and started an isolated temporary cluster on loopback port 55432; no persistent service was started and PostgreSQL 17 was not relinked. |
| 2026-08-07 | QUAL-004 focused PostgreSQL validation | 1 file, 7 tests passed. Verified v1/v2/idempotency, concurrent identical creation, one assertion/evidence graph, semantic-state and evidence-role round trips, append-only triggers, forced RLS, tenant isolation, role grants, composite keys, effective/created cutoffs, and effective-index use. |
| 2026-08-07 | Full database integration | Clean database: 31 files passed; 152 tests passed; 6 container-lifecycle tests skipped only under explicit external-PG16 mode. |
| 2026-08-07 | QUAL-004 regressions | Database unit 8 files/46 tests, buyer 7/56, web qualification 4/16 passed; database typecheck/lint, Prisma validation, and diff check passed. |
| 2026-08-07 | QUAL-005 buyer qualification | 8 files, 61 tests passed; package build, typecheck, and lint passed. |
| 2026-08-07 | QUAL-005 database unit | 9 files, 47 tests passed. Focused application service test passed after the final validation changes. |
| 2026-08-07 | QUAL-005 PostgreSQL integration | Clean external PostgreSQL 16 run: 33 files, 155 tests passed; 6 Testcontainers-only lifecycle tests skipped. Focused ingestion integration: 1 file, 2 tests passed after final changes. |
| 2026-08-07 | QUAL-005 static validation | Database typecheck/lint and `git diff --check` passed. |
| 2026-08-07 | TRADE-001 contracts | 7 files, 29 tests passed; typecheck and lint passed. |
| 2026-08-07 | TRADE-001 canonical builder | 9 files, 66 tests passed; typecheck and lint passed. Deterministic ordering, tenant ownership, raw/canonical separation, provenance, explicit derivation, sparse measures, and semantic fingerprint changes covered. |
| 2026-08-07 | TRADE-001 diff validation | `git diff --check` passed. |
| 2026-08-07 | TRADE-002 focused adapter | 1 file, 5 tests passed. Complete shipment mapping, aggregate-only warnings, sparse measures, deterministic dedupe/order, and required scope/confidence covered. |
| 2026-08-07 | TRADE-002 relevant web regressions | 5 files, 24 tests passed, including legacy ImportYeti provider and Qualification V2 web paths. Web typecheck and touched lint passed. |
| 2026-08-07 | TRADE-002 package regressions | Contracts 7/29 and buyer qualification 9/66 passed; `git diff --check` passed. |
| 2026-08-07 | TRADE-003 contracts | 8 files, 31 tests passed; contracts build/typecheck/lint passed. |
| 2026-08-07 | TRADE-003 timeline | 10 files, 72 tests passed; buyer typecheck/lint passed. Covered cadence, count-based shares/concentration, supplier/product/country histories, conservative events, tenant/buyer isolation, cutoff handling, dedupe, and canonical timestamps. |
| 2026-08-07 | TRADE-003 diff validation | `git diff --check` passed. |
| 2026-08-07 | TRADE-004 contracts | Contracts 9 files/33 tests passed; build and lint passed. UNKNOWN vs evidence-backed NOT_DETECTED is contractually distinct. |
| 2026-08-07 | TRADE-004 timing derivation | Buyer qualification 11 files/77 tests passed; typecheck/lint passed. Recency, recurrence, comparison changes, conservative supplier semantics, concentration, country/China signals, cadence approach/overdue, isolation, and deterministic fingerprints covered. |
| 2026-08-07 | TRADE-004 diff validation | `git diff --check` passed. |
| 2026-08-07 | MATCH-001 contracts | Contracts 10 files/35 tests passed; build and lint passed. |
| 2026-08-07 | MATCH-001 normalizer | Buyer qualification 12 files/81 tests passed; typecheck/lint passed. Exact alias/model/HS matches, Unicode normalization, ambiguity, unmatched inputs, relationship references, ordering, and fingerprints covered. |
| 2026-08-07 | MATCH-001 diff validation | `git diff --check` passed. |
| 2026-08-07 | MATCH-002 contracts | Contracts 11 files/36 tests passed; build and lint passed. |
| 2026-08-07 | MATCH-002 classifier | Buyer qualification 13 files/85 tests passed; typecheck/lint passed. Multi-label facts, confirmed absence, UNKNOWN, stale, conflicts, tenant isolation, prose rejection, ordering, and fingerprints covered. |
| 2026-08-07 | MATCH-002 diff validation | `git diff --check` passed. |
| 2026-08-07 | MATCH-003 contracts | Contracts 12 files/37 tests passed; build and lint passed. |
| 2026-08-07 | MATCH-003 fit model | Buyer qualification 14 files/89 tests passed; typecheck/lint passed. Sparse high-fit, hard technical mismatch, stale evidence, tenant isolation, and canonical ordering covered. |
| 2026-08-07 | MATCH-003 diff validation | `git diff --check` passed. |
| 2026-08-07 | ACCOUNT-001 contracts | Contracts 13 files/38 tests passed; build and lint passed. |
| 2026-08-07 | ACCOUNT-001 hierarchy resolver | Buyer qualification 15 files/94 tests passed; typecheck/lint passed. Corporate roles, stale/contradicting evidence, cycles, tenant isolation, unknown entities, ordering, and non-buyer intermediary semantics covered. |
| 2026-08-07 | ACCOUNT-001 diff validation | `git diff --check` passed. |
| 2026-08-07 | ACCOUNT-002 contracts | Contracts 14 files/39 tests passed; build and lint passed. |
| 2026-08-07 | ACCOUNT-002 committee mapper | Buyer qualification 16 files/98 tests passed; typecheck/lint passed. Multiple roles, role gaps, current/stale employment, stale assignments, tenant isolation, unknown contacts, ordering, and no outreach state covered. |
| 2026-08-07 | ACCOUNT-002 diff validation | `git diff --check` passed. |
| 2026-08-10 | ACCOUNT-003 contracts | Contracts 15 files/43 tests passed; build/typecheck/lint passed. Sparse accounts with no known contacts remain representable. |
| 2026-08-10 | ACCOUNT-003 accessibility resolver | Buyer qualification 17 files/112 tests passed; typecheck/lint passed. Covered tenant isolation, deterministic ordering, explicit stale/conflict/N/A states, duplicate-contact rejection, known-contact denominators, evidence-bound fingerprints, and suppression UNKNOWN semantics. |
| 2026-08-10 | ACCOUNT-003 diff validation | `git diff --check` passed. |
| 2026-08-10 | VALUE-001 contracts | Contracts 16 files/47 tests passed; build/typecheck/lint passed. Range basis, bound ordering, known-zero, UNKNOWN, derivation, unit/currency, and no-point-estimate semantics are enforced. |
| 2026-08-10 | VALUE-001 range resolver | Buyer qualification 18 files/121 tests passed; build/typecheck/lint passed. Covered complete/sparse inputs, conservative intersection, contradiction, stale/N/A states, tenant/prose/future rejection, deterministic ordering, and evidence-bound fingerprints. |
| 2026-08-10 | VALUE-001 diff validation | `git diff --check` passed; current-time, randomness, production-action, and point-estimate scans found no prohibited runtime behavior. |
| 2026-08-10 | DISCOVERY-001 contracts and builders | Contracts 17 files/61 tests passed; candidate builder 14 tests and candidate/trade focused regression 25 tests passed. Both package typechecks/lints and `git diff --check` passed. |
| 2026-08-10 | DISCOVERY-002 adapters | Web adapter/legacy regression suite: 4 files/61 tests passed. Web typecheck passed; lint passed with eight pre-existing unused-disable warnings and zero errors. |
| 2026-08-10 | DISCOVERY-003/004 focused PostgreSQL 16 | Disposable loopback PostgreSQL 16.14 applied all migrations cleanly. Discovery store/job integration: 2 files/6 tests passed; exercised immutable graph persistence, replay, UNKNOWN/false, RLS, role grants, and concurrent job/outbox/event idempotency. |
| 2026-08-10 | DISCOVERY-003/004 database regression | Full PostgreSQL integration: 37 files/163 tests passed; 6 Testcontainers-only lifecycle tests skipped under explicit external-PG16 mode. Database unit discovery tests 2/2 passed. |
| 2026-08-10 | DISCOVERY-004 contracts/worker | Reliable contracts 7/7 and focused worker processor/registry 7/7 passed. Contracts, database, and worker typechecks passed. |
| 2026-08-10 | DISCOVERY final regression/static gate | Contracts 17 files/64 tests, buyer qualification 19/141, database 11/49, worker 19/170, and web discovery/legacy 4/61 passed. Contracts/buyer/database/worker/web typechecks passed; touched lint passed, while web reported eight existing unused-disable warnings and zero errors. `git diff --check` passed. |
| 2026-08-10 | DISCOVERY-005 TDD/focused validation | Two-phase adapter tests first failed on missing preparation/finalization APIs, orchestrator tests first failed on the missing module, trade tests first failed on absent report data, and persistence bridge tests first failed on the missing module. Final focused web suite: 8 files/93 tests passed, including legacy ImportYeti, buyer-intelligence, and search-leads routes. |
| 2026-08-10 | DISCOVERY-005 full regression | Contracts 17 files/64 tests, buyer qualification 19/141, database unit 11/49, worker 19/170, and web 107/959 passed. All five touched workspaces typechecked. All workspace lints exited zero; web retained eight pre-existing unused-disable warnings and no errors. |
| 2026-08-10 | DISCOVERY-005 PostgreSQL 16 validation | Fresh disposable loopback PostgreSQL 16 cluster: full database integration 37 files/163 tests passed; 6 Testcontainers lifecycle tests skipped under the explicit external-PG16 mode. Cluster stopped after validation. |
| 2026-08-10 | DISCOVERY-005 adversarial review fixes | Added deterministic prepared-draft ordering, canonical Outscraper fallback IDs, provider evidence/run-window enforcement, shipment-collection buyer extraction, abort-aware cancellation classification, and attributed candidate/trade/empty-response normalization failures. Independent follow-up review found no Critical or Important issues. |
| 2026-08-10 | DISCOVERY-005 final verification | Final web suite 107 files/965 tests passed; focused orchestrator 15/15 passed. All five touched workspaces had already passed tests, typechecks, and lints; web lint had eight pre-existing warnings and zero errors. `git diff --check` passed. |
| 2026-08-10 | DISCOVERY packaging/security correction | Moved the new backend-only adapters/orchestrator/persistence port from `apps/web/src` into `apps/worker/src/discovery` so the repository's no-Web-change security boundary remains intact. Added an explicit trade-normalization port and an unwired evidence-gap result. Focused worker discovery: 4 files/29 tests passed; worker typecheck/lint passed. Phase-one security has no feature-induced violations; its current-repository smoke still reports the two pre-existing `.env.example` credential-like placeholders. |
| 2026-08-10 | DISCOVERY pre-commit regression | All workspace unit suites passed: contracts 64, config 14, observability 25, provider SDK 17, database 49, API client 20, agent contracts 8, buyer qualification 141, web 937, API 82, and worker 199. All workspace typechecks and lints passed; web retained eight pre-existing warnings and zero errors. Root script suite remains non-green only because Docker is unavailable and the security smoke flags two pre-existing `.env.example` placeholders. |

## Architectural decisions

- V2 remains an immutable historical scoring boundary; V2.1 runs alongside it.
- Profile construction, persistence, read resolution, and qualification scoring remain separate.
- The V2.1 profile fingerprint stays version-bound; V2.2 uses a separate semantic fingerprint for persistence idempotency.
- Canonical evidence reference kind is part of V2.2 semantic identity.
- Durable versions/assertions/evidence links are append-only; only the logical profile head advances.
- Effective historical resolution requires both `effectiveAt` and `createdAt` to be no later than the caller-supplied evaluation timestamp.
- Products without a durable profile use an explicitly `RECONSTRUCTED_READ_MODEL` / `NON_DURABLE` fallback.
- Coverage thresholds are inactive configuration and do not alter V2.1 decisions.
- External PostgreSQL integration is permitted only through an explicit loopback `AIVOYA_TEST_POSTGRES16_ADMIN_URL` targeting the `aivoya` database, and the harness rejects non-16 servers.
- Profile-head creation uses PostgreSQL `INSERT ... ON CONFLICT DO NOTHING` followed by a tenant-scoped row lock so concurrent identical authoring converges.
- Seller-profile ingestion accepts only explicit structured assertions, rejects unstructured-evidence references as fact support, and delegates canonicalization/idempotency to the existing profile builder and append-only store.
- Raw trade provider records and canonical shipment facts are distinct contracts. Canonical trade identity binds exact provenance; set-like provider/evidence references are normalized, while opaque raw payload array ordering is preserved.
- ImportYeti company aggregates remain raw evidence and cannot masquerade as shipments. The canonical adapter is a pure, unused shadow substrate and does not replace the legacy search/provider normalization path.
- Trade relationship timelines are caller-time-bound and fingerprinted. “First observed” and “inactive in observed data” remain explicitly weaker than actual supplier addition/drop claims; supplier concentration is labeled shipment-count-based.
- Purchase-timing derivation is a separate shadow model and is not connected to Qualification V2.1. Model identity binds both rule version and policy thresholds; comparison signals reject overlapping windows.
- Product normalization is exact and deterministic only. Ranking uses the number of independent exact match types and exposes ties as AMBIGUOUS; it does not perform fuzzy, semantic, or probabilistic matching.
- Buyer archetypes accept explicit structured assertions only. Unmentioned labels remain UNKNOWN; stale conflicting evidence remains visible but does not silently override fresher evidence.
- Evidence-weighted fit is a new shadow model boundary with fixed untuned weights. It consumes already-normalized structured criteria and does not replace or mutate Qualification V2.1.
- Corporate hierarchy resolution is an explicit graph only. It warns on ownership cycles and intermediary roles and leaves true-buyer resolution unset rather than inferring it.
- Buying-committee mapping is descriptive only. A current contact and observed role fill a role gap; stale or contradicted employment/role evidence remains visible and cannot activate outreach.
- Account accessibility is descriptive only. Technical reachability is separate from consent/suppression, and derived ratios exclude unknown contacts rather than counting them as negatives.
- Opportunity value is represented only as evidence-supported intervals. Compatible intervals intersect under an explicit derivation rule; units/currencies are never converted, confidence is the minimum supporting evidence confidence, and the product-profile fingerprint is part of replay identity.
- Discovery persistence stores raw provider payloads separately from canonical candidates. It has no product or CRM foreign key, so a candidate's `resolvedCompanyId` remains an opaque, tenant-scoped reference rather than an automatic merge.
- Discovery jobs are idempotent by tenant/run ID and use the existing durable outbox, retry, cancellation, progress, and quota-settlement mechanisms. The worker still has only an injected execution port; DISCOVERY-005 does not register a live provider adapter.
- Discovery orchestration is a separately constructed shadow service. Provider calls run concurrently, but canonicalization is two-phase so one run fingerprint can cite all raw evidence before candidates bind to it. `PENDING`, failure, tenant mismatch, and cancellation never persist a partial graph.
- Backend discovery adapters and orchestration live under the worker's discovery module, not the Web application. Trade normalization is injected explicitly; requesting trade data without a bound normalizer produces `NO_TRADE_NORMALIZER` rather than reaching into legacy Web code or fabricating output.
- Cross-provider companies are not merged; only exact canonical IDs are deduplicated because corporate/entity resolution requires independent evidence.
- An empty provider response is retained as a canonical response-envelope evidence record rather than being treated as no evidence or as a candidate.
- ImportYeti shipment rows may produce non-durable, caller-time-bound relationship timelines. They do not produce “relevant import” purchase-timing signals until deterministic seller-product matching proves relevance.
- PostgreSQL discovery writes remain opt-in through an explicit persistence port that wraps the existing `DiscoveryStore` in one caller-scoped tenant transaction. No route or worker constructs that port by default.
- VALUE-002 is a pure shadow-model boundary: it receives only explicit structured inputs, uses only the caller-supplied evaluation timestamp, produces deterministic comparison/stability evidence, and is not wired to providers, persistence, qualification activation, UI, CRM, campaigns, outreach, or sends.

## Known limitations

- Existing product rows contain little structured qualification truth beyond product identity.
- Knowledge prose remains unstructured and is not interpreted into facts.
- No local historical database URLs or fixture database files are configured for the CLI.
- Existing ImportYeti endpoints currently expose company-level aggregates in tested paths; shipment-level canonicalization must not manufacture supplier, shipment, quantity, weight, or value facts when absent.
- ImportYeti source confidence is supplied explicitly by the caller; no live-source authority calibration exists yet.
- Timeline cadence and supplier shares describe only the observed canonical shipment set; data completeness is not yet independently measured.
- Supplier-drop remains UNKNOWN from absence alone. Real provider coverage/completeness evidence is required before a confirmed drop signal is safe.
- The product taxonomy is an in-memory/read-model contract in this slice; no durable taxonomy authoring or ingestion workflow exists yet.
- Buyer archetype evidence is an in-memory domain substrate and is not yet durably persisted or connected to Qualification V2.1.
- MATCH-003 currently expects an explicit criterion assembly boundary; automatic assembly from persisted taxonomy/archetype facts is not yet wired.
- Corporate hierarchy evidence is not persisted in this slice and does not yet reconcile duplicate company entities beyond explicit IDs.
- Committee roles are not inferred from job titles; explicit role evidence is required, so sparse accounts legitimately retain gaps.
- Account accessibility has no durable persistence or automatic assembler yet; it consumes explicit structured evidence and intentionally does not determine outreach eligibility.
- VALUE-001 accepts explicit structured range assertions; it does not yet assemble annual demand from trade data because provider completeness is not proven, and free-form quantity/frequency units are compared exactly rather than converted.
- Discovery-004 deliberately has no runtime provider executor or discovery quota entitlement because either would be a production/provider-policy decision. The durable worker port can report `PENDING` and use the existing retry cadence, but actual provider submission/polling begins only in DISCOVERY-005.
- DISCOVERY-005 does not persist canonical trade evidence because no trade persistence store exists yet; its trade payload and relationship timelines are explicitly labeled non-durable.
- The `buyer.discovery.v1` durable worker remains unregistered. DISCOVERY-005 provides the shadow orchestration substrate but does not activate live provider execution or resolve the later commercial quota/provider scheduling policy.
- VALUE-002 has no human-reviewed calibration dataset or real attributed outcomes. Its exact rules and evidence provenance are not a recommendation, win probability, point estimate, or commercial action. CAL-001 requires the human-reviewed qualification dataset; only after CAL-001 does CAL-002 additionally require sufficient real attributed outcomes.

## Remaining assumptions

- The repository's PostgreSQL 16 migration and role-bootstrap conventions remain the correct production compatibility target.
- Proposed inactive coverage thresholds require real reviewed/outcome data before activation.
- ImportYeti and other provider payloads must be normalized behind provider-neutral contracts before they affect qualification.
- Discovery job quota reservation is intentionally left to the future explicit requester/orchestration boundary, following the existing product/content job convention. No entitlement key or commercial quota policy was invented in this backend substrate slice.

## Next action

VALUE-002 is complete as an explicitly invoked backend shadow comparator. Do not activate qualification, provider retrieval, persistence, UI, CRM, campaigns, outreach, or sends without explicit human approval. The next roadmap action is `CAL-001`: assemble the human-reviewed qualification dataset. CAL-002 remains a later boundary that additionally requires sufficient real attributed outcomes.
