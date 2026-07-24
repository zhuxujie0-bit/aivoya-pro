# Task 3 Buyer Intelligence Runbook

## What Exists Now

The current implementation adds an ImportYeti-powered buyer-intelligence workflow in demo mode.

It works without external API keys:

1. Customer Search turns a plain-language product query into an ImportYeti-style buyer search.
2. Results show explainable buyer cards with import evidence and fit reasons.
3. Buyer details include ImportYeti evidence, Apollo filters, Google queries, LinkedIn search instructions, and outreach angle.
4. Qualified buyers can be saved into Lead Pool.
5. A campaign draft can be generated from the buyer dossier and shown on Campaigns.
6. Settings now shows buyer-intelligence provider readiness and local demo usage.

No frontend code calls ImportYeti, Apollo, Google, or LinkedIn directly.

## Manual Demo Test

Run the app and open:

```text
http://127.0.0.1:3000/#/search
```

Suggested queries:

```text
HVAC distributors in Little Rock Arkansas
industrial bearing importers in Ohio
small household appliance importers in California
industrial fastener distributors in Illinois
auto parts distributors in Michigan
```

Expected flow:

1. Click `生成搜索策略`.
2. Confirm the Search strategy card shows ImportYeti as demo data and Apollo / Google / LinkedIn as manual packages.
3. Click `开始搜索`.
4. Open a buyer with `详情`.
5. Review the buyer-intelligence package.
6. Click `加入线索池并验证`.
7. Click `生成活动草稿`.
8. Open `/#/leads` and confirm buyer-intelligence leads appear.
9. Open `/#/campaigns` and confirm `买家情报待启动活动` appears.
10. Open `/#/settings`, then `买家情报源`, and confirm provider readiness and demo usage are visible.
11. In `买家情报源`, copy `后端接口` and `诊断请求` if you are preparing the backend service.

## Demo Mode

Current safe defaults:

```bash
TRADE_DATA_PROVIDER=mock
CONTACT_DATA_PROVIDER=manual
WEB_RESEARCH_PROVIDER=manual
PROFESSIONAL_NETWORK_PROVIDER=manual
```

Demo mode uses the same frontend workflow and buyer-intelligence services as live mode.
It does not spend external credits.

## Live ImportYeti Activation Later

When a commercial ImportYeti API agreement and key are available, add backend environment variables:

```bash
TRADE_DATA_PROVIDER=importyeti
IMPORTYETI_API_KEY=...
IMPORTYETI_BASE_URL=...
IMPORTYETI_SEARCH_URL=...
IMPORTYETI_DIAGNOSTIC_URL=...
IMPORTYETI_TIMEOUT_MS=15000
IMPORTYETI_MAX_RETRIES=2
IMPORTYETI_CONCURRENCY_LIMIT=3
IMPORTYETI_SEARCH_CREDIT_COST=1
IMPORTYETI_PROFILE_CREDIT_COST=1
IMPORTYETI_SHIPMENT_CREDIT_COST=1
BUYER_INTELLIGENCE_PROVIDER_KILL_SWITCH=false
BUYER_INTELLIGENCE_DAILY_CREDIT_LIMIT=
BUYER_INTELLIGENCE_MONTHLY_CREDIT_LIMIT=
BUYER_INTELLIGENCE_SEARCH_CREDIT_LIMIT=
```

The API key must stay server-side. Do not expose it through `VITE_` variables.

Frontend-safe status flags can be used only to show configuration state:

```bash
VITE_API_BASE_URL=https://your-api.example.com
VITE_TRADE_DATA_PROVIDER=importyeti
VITE_IMPORTYETI_CONFIGURED=true
```

Those frontend flags are not secrets and do not enable direct browser calls.

## Server Provider Execution Layer

Wave 12 adds a server-only provider execution layer at:

```text
apps/web/src/server/buyer-intelligence-provider.ts
```

The backend search route now resolves a provider before executing a buyer search:

- `TRADE_DATA_PROVIDER=mock` or a missing `IMPORTYETI_API_KEY` keeps the same demo buyer-intelligence workflow.
- `TRADE_DATA_PROVIDER=importyeti` plus `IMPORTYETI_API_KEY` uses the live ImportYeti provider path.
- `IMPORTYETI_SEARCH_URL` can override the live search endpoint while the commercial response contract is finalized.
- Live ImportYeti responses are normalized into `NormalizedBuyerResult` and `ProviderUsageRecord` before reaching the UI.
- Provider request IDs and credit usage are preserved in the usage ledger.
- Authentication, rate limit, timeout, and malformed upstream failures are converted into the Task 3 provider error taxonomy.

No browser code receives the ImportYeti API key or raw upstream response.
The current UI continues to read the same normalized search-run shape.

## Usage Preflight And Limits

Wave 13 adds provider usage preflight controls at:

```text
apps/web/src/server/buyer-intelligence-usage-policy.ts
```

The backend can now estimate and guard a buyer search before a provider fetch:

- `POST /api/v1/buyer-intelligence/searches/estimate` returns estimated provider credits and whether execution is allowed.
- `BUYER_INTELLIGENCE_PROVIDER_KILL_SWITCH=true` blocks provider execution before any live fetch.
- `BUYER_INTELLIGENCE_DAILY_CREDIT_LIMIT` blocks new provider calls that would exceed same-day usage.
- `BUYER_INTELLIGENCE_MONTHLY_CREDIT_LIMIT` blocks new provider calls that would exceed same-month usage.
- `BUYER_INTELLIGENCE_SEARCH_CREDIT_LIMIT` blocks a single search estimate that is too expensive.
- Cache hits and idempotency hits still return before policy enforcement because they do not spend provider credits.

Blocked searches return typed provider errors without exposing keys or making upstream calls.

## Buyer Action Endpoints

Wave 14 adds cached buyer-action generation at:

```text
apps/web/src/server/buyer-intelligence-actions.ts
```

The backend can now turn an existing buyer result into the next useful artifacts:

- `POST /api/v1/buyer-intelligence/buyers/:buyerId/load-trade-profile`
  - Builds a normalized trade profile from cached buyer evidence.
  - Includes trade activity, products, supplier concentration, recommendation, risks, and evidence.
- `POST /api/v1/buyer-intelligence/buyers/:buyerId/generate-enrichment-pack`
  - Returns Apollo, Google, and LinkedIn manual packages already tied to the buyer evidence.
  - Records zero-credit usage entries for manual package generation.
- `POST /api/v1/buyer-intelligence/buyers/:buyerId/generate-outreach`
  - Generates evidence-based email, LinkedIn invite, and follow-ups.
  - Separates confirmed facts from inferred context.
  - Explicitly avoids unsupported replacement, budget, or supplier-problem claims.

Generated action payloads are cached in the repository by buyer and action type.
Current Wave 14 behavior does not call external enrichment providers; it reuses normalized search evidence and records zero-credit cached usage.

Wave 15 exposes those backend actions through the frontend API client:

```text
apps/web/src/lib/buyer-intelligence/client.ts
```

The client now has typed calls for:

- `estimateBuyerSearchUsage`
- `loadBuyerTradeProfile`
- `generateBuyerEnrichmentPack`
- `generateBuyerOutreach`
- `createBuyerCampaignHandoff`

Wave 16 adds the campaign-handoff client method so connected deployments can send selected buyer intelligence into the campaign workflow through the backend route instead of relying only on browser local storage.

Wave 17 adds the search-estimate client method so connected deployments can show credits, policy limits, and cache/usage implications before executing a buyer search.

These functions require `VITE_API_BASE_URL` / backend configuration and intentionally do not fabricate local action responses. If no backend API base URL is configured, the current drawer can still use the existing local demo dossier data, but connected buyer actions must go through the server bridge so provider keys and usage records stay server-side.

## Local API Runtime

Wave 18 mounts the backend handler into Vite dev and preview through:

```text
apps/web/src/server/buyer-intelligence-runtime.ts
apps/web/vite.config.ts
```

Local routes are available at:

```text
http://localhost:3000/api/v1/buyer-intelligence/*
```

For same-origin local testing, set:

```bash
VITE_API_BASE_URL=http://localhost:3000
TRADE_DATA_PROVIDER=mock
```

The Vite middleware keeps one in-memory repository per dev/preview server process, so create-search, results, buyer actions, usage, and campaign handoff requests can share state during manual testing. Production still needs a durable backend/runtime deployment with a tenant-scoped repository.

Wave 19 wires Customer Search to the connected client path:

- When `VITE_API_BASE_URL` is set, the page estimates usage before search execution.
- Search results are fetched through the backend API bridge.
- `加入线索池并验证` loads the trade profile and enrichment package before saving the buyer locally for demo continuity.
- `生成首轮触达内容` generates outreach and creates a backend campaign handoff before opening Campaigns.
- When `VITE_API_BASE_URL` is empty, the current local demo behavior remains unchanged.

## Frontend Client Bridge

Wave 10 adds a frontend buyer-intelligence client at:

```text
apps/web/src/lib/buyer-intelligence/client.ts
```

Customer Search now calls this client instead of calling demo fixtures directly.

Behavior:

- If `VITE_API_BASE_URL` is empty, the client runs the local demo workflow.
- If `VITE_API_BASE_URL` is configured, the client calls the backend search API and then loads results from the results endpoint.
- If the backend returns an error, the client falls back to demo mode and returns an explicit warning so the UI can tell the user what happened.
- The client still returns the same normalized `DemoBuyerSearchRun` shape used by the current UI, so the Search, Lead Pool, and Campaign pages do not need a rewrite.

## Backend Repository Boundary

Wave 11 adds a persistence boundary at:

```text
apps/web/src/server/buyer-intelligence-repository.ts
```

The backend handler now depends on `BuyerIntelligenceRepository` instead of direct Maps. The default implementation is still in-memory for local demo mode, but the interface is shaped for a production adapter.

Repository responsibilities:

- Store and reload buyer search records.
- Store idempotency keys and search cache keys.
- Store provider usage records.
- Find a buyer across persisted search results.
- Store campaign handoff payloads generated from buyer intelligence.
- Summarize usage for the provider usage endpoint.

Production mapping still needs a tenant-scoped database adapter for the same interface. Keep API keys, provider request IDs, cache keys, and usage records server-side only.

## Apollo, Google, And LinkedIn

Current behavior:

- Apollo: generates manual contact-filter packages.
- Google: generates manual verification query groups.
- LinkedIn: generates manual Sales Navigator search instructions.

Later live configuration should follow the same backend-only rule:

```bash
CONTACT_DATA_PROVIDER=apollo
APOLLO_API_KEY=...
APOLLO_DIAGNOSTIC_URL=...
WEB_RESEARCH_PROVIDER=<approved-provider>
PROFESSIONAL_NETWORK_PROVIDER=<approved-provider>
```

Do not implement unauthorized LinkedIn scraping.
Do not scrape Google directly without an approved provider.
Do not mark inferred emails as verified.

## Provider Safety Rules

- Provider keys never enter browser bundles.
- Browser code can generate payloads and manual packages, but cannot call live providers.
- Backend provider routes should handle authentication, rate limits, retries, cache keys, and usage records.
- Cache repeated searches before spending external credits.
- Shipment details should load only when requested.
- Errors should use the Task 3 provider error taxonomy from `contracts.ts`.

## Backend API Bridge

This repo is currently a Vite single-page frontend. Wave 9 adds a portable backend request handler at:

```text
apps/web/src/server/buyer-intelligence-api.ts
```

It can be mounted by a future Node, serverless, or edge runtime without changing the current UI. In demo mode it uses the same buyer-intelligence service and fixtures as the frontend, then records search usage in an in-memory store for local testing.

Implemented route contracts:

```text
GET  /api/v1/buyer-intelligence/providers/status
POST /api/v1/buyer-intelligence/providers/importyeti/test
POST /api/v1/buyer-intelligence/providers/apollo/test
POST /api/v1/buyer-intelligence/searches/estimate
POST /api/v1/buyer-intelligence/searches
GET  /api/v1/buyer-intelligence/searches/:searchId/results
GET  /api/v1/buyer-intelligence/buyers/:buyerId
POST /api/v1/buyer-intelligence/buyers/:buyerId/load-trade-profile
POST /api/v1/buyer-intelligence/buyers/:buyerId/generate-enrichment-pack
POST /api/v1/buyer-intelligence/buyers/:buyerId/generate-outreach
POST /api/v1/buyer-intelligence/buyers/:buyerId/campaign-handoff
GET  /api/v1/buyer-intelligence/provider-usage
```

Current handler behavior:

- Accept `Idempotency-Key` on write/diagnostic routes.
- Read live keys only from server environment variables.
- Redact secrets in logs and API responses.
- Record provider usage and cache state for the local handler store.
- Return normalized buyer-intelligence contracts, not raw ImportYeti or Apollo response objects.
- Fall back to demo/mock mode when provider configuration is absent.
- Estimate and enforce configured buyer-intelligence credit limits before new provider calls.
- Cache generated buyer-action payloads so repeated clicks do not create duplicate usage records.
- Test ImportYeti connectivity with `IMPORTYETI_DIAGNOSTIC_URL` or the default `https://data.importyeti.com/v1.0/company/search?page_size=1&name=walmart`.
- Test Apollo connectivity only when `CONTACT_DATA_PROVIDER=apollo`, `APOLLO_API_KEY`, and `APOLLO_DIAGNOSTIC_URL` are configured.

Production mounting still needs tenant-scoped persistence, auth middleware, deployment-specific routing around this handler, and confirmation of licensed ImportYeti endpoint/request-field contracts.

## Current Local Storage Keys

```text
aivoya.buyer-intelligence.lead-pool.v1
aivoya.buyer-intelligence.campaign-handoffs.v1
```

These are for demo continuity only. A production backend should persist the same concepts in tenant-scoped storage.
