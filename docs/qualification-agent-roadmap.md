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
| ZHIBI-RUNTIME | Immutable evidence-cited generic and manufacturing/export sales-message draft artifacts, including state-aware follow-up/reply, cultural-evidence, and cognitive-load checks; no transport or sending | ZHIYIN-RUNTIME | NOT_STARTED |
| SHOUHENG-RUNTIME | Deterministic claim validation, action preflight, and immutable human-review request; never self-approve or mint authorization | ZHIBI-RUNTIME | NOT_STARTED |
| FEISHU-RUNTIME | Approved-review-token scheduling, idempotent demo transport receipt, and normalized channel-risk outcomes; real external sending remains a human hard stop | SHOUHENG-RUNTIME | IN_PROGRESS |
| FUPAN-RUNTIME | Normalized outcome classification, versioned attribution, and review-only recalibration proposal; no silent promotion or retraining | FEISHU-RUNTIME lineage; MARKET-006 | NOT_STARTED |

## Reusable portable conformance queue (Task 6)

The seven cards below are the frozen implementation queue after Xiwei. Every card uses the shared `@aivoya/agent-portable-runtime` case reader, runner, atomic output store, replay/conflict checks, explicit module registry, and semantic parity harness. An Agent plan may add only its versioned contracts, provider-neutral `prepare` core, narrow domain/provider/persistence ports, and synthetic cases; it must not copy case parsing, path safety, output commit, replay, registry, or parity logic.

**Identifier convention:** `existing:` means the exact `schemaVersion`, `artifact_type`, contract `$id`, or exported class was found in the current contracts/code. `planned:` is a queue convention only; the implementing Agent must add and freeze that schema/repository before claiming Core/File/Parity complete. A contract fixture label without a frozen schema is explicitly not treated as a portable artifact schema.

Each Agent advances through the same gates, in dependency order:

1. **Core complete** — all three listed Skills use strict versioned inputs/results and one provider-neutral `prepare` implementation; terminal statuses are deterministic and non-completed statuses carry no domain mutation.
2. **File complete** — checked-in synthetic cases cover `completed`, `needs_review`, `stopped`, `failed`, exact replay, changed-input/lineage conflict, and the listed composition handoff.
3. **PostgreSQL parity complete** — the same cases pass through the named PostgreSQL target; normalized result, artifact native/content fingerprints, evidence closure, lineage, versions, and domain objects match before generated storage IDs/timestamps.
4. **Separately authorized integration** — worker, provider, API, UI, CRM/campaign, outreach/send, and handoff dispatch remain excluded until an explicit approval boundary. A Draft PR is not Ready/mergeable before gates 1–3.

### GUANLAN-RUNTIME · 观澜

- **Skills:** `guanlan/research-target-market`, `guanlan/design-buyer-search`, `guanlan/monitor-market-signals`.
- **Upstream portable artifact schemas:** existing: Xiwei Agent contract `artifact_type=product_profile` with `version=product-profile/<semver>` (`packages/agent-contracts/contracts/product-qualification-profile.schema.json`, `$id`); existing: Foundation `agentEvidenceRefSchema` (`packages/contracts/src/agent-runtime.ts`). The market schemas consumed by later Skills are existing: `schemaVersion=market-brief/v1` and `schemaVersion=buyer-search-strategy/v1` in `packages/contracts/src/market-search.ts` (Agent JSON uses snake_case field names).
- **Portable outputs:** existing: `schemaVersion=market-brief/v1`, `buyer-search-strategy/v1`, and `market-signal-change-proposal/v1` from `packages/contracts/src/market-search.ts`; fixture `artifact_type` labels are `market_brief`, `buyer_search_strategy`, and `market_signal_change_proposal`. These outputs bind tenant, profile version/fingerprint, evidence refs, freshness, assumptions, and `REVIEW_REQUIRED` proposal state.
- **PostgreSQL parity target:** existing: `AgentRunStore` (`packages/database/src/agents/agent-run-store.ts`) artifact/evidence graph. planned: MARKET-004 immutable market-brief/search-strategy version repositories and discovery binding; implementation must freeze their class/schema names before parity.
- **Cases:** contract success fixture baseline (not runtime proof) at `packages/agent-contracts/agents/guanlan/skills/*/fixtures/success.json`; add per-Skill `conformance/{needs_review,stopped,failed}.json`, plus runner-level `replay.json` and `conflict.json` under `packages/agent-contracts/agents/guanlan/fixtures/portable/`.
- **Composition fixture:** planned: `composition-market-brief-to-search-strategy/` feeds the existing `schemaVersion=market-brief/v1` artifact into `design-buyer-search`, then exposes the strategy as the Lieying discovery input; artifact identity/fingerprint/tenant binding is revalidated at each edge.
- **Production exclusions:** no market/provider fetch, live discovery worker/provider registration, dispatcher, campaign/CRM mutation, qualification/scoring activation, outreach, or send; `nextHandoffs` remain intent only.

### LIEYING-RUNTIME · 猎影

- **Skills:** `lieying/discover-buyers`, `lieying/verify-company-identity`, `lieying/enrich-buyer-contacts`.
- **Upstream portable artifact schemas:** existing: `schemaVersion=buyer-search-strategy/v1` and `schemaVersion=market-brief/v1` (Guanlan contracts), plus existing: `schemaVersion=discovery-evidence/raw-v1`, `buyer-discovery/run-v1`, and `candidate-company/v1` (`packages/contracts/src/candidate-company.ts`). The Agent fixture `artifact_type=candidate_company_set` is a label only. planned: provider-fixture normalization boundary if a distinct portable input schema is needed.
- **Portable outputs:** existing domain output `schemaVersion=candidate-company/v1`; existing contract fixture labels `candidate_company_set`, `verified_company_identity`, and `enriched_contact_set` have no dedicated schemaVersion today. planned: freeze `candidate-company-set/v1`, `verified-company-identity/v1`, and `enriched-contact-set/v1` only when the Agent adapter defines and validates them; all remain tenant/entity-bound with provider-neutral evidence and no raw provider payloads.
- **PostgreSQL parity target:** existing: `DiscoveryRequestStore`, `DiscoveryStore`, `ProviderExecutionStore`, and `AgentRunStore` classes (`packages/database/src/discovery/*`, `packages/database/src/agents/agent-run-store.ts`). ProviderExecutionStore remains default-deny and unregistered; no planned repository may be implied as existing.
- **Cases:** contract success fixture baseline (not runtime proof) at `packages/agent-contracts/agents/lieying/skills/*/fixtures/success.json`; add `conformance/{needs_review,stopped,failed}.json` for provider challenge, identity conflict, and unresolved contact respectively, with portable `replay.json`/`conflict.json` cases.
- **Composition fixture:** planned: `composition-guanlan-search-to-lieying-discovery/` consumes Guanlan's executable strategy, emits a deterministic candidate set, then hands one candidate through verify-company-identity and enrich-buyer-contacts without network access.
- **Production exclusions:** no live provider construction/registration, polling, quota admission, worker/API wiring, lead/CRM/campaign mutation, outreach, send, or automatic qualification; file provenance never proves provider authorization or tenant membership.

### ZHIYIN-RUNTIME · 知音

- **Skills:** `zhiyin/score-buyer-opportunity`, `zhiyin/qualify-buyer`, `zhiyin/form-value-hypothesis`.
- **Upstream portable artifact schemas:** existing: Xiwei contract `$id=product-qualification-profile.schema.json` with `version=<semver>` and Agent `artifact_type=product_profile`; existing: Lieying domain `schemaVersion=candidate-company/v1`; existing: `buyer-qualification-input.schema.json`, `qualification-model-version.schema.json`, and `evidence.schema.json`. planned: dedicated verified-company/contact and normalized signal schemas if the adapter needs stronger typing.
- **Portable outputs:** existing: `qualification-result.schema.json` (decision/dimension/model fields) and runtime result statuses; no existing `schemaVersion` for score, qualification, or value-hypothesis artifacts. planned: `buyer-opportunity-score/v1`, `buyer-qualification/v1`, and `value-hypothesis/v1`, preserving independent dimension scores, `UNKNOWN`/gaps, hard-gate reasons, model/profile versions, and evidence closure.
- **PostgreSQL parity target:** existing: `ProductQualificationProfileStore` and `ProductQualificationProfileIngestionService` for profile inputs, plus `AgentRunStore` for runtime artifacts/evidence. planned: immutable qualification-snapshot repository owned by ZHIYIN-RUNTIME; do not write Lead stage, CRM, campaign, or outreach state.
- **Cases:** contract success fixture baseline (not runtime proof) at `packages/agent-contracts/agents/zhiyin/skills/*/fixtures/success.json`; add per-Skill `conformance/{needs_review,stopped,failed}.json` for stale/conflicting evidence, hard-gate rejection, and insufficient value proof, plus replay/conflict cases.
- **Composition fixture:** planned: `composition-lieying-to-zhiyin-qualification/` consumes verified company + enriched contact + Xiwei profile artifacts, runs score→qualify→value hypothesis, and validates all tenant/profile/model bindings.
- **Production exclusions:** no score activation, lead-stage/CRM/campaign mutation, outreach eligibility transition, provider retrieval, UI/API/worker registration, handoff dispatch, or autonomous learning.

### ZHIBI-RUNTIME · 执笔

- **Skills:** `zhibi/draft-outreach-message`, `zhibi/draft-inbox-reply`, `zhibi/manufacturing-export-sales-messaging`, `zhibi/revise-content`.
- **Upstream portable artifact schemas:** existing: `qualification-result.schema.json`, `evidence.schema.json`, `review-token.schema.json` (only downstream approval; not created by Zhibi), and strict `manufacturing-export-sales-message-input/v1` at `agents/zhibi/skills/manufacturing-export-sales-messaging/input.schema.json`. The specialized input accepts only `value_hypothesis`, `interaction_event`, or authenticated `human_request` triggers and rejects transport/provider/send fields. The `buyer-qualification/v1`, `value-hypothesis/v1`, `verified-company-identity/v1`, `enriched-contact-set/v1`, and `inbox-conversation/v1` names remain planned owner schemas.
- **Portable outputs:** existing: `manufacturing-export-sales-message-draft/v1`, artifact type `manufacturing_export_sales_message_draft`, with immutable identity, method strategy, message, layered cultural evidence, measured mobile/cognitive-load metadata, answered questions, approved claim refs, unknowns, and risks. Existing generic fixture labels remain `outreach_draft`, `inbox_reply_draft`, and `content_revision`; planned generic schemas remain `outreach-draft/v1`, `inbox-reply-draft/v1`, and `content-revision/v1`.
- **PostgreSQL parity target:** existing: `AgentRunStore` artifact/evidence graph. planned: immutable `ContentVersionStore`/content-version repository; no Message send-status or campaign mutation is in scope.
- **Cases:** existing specialized contract fixtures plus 37 Python behavior tests cover router/prepare/check/selfcheck, strict schema and three-state failures, tenant/trigger/profile lineage, assertion-kind/evidence/unknown mapping, structured question/imperative asks and answers, all intent/channel word/sentence/viewport budgets, Latin allowlist/non-Latin review, mixed Latin/CJK, protected tokens, follow-up delta/history similarity, cultural caps/priority, and reciprocal negotiation. Three controlled trigger inputs are schema/semantic validated and the success output is paired to its canonical human-request input. Add generic and specialized shared-runner `conformance/{needs_review,stopped,failed}.json` plus replay/conflict cases before File complete.
- **Composition fixture:** existing specialized controlled inputs cover `value_hypothesis -> manufacturing/export draft` and `interaction_event -> manufacturing/export reply`; planned portable composition must persist and replay them through the shared runner. The generic `composition-zhiyin-to-zhibi-draft/` remains planned.
- **Production exclusions:** no provider/LLM network call in checked-in cases, transport choice, recipient-address operation, schedule, campaign enrollment, CRM mutation, external send, UI/API/worker registration, handoff dispatch, or review approval; drafts remain immutable proposed content.

### SHOUHENG-RUNTIME · 守衡

- **Skills:** `shouheng/validate-claims`, `shouheng/preflight-action`, `shouheng/open-review-gate`.
- **Upstream portable artifact schemas:** existing: `review-token.schema.json` and `evidence.schema.json`; Zhibi draft/revision, Zhiyin qualification/value, Lieying company/contact, suppression/health/channel, and attachment schemas are planned inputs and must be frozen by their owning modules.
- **Portable outputs:** no existing schemaVersion; fixture labels are `claim_validation`, `action_preflight`, and `human_review_item`. planned: `claim-validation/v1`, `action-preflight/v1`, and `human-review-item/v1`, carrying claim-by-claim evidence, risk/failed gates, immutable subject hashes, idempotency, and authenticated-review requirements; no approval token is minted.
- **PostgreSQL parity target:** existing: `AgentRunStore` artifact/evidence graph. planned: canonical review/preflight repositories (immutable review item, claim report, preflight record); approval-token and send-job stores are downstream Feishu concerns.
- **Cases:** contract success fixture baseline (not runtime proof) at `packages/agent-contracts/agents/shouheng/skills/*/fixtures/success.json`; add `conformance/{needs_review,stopped,failed}.json` for unsupported claim, stale/suppressed action, and sanitized validation failure, plus replay/conflict cases.
- **Composition fixture:** planned: `composition-zhibi-to-shouheng-review/` validates a Zhibi draft, preflights the exact content/audience/channel binding, and opens a review item whose approval remains an external fixture input rather than a runner action.
- **Production exclusions:** no self-approval/token minting, scheduling, provider/send call, campaign/CRM mutation, UI/API/worker registration, or handoff dispatch; unknown policy/health fails closed.

### FEISHU-RUNTIME · 飞书

- **Skills:** `feishu/schedule-approved-outreach`, `feishu/execute-channel-send`, `feishu/monitor-channel-risk`.
- **Upstream portable artifact schemas:** existing: `review-token.schema.json` (approved decision input) and `evidence.schema.json`; Zhibi content versions, schedule, suppression/account-health, and channel-event schemas are planned inputs and must be frozen before use. No credentials/provider payloads enter a case.
- **Portable outputs:** no existing schemaVersion; fixture labels are `scheduled_outreach_jobs`, `provider_send_acceptance`, and `channel_risk_state`. planned: `scheduled-outreach-jobs/v1`, `provider-send-acceptance/v1`, and `channel-risk-state/v1`; send acceptance is a normalized receipt and risk state preserves pause scope/recovery evidence.
- **PostgreSQL parity target:** existing: `AgentRunStore` artifact/evidence graph only. planned: send job/attempt and normalized channel-outcome repositories; file mode uses a deterministic demo transport only.
- **Cases:** contract success fixture baseline (not runtime proof) at `packages/agent-contracts/agents/feishu/skills/*/fixtures/success.json` and existing stop fixture baseline at the sibling `stop.json`; add per-Skill `conformance/{needs_review,failed}.json` for revoked/mismatched approval, channel refusal, and sanitized provider uncertainty, plus replay/conflict cases.
- **Composition fixture:** planned: `composition-shouheng-approval-to-feishu-schedule-send/` consumes an approved review subject, schedules one idempotent job, executes a deterministic fixture transport, then feeds the receipt to monitor-channel-risk; no real provider is reachable.
- **Production exclusions:** no external send, credential loading, provider registration, campaign mutation, API/UI/worker activation, automatic retries beyond fixture semantics, or approval creation; human approval remains mandatory.

### FUPAN-RUNTIME · 复盘

- **Skills:** `fupan/classify-outcome`, `fupan/attribute-outcomes`, `fupan/propose-recalibration`.
- **Upstream portable artifact schemas:** existing: Foundation `agentEvidenceRefSchema` supports `referenceKind=interaction_event` and `sourceType=interaction_event`; `review-token.schema.json` is historical approval lineage. Feishu receipt/risk/job, Zhibi content/reply, Zhiyin score/qualification/value, and `interaction-event/v1` are planned input schemas and must be frozen before use; raw provider payloads stay outside the core.
- **Portable outputs:** no existing schemaVersion; fixture labels are `classified_outcome`, `outcome_attribution`, and `recalibration_proposal`. planned: `classified-outcome/v1`, `outcome-attribution/v1`, and `recalibration-proposal/v1`, preserving raw-event lineage, taxonomy, sample/missingness/uncertainty, held-out evaluation, rollback predecessor, and mandatory human promotion.
- **PostgreSQL parity target:** existing: `AgentRunStore` artifact/evidence graph and MARKET-006 feedback-lineage domain boundary. planned: outcome/lineage/recalibration repositories; historical score/profile/content/send rows are read-only inputs.
- **Cases:** contract success fixture baseline (not runtime proof) at `packages/agent-contracts/agents/fupan/skills/*/fixtures/success.json`; add `conformance/{needs_review,stopped,failed}.json` for ambiguous high-impact outcome/insufficient joins, tenant mismatch or insufficient sample, and sanitized proposal failure, plus replay/conflict cases.
- **Composition fixture:** planned: `composition-feishu-events-to-fupan-recalibration/` consumes a normalized send/risk event, classifies it, attributes it only with complete immutable lineage, and emits a review-only proposal; no downstream activation occurs.
- **Production exclusions:** no automatic promotion/retraining, profile/score/strategy activation, provider/API/UI/worker registration, CRM/campaign/outreach/send mutation, raw tenant-data sharing, or handoff dispatch.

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
