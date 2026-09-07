# Task 3 Real Data Loop

This file describes the current Task 3 implementation for turning customer search, lead pool, verification, and scoring into a provider-backed data loop.

## What was added

- `POST /api/v1/search-jobs`
  - Runs a customer search through the configured provider chain.
  - Current full live chain is ImportYeti buyer discovery (up to the requested result target) -> Outscraper company verification/top-up -> Apollo contact enrichment (explicitly budgeted) -> optional ZeroBounce email verification -> optional OpenAI evidence interpretation.
  - If ImportYeti is not configured, the route preserves the existing Outscraper / Google Maps search fallback.
  - Default provider is `mock`, so the app remains usable without keys.
- `GET /api/v1/search-jobs/:id`
- `GET /api/v1/search-jobs/:id/results`
- `GET /api/v1/leads`
- `POST /api/v1/leads`
- `POST /api/v1/leads/imports`
- `GET /api/v1/leads/:id`
- `POST /api/v1/leads/:id/verify`
- `POST /api/v1/leads/batch-verify`
- `POST /api/v1/leads/:id/stage`
- `GET /api/v1/provider-usage`

The Vite dev/preview server mounts these routes next to the existing buyer-intelligence routes. Existing UI and routes were not removed.

## Provider configuration

Mock mode:

```bash
LEAD_SEARCH_PROVIDER=mock
LEAD_ENRICHMENT_PROVIDER=manual
EMAIL_VERIFICATION_PROVIDER=manual
```

Full provider chain:

```bash
TRADE_DATA_PROVIDER=importyeti
IMPORTYETI_API_KEY=...
LEAD_SEARCH_PROVIDER=outscraper
OUTSCRAPER_API_KEY=...
OUTSCRAPER_EXPANSION_QUERY_LIMIT=4
OUTSCRAPER_COMPANY_VERIFICATION_LIMIT=10
LEAD_ENRICHMENT_PROVIDER=apollo
APOLLO_API_KEY=...
APOLLO_AUTO_ENRICH_LIMIT=10
EMAIL_VERIFICATION_PROVIDER=zerobounce
ZEROBOUNCE_API_KEY=...
LEAD_INTELLIGENCE_PROVIDER=openai
OPENAI_API_KEY=...
OPENAI_MODEL=gpt-4.1-mini
```

Provider keys stay server-side. Do not expose these through `VITE_` variables.

## Search Orchestration V2 shadow operation

Search Orchestration V2 is evidence collection only. It is deliberately outside
the current Task 3 response and UI contracts: it does not change returned
results, scores, score reasons, location/category, contact details, or the
fields used by existing map markers. It must not add a diagnostics panel, badge,
column, filter, or sort control.

Enable shadow dispatch only when all of these server-side flags are explicitly
set to `true` and a worker endpoint is configured:

```bash
SEARCH_ORCHESTRATION_V2_SHADOW=true
SEARCH_ORCHESTRATION_V2_ALL_PROVIDERS=true
SEARCH_ORCHESTRATION_V2_TELEMETRY=true
SEARCH_ORCHESTRATION_V2_WORKER_URL=https://internal-worker.example
# Optional server-to-server worker credential; never expose with VITE_.
SEARCH_ORCHESTRATION_V2_WORKER_TOKEN=...
```

All three boolean flags are required. This prevents a partial rollout from
silently running an incomplete provider plan. The legacy request finalizes its
normal result first; the V2 run is scheduled asynchronously with that finalized
input and result set. Worker, provider, and telemetry failures are isolated and
must never fail, delay, modify, cache, or persist changes into the legacy
response path.

The V2 worker owns its provider plan and applies the configured provider budgets
before provider calls. It writes only tenant-scoped sidecar telemetry and shadow
evidence (provider outcomes, trade snapshots, resolved companies, and eligible
contact enrichment); it does not write current Task 3 lead, score, or UI data.
Keep provider credentials in the worker/server environment and use mocked or
recorded fixtures for automated tests rather than production credentials.

V2 results are non-customer-visible until a separate explicit activation
approval. That approval must review shadow evidence and provider-budget policy,
define the customer-visible contract and rollout controls, and be implemented
as a new approved activation plan.

`IMPORTYETI_SEARCH_URL` may contain a provider endpoint but must not be used to
silently cap a customer search: the request's result target sets its page size
and starts at offset zero. `OUTSCRAPER_COMPANY_VERIFICATION_LIMIT` and
`APOLLO_AUTO_ENRICH_LIMIT` control the number of companies verified and
contacts enriched automatically per search; remaining real company candidates
can be enriched on demand from the result drawer.

For local-business searches, `OUTSCRAPER_EXPANSION_QUERY_LIMIT` is the total
number of Maps queries, including the strict primary query. Qualified matches
are returned first; additional location-matched Outscraper companies from the
related queries are labeled `待人工核验` and do not trigger automatic enrichment.

OpenAI is not used as a data source. The API first collects normalized provider evidence, then OpenAI can summarize:

- where the company is based
- why the buyer fits the search
- buying likelihood
- evidence supporting the recommendation
- who to contact
- outreach angle
- email, LinkedIn, and WhatsApp drafts

## Frontend flow

On `/#/search`:

1. The existing buyer-intelligence demo flow still works.
2. A new `真实数据闭环` panel runs Task 3 search through `/api/v1/search-jobs`.
3. Each result shows company, location, linked data sources, contact, score, fit summary, buying likelihood, and outreach angle.
4. Search results can be added directly into the lead pool from the same page.

On `/#/leads`:

1. Click `同步真实数据`.
2. The page pulls persisted Task 3 leads from `/api/v1/leads`.
3. Imported leads are mapped into the existing lead table without removing existing demo data.
4. The page also includes an additive Voya lead library import.

## Voya lead library import

Voya's Prisma seed lead model was ported into:

```text
apps/web/src/components/pages/leads/voya-lead-library.ts
```

The imported fields are:

- Company
- Contact
- Email
- Country
- Industry
- Title
- Source
- Verification status
- ICP score
- Stage
- Dedup key

The deterministic Voya generator exposes the full source library count of 100,000 leads. To keep the current browser table responsive, Aivoya renders the first 2,000 mapped leads by default and keeps the generator available for future durable database import.

## Current storage

The local Vite runtime uses an in-memory repository per dev/preview server process. Data persists while the server process is running and resets on restart.

Production should replace the in-memory repository with durable tenant-scoped persistence for:

- `search_jobs`
- `search_sources`
- `companies`
- `contacts`
- `lead_sources`
- `lead_evidence`
- `verification_results`
- `lead_scores`
- `lead_stage_history`
- `lead_imports`
- `dedup_records`

## Manual test

```bash
npm run dev
```

Open:

```text
http://localhost:3000/#/search
```

Test in mock mode:

1. Search `HVAC distributors in Little Rock Arkansas`.
2. Confirm `真实数据闭环` returns a result.
3. Click `入池`.
4. Open `/#/leads`.
5. Click `同步真实数据`.
6. Confirm the saved lead appears in the lead table.

Test missing live config:

```bash
LEAD_SEARCH_PROVIDER=outscraper npm run dev
```

Run the same search. The UI should show a clear missing-config message instead of fabricated success.

Test full chain locally after adding keys to `.env.local`:

```bash
VITE_API_BASE_URL=http://127.0.0.1:3002
TRADE_DATA_PROVIDER=importyeti
LEAD_SEARCH_PROVIDER=outscraper
LEAD_ENRICHMENT_PROVIDER=apollo
EMAIL_VERIFICATION_PROVIDER=zerobounce
LEAD_INTELLIGENCE_PROVIDER=openai
npm run dev -- --host 127.0.0.1 --port 3002
```

Then open:

```text
http://127.0.0.1:3002/#/search
```

Recommended test query:

```text
HVAC distributors in Little Rock Arkansas, need purchasing managers, importer or wholesale buyers
```

## Still needed for full Task 3 completion

- Durable database tables and tenant authorization.
- Real provider usage budgets and per-operation limits.
- Phone verification provider adapter.
- Reverse business/customs evidence verification beyond ImportYeti buyer discovery.
- CSV import error-report download.
- Admin/provider settings UI for Task 3 providers.
- Production backend deployment using the same handler contracts.

### ImportYeti company-profile credits

- The first uncached company open calls `GET /v1.0/company/{slug}` and persists the complete sanitized `data` object.
- Reopening the company, including after a Web restart, reads PostgreSQL and consumes zero ImportYeti credits.
- Age never triggers an automatic refresh.
- “刷新 ImportYeti 数据” requires an explicit one-credit confirmation and an idempotency key.
- Company BOL records are a separate paid dataset and are not fetched by this flow.
