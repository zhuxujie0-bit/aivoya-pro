# Task 3 Buyer Intelligence Implementation Summary

## Built In This Branch

Task 3 adds a demo-ready buyer-intelligence workflow on top of the existing Aivoya UI.

The flow is:

```text
Customer Search
-> ImportYeti-style buyer search
-> AI-style buyer interpretation and scoring
-> Apollo / Google / LinkedIn manual enrichment packages
-> Buyer dossier
-> Save to Lead Pool
-> Generate campaign draft
-> Review in Campaigns
```

The implementation is additive. Existing pages remain in place:

- `/#/search`
- `/#/leads`
- `/#/campaigns`
- `/#/settings`

## Product Behavior

Customer Search now produces buyer-specific results from the user query instead of always falling back to one static industry.

Supported demo scenarios:

- HVAC / air-conditioning distributors
- Industrial bearings
- Small household appliances
- Industrial hardware / fasteners
- Automotive parts

Each buyer result includes:

- Company name and location
- Buyer type
- Opportunity score
- Confidence score
- Import evidence
- Product-fit reasons
- Apollo contact filter package
- Google verification query groups
- LinkedIn / Sales Navigator search package
- Recommended outreach angle

## Handoff Behavior

When a buyer is saved:

- It is persisted to the local demo lead pool.
- Lead Pool shows it as a buyer-intelligence lead.
- Search shows the next step clearly as campaign generation.

When a campaign draft is generated:

- The buyer is also saved to Lead Pool.
- Campaigns shows a buyer-intelligence draft section.
- The draft preserves evidence count, score, channels, recommended messaging, and follow-up count.

## Provider Strategy

Current mode is safe demo/manual mode:

- ImportYeti: demo provider data
- Apollo: manual query package
- Google: manual query package
- LinkedIn: manual search instructions

No browser code makes live provider calls.
No API keys are exposed to the frontend.

The Settings page now includes `买家情报源`, which shows:

- Provider readiness
- Required environment variables
- Demo/live status
- Local demo usage
- Backend-only live API rule
- Future backend API endpoint contracts
- Redacted diagnostics request shape

## Live API Activation Later

Live mode should be activated by backend configuration, not frontend code changes.

ImportYeti:

```bash
TRADE_DATA_PROVIDER=importyeti
IMPORTYETI_API_KEY=...
IMPORTYETI_BASE_URL=...
```

Apollo:

```bash
CONTACT_DATA_PROVIDER=apollo
APOLLO_API_KEY=...
```

Frontend flags may show readiness only:

```bash
VITE_TRADE_DATA_PROVIDER=importyeti
VITE_IMPORTYETI_CONFIGURED=true
VITE_APOLLO_CONFIGURED=true
```

Do not put real API keys in `VITE_` variables.

## API Bridge Contracts

The frontend now has typed route builders for the future backend API:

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

Write and diagnostic requests include an `Idempotency-Key` header.
The diagnostics request redacts configured secrets before display or copy.

Wave 9 adds a portable backend handler for these routes:

```text
apps/web/src/server/buyer-intelligence-api.ts
```

The handler supports provider status, ImportYeti/Apollo diagnostics, idempotent mock buyer searches, search-result reads, buyer dossier lookup, campaign handoff payloads, and provider-usage summaries. It is intentionally framework-neutral because this repository is still a Vite SPA.

Wave 10 adds a frontend client bridge:

```text
apps/web/src/lib/buyer-intelligence/client.ts
```

Customer Search now runs through this client. Empty `VITE_API_BASE_URL` keeps the current local demo workflow. A configured `VITE_API_BASE_URL` makes the page call the backend API contracts first, then fall back to demo data with a warning if the backend is unavailable.

Wave 11 adds a backend persistence boundary:

```text
apps/web/src/server/buyer-intelligence-repository.ts
```

The API handler now uses `BuyerIntelligenceRepository` for searches, cache/idempotency keys, usage records, buyer lookup, and campaign handoff storage. The default adapter remains in-memory for demos; production should replace it with a tenant-scoped database adapter without changing route logic.

Wave 12 adds a server-only provider execution layer:

```text
apps/web/src/server/buyer-intelligence-provider.ts
```

The API search route now resolves mock versus ImportYeti live execution through server configuration. Mock mode still works with no external keys. When `TRADE_DATA_PROVIDER=importyeti`, `IMPORTYETI_API_KEY`, and an optional `IMPORTYETI_SEARCH_URL` are configured, the handler performs the live fetch server-side, normalizes the response into buyer-intelligence contracts, preserves provider request IDs and usage credits, and returns safe typed provider errors on upstream failure.

Wave 13 adds usage preflight and credit controls:

```text
apps/web/src/server/buyer-intelligence-usage-policy.ts
```

The backend can now estimate a buyer search through `POST /api/v1/buyer-intelligence/searches/estimate` without calling the provider, then block new provider calls with `BUYER_INTELLIGENCE_PROVIDER_KILL_SWITCH`, `BUYER_INTELLIGENCE_DAILY_CREDIT_LIMIT`, `BUYER_INTELLIGENCE_MONTHLY_CREDIT_LIMIT`, or `BUYER_INTELLIGENCE_SEARCH_CREDIT_LIMIT`.

Wave 14 adds buyer-action generation:

```text
apps/web/src/server/buyer-intelligence-actions.ts
```

The API can now load a cached trade profile, generate manual Apollo/Google/LinkedIn enrichment packages, and generate evidence-based outreach for a selected buyer. These action payloads are cached by buyer and action type and record zero-credit usage because they reuse existing buyer-intelligence evidence rather than calling live enrichment providers.

Wave 15 wires those actions into the frontend API client:

```text
apps/web/src/lib/buyer-intelligence/client.ts
```

The client now exposes `loadBuyerTradeProfile`, `generateBuyerEnrichmentPack`, and `generateBuyerOutreach`. These calls require a backend API base URL and do not fake connected buyer-action responses in local-only mode.

Wave 16 extends the same client bridge with `createBuyerCampaignHandoff`, so connected deployments can preserve buyer evidence, score, enrichment package, and usage records when handing selected buyers into Campaigns through the backend route.

Wave 17 adds `estimateBuyerSearchUsage`, allowing connected frontends to preflight provider credits and policy limits before starting a buyer search.

Wave 18 adds a local Vite dev/preview runtime:

```text
apps/web/src/server/buyer-intelligence-runtime.ts
apps/web/vite.config.ts
```

`/api/v1/buyer-intelligence/*` is now mounted during local dev and preview with one shared in-memory repository per server process. Set `VITE_API_BASE_URL=http://localhost:3000` and `TRADE_DATA_PROVIDER=mock` to test the connected API workflow locally without external keys.

Wave 19 wires Customer Search into that connected path. With `VITE_API_BASE_URL` configured, search estimates usage before execution, search runs through the backend API bridge, lead verification loads trade profile plus enrichment package, and campaign generation creates outreach plus backend handoff before preserving the existing local demo state.

## Local Demo Storage

Demo continuity uses local storage keys:

```text
aivoya.buyer-intelligence.lead-pool.v1
aivoya.buyer-intelligence.campaign-handoffs.v1
```

Production should move these records into tenant-scoped backend storage.

## Manual Review Path

1. Open `http://127.0.0.1:3000/#/search`.
2. Search: `HVAC distributors in Little Rock Arkansas`.
3. Click `生成搜索策略`.
4. Click `开始搜索`.
5. Click `详情` on a buyer.
6. Click `加入线索池并验证`.
7. Click `生成活动草稿`.
8. Open `/#/leads`.
9. Open `/#/campaigns`.
10. Open `/#/settings` and review `买家情报源`.

## Remaining Work After UI Review

- Mount `apps/web/src/server/buyer-intelligence-api.ts` in the chosen production backend runtime.
- Confirm licensed ImportYeti endpoint paths, request fields, response fields, and display rights before public live deployment.
- Implement a durable `BuyerIntelligenceRepository` adapter for tenant-scoped searches, buyers, evidence, usage, and campaign handoffs.
- Add live Apollo contact enrichment after key setup.
- Add approved web research provider if Google automation is required.
- Add LinkedIn-approved integration only; do not implement unauthorized scraping.

## Known Repo-Wide Lint Debt

Repo-wide `npm run lint` currently fails on pre-existing files unrelated to this Task 3 work, including:

- `apps/web/src/components/pages/agents/AgentGrid.tsx`
- `apps/web/src/components/pages/dashboard/GrowthFunnel.tsx`
- `apps/web/src/components/pages/inbox/AiSuggestionCard.tsx`
- `apps/web/src/components/pages/leads/ImportCsvDialog.tsx`
- `apps/web/src/components/pages/products/ValueGeneratorModal.tsx`
- shared shadcn/ui files
- `apps/web/src/pages/Login.tsx`

Focused lint on Task 3 files passes.
