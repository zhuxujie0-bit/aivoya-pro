# Qualification Agent Backend Roadmap

This roadmap governs the backend-only buyer intelligence and qualification loop. It does not authorize UI changes, campaign enrollment, CRM or lead-stage mutation, outreach, sending, or production scoring activation.

## Invariants

- `UNKNOWN` is distinct from confirmed `false`.
- Unstructured prose never silently becomes a structured fact.
- Historical profiles and their assertion/evidence graphs are immutable.
- Historical evaluation uses a caller-supplied timestamp and remains deterministic.
- Existing model fingerprints do not change without an explicit model/version boundary.
- Qualification evaluation is read-only; profile authoring is a separate explicit operation.
- Tenant isolation and non-compensating compliance gates are mandatory.
- Missing suppression is not evidence of consent.
- Synthetic fixtures do not establish commercial validity.

## Status values

`NOT_STARTED`, `IN_PROGRESS`, `PASSED`, `BLOCKED_EXTERNAL_ENVIRONMENT`, `HARD_STOP`, `SUPERSEDED`.

## Foundation

| Task | Deliverable | Dependency | Current status |
| --- | --- | --- | --- |
| FOUNDATION-001 | Shared provider-neutral Agent runtime contracts, manifest bridge, tenant-scoped Run/Skill/Artifact/Evidence persistence, replay, provenance, and lifecycle store; no dispatcher or production activation | Existing BackgroundJob/Outbox/SystemEvent and PostgreSQL RLS substrate | PASSED |
| QUAL-001 | Deterministic, explainable, read-only Qualification V2 shadow engine | — | PASSED |
| QUAL-002 | V2.1 structured product profile, evidence states, coverage/confidence separation, evidence gaps | QUAL-001 | PASSED |
| QUAL-003 | Append-only tenant-scoped ProductQualificationProfile persistence and durable historical reads | QUAL-002 | PASSED |
| QUAL-004 | PostgreSQL 16 runtime, security, concurrency, replay, and query-plan validation | QUAL-003 | PASSED |
| QUAL-005 | Explicit structured seller-profile ingestion service; no prose inference or public API | QUAL-003; persistence readiness depends on QUAL-004 | PASSED |

## Eight-Agent runtime delivery

This sequence wires the existing verified domain modules through `FOUNDATION-001`. It does not create a memory or knowledge-base framework. Business facts remain in canonical PostgreSQL domain tables; Agent runtime rows record execution identity, safe snapshots, evidence links, artifacts, replay, and handoff intent. Production providers, UI, CRM/campaign mutation, outreach, and sending remain outside these tasks unless separately authorized.

| Task | Deliverable | Dependency | Status |
| --- | --- | --- | --- |
| XIWEI-RUNTIME | Product-document/knowledge evidence to immutable product-evidence and qualification-profile artifacts, with explicit authoring and no buyer/outreach access | FOUNDATION-001; QUAL-005 | NOT_STARTED |
| GUANLAN-RUNTIME | Version-bound product profile to market brief and executable-or-draft buyer-search strategy artifacts; read/compile/bind only, no provider fetch | XIWEI-RUNTIME; MARKET-001–005 | NOT_STARTED |
| LIEYING-RUNTIME | Strategy-bound durable discovery, canonical company identity, and contact-enrichment artifacts through AgentRunStore; live providers remain default-deny and unregistered | GUANLAN-RUNTIME; DISCOVERY-HANDOFF; LIEYING-LIVE substrate | IN_PROGRESS |
| ZHIYIN-RUNTIME | Read-only canonical assembly and deterministic V2/V2.1 qualification, evidence gaps, opportunity value, and value-hypothesis artifacts | XIWEI-RUNTIME; LIEYING-RUNTIME; QUAL-001–005 | NOT_STARTED |
| ZHIBI-RUNTIME | Immutable evidence-cited outreach and inbox draft artifacts bound to buyer/contact/channel without sending | ZHIYIN-RUNTIME | NOT_STARTED |
| SHOUHENG-RUNTIME | Deterministic claim validation, action preflight, and immutable human-review request; never self-approve or mint authorization | ZHIBI-RUNTIME | NOT_STARTED |
| FEISHU-RUNTIME | Approved-review-token scheduling, idempotent demo transport receipt, and normalized channel-risk outcomes; real external sending remains a human hard stop | SHOUHENG-RUNTIME | NOT_STARTED |
| FUPAN-RUNTIME | Normalized outcome classification, versioned attribution, and review-only recalibration proposal; no silent promotion or retraining | FEISHU-RUNTIME lineage; MARKET-006 | NOT_STARTED |

## Trade intelligence

| Task | Deliverable | Dependency | Status |
| --- | --- | --- | --- |
| TRADE-001 | Provider-neutral canonical trade evidence and raw provenance contracts | QUAL-005 domain contracts | PASSED |
| TRADE-002 | ImportYeti adapter into canonical trade evidence | TRADE-001 | PASSED |
| TRADE-003 | Auditable buyer/supplier/product timeline and derived relationship facts | TRADE-002 | PASSED |
| TRADE-004 | Deterministic purchase-timing signals | TRADE-003 | PASSED |

## Buyer discovery

| Task | Deliverable | Dependency | Status |
| --- | --- | --- | --- |
| DISCOVERY-001 | Immutable tenant-scoped discovery-run, raw-evidence, and canonical candidate-company contracts with pure deterministic builders | TRADE-001 evidence conventions | PASSED |
| DISCOVERY-002 | Provider-neutral ImportYeti and Outscraper/Google Maps adapters operating in shadow mode alongside legacy search | DISCOVERY-001 | PASSED |
| DISCOVERY-003 | Append-only PostgreSQL persistence for discovery runs, raw evidence, candidates, identities, and links | DISCOVERY-001 | PASSED |
| DISCOVERY-004 | Durable `buyer.discovery.v1` job substrate with retryable pending results, cancellation/progress hooks, and idempotency; provider polling and commercial quotas are deferred | DISCOVERY-003 | PASSED |
| DISCOVERY-005 | Read-only discovery orchestration from product strategy through canonical candidates and timing inputs | DISCOVERY-002, DISCOVERY-003, DISCOVERY-004 | PASSED |
| DISCOVERY-HANDOFF | Immutable credential-free discovery request accepted atomically before its job; validated worker loading and optional one-to-one completed-run binding | DISCOVERY-003, DISCOVERY-004, DISCOVERY-005 | PASSED |
| LIEYING-LIVE | Controlled live-shadow executors, polling/timeouts, tenant flags, quotas, schedules, progress/cancellation, legacy comparison, real-tenant validation, company resolution, adapter expansion, and activation report | DISCOVERY-HANDOFF | IN_PROGRESS |

## Market/search strategy and feedback lineage

This slice is implemented in an isolated backend branch. It defines provider-neutral market/search artifacts and a reviewed handoff boundary; it does not activate provider execution, campaigns, CRM transitions, sending, scoring, or autonomous learning.

| Task | Deliverable | Dependency | Status |
| --- | --- | --- | --- |
| MARKET-001 | Strict market brief, buyer search strategy, and signal-change contracts | QUAL-005 | PASSED |
| MARKET-002 | Deterministic builders with full evidence-closure freshness checks | MARKET-001 | PASSED |
| MARKET-003 | Guanlan schemas, typed lineage inputs, stop fixtures, and semantic validation | MARKET-001; MARKET-002 | PASSED |
| MARKET-004 | Tenant-scoped immutable brief/strategy versions and discovery bindings | MARKET-001 | PASSED |
| MARKET-005 | Strict strategy compiler and read→compile→bind discovery handoff | MARKET-004 | PASSED |
| MARKET-006 | Append-only qualification feedback and normalized outcome lineage | MARKET-004 | PASSED |

## Product and buyer understanding

| Task | Deliverable | Dependency | Status |
| --- | --- | --- | --- |
| MATCH-001 | Deterministic product normalization taxonomy | QUAL-005; TRADE-001 contracts where relevant | PASSED |
| MATCH-002 | Explicit/provenanced multi-label buyer archetypes | Canonical buyer evidence | PASSED |
| MATCH-003 | Explainable evidence-weighted product fit | MATCH-001, MATCH-002 | PASSED |

## Account intelligence

| Task | Deliverable | Dependency | Status |
| --- | --- | --- | --- |
| ACCOUNT-001 | Corporate hierarchy evidence | Canonical company evidence | PASSED |
| ACCOUNT-002 | Buying-committee roles | ACCOUNT-001 and canonical contacts | PASSED |
| ACCOUNT-003 | Account accessibility evidence | ACCOUNT-002 | PASSED |

## Commercial intelligence

| Task | Deliverable | Dependency | Status |
| --- | --- | --- | --- |
| VALUE-001 | Evidence-supported opportunity value ranges | Stable product, account, and trade facts | PASSED |
| VALUE-002 | Explainable competitive displacement intelligence | VALUE-001, MATCH-003, TRADE-003 | PASSED |

### VALUE-002 verification evidence and boundary

VALUE-002 is a pure, versioned shadow comparator over caller-supplied, structured seller and incumbent facts. It binds the tenant, buyer, product-profile version/fingerprint, caller evaluation timestamp, normalized evidence metadata, comparison results, and stable fingerprints. It has no provider, persistence, production-scoring, UI, CRM, campaign, lifecycle, outreach, or send integration. It emits only deterministic `ADVANTAGE`, `DISADVANTAGE`, `PARITY`, `GAP`, or `CONSTRAINT` findings plus the four-factor incumbent-stability state; it cannot emit a recommendation, action, eligibility decision, probability, score, rank, or point estimate.

Fresh post-review and focused package evidence on 2026-08-12: contracts passed 19 files/100 tests and buyer qualification passed 21 files/192 tests. The latest tests include contract finding/state semantic invariants, runtime comparator rejection of unknown evidence keys, strict nested-array hardening that rejects sparse and enumerable-augmented arrays, and timestamp validation that rejects sub-millisecond precision. Millisecond timestamp semantics are bound into the model fingerprint. The most recent controller workspace verification remains unchanged: `npm run build --workspaces --if-present` passed; `npm run test --workspaces --if-present` passed contracts 96, config 14, observability 25, provider SDK 17, database 49, API client 20, agent contracts 16, buyer qualification 183, web 960, API 82, and worker 199; all workspace typechecks passed; all workspace lints passed with 0 errors and 8 pre-existing web warnings; and both `git diff --check origin/main...HEAD` and `git diff --check` passed. The workspace aggregate counts have not been rerun after the latest focused tests. The separate root `npm run test` limitations remain: Docker was unavailable (`spawn docker ENOENT`) and the security smoke reported `SECURITY_BASE_REF_INVALID`.

Limitations: the comparator accepts only explicit, structured evidence and exact compatible units/bases; it performs no conversion, fuzzy/semantic inference, provider retrieval, persistence, or commercial calibration. `CAL-001` must create a human-reviewed qualification dataset before any calibration work; `CAL-002` additionally requires real attributed outcomes. Neither is authorized by this slice.

## Calibration and activation

| Task | Deliverable | Dependency | Status |
| --- | --- | --- | --- |
| CAL-001 | Human-reviewed qualification dataset | Stable shadow report contracts | NOT_STARTED |
| CAL-002 | Outcome calibration using real attributed outcomes | CAL-001 and sufficient real outcomes | NOT_STARTED |
| ACT-001 | Validate versioned coverage thresholds using real reviewed/outcome data | CAL-002 | NOT_STARTED |
| ACT-002 | Production activation proposal with rollout and rollback plan | ACT-001 | HARD_STOP |

## Autonomous slice procedure

For every eligible slice: inspect actual state; confirm dependencies; write and run a failing test; implement the smallest correct change; run focused and regression tests; run typecheck, lint, schema/migration validation where applicable, and `git diff --check`; self-review and fix defects; update `docs/qualification-agent-state.md`; then select the next eligible task automatically.

Stop only at the documented hard-stop conditions in `AGENTS.md`, an unresolved external dependency, or when no roadmap task remains.
