# Aivoya Task 3 Lead Intelligence Foundation Integration Design

> Status: approved on 2026-07-24; implementation planning authorized
>
> Date: 2026-07-24
>
> Branch: `integration/phase1-task3`
>
> Foundation dependencies:
>
> - `docs/superpowers/specs/2026-07-21-phase-0-core-foundation-design.md`
> - `docs/superpowers/specs/2026-07-22-phase-1-product-knowledge-content-assets-design.md`
>
> Related Task 3 documents:
>
> - `docs/backend/task-3-search-leads-importyeti.md`
> - `docs/backend/task-3-real-data-loop.md`
> - `docs/backend/task-3-buyer-intelligence-summary.md`

## 1. Goal and Scope

Task 3 currently contains two overlapping Web-hosted backend implementations:

- buyer intelligence under `/api/v1/buyer-intelligence/*`; and
- search leads under `/api/v1/search-jobs`, `/api/v1/leads`, and `/api/v1/provider-usage`.

Both implementations run inside the Vite development or preview process and use in-memory repositories. The Search page can execute both paths for one user journey, so one search may invoke two provider pipelines. Search, lead, usage, enrichment, and campaign-handoff state disappears when the Web process restarts. The Vite process also reads server provider secrets even though the Phase 0 foundation defines the NestJS API and Worker as the server trust boundary.

This integration turns Task 3 into a durable multi-tenant vertical slice on the existing foundation:

- the NestJS API authenticates and authorizes requests;
- PostgreSQL is the only source of truth for Task 3 business and execution state;
- the API accepts durable commands by writing domain rows, `background_jobs`, and Outbox rows atomically;
- Redis/BullMQ is a recoverable execution projection;
- the Worker invokes configured providers and commits normalized results;
- the Web submits one canonical search and reads durable state through the typed API client;
- all tenant data uses PostgreSQL RLS and tenant-constrained relationships;
- provider-dependent work uses shared idempotency, quota, retry, dead-letter, audit, and system-event behavior;
- provider keys remain server-global environment variables for this phase.

This phase delivers:

- one canonical lead-intelligence search pipeline;
- durable search, company, contact, lead, evidence, provider-usage, verification, action, and campaign-handoff records;
- asynchronous search, trade-profile, enrichment, and outreach jobs;
- asynchronous lead verification and provider-diagnostic jobs;
- provider readiness and diagnostics that disclose configuration state but never secret values;
- authenticated and permission-protected API routes compatible with the merged Task 3 Web journey;
- Web polling and SSE-assisted refresh for asynchronous results;
- removal of Task 3 production behavior from the Vite middleware;
- a local Mock-provider mode that still traverses API, database, Outbox, queue, Worker, and database result paths;
- migration, RLS, API, Worker, provider, Web-client, and end-to-end tests.

This phase explicitly does not deliver:

- tenant-managed provider credentials, encrypted secret storage, credential rotation, or provider billing delegation;
- outbound email, LinkedIn, or WhatsApp delivery;
- a complete campaign execution domain; Task 3 only creates a durable campaign handoff/draft payload;
- a one-time migration of in-memory state or browser `localStorage` demo records;
- a separate Task 3 microservice;
- a second queue, job state machine, audit subsystem, or quota subsystem;
- silent production fallback to fabricated search results.

## 2. Compared Approaches

### 2.1 Thin NestJS wrapper around current Web handlers

The current Fetch `Request`/`Response` handlers could be moved behind NestJS controllers with a PostgreSQL repository implementation.

This is the smallest code move, but it preserves two overlapping domain models, duplicates foundation idempotency and error behavior, and keeps transport concerns inside provider orchestration. It also leaves the Search page able to start two provider searches for one query.

### 2.2 Consolidated lead-intelligence domain on the foundation (adopted)

Browser-safe contracts, provider adapters, database stores, API services, and Worker processors become explicit package and application boundaries. The two current URL families are temporary compatibility facades over one canonical service and one durable data model. The Web sends only one provider search.

This requires a larger initial change, but it removes duplicate execution, makes PostgreSQL authoritative, and reuses the reliability and security mechanisms already accepted in Phase 0 and Phase 1.

### 2.3 Independent Task 3 microservice

An isolated service could own its database schema and provider runtime. This creates a clean deployment boundary, but it would duplicate or remotely call identity, tenant, quota, job, audit, and event capabilities. The additional deployment and consistency cost is not justified for the current product stage.

## 3. Architecture

```text
React Web :3344
  |-- authenticated REST command/query
  |-- GET /api/v1/jobs/:id polling
  `-- /api/v1/events SSE refresh hints
                  |
                  v
NestJS API :3355
  |-- auth / tenant / permission guards
  |-- Zod contracts and idempotent commands
  |-- tenant transaction + quota reserve + audit
  `-- domain row + BackgroundJob + Outbox (one PostgreSQL transaction)
                                      |
                                      v
                              Outbox Dispatcher
                                      |
                                      v
                                Redis / BullMQ
                                      |
                                      v
Worker
  |-- lead.search.v1
  |-- lead.verify.v1
  |-- lead.trade-profile.v1
  |-- lead.enrich.v1
  |-- lead.outreach.v1
  `-- lead.provider-diagnostic.v1
          |
          |-- ImportYeti / Outscraper
          |-- Apollo
          |-- email verification provider
          `-- OpenAI-compatible LLM
                  |
                  v
        PostgreSQL domain commit
        + usage + audit + system event
```

Core rules:

- PostgreSQL is authoritative for business data, job state, cache ownership, provider usage, attempts, dead letters, and public events.
- API code never performs long-running provider calls and never calls `queue.add` directly.
- Worker processors reload trusted inputs from PostgreSQL after the shared JobRunner claims the job.
- BullMQ payloads remain the existing minimal `jobId`, `tenantId`, `generation`, `type`, and schema version envelope.
- One user search creates at most one canonical provider-search job for the same tenant, canonical request, and pipeline version.
- Provider keys and authorization headers never enter request bodies, browser bundles, database JSON snapshots, audit metadata, error messages, or events.
- Local Mock mode means deterministic provider adapters, not an in-memory bypass. It must exercise the same durable path as a live provider.
- Production or explicitly connected local mode never silently falls back to browser demo data.

## 4. Module and Package Boundaries

### 4.1 `packages/contracts`

Add a browser-safe `lead-intelligence.ts` contract module containing strict Zod schemas for:

- search estimate, search acceptance, search detail, and paginated search results;
- company, contact, lead, score, evidence, verification, and intelligence views;
- lead creation/import, stage changes, and verification acceptance;
- provider readiness, safe diagnostics, and provider usage pages;
- trade-profile, enrichment, outreach, and campaign-handoff commands/views;
- Task 3 job input/result discriminators and public system-event payloads.

Contracts use ISO UTC strings, UUIDs, bounded text, cursor pagination, explicit enums, and stable public error codes. They do not import Web demo models, Prisma, Node built-ins, or provider implementations.

The existing `/buyer-intelligence/*` and `/search-jobs` client response shapes have explicit compatibility schemas, but canonical application code consumes the consolidated contract.

### 4.2 `packages/provider-sdk`

Move provider HTTP and response-normalization behavior out of `apps/web/src/server` into focused adapters:

- `TradeDataProvider`: buyer/company discovery and trade evidence;
- `CompanyDiscoveryProvider`: location/company search fallback;
- `ContactEnrichmentProvider`: person and company enrichment;
- `EmailVerificationProvider`: delivery-risk classification;
- the existing `LlmProvider`: structured lead intelligence and outreach generation.

Every provider call receives an explicit `ProviderExecutionContext` containing tenant ID, request ID, job ID, `AbortSignal`, and safe logging metadata. The context never contains browser-controlled provider selection.

Concrete adapters own:

- base URL and authorization construction from validated Worker configuration;
- timeout and abort propagation;
- upstream status mapping;
- bounded response parsing;
- provider-specific error classification;
- redaction of secrets, URLs containing keys, and unsafe upstream bodies.

Provider adapters return normalized domain candidates plus usage metadata. They do not write to the database.

### 4.3 `packages/database`

Add focused stores that accept a `Prisma.TransactionClient`:

- `LeadSearchStore`: search request lifecycle, cache ownership, result ordering, and job linkage;
- `LeadDirectoryStore`: company/contact upsert and tenant-local deduplication;
- `LeadStore`: lead lifecycle, verification, stage history, evidence, and list/detail queries;
- `ProviderUsageStore`: per-call usage and tenant usage summaries;
- `LeadActionStore`: trade profile, enrichment, outreach, and campaign handoff;
- `LeadJobStore`: creates Task 3 domain requests and shared durable jobs through the existing Outbox/Event stores.

Stores do not create independent transactions. API and Worker services supply the trusted tenant transaction context.

Existing `IdempotentCommandService`, `QuotaService`, `AuditService`, `JobStore`, `OutboxStore`, and `EventStore` remain the cross-domain primitives.

### 4.4 `apps/api`

Add `LeadIntelligenceModule` with controllers grouped by permission boundary:

- searches and results;
- leads and verification/stage commands;
- buyer actions and campaign handoff;
- provider readiness/diagnostics;
- provider usage.

Controllers apply the existing guard chain:

`SessionAuthGuard → AuthenticatedRequestContextGuard → TenantGuard → PermissionGuard`.

Controllers only parse transport input and set response headers. Services own idempotency, quota reservation, audit, domain transactions, and durable job acceptance.

### 4.5 `apps/worker`

Add:

- `LeadSearchProcessor`;
- `LeadVerificationProcessor`;
- `LeadTradeProfileProcessor`;
- `LeadEnrichmentProcessor`;
- `LeadOutreachProcessor`;
- `LeadProviderDiagnosticProcessor`;
- a Task 3 provider runtime factory;
- Task 3 registrations in `ProcessorRegistry`.

Processors use the shared JobRunner for claim fencing, attempts, heartbeat, timeout, retry, progress, quota settlement, dead letters, and terminal events. They do not mutate `background_jobs` directly.

Domain commits are fenced by the claimed job generation and protected by business uniqueness. Retrying after an uncertain provider response may repeat a read-only provider call, but database writes and quota settlement remain idempotent.

The shared JobRunner gains a job-type lifecycle registry rather than another hard-coded Task 3 branch. A lifecycle handler can inspect domain completion after an uncertain crash and can settle the related search/action state in the same transaction as shared job success or terminal failure. Existing product-parse and text-generation recovery behavior is preserved while Task 3 adds its own handler.

### 4.6 `apps/web` and `packages/api-client`

The typed API client gains the consolidated Task 3 methods. All browser requests include credentials and validate responses.

The Search page:

- estimates usage through the API;
- submits one canonical search;
- displays queued/running progress;
- reads results when the job succeeds;
- handles terminal safe error codes without provider-name leakage;
- never starts the second legacy provider pipeline.

The Leads page reads durable tenant leads. Saving a result creates or links a durable lead instead of writing only to local storage.

Campaign handoff is read from PostgreSQL. Existing static campaign fixtures remain outside this scope, but a newly created Task 3 handoff survives refresh and process restart.

The Vite plugin no longer mounts Task 3 server middleware. A deliberately selected browser-only demo mode may remain for disconnected design previews, but it must be off whenever `VITE_API_BASE_URL` is configured and must be excluded from production acceptance.

## 5. Canonical Data Model

All Task 3 business tables contain `tenant_id`, use composite tenant foreign keys where applicable, and have `ENABLE ROW LEVEL SECURITY` plus `FORCE ROW LEVEL SECURITY`. RLS policies use the existing transaction-local tenant and actor settings.

### 5.1 Enums

- `LeadSearchStatus`: `ACCEPTED`, `RUNNING`, `SUCCEEDED`, `FAILED`, `CANCELLED`
- `LeadStage`: `NEW`, `VERIFIED`, `QUALIFIED`, `IN_CAMPAIGN`, `DISQUALIFIED`
- `VerificationStatus`: `VERIFIED`, `RISKY`, `UNDELIVERABLE`, `UNKNOWN`
- `ProviderCallStatus`: `SUCCEEDED`, `FAILED`, `CACHED`
- `LeadActionType`: `VERIFY`, `TRADE_PROFILE`, `ENRICHMENT`, `OUTREACH`
- `LeadActionStatus`: `PENDING`, `RUNNING`, `SUCCEEDED`, `FAILED`

### 5.2 Searches and results

`lead_searches`

- `id`, `tenant_id`, `background_job_id`
- canonical query fields and bounded `request_snapshot`
- `request_hash`, `cache_key`, `pipeline_version`
- `status`, `result_count`, `error_code`
- `requested_by_id`, `created_at`, `started_at`, `completed_at`
- unique `(tenant_id, background_job_id)`
- index `(tenant_id, cache_key, pipeline_version, completed_at)` for cache lookup

`lead_search_cache_entries`

- `tenant_id`, `cache_key`, `pipeline_version`, `search_id`
- provider configuration fingerprint without secret material
- `created_at`, `expires_at`
- unique `(tenant_id, cache_key, pipeline_version)`
- the referenced search must be successful and tenant matched

Cache ownership lives in this replaceable pointer table so an expired or explicitly refreshed search can create a new immutable search row without violating uniqueness.

`lead_search_results`

- `id`, `tenant_id`, `search_id`, `company_id`, optional `contact_id`
- stable `ordinal`
- normalized score columns and bounded score-reason JSON
- bounded intelligence snapshot and match reasons
- verification summary
- timestamps
- unique `(tenant_id, search_id, ordinal)`
- unique `(tenant_id, search_id, company_id, contact_id)` with null-safe database enforcement

The API derives cache state from idempotency and search-cache ownership; it is not a mutable property of the underlying successful search.

### 5.3 Company, contact, and lead directory

`lead_companies`

- `id`, `tenant_id`, normalized name/domain and display fields
- website, phone, address, country, region, city, category, rating, review count
- `created_at`, `updated_at`, `version`
- unique normalized domain when present
- tenant-local normalized-name/location deduplication key when domain is absent

`lead_contacts`

- `id`, `tenant_id`, `company_id`
- normalized full name, title, email, phone, LinkedIn URL
- verification status
- timestamps and version
- tenant/company scoped deduplication by normalized email when present, otherwise normalized identity key

`leads`

- `id`, `tenant_id`, `company_id`, optional `contact_id`
- `stage`, verification status, score columns, score reasons
- `created_by_id`, timestamps, version, optional `deleted_at`
- unique active tenant/company/contact tuple with null-safe enforcement

Search results do not become leads automatically. The user explicitly saves a result to the lead pool, preserving current product semantics.

### 5.4 Sources, evidence, verification, and history

`lead_sources`

- `id`, `tenant_id`, optional `search_id`
- provider key, operation, source mode, status
- provider request ID after sanitization, license label, safe error code
- captured timestamp and bounded metadata

`lead_evidence`

- `id`, `tenant_id`, `company_id`, optional `contact_id`, optional `lead_id`
- `source_id`, claim, observed/captured timestamps, confidence, license
- immutable after insert

`lead_verifications`

- `id`, `tenant_id`, `lead_id`, `source_id`
- channel, status, captured timestamp
- provider operation key for idempotency

`lead_stage_history`

- `id`, `tenant_id`, `lead_id`
- from/to stage, bounded reason, actor ID, changed timestamp
- immutable after insert

### 5.5 Provider usage and buyer actions

`provider_usage_records`

- `id`, `tenant_id`, optional `background_job_id`, optional `search_id`
- provider key, operation, status
- credits and call counts
- safe upstream request ID and recorded timestamp
- operation key unique within a tenant
- no authorization material or raw provider response

`lead_actions`

- `id`, `tenant_id`, `lead_id`, `background_job_id`, action type
- status, pipeline version, request hash
- bounded result snapshot, safe error code
- timestamps
- unique `(tenant_id, lead_id, action_type, pipeline_version)`

`campaign_handoffs`

- `id`, `tenant_id`, `lead_id`, optional `outreach_action_id`
- immutable bounded campaign-draft payload
- status `DRAFT`
- created/updated actor and timestamps, version
- one active Task 3 draft per lead in this phase

## 6. Durable Workflows

### 6.1 Search acceptance

1. Browser sends `POST /api/v1/lead-searches` with an `Idempotency-Key`.
2. API validates the query and canonicalizes filters.
3. API evaluates provider readiness and estimates quota units without exposing keys.
4. In one tenant transaction, `IdempotentCommandService`:
   - replays an identical completed request when applicable;
   - reuses an eligible tenant cache hit without provider quota consumption; or
   - reserves quota, creates `lead_searches`, creates `background_jobs` type `lead.search.v1`, writes Outbox, and appends acceptance audit/event records.
5. API returns `202`, `jobId`, `searchId`, `Location`, and safe estimated usage.
6. Dispatcher publishes the job envelope to BullMQ.

### 6.2 Search execution

1. JobRunner claims the job with the existing generation/attempt fence.
2. `LeadSearchProcessor` loads the canonical search request from PostgreSQL.
3. The pipeline runs:
   - primary trade-data discovery;
   - configured company-discovery fallback when allowed;
   - company normalization and deduplication;
   - contact enrichment;
   - email verification;
   - evidence construction;
   - deterministic scoring;
   - structured LLM intelligence generation when enabled.
4. Each provider call produces a safe source and usage record.
5. The processor reports bounded progress checkpoints.
6. One final tenant transaction upserts directory records and persists ordered results, evidence, usage, and the successful search state.
7. JobRunner commits reserved quota and publishes terminal events.

Partial provider results are not exposed as a successful search. A retriable failure retries the durable job. A terminal failure preserves safe source/usage/error information. The Task 3 lifecycle handler marks the domain search failed in the same settlement transaction where JobRunner releases quota, writes the shared dead-letter entry, and publishes the terminal event.

### 6.3 Save to lead pool

`POST /api/v1/leads` or the compatibility route links a selected search result to an active tenant lead. It is a synchronous idempotent database command because it has no external side effect.

The command records an audit event and initial stage history. Duplicate saves return the existing lead.

### 6.4 Verification and buyer actions

Provider-dependent verification, trade-profile, enrichment, outreach, and provider-diagnostic requests return `202` and use durable jobs. Provider diagnostics use the shared job result and safe public event rather than a separate business table. Campaign handoff creation is synchronous after the required lead/outreach state exists.

The Web may wait for the related job through polling and use SSE events as refresh hints. SSE is never the only delivery mechanism; reloading the page reconstructs state from PostgreSQL.

## 7. API Compatibility and Canonical Routes

Canonical routes:

- `POST /api/v1/lead-searches/estimate`
- `POST /api/v1/lead-searches`
- `GET /api/v1/lead-searches/:id`
- `GET /api/v1/lead-searches/:id/results`
- `GET /api/v1/leads`
- `POST /api/v1/leads`
- `GET /api/v1/leads/:id`
- `POST /api/v1/leads/:id/verify`
- `PATCH /api/v1/leads/:id/stage`
- `POST /api/v1/leads/imports`
- `POST /api/v1/leads/:id/trade-profile`
- `POST /api/v1/leads/:id/enrichment`
- `POST /api/v1/leads/:id/outreach`
- `POST /api/v1/leads/:id/campaign-handoff`
- `GET /api/v1/provider-status`
- `POST /api/v1/provider-status/:providerKey/test`
- `GET /api/v1/provider-usage`

Temporary compatibility:

- `/api/v1/search-jobs*` maps to lead-search commands and queries;
- `/api/v1/buyer-intelligence/searches*` maps to the same canonical search;
- buyer routes resolve the durable lead/result before starting an action;
- compatibility responses are assembled from canonical DTOs and do not trigger a second provider call.

The Web is migrated to canonical routes in this phase. Compatibility routes remain for merged Task 3 tests and external development consumers, are documented as deprecated, and may be removed in a later cleanup.

## 8. Authentication, Permissions, RLS, and Ownership

Permissions:

- `lead.read`: list/read searches, results, companies, contacts, leads, and action results;
- `lead.manage`: submit searches, save/import leads, verify, enrich, and change stages;
- `campaign.manage`: create a campaign handoff;
- `integration.read`: inspect provider readiness and run safe diagnostics;
- `usage.read`: inspect provider usage.

Existing role seeds already contain lead/integration/usage permission keys; seed role grants must be verified and adjusted intentionally.

Every controller uses the trusted `AuthContext`. Tenant and actor IDs from request bodies are rejected or ignored by strict schemas.

Every new tenant table receives:

- composite `(tenant_id, id)` uniqueness where required for tenant-constrained foreign keys;
- RLS policies for the API runtime, Worker runtime, and restricted migration/test roles;
- cross-tenant relationship constraints;
- integration tests proving invisible cross-tenant reads and rejected cross-tenant writes.

Provider diagnostics are tenant-authorized even though credentials are global. This prevents unauthenticated probing of configured integrations.

## 9. Idempotency, Cache, and Deduplication

- All POST/PATCH commands use the shared `IdempotentCommandService`.
- Request hashes include the canonical route template, normalized body, actor context rules already defined by the foundation, and the Task 3 pipeline version.
- Search cache keys include tenant ID implicitly through the database constraint, normalized query/filters, provider configuration fingerprint without secret material, and pipeline version.
- Cache hits append a zero-credit cached usage record and an audit event.
- Domain effect keys are stable per tenant/job/generation/step to prevent duplicate result writes.
- Provider usage attempt keys also include the shared job attempt number, preserving billable retries without duplicating one attempt during crash recovery.
- Company, contact, and lead deduplication is tenant local. No customer directory data is shared between tenants.
- A provider retry may produce the same upstream entity with a different upstream request ID; domain uniqueness absorbs the duplicate while preserving distinct safe usage attempts.

## 10. Quota and Usage

Add entitlement keys:

- `lead.search`
- `lead.verify`
- `lead.enrich`
- `lead.outreach`

The API reserves configured internal units when accepting a provider job. JobRunner commits on success and releases on terminal failure or cancellation using existing operation-key semantics.

Provider credits are recorded separately from internal entitlement units because external providers have different billing models. Provider usage records are observational and never used as the sole quota ledger.

Search estimation returns:

- selected safe provider labels;
- estimated internal units;
- estimated provider credits where available;
- whether configured policy permits execution;
- no secret, account identifier, raw upstream balance, or authorization data.

## 11. Configuration and Secret Handling

Extend validated Worker configuration for:

- `TRADE_DATA_PROVIDER`
- `IMPORTYETI_API_KEY`, base/search URL, and configured credit cost
- `LEAD_SEARCH_PROVIDER`
- `OUTSCRAPER_API_KEY`
- `LEAD_ENRICHMENT_PROVIDER`
- `APOLLO_API_KEY` and person-enrichment switch
- `EMAIL_VERIFICATION_PROVIDER`
- `EMAIL_VERIFIER_API_KEY` or `ZEROBOUNCE_API_KEY`
- `LEAD_INTELLIGENCE_PROVIDER`
- the existing OpenAI-compatible LLM configuration

Rules:

- API may read non-secret provider selection/readiness configuration, but live provider calls occur in the Worker.
- Worker startup validates configuration for enabled provider modes.
- `mock` is an explicit supported local/test provider mode.
- a live provider selected without its required key fails startup or readiness with a stable configuration code;
- `.env.example` documents names and safe defaults only;
- `.env` remains ignored and is never committed;
- provider status returns booleans and safe labels, never values;
- logging redaction tests cover keys, bearer headers, query parameters, provider response fragments, and nested errors.

## 12. Error and Recovery Semantics

Stable public error families include:

- validation and idempotency conflicts;
- authentication, permission, and tenant failures from the foundation;
- provider not configured;
- provider authentication rejected;
- provider rate limited or credit exhausted;
- provider unavailable or timed out;
- malformed provider response;
- search/lead/action not found;
- quota exceeded;
- job disabled, dead, cancelled, or recovery blocked.

Provider-specific details are retained only as bounded safe metadata. Raw upstream bodies are not returned.

Retry classification:

- timeouts, network interruption, HTTP 429, and most upstream 5xx errors are retriable;
- missing configuration, HTTP 400 request rejection, authentication rejection, malformed terminal responses, and quota exhaustion are not retriable;
- uncertain errors use a bounded retry count and idempotent persistence.

The existing recovery service and reconciler must recognize Task 3 jobs without domain-specific queue shortcuts. Recovery increments the shared job generation; processors use the current generation fence before committing domain results.

## 13. Web Behavior and User Experience

- When no API base URL is configured, an explicit design-preview mode may show demo data.
- When an API base URL is configured, requests use `credentials: "include"` and backend errors stay visible.
- Search submission transitions through accepted, queued, running, succeeded, and failed states.
- Cancellation initially cancels the browser wait only; durable job cancellation is implemented only if the foundation cancellation contract is extended and tested.
- Refreshing the page can reload a search by durable search/job ID.
- Saving a result updates the durable lead pool and does not require a local-storage mirror.
- The Leads page does not combine static fixtures with durable records in a way that can duplicate one company.
- Provider display names are safe product labels; secret/config diagnostics are not exposed in toast messages.

## 14. Testing and Acceptance

### 14.1 Contracts and package boundaries

- strict request/response parsing;
- browser-safe contract imports;
- job and event discriminators;
- no Web imports from API, Worker, database, or server-only provider modules;
- no server handler imports in Vite configuration after migration.

### 14.2 Database and migrations

- PostgreSQL 16 migration applies from an empty database;
- migration readiness and schema assertions include all Task 3 tables, indexes, constraints, and RLS;
- cross-tenant reads return no rows;
- cross-tenant foreign-key writes fail;
- company/contact/lead deduplication is tenant local;
- immutable evidence/history constraints hold;
- search cache and action uniqueness are concurrency safe.

### 14.3 API

- guard order and permission matrix;
- provider status is authenticated and secret safe;
- search acceptance atomically creates domain/job/outbox/audit/quota state;
- identical idempotency requests replay;
- mismatched idempotency payloads conflict;
- cache hits do not reserve provider execution quota;
- lead save/import/stage commands are durable and audited;
- compatibility routes resolve to the canonical domain without duplicate jobs.

### 14.4 Worker

- deterministic Mock pipeline success;
- live-adapter contract tests with stubbed upstream HTTP;
- progress, usage, evidence, and ordered results persistence;
- retries for retriable provider errors;
- terminal failure, quota release, and dead-letter behavior;
- crash after provider response and before commit;
- crash after domain commit and before shared job success;
- recovery generation fencing;
- secret redaction in all failure paths.

### 14.5 Web and end-to-end

- one UI search creates one canonical job;
- queued/running progress renders;
- results load after Worker completion;
- saving a result survives Web/API/Worker restart;
- Leads page reads the durable lead;
- campaign handoff survives refresh;
- connected mode never silently displays demo fallback;
- session expiry and permission denial are handled explicitly.

### 14.6 Regression

Run:

- package typecheck, lint, unit tests, and builds;
- Phase 0 acceptance;
- Phase 1 acceptance;
- Task 3 focused tests rewritten against canonical contracts;
- full workspace CI-equivalent verification.

## 15. Delivery Sequence

Implementation is split into reviewable vertical increments:

1. canonical contracts, Prisma schema/migration, RLS, stores, and database tests;
2. provider interfaces/adapters and validated server configuration;
3. API acceptance/query modules with idempotency, quota, audit, and Outbox;
4. Worker processors, registry wiring, retries, recovery, and provider contract tests;
5. typed API client and Web migration to one canonical search;
6. compatibility routes and removal of Vite Task 3 middleware;
7. end-to-end local Mock-provider acceptance;
8. optional live-provider smoke tests when the user supplies keys;
9. full Phase 0, Phase 1, and Task 3 regression.

Each increment follows test-driven development: add a failing focused test, implement the smallest coherent behavior, run focused verification, then run the relevant broader suite.

## 16. Acceptance Criteria

The integration is complete when:

1. Task 3 connected mode performs no server work inside Vite.
2. One Search-page execution creates one durable canonical search job.
3. API, Worker, and PostgreSQL restart without losing successful searches, leads, actions, usage, or handoffs.
4. Every Task 3 business row is tenant isolated by both guard/service ownership checks and forced PostgreSQL RLS.
5. Provider calls occur only in the Worker and use server-global environment variables.
6. No provider key or authorization material appears in browser output, database snapshots, audit/events, logs, or safe errors.
7. Search and action commands use foundation idempotency, quota, audit, Outbox, retry, dead-letter, recovery, and event mechanisms.
8. Connected production behavior never silently falls back to fabricated results.
9. Local Mock-provider acceptance proves the complete API-to-Worker-to-database path without paid keys.
10. Focused Task 3 tests and the full Phase 0/Phase 1 regression suites pass.

## 17. Deferred Decisions

The following are intentionally deferred and do not block this phase:

- encrypted per-tenant provider credentials and billing ownership;
- external provider webhook ingestion;
- a shared cross-tenant company graph;
- vector search over lead intelligence;
- real campaign scheduling and outbound delivery;
- durable job cancellation beyond existing recovery/state semantics;
- automatic import of browser demo/local-storage records.
