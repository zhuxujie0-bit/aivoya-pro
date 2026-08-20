# Search Orchestration V2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a shadow-only, all-enabled provider search workflow that canonicalizes equivalent queries, gathers company/trade/contact evidence, and measures lead quality without changing the current Task-3 UI or API output.

**Architecture:** The existing Task-3 route remains the client-facing result path. A new server-side shadow bridge converts its request to `SearchIntentV1`, builds provider-specific requests, and invokes a worker-owned all-settled discovery orchestrator for OutScraper, ImportYeti, and Apollo Organizations. The bridge persists append-only diagnostics and computes V2 trade/contact scores; Apollo People and email verification run only for strongly resolved companies. No V2 result is rendered or allowed to delay the legacy result path.

**Tech Stack:** TypeScript, Zod, React/Vite legacy API service, Node worker, Prisma/PostgreSQL canonical discovery store, legacy Prisma/SQLite search store, Vitest.

**Spec:** `docs/superpowers/specs/2026-08-20-search-orchestration-v2-design.md`

## Global Constraints

- Keep `POST /api/v1/search-jobs`, `SearchLeadResult`, Task-3 display mapping, map-marker inputs, legacy result ordering, and legacy displayed scores unchanged during shadow mode.
- Run every enabled discovery provider: OutScraper, ImportYeti, and Apollo Organizations. A provider failure, quota, timeout, or pending poll must not block the other discovery calls or the legacy response.
- Never expose provider credentials, raw secrets, or provider payload fields disallowed by provider licence terms.
- Preserve immutable evidence provenance, tenant isolation, source/request identity, observation times, and `UNKNOWN != FALSE`.
- ImportYeti is a company-level trade-activity source; it never proves a named person has active buying intent.
- Apply supplier-country filters only when explicitly supplied by canonical intent or a campaign profile; no hidden `China` default in V2.
- Detailed BOL retrieval runs only after strong company resolution and within explicit request, page, retry, and credit budgets.
- Add colocated Vitest tests for every server/worker contract change; run focused tests before a task commit.
- Use one isolated worktree and branch per worker; no two workers edit the same file.

---

## File structure and ownership

| File | Responsibility | Owner |
| --- | --- | --- |
| `packages/contracts/src/search-intent-v1.ts` | Zod schema and stable shared types for normalized intent, provider plans, trade snapshots, and diagnostics | Worker 1 |
| `packages/contracts/src/index.ts` | Re-export V2 contracts | Worker 1 |
| `packages/contracts/src/buyer-discovery-request.ts` | Extend provider request IDs safely for Apollo Organization requests | Worker 2 |
| `apps/web/src/lib/search-leads/search-intent.ts` | Deterministic query normalization and taxonomy expansion | Worker 1 |
| `apps/web/src/lib/search-leads/search-intent.test.ts` | Phrase-equivalence, validation, and supplier-country tests | Worker 1 |
| `apps/worker/src/discovery/apollo-organization-live-discovery-provider.ts` | Apollo Organization Search live provider port | Worker 2 |
| `apps/worker/src/discovery/importyeti-company-history-provider.ts` | Bounded ImportYeti company/BOL history provider port | Worker 2 |
| `apps/worker/src/discovery/buyer-discovery-shadow-orchestrator.ts` | All-settled all-provider discovery, partial outcomes, and two-pass ImportYeti handoff | Worker 2 |
| `apps/worker/src/discovery/*test.ts` | Provider and orchestrator behavior tests | Worker 2 |
| `packages/buyer-qualification/src/trade-activity-snapshot.ts` | Deterministic rolling-window trade metrics and confidence | Worker 3 |
| `packages/buyer-qualification/src/trade-activity-snapshot.test.ts` | Shipment identity, windows, product confidence, and unknown-state tests | Worker 3 |
| `packages/database/prisma/schema.prisma` | Append-only V2 search shadow evidence, attempt, resolution, snapshot, and comparison tables | Worker 3 |
| `packages/database/src/discovery/search-orchestration-shadow-store.ts` | Tenant-scoped sidecar persistence port | Worker 3 |
| `packages/database/src/discovery/search-orchestration-shadow-store.test.ts` | Replay, tenant isolation, and evidence-closure tests | Worker 3 |
| `apps/web/src/server/search-orchestration-shadow-service.ts` | Feature-flagged legacy-route bridge; fire-and-forget shadow execution | Orchestrator |
| `apps/web/src/server/search-leads-api.ts` | Call bridge after legacy result creation without modifying legacy response | Orchestrator |
| `apps/web/src/server/search-leads-api.test.ts` | Legacy response compatibility and non-blocking bridge tests | Orchestrator |
| `apps/web/src/components/pages/search/task3-real-data-workflow.test.ts` | Snapshot/contract test for unchanged UI mapper | Orchestrator |

## Task 1: Shared canonical search intent contract

**Files:**
- Create: `packages/contracts/src/search-intent-v1.ts`
- Modify: `packages/contracts/src/index.ts`
- Create: `packages/contracts/src/search-intent-v1.test.ts`

**Interfaces:**
- Consumes: Zod and existing `@aivoya/contracts` export conventions.
- Produces: `searchIntentV1Schema`, `SearchIntentV1`, `providerSearchPlanSchema`, `ProviderSearchPlan`, `tradeActivitySnapshotSchema`, and `TradeActivitySnapshot`.

- [ ] **Step 1: Write failing contract tests**

```ts
import { searchIntentV1Schema } from './search-intent-v1.js'

it('rejects raw-only intent and accepts a validated all-provider intent', () => {
  expect(() => searchIntentV1Schema.parse({ rawQuery: 'chicago tires' })).toThrow()
  expect(searchIntentV1Schema.parse({
    version: 'v1', rawQuery: 'chicago tires', productTerms: ['tires'],
    businessTypes: ['tire_shop'], location: { city: 'Chicago', region: 'Illinois', country: 'US' },
    buyerTypes: [], contactRoles: [], requestedDisplayLimit: 20,
    sourcePolicy: 'all_enabled_required',
  }).productTerms).toEqual(['tires'])
})
```

- [ ] **Step 2: Run the contract test to verify it fails**

Run: `npm test -- --run packages/contracts/src/search-intent-v1.test.ts`

Expected: FAIL because the module and schema do not exist.

- [ ] **Step 3: Implement strict schemas and exports**

```ts
export const searchIntentV1Schema = z.object({
  version: z.literal('v1'), rawQuery: z.string().trim().min(1).max(500),
  productTerms: z.array(z.string().trim().min(1)).min(1).max(12),
  businessTypes: z.array(z.string().trim().min(1)).max(12),
  location: z.object({ city: z.string().trim().min(1).optional(), region: z.string().trim().min(1).optional(), country: z.string().trim().min(2).optional() }).strict().optional(),
  buyerTypes: z.array(z.string().trim().min(1)).max(8),
  contactRoles: z.array(z.string().trim().min(1)).max(12),
  radiusMiles: z.number().int().positive().max(250).optional(),
  requestedDisplayLimit: z.number().int().min(1).max(100),
  sourcePolicy: z.literal('all_enabled_required'),
}).strict()
```

Define `ProviderSearchPlan` with one request per provider ID and a request fingerprint, but no credentials. Define `TradeActivitySnapshot` with `UNKNOWN`-capable metrics and evidence references.

```ts
export const tradeActivitySnapshotSchema = z.object({
  companyId: z.string().uuid(), evaluatedAt: z.string().datetime({ offset: true }),
  lastRelevantShipmentAt: z.string().date().optional(),
  shipmentsLast30Days: z.number().int().nonnegative().optional(),
  shipmentsLast90Days: z.number().int().nonnegative().optional(),
  shipmentsPrior90Days: z.number().int().nonnegative().optional(),
  trend: z.enum(['increasing', 'stable', 'declining', 'unknown']),
  activeBuyingIntent: z.literal('UNKNOWN'), confidence: z.number().min(0).max(1),
  evidenceRefs: z.array(z.string().min(1)).min(1), gaps: z.array(z.string()),
}).strict()
```

- [ ] **Step 4: Run contract tests and package typecheck**

Run: `npm test -- --run packages/contracts/src/search-intent-v1.test.ts && npm run build --workspace @aivoya/contracts`

Expected: PASS.

- [ ] **Step 5: Commit the contract slice**

```bash
git add packages/contracts/src/search-intent-v1.ts packages/contracts/src/search-intent-v1.test.ts packages/contracts/src/index.ts
git commit -m "feat: add canonical search intent contracts"
```

## Task 2: Deterministic canonical parser and provider compilers

**Files:**
- Create: `apps/web/src/lib/search-leads/search-intent.ts`
- Create: `apps/web/src/lib/search-leads/search-intent.test.ts`
- Modify: `apps/web/src/components/pages/search/data.ts:46-87`

**Interfaces:**
- Consumes: `SearchIntentV1`, `SearchJobInput`, controlled product/business taxonomies.
- Produces: `parseSearchIntentV1(query, limit): SearchIntentV1` and `compileProviderSearchPlan(intent): ProviderSearchPlan`.

- [ ] **Step 1: Write failing phrase-equivalence and compiler tests**

```ts
it.each(['chicago tires', 'tire businesses located in chicago'])('normalizes %s identically', (query) => {
  expect(parseSearchIntentV1(query, 20)).toMatchObject({
    productTerms: ['tires'], location: { city: 'Chicago', region: 'Illinois', country: 'US' },
    sourcePolicy: 'all_enabled_required',
  })
})

it('does not put Chicago into an ImportYeti product description', () => {
  const plan = compileProviderSearchPlan(parseSearchIntentV1('tire businesses located in chicago', 20))
  expect(plan.requests.find((item) => item.providerId === 'importyeti')?.request).toMatchObject({ product_description: 'tires' })
})
```

- [ ] **Step 2: Run tests to verify failure**

Run: `npm test -- --run apps/web/src/lib/search-leads/search-intent.test.ts`

Expected: FAIL because the parser/compiler module does not exist.

- [ ] **Step 3: Implement deterministic normalization**

```ts
export function parseSearchIntentV1(rawQuery: string, requestedDisplayLimit: number): SearchIntentV1 {
  const location = resolveKnownLocation(rawQuery)
  const productTerms = normalizeProductTerms(removeLocationAndFillers(rawQuery, location))
  return searchIntentV1Schema.parse({
    version: 'v1', rawQuery, productTerms, businessTypes: businessTypesFor(productTerms),
    location, buyerTypes: inferBuyerTypes(rawQuery), contactRoles: inferContactRoles(rawQuery),
    requestedDisplayLimit, sourcePolicy: 'all_enabled_required',
  })
}
```

Compile OutScraper category/location variants, ImportYeti product terms and optional explicit supplier country, and Apollo Organization keyword/location filters. Preserve raw query only as audit data. Keep `buildTask3SearchInput` externally compatible by deriving its existing fields from the new intent.

- [ ] **Step 4: Add regression tests for existing parser behavior**

Run: `npm test -- --run apps/web/src/lib/search-leads/search-intent.test.ts apps/web/src/components/pages/search/data.test.ts`

Expected: PASS; existing Toronto and buyer-type cases remain valid.

- [ ] **Step 5: Commit the parser/compiler slice**

```bash
git add apps/web/src/lib/search-leads/search-intent.ts apps/web/src/lib/search-leads/search-intent.test.ts apps/web/src/components/pages/search/data.ts
git commit -m "feat: normalize search intent by provider"
```

## Task 3: Provider request contracts and concurrent discovery ports

**Files:**
- Modify: `packages/contracts/src/buyer-discovery-request.ts:25-71`
- Modify: `apps/worker/src/discovery/buyer-discovery-shadow-orchestrator.ts:1-330`
- Create: `apps/worker/src/discovery/apollo-organization-live-discovery-provider.ts`
- Create: `apps/worker/src/discovery/apollo-organization-live-discovery-provider.test.ts`
- Modify: `apps/worker/src/discovery/buyer-discovery-shadow-orchestrator.test.ts`

**Interfaces:**
- Consumes: `ProviderSearchPlan`, safe request schemas, provider security helpers.
- Produces: provider IDs `importyeti | outscraper | apollo_organizations`, `ProviderAttemptOutcome`, and a shadow result that retains completed, pending, and failed provider outcomes independently.

- [ ] **Step 1: Write failing all-enabled concurrency tests**

```ts
it('starts ImportYeti and Apollo while OutScraper is pending', async () => {
  const result = await orchestrator.run(requestWithThreeProviders)
  expect(executedProviderIds).toEqual(expect.arrayContaining(['outscraper', 'importyeti', 'apollo_organizations']))
  expect(result.state).toBe('PARTIAL')
  expect(result.providerOutcomes.find((item) => item.providerId === 'importyeti')?.state).toBe('COMPLETED')
})
```

- [ ] **Step 2: Run the orchestrator test to verify failure**

Run: `npm test -- --run apps/worker/src/discovery/buyer-discovery-shadow-orchestrator.test.ts`

Expected: FAIL because the contract accepts only two providers and pollable OutScraper gates synchronous calls.

- [ ] **Step 3: Extend safe provider-request contracts**

```ts
providerId: z.enum(['importyeti', 'outscraper', 'apollo_organizations'])
```

Update every request identity and durable-execution unique key to include both `providerId` and `providerRequestId`. Reject unrecognized request keys and credential-shaped fields exactly as the existing request schema does.

- [ ] **Step 4: Implement all-settled orchestration and Apollo Organization port**

```ts
const settled = await Promise.allSettled(request.providerRequests.map((providerRequest) =>
  executeProviderRequest(request, providerRequest, this.providers, input.signal)))
const outcomes = settled.map(toProviderAttemptOutcome)
const completed = outcomes.filter(isCompletedOutcome)
```

Map Apollo Organization Search responses into provider-neutral company drafts only. Do not retrieve people, emails, or phone reveals in this port. Record the provider credit/page outcome and sanitize all errors.

- [ ] **Step 5: Run focused worker tests**

Run: `npm test -- --run apps/worker/src/discovery/buyer-discovery-shadow-orchestrator.test.ts apps/worker/src/discovery/apollo-organization-live-discovery-provider.test.ts`

Expected: PASS, including failed/pending/complete combinations and completion-order invariance.

- [ ] **Step 6: Commit the provider-concurrency slice**

```bash
git add packages/contracts/src/buyer-discovery-request.ts apps/worker/src/discovery/buyer-discovery-shadow-orchestrator.ts apps/worker/src/discovery/buyer-discovery-shadow-orchestrator.test.ts apps/worker/src/discovery/apollo-organization-live-discovery-provider.ts apps/worker/src/discovery/apollo-organization-live-discovery-provider.test.ts
git commit -m "feat: run all discovery providers concurrently"
```

## Task 4: Two-pass ImportYeti BOL history and trade-activity scoring

**Files:**
- Create: `apps/worker/src/discovery/importyeti-company-history-provider.ts`
- Create: `apps/worker/src/discovery/importyeti-company-history-provider.test.ts`
- Create: `packages/buyer-qualification/src/trade-activity-snapshot.ts`
- Create: `packages/buyer-qualification/src/trade-activity-snapshot.test.ts`
- Modify: `packages/buyer-qualification/src/index.ts`

**Interfaces:**
- Consumes: strongly resolved ImportYeti company ID, `SearchIntentV1.productTerms`, immutable normalized shipment evidence.
- Produces: `fetchCompanyShipmentHistory(input)`, `computeTradeActivitySnapshot(input)`, and `TradeActivitySnapshot` with evidence IDs and `UNKNOWN` values.

- [ ] **Step 1: Write failing BOL-budget and rolling-window tests**

```ts
it('does not fetch BOL history for an unresolved company', async () => {
  await expect(provider.fetchCompanyShipmentHistory({ importYetiCompanyId: undefined })).resolves.toEqual({ status: 'SKIPPED_UNRESOLVED' })
})

it('classifies repeated recent exact-product shipments as high-confidence increasing activity', () => {
  const snapshot = computeTradeActivitySnapshot({ shipments: fixtureShipments, evaluatedAt: '2026-08-20T00:00:00.000Z' })
  expect(snapshot.shipmentsLast90Days).toBe(4)
  expect(snapshot.trend).toBe('increasing')
  expect(snapshot.activeBuyingIntent).toBe('UNKNOWN')
})
```

- [ ] **Step 2: Run the new tests to verify failure**

Run: `npm test -- --run apps/worker/src/discovery/importyeti-company-history-provider.test.ts packages/buyer-qualification/src/trade-activity-snapshot.test.ts`

Expected: FAIL because the provider and scorer do not exist.

- [ ] **Step 3: Implement bounded history retrieval**

```ts
if (!input.importYetiCompanyId || input.identityConfidence < 0.9) return { status: 'SKIPPED_UNRESOLVED' }
const listedBols = await requestCompanyBols(input.importYetiCompanyId, input.pageBudget)
const details = await Promise.all(listedBols.filter(needsDetail).slice(0, input.detailBudget).map(requestBolDetail))
return { status: 'COMPLETED', listedBols, details }
```

Use an explicit request/page/detail budget and append provider attempts for every request. Use BOL/shipment identity for deduplication. Preserve incomplete fields as evidence gaps.

- [ ] **Step 4: Implement deterministic snapshot scoring**

```ts
const current90 = distinctRelevantShipments(shipments, evaluatedAt, 90)
const prior90 = distinctRelevantShipments(shipments, addDays(evaluatedAt, -90), 90)
return tradeActivitySnapshotSchema.parse({
  lastRelevantShipmentAt: latestDate(current90),
  shipmentsLast30Days: countInWindow(shipments, evaluatedAt, 30),
  shipmentsLast90Days: current90.length,
  shipmentsPrior90Days: prior90.length,
  trend: trendFor(current90.length, prior90.length),
  activeBuyingIntent: 'UNKNOWN', evidenceRefs: uniqueEvidenceRefs(shipments),
})
```

Product matching must rank exact HS/category evidence over normalized description and weak keyword matches. Volume, quantity, and value metrics remain unknown if absent.

- [ ] **Step 5: Run focused history and score tests**

Run: `npm test -- --run apps/worker/src/discovery/importyeti-company-history-provider.test.ts packages/buyer-qualification/src/trade-activity-snapshot.test.ts apps/web/src/server/importyeti-canonical-trade-adapter.test.ts`

Expected: PASS, including duplicate BOL, stale evidence, ambiguous product, and missing-measure cases.

- [ ] **Step 6: Commit the trade-activity slice**

```bash
git add apps/worker/src/discovery/importyeti-company-history-provider.ts apps/worker/src/discovery/importyeti-company-history-provider.test.ts packages/buyer-qualification/src/trade-activity-snapshot.ts packages/buyer-qualification/src/trade-activity-snapshot.test.ts packages/buyer-qualification/src/index.ts
git commit -m "feat: score import trade activity from shipment history"
```

## Task 5: Append-only shadow evidence, resolution, and telemetry store

**Files:**
- Modify: `packages/database/prisma/schema.prisma`
- Create: `packages/database/src/discovery/search-orchestration-shadow-store.ts`
- Create: `packages/database/src/discovery/search-orchestration-shadow-store.test.ts`
- Modify: `packages/database/src/index.ts`

**Interfaces:**
- Consumes: tenant-scoped job identity, provider outcomes, canonical evidence IDs, duplicate decisions, `TradeActivitySnapshot`.
- Produces: `SearchOrchestrationShadowStore.persist(input)` with append-only replay-safe records.

- [ ] **Step 1: Write failing tenant/replay/telemetry tests**

```ts
it('replays the same provider attempt without duplicating evidence', async () => {
  const first = await store.persist(fixture)
  const second = await store.persist(fixture)
  expect(second.replayed).toBe(true)
  expect(await countAttemptsFor(fixture.tenantId)).toBe(3)
})

it('rejects evidence from another tenant', async () => {
  await expect(store.persist({ ...fixture, evidence: [{ ...fixture.evidence[0], tenantId: otherTenantId }] })).rejects.toThrow('tenant')
})
```

- [ ] **Step 2: Run tests to verify failure**

Run: `npm test -- --run packages/database/src/discovery/search-orchestration-shadow-store.test.ts`

Expected: FAIL because the sidecar store and tables do not exist.

- [ ] **Step 3: Add sidecar persistence models and migration**

Create models for a shadow run, append-only provider attempt, raw-evidence reference, entity-resolution decision, trade snapshot, and legacy-comparison result. Every uniqueness key includes tenant ID, shadow run identity, provider ID, and provider request ID where applicable. Generate a new Prisma migration; do not edit an applied migration.

- [ ] **Step 4: Implement replay-safe, tenant-scoped persistence**

```ts
await prisma.$transaction(async (tx) => {
  assertEvidenceClosure(input.tenantId, input.evidence)
  const run = await upsertReplaySafeRun(tx, input)
  await appendProviderAttempts(tx, run.id, input.providerOutcomes)
  await appendResolutionDecisions(tx, run.id, input.resolutionDecisions)
  await appendTradeSnapshots(tx, run.id, input.tradeSnapshots)
  return run
})
```

Store raw-payload hashes and provider references, not secrets. Preserve the existing aggregate `ProviderUsage` API; the sidecar is internal.

- [ ] **Step 5: Run store tests and schema generation**

Run: `npm test -- --run packages/database/src/discovery/search-orchestration-shadow-store.test.ts && npm run db:generate`

Expected: PASS and Prisma client generation succeeds.

- [ ] **Step 6: Commit the evidence/telemetry slice**

```bash
git add packages/database/prisma/schema.prisma packages/database/prisma/migrations packages/database/src/discovery/search-orchestration-shadow-store.ts packages/database/src/discovery/search-orchestration-shadow-store.test.ts packages/database/src/index.ts
git commit -m "feat: persist search orchestration shadow evidence"
```

## Task 6: Legacy-route shadow bridge and contact enrichment sequencing

**Files:**
- Create: `apps/web/src/server/search-orchestration-shadow-service.ts`
- Create: `apps/web/src/server/search-orchestration-shadow-service.test.ts`
- Modify: `apps/web/src/server/search-leads-api.ts:727-951`
- Modify: `apps/web/src/server/search-leads-api.test.ts`

**Interfaces:**
- Consumes: legacy `SearchJobInput`, `SearchIntentV1`, `ProviderSearchPlan`, worker orchestrator port, sidecar store, feature flags.
- Produces: `scheduleSearchOrchestrationShadow(input): void` that returns no client-visible data and never throws into the legacy request path.

- [ ] **Step 1: Write failing legacy-compatibility tests**

```ts
it('returns the same legacy response while scheduling a successful shadow run', async () => {
  const response = await createSearchJobWithShadowEnabled(fixtureRequest)
  expect(await response.json()).toEqual(fixtureLegacyResponse)
  expect(shadowService.schedule).toHaveBeenCalledWith(expect.objectContaining({ intent: expect.any(Object) }))
})

it('returns the legacy response when the shadow provider fails', async () => {
  shadowService.schedule.mockRejectedValueOnce(new Error('provider failed'))
  expect(await createSearchJobWithShadowEnabled(fixtureRequest)).toMatchLegacyFixture()
})
```

- [ ] **Step 2: Run tests to verify failure**

Run: `npm test -- --run apps/web/src/server/search-orchestration-shadow-service.test.ts apps/web/src/server/search-leads-api.test.ts`

Expected: FAIL because the bridge and scheduling seam do not exist.

- [ ] **Step 3: Implement feature flags and non-blocking scheduling**

```ts
if (isEnabled(env.SEARCH_ORCHESTRATION_V2_SHADOW)) {
  void shadowService.schedule({ actor, jobId, legacyInput: parsed.input, legacyResults: results })
    .catch((error) => recordShadowSchedulingFailure(jobId, error))
}
return jsonResponse({ ok: true, job, results })
```

Define server-only flags for shadow execution, all-enabled providers, and telemetry. Schedule only after legacy response data has been finalized; do not await the shadow promise. Use the existing Apollo People enrichment only after V2 entity resolution and keep reveal/phone enrichment gates unchanged.

- [ ] **Step 4: Implement comparison data and bounded Apollo People phase**

```ts
const resolvedCompanies = resolution.companies.filter((company) => company.identityConfidence >= 0.9)
const contacts = await enrichCompaniesWithConcurrency(resolvedCompanies, 6, apolloPeopleProvider)
await shadowStore.persist({ legacyResults, resolvedCompanies, contacts, tradeSnapshots, providerOutcomes })
```

Do not mutate legacy company, contact, lead, source, evidence, score, or verification records from V2. Store comparison deltas in the sidecar only.

- [ ] **Step 5: Run focused bridge tests**

Run: `npm test -- --run apps/web/src/server/search-orchestration-shadow-service.test.ts apps/web/src/server/search-leads-api.test.ts apps/web/src/server/search-leads-runtime.test.ts`

Expected: PASS, including disabled flag, enabled flag, provider error, cache hit, idempotency hit, and no-delay assertions.

- [ ] **Step 6: Commit the route bridge slice**

```bash
git add apps/web/src/server/search-orchestration-shadow-service.ts apps/web/src/server/search-orchestration-shadow-service.test.ts apps/web/src/server/search-leads-api.ts apps/web/src/server/search-leads-api.test.ts
git commit -m "feat: run search orchestration in shadow mode"
```

## Task 7: UI-contract regression suite and integration verification

**Files:**
- Modify: `apps/web/src/components/pages/search/task3-real-data-workflow.test.ts`
- Modify: `apps/web/src/server/search-leads-api.test.ts`
- Modify: `docs/backend/task-3-real-data-loop.md`

**Interfaces:**
- Consumes: fixed legacy API fixtures and the unchanged Task-3 mapping.
- Produces: a reproducible contract suite proving V2 shadow execution cannot alter current UI inputs or API results.

- [ ] **Step 1: Write failing display-mapper equivalence test**

```ts
it('maps a legacy result identically when optional shadow diagnostics are present', () => {
  expect(mapTask3Result({ ...legacyResult, diagnostics: shadowDiagnostics } as never))
    .toEqual(mapTask3Result(legacyResult))
})
```

- [ ] **Step 2: Run the mapper test to verify failure**

Run: `npm test -- --run apps/web/src/components/pages/search/task3-real-data-workflow.test.ts`

Expected: FAIL until the mapper’s public input boundary deliberately ignores additive diagnostics.

- [ ] **Step 3: Add explicit compatibility fixtures without UI redesign**

Keep the result-list and drawer view models unchanged. Add assertions for score values, reasons, company location/category, contact fields, and map-marker-relevant fields. Do not add a diagnostics panel, badge, column, filter, or sort control.

- [ ] **Step 4: Document shadow operational behavior**

Document the flags, provider budget policy, sidecar telemetry, failure isolation, and activation requirements in `docs/backend/task-3-real-data-loop.md`. State that V2 results remain non-customer-visible until explicit activation approval.

- [ ] **Step 5: Run full verification**

Run: `npm test && npm run lint && npm run build && git diff --check`

Expected: PASS. If an external-provider test needs credentials, keep it mocked/recorded and document the skipped live test separately; do not substitute production credentials.

- [ ] **Step 6: Commit compatibility verification and documentation**

```bash
git add apps/web/src/components/pages/search/task3-real-data-workflow.test.ts apps/web/src/server/search-leads-api.test.ts docs/backend/task-3-real-data-loop.md
git commit -m "test: lock search orchestration UI compatibility"
```

## Integration sequence

1. The Terra High orchestrator creates the integration branch and accepts only reviewed worker commits.
2. Worker 1 completes Task 1 then Task 2 in one isolated worktree.
3. Worker 2 starts Task 3 after Task 1’s contract commit is available, then Task 4 after Task 3’s provider types are available.
4. Worker 3 starts Task 5 after Task 1’s snapshot contract is available.
5. The orchestrator executes Task 6 only after Tasks 2–5 pass their focused tests and the contract names match this plan.
6. The orchestrator completes Task 7, runs the full verification suite, reviews the diff for secret exposure and contract drift, and reports all failures honestly.

## Plan self-review

**Spec coverage:** Task 1–2 cover canonicalization and provider-specific phrasing. Task 3 covers all-enabled concurrent discovery and Apollo Organizations. Task 4 covers the two-pass ImportYeti/BOL workflow and truthful trade activity. Task 5 preserves provenance, tenant isolation, dedupe/telemetry sidecars, and replay safety. Task 6 enforces no UI/API behavior change and sequences contacts. Task 7 locks the UI compatibility contract and rollout documentation.

**Consistency:** `SearchIntentV1`, `ProviderSearchPlan`, `TradeActivitySnapshot`, and `scheduleSearchOrchestrationShadow` are defined before subsequent tasks consume them. All provider requests carry provider/request identity and avoid credentials. No task changes a customer-visible V2 result.

**Scope:** The plan ends at shadow-only evidence collection and comparison. Customer-visible V2 scores, priority ordering, new UI diagnostics, CRM writes, and campaign automation require a separate approved activation plan.
