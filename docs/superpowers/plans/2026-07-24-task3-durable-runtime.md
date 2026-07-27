# Task 3 Durable API and Worker Runtime Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run every connected Task 3 provider operation through authenticated NestJS commands, the shared Outbox/BullMQ runtime, Worker processors, and durable PostgreSQL results.

**Architecture:** NestJS accepts and queries Task 3 state but never performs provider network calls. Provider adapters and processors run only in the Worker. The existing JobRunner gains typed lifecycle hooks so Task 3 domain state settles atomically with shared job success or terminal failure while Phase 1 behavior remains unchanged.

**Tech Stack:** NestJS, TypeScript 5.9, Zod, Prisma/PostgreSQL, Redis 7, BullMQ, Vitest, Supertest, OpenAI-compatible LLM provider.

## Global Constraints

- Complete `docs/superpowers/plans/2026-07-24-task3-domain-persistence.md` first.
- Provider credentials are server-global environment variables and never enter browser responses, persisted JSON, audit metadata, events, or logs.
- API code writes Outbox rows and never calls `queue.add`.
- All live and Mock provider calls execute in Worker processors.
- Mock mode traverses API, PostgreSQL, Outbox, BullMQ, Worker, and PostgreSQL result reads.
- Missing live-provider configuration is explicit; connected mode never silently falls back to fabricated data.
- Use the existing authentication, tenant, permission, idempotency, quota, audit, retry, dead-letter, recovery, and event primitives.
- Follow TDD and commit each reviewable task independently.

---

## File Structure

- `packages/config/src/node-config.ts`: validated Task 3 provider selection, endpoints, limits, and server-only keys.
- `packages/provider-sdk/src/leads/provider-types.ts`: normalized provider interfaces, candidates, evidence, usage, and errors.
- `packages/provider-sdk/src/leads/mock-lead-providers.ts`: deterministic local/test adapters.
- `packages/provider-sdk/src/leads/importyeti-provider.ts`: trade discovery adapter.
- `packages/provider-sdk/src/leads/outscraper-provider.ts`: company discovery adapter.
- `packages/provider-sdk/src/leads/apollo-provider.ts`: contact enrichment adapter.
- `packages/provider-sdk/src/leads/email-verification-provider.ts`: configured email verifier adapter.
- `packages/provider-sdk/src/leads/provider-http.ts`: bounded HTTP, parsing, redaction, and error mapping.
- `apps/api/src/lead-intelligence/*`: canonical controllers, services, module, error mapping, and API tests.
- `apps/api/src/app.module.ts`: module registration.
- `apps/worker/src/processors/lead-*.processor.ts`: Task 3 job processors.
- `apps/worker/src/processors/job-lifecycle.ts`: typed lifecycle handler contract and registry.
- `apps/worker/src/processors/job-runner.ts`: lifecycle settlement integration.
- `apps/worker/src/processors/processor-registry.ts`: Task 3 processor registration.
- `apps/worker/src/leads/lead-provider-runtime.ts`: Worker-only provider construction.
- `apps/worker/src/testing/worker-integration-fixture.ts`: Task 3 durable job fixture helpers.

### Task 1: Validated Server-Only Provider Configuration

**Files:**

- Modify: `packages/config/src/node-config.ts`
- Modify: `packages/config/src/node-config.test.ts`

**Interfaces:**

- Produces: `NodeConfig['leadProviders']`.
- Consumes: existing `NodeConfig['llm']` for lead intelligence and outreach.

- [ ] **Step 1: Add failing configuration tests**

```ts
it('loads deterministic mock lead providers without paid keys', () => {
  const config = loadNodeConfig(baseEnv({
    TRADE_DATA_PROVIDER: 'mock',
    LEAD_SEARCH_PROVIDER: 'mock',
    LEAD_ENRICHMENT_PROVIDER: 'mock',
    EMAIL_VERIFICATION_PROVIDER: 'mock',
    LEAD_INTELLIGENCE_PROVIDER: 'mock',
  }), 'worker')
  expect(config.leadProviders).toMatchObject({
    tradeData: { mode: 'mock', apiKey: undefined },
    discovery: { mode: 'mock', apiKey: undefined },
    enrichment: { mode: 'mock', apiKey: undefined },
    emailVerification: { mode: 'mock', apiKey: undefined },
    intelligence: { mode: 'mock' },
  })
})

it('rejects a selected live provider without its key', () => {
  expect(() => loadNodeConfig(baseEnv({
    TRADE_DATA_PROVIDER: 'importyeti',
    IMPORTYETI_API_KEY: '',
  }), 'worker')).toThrow('IMPORTYETI_CONFIGURATION_INVALID')
})
```

- [ ] **Step 2: Run the focused config test**

```bash
npm test --workspace @aivoya/config -- --run src/node-config.test.ts
```

Expected: FAIL because `leadProviders` does not exist.

- [ ] **Step 3: Add the exact configuration shape**

```ts
readonly leadProviders: Readonly<{
  tradeData: Readonly<{
    mode: 'mock' | 'importyeti' | 'disabled'
    apiKey: string | undefined
    baseUrl: string
    searchUrl: string
    searchCreditCost: number
  }>
  discovery: Readonly<{
    mode: 'mock' | 'outscraper' | 'disabled'
    apiKey: string | undefined
  }>
  enrichment: Readonly<{
    mode: 'mock' | 'apollo' | 'disabled'
    apiKey: string | undefined
    enablePersonEnrichment: boolean
  }>
  emailVerification: Readonly<{
    mode: 'mock' | 'zerobounce' | 'generic' | 'disabled'
    apiKey: string | undefined
  }>
  intelligence: Readonly<{ mode: 'mock' | 'llm' | 'disabled' }>
}>
```

Parse provider modes with Zod enums, trim optional secrets, require `https:` live base URLs outside test, parse credit cost as a nonnegative integer, and throw stable `*_CONFIGURATION_INVALID` errors for selected live modes missing required values. API and Worker load the same shape; only Worker constructs live adapters.

- [ ] **Step 4: Run config tests and typecheck**

```bash
npm test --workspace @aivoya/config -- --run src/node-config.test.ts
npm run typecheck --workspace @aivoya/config
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/config/src/node-config.ts packages/config/src/node-config.test.ts
git commit -m "feat(config): validate lead provider runtime"
```

### Task 2: Provider Interfaces and Deterministic Mock Pipeline

**Files:**

- Create: `packages/provider-sdk/src/leads/provider-types.ts`
- Create: `packages/provider-sdk/src/leads/mock-lead-providers.ts`
- Create: `packages/provider-sdk/src/leads/mock-lead-providers.test.ts`
- Modify: `packages/provider-sdk/src/provider-adapter.ts`
- Modify: `packages/provider-sdk/src/index.ts`

**Interfaces:**

- Produces: `TradeDataProvider`, `CompanyDiscoveryProvider`, `ContactEnrichmentProvider`, `EmailVerificationProvider`, `LeadIntelligenceProvider`, `LeadProviderError`, and `createMockLeadProviders`.
- Consumes: `ProviderExecutionContext`, extended with `jobId` and `attemptNumber`.

- [ ] **Step 1: Write the failing deterministic pipeline test**

```ts
it('returns stable normalized candidates, evidence, intelligence, and usage', async () => {
  const providers = createMockLeadProviders({ now: () => '2026-07-24T08:00:00.000Z' })
  const context = {
    tenantId: ID,
    requestId: OTHER_ID,
    jobId: THIRD_ID,
    attemptNumber: 1,
    signal: new AbortController().signal,
  }
  const discovery = await providers.tradeData.search({ query: 'seat systems', limit: 2 }, context)
  expect(discovery.candidates).toHaveLength(2)
  expect(discovery.usage).toMatchObject({
    providerKey: 'mock-trade',
    operation: 'search',
    credits: 0,
    totalCallCount: 1,
  })
  const first = discovery.candidates[0]!
  const enrichment = await providers.enrichment.enrich(first, context)
  const intelligence = await providers.intelligence.generate({
    query: 'seat systems',
    company: first,
    contact: enrichment.contact,
    evidence: discovery.evidence,
  }, context)
  expect(intelligence.value.fitSummary).toContain(first.name)
  expect(JSON.stringify({ discovery, enrichment, intelligence })).not.toMatch(/apiKey|authorization/i)
})
```

- [ ] **Step 2: Run the focused provider test**

```bash
npm test --workspace @aivoya/provider-sdk -- --run src/leads/mock-lead-providers.test.ts
```

Expected: FAIL because the provider interfaces do not exist.

- [ ] **Step 3: Define normalized provider contracts**

```ts
export type LeadProviderUsage = Readonly<{
  providerKey: string
  operation: string
  credits: number
  totalCallCount: number
  cachedCallCount: number
  newCallCount: number
  upstreamRequestId?: string
}>

export type CompanyCandidate = Readonly<{
  name: string
  domain?: string
  website?: string
  phone?: string
  address?: string
  country?: string
  state?: string
  city?: string
  category?: string
  rating?: number
  reviewCount?: number
}>

export type ProviderEvidence = Readonly<{
  claim: string
  providerKey: string
  capturedAt: string
  observedAt?: string
  confidence: number
  license: string
}>

export interface TradeDataProvider {
  readonly key: string
  search(
    input: Readonly<{ query: string; limit: number; country?: string }>,
    context: ProviderExecutionContext,
  ): Promise<Readonly<{ candidates: readonly CompanyCandidate[]; evidence: readonly ProviderEvidence[]; usage: LeadProviderUsage }>>
}

export interface ContactEnrichmentProvider {
  readonly key: string
  enrich(
    company: CompanyCandidate,
    context: ProviderExecutionContext,
  ): Promise<Readonly<{ contact: NormalizedContact | null; evidence: readonly ProviderEvidence[]; usage: LeadProviderUsage }>>
}

export class LeadProviderError extends Error {
  constructor(
    readonly code: 'PROVIDER_ABORTED' | 'PROVIDER_TIMEOUT' | 'PROVIDER_AUTHENTICATION_FAILED'
      | 'PROVIDER_THROTTLED' | 'PROVIDER_CREDIT_EXHAUSTED' | 'PROVIDER_UNAVAILABLE'
      | 'PROVIDER_INVALID_RESPONSE' | 'PROVIDER_NOT_CONFIGURED',
    readonly retryable: boolean,
    readonly providerKey: string,
  ) {
    super(code)
    this.name = 'LeadProviderError'
  }
}
```

Define the remaining three interfaces with normalized inputs and results. Implement Mock adapters with fixed fixtures derived from a stable hash of the query; never use random IDs or current wall-clock time without the injected `now`.

Extend `ProviderExecutionContext`:

```ts
readonly jobId?: string
readonly attemptNumber?: number
```

- [ ] **Step 4: Run provider tests**

```bash
npm test --workspace @aivoya/provider-sdk -- --run src/leads/mock-lead-providers.test.ts
npm run typecheck --workspace @aivoya/provider-sdk
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/provider-sdk/src/leads packages/provider-sdk/src/provider-adapter.ts packages/provider-sdk/src/index.ts
git commit -m "feat(provider): add mock lead intelligence pipeline"
```

### Task 3: Live Lead Provider Adapters

**Files:**

- Create: `packages/provider-sdk/src/leads/provider-http.ts`
- Create: `packages/provider-sdk/src/leads/importyeti-provider.ts`
- Create: `packages/provider-sdk/src/leads/outscraper-provider.ts`
- Create: `packages/provider-sdk/src/leads/apollo-provider.ts`
- Create: `packages/provider-sdk/src/leads/email-verification-provider.ts`
- Create: `packages/provider-sdk/src/leads/live-providers.test.ts`
- Modify: `packages/provider-sdk/src/index.ts`

**Interfaces:**

- Produces: concrete adapters implementing Task 2 interfaces.
- Consumes: current mapping behavior from `apps/web/src/server/search-leads-api.ts` and `apps/web/src/server/buyer-intelligence-provider.ts`; source files remain until the Web plan removes the Vite runtime.

- [ ] **Step 1: Write stubbed HTTP contract tests**

```ts
it('maps ImportYeti data without exposing the key in errors', async () => {
  const fetchImpl = vi.fn(async () => Response.json({
    results: [{ company_name: 'Example GmbH', domain: 'example.de', country: 'DE' }],
    request_id: 'upstream-1',
  }))
  const provider = new ImportYetiProvider({
    apiKey: 'secret-import-key',
    searchUrl: 'https://provider.test/search',
    creditCost: 1,
    fetchImpl,
  })
  const result = await provider.search({ query: 'seat systems', limit: 20 }, executionContext())
  expect(result.candidates[0]).toMatchObject({ name: 'Example GmbH', domain: 'example.de' })
  expect(fetchImpl).toHaveBeenCalledOnce()
  expect(JSON.stringify(result)).not.toContain('secret-import-key')
})

it.each([
  [401, 'PROVIDER_AUTHENTICATION_FAILED', false],
  [402, 'PROVIDER_CREDIT_EXHAUSTED', false],
  [429, 'PROVIDER_THROTTLED', true],
  [503, 'PROVIDER_UNAVAILABLE', true],
] as const)('maps HTTP %s to %s', async (status, code, retryable) => {
  const provider = providerWithResponse(new Response('unsafe upstream body', { status }))
  await expect(provider.search({ query: 'buyers', limit: 20 }, executionContext()))
    .rejects.toMatchObject({ code, retryable })
})
```

- [ ] **Step 2: Run live-adapter tests**

```bash
npm test --workspace @aivoya/provider-sdk -- --run src/leads/live-providers.test.ts
```

Expected: FAIL because concrete adapters do not exist.

- [ ] **Step 3: Extract and harden current provider mapping**

Move reusable request/response mapping from the two Web server files into the new adapters. `provider-http.ts` must:

```ts
export async function providerJson<T>(input: {
  providerKey: string
  url: URL
  init: RequestInit
  signal: AbortSignal
  timeoutMs: number
  fetchImpl: typeof fetch
  parse(value: unknown): T
}): Promise<T>
```

It combines the caller signal with `AbortSignal.timeout`, reads at most 2 MiB, parses JSON once, maps status codes to `LeadProviderError`, and never includes URL query strings, headers, or raw response bodies in thrown messages.

Each adapter validates normalized output before returning. Apollo person enrichment is conditional on configuration. Email verification maps provider-specific states into `VERIFIED`, `RISKY`, `UNDELIVERABLE`, or `UNKNOWN`.

- [ ] **Step 4: Run provider package gates**

```bash
npm test --workspace @aivoya/provider-sdk
npm run typecheck --workspace @aivoya/provider-sdk
npm run lint --workspace @aivoya/provider-sdk
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/provider-sdk/src/leads packages/provider-sdk/src/index.ts
git commit -m "feat(provider): add live lead data adapters"
```

### Task 4: Canonical Lead Intelligence API

**Files:**

- Create: `apps/api/src/lead-intelligence/lead-intelligence.controller.ts`
- Create: `apps/api/src/lead-intelligence/lead-intelligence.service.ts`
- Create: `apps/api/src/lead-intelligence/lead-intelligence.module.ts`
- Create: `apps/api/src/lead-intelligence/lead-intelligence.errors.ts`
- Create: `apps/api/src/lead-intelligence/lead-intelligence.e2e.test.ts`
- Modify: `apps/api/src/app.module.ts`

**Interfaces:**

- Produces: canonical routes from Design §7.
- Consumes: contracts and stores from the persistence plan, `NodeConfig['leadProviders']`, and existing auth/idempotency/quota/audit primitives.

- [ ] **Step 1: Write failing API acceptance tests**

```ts
it('accepts and replays one atomic lead search command', async () => {
  const fixture = await seedLeadFixture(app, { permissions: ['lead.manage', 'lead.read', 'job.read'], limit: 10n })
  const first = await request(app.getHttpServer()).post('/api/v1/lead-searches')
    .set('Cookie', fixture.cookie)
    .set('Idempotency-Key', 'lead-search-one')
    .send({ query: 'German seat-system buyers', limit: 20 })
    .expect(202)
  expect(first.body).toMatchObject({
    searchId: expect.any(String),
    jobId: expect.any(String),
    status: 'ACCEPTED',
    cacheState: 'MISS',
  })
  await request(app.getHttpServer()).post('/api/v1/lead-searches')
    .set('Cookie', fixture.cookie)
    .set('Idempotency-Key', 'lead-search-one')
    .send({ query: 'German seat-system buyers', limit: 20 })
    .expect('Idempotency-Replayed', 'true')
    .expect(202)
    .expect(first.body)
  await expect(Promise.all([
    admin.leadSearch.count({ where: { tenantId: fixture.tenantId } }),
    admin.backgroundJob.count({ where: { tenantId: fixture.tenantId } }),
    admin.outboxEvent.count({ where: { tenantId: fixture.tenantId } }),
    admin.auditEvent.count({ where: { tenantId: fixture.tenantId, action: 'LEAD_SEARCH_ACCEPTED' } }),
  ])).resolves.toEqual([1, 1, 1, 1])
})

it('rejects browser-selected providers and enforces lead.manage', async () => {
  const denied = await seedLeadFixture(app, { permissions: ['lead.read'], limit: 10n })
  await request(app.getHttpServer()).post('/api/v1/lead-searches')
    .set('Cookie', denied.cookie)
    .set('Idempotency-Key', 'denied')
    .send({ query: 'buyers', limit: 20 })
    .expect(403)
  const allowed = await seedLeadFixture(app, { permissions: ['lead.manage'], limit: 10n })
  await request(app.getHttpServer()).post('/api/v1/lead-searches')
    .set('Cookie', allowed.cookie)
    .set('Idempotency-Key', 'provider-forbidden')
    .send({ query: 'buyers', limit: 20, providerKey: 'client-choice' })
    .expect(400)
})
```

- [ ] **Step 2: Run the API integration test**

```bash
npm run test:integration --workspace @aivoya/api -- --run src/lead-intelligence/lead-intelligence.e2e.test.ts
```

Expected: FAIL with 404 because the module is not registered.

- [ ] **Step 3: Implement controllers and service boundaries**

Use these controller permission groups:

```ts
@Controller('lead-searches')
@requirePermission('lead.read')
export class LeadSearchesController {}

@Controller('leads')
@requirePermission('lead.read')
export class LeadsController {}

@Controller('provider-status')
@requirePermission('integration.read')
export class LeadProviderStatusController {}

@Controller('provider-usage')
@requirePermission('usage.read')
export class LeadProviderUsageController {}
```

Apply the full existing guard chain to every controller. Add method-level `lead.manage` and `campaign.manage` overrides for commands.

`LeadIntelligenceService.acceptSearch` must use `IdempotentCommandService.execute`, reserve `lead.search`, call `LeadJobStore.createSearch`, append `LEAD_SEARCH_ACCEPTED`, and return `202` with `Location: /api/v1/jobs/:jobId`.

Search/lead queries use `withTenantTransaction`. Provider readiness returns only key, configured boolean, and mode. Provider diagnostics create `lead.provider-diagnostic.v1` jobs; they do not call providers in API.

Register `LeadIntelligenceModule.register(config)` directly in `AppModule` after the authentication imports. Do not put it in the storage-dependent `phaseOneImports` array; Task 3 Mock mode must run when MinIO is disabled.

- [ ] **Step 4: Add canonical query, lead, action, and security tests**

Add concrete cases with this request matrix:

```ts
it('serves durable search results and lead commands inside the active tenant', async () => {
  const fixture = await seedCompletedLeadSearch(app, {
    permissions: ['lead.read', 'lead.manage', 'campaign.manage', 'job.read'],
  })
  await request(app.getHttpServer()).get(`/api/v1/lead-searches/${fixture.searchId}`)
    .set('Cookie', fixture.cookie).expect(200)
    .expect(({ body }) => expect(body).toMatchObject({ id: fixture.searchId, status: 'SUCCEEDED' }))
  const results = await request(app.getHttpServer()).get(`/api/v1/lead-searches/${fixture.searchId}/results`)
    .set('Cookie', fixture.cookie).expect(200)
  const saved = await request(app.getHttpServer()).post('/api/v1/leads')
    .set('Cookie', fixture.cookie).set('Idempotency-Key', 'save-result')
    .send({ searchResultId: results.body.items[0].id }).expect(201)
  await request(app.getHttpServer()).patch(`/api/v1/leads/${saved.body.id}/stage`)
    .set('Cookie', fixture.cookie).set('Idempotency-Key', 'qualify-lead')
    .send({ version: saved.body.version, stage: 'QUALIFIED', reason: 'Verified fit' }).expect(200)
  for (const path of ['verify', 'trade-profile', 'enrichment', 'outreach']) {
    await request(app.getHttpServer()).post(`/api/v1/leads/${saved.body.id}/${path}`)
      .set('Cookie', fixture.cookie).set('Idempotency-Key', `${path}-lead`).expect(202)
  }
})

it('protects provider and usage routes with exact permissions', async () => {
  const integration = await seedLeadFixture(app, { permissions: ['integration.read'], limit: 10n })
  await request(app.getHttpServer()).get('/api/v1/provider-status')
    .set('Cookie', integration.cookie).expect(200)
    .expect(({ body }) => expect(JSON.stringify(body)).not.toMatch(/api.?key|authorization|secret/iu))
  const usageOnly = await seedLeadFixture(app, { permissions: ['usage.read'], limit: 10n })
  await request(app.getHttpServer()).get('/api/v1/provider-usage')
    .set('Cookie', usageOnly.cookie).expect(200)
  await request(app.getHttpServer()).get('/api/v1/provider-status')
    .set('Cookie', usageOnly.cookie).expect(403)
})

it('keeps cross-tenant rows invisible and rejects exhausted quota', async () => {
  const owner = await seedCompletedLeadSearch(app, { permissions: ['lead.read', 'lead.manage'] })
  const other = await seedLeadFixture(app, { permissions: ['lead.read', 'lead.manage'], limit: 0n })
  await request(app.getHttpServer()).get(`/api/v1/lead-searches/${owner.searchId}`)
    .set('Cookie', other.cookie).expect(404)
  await request(app.getHttpServer()).post('/api/v1/lead-searches')
    .set('Cookie', other.cookie).set('Idempotency-Key', 'quota-zero')
    .send({ query: 'buyers', limit: 20 }).expect(409)
    .expect(({ body }) => expect(body).toMatchObject({ code: 'QUOTA_EXCEEDED' }))
})

it('rejects one idempotency key with a changed request', async () => {
  const fixture = await seedLeadFixture(app, { permissions: ['lead.manage'], limit: 10n })
  await request(app.getHttpServer()).post('/api/v1/lead-searches')
    .set('Cookie', fixture.cookie).set('Idempotency-Key', 'same-key')
    .send({ query: 'German buyers', limit: 20 }).expect(202)
  await request(app.getHttpServer()).post('/api/v1/lead-searches')
    .set('Cookie', fixture.cookie).set('Idempotency-Key', 'same-key')
    .send({ query: 'French buyers', limit: 20 }).expect(409)
    .expect(({ body }) => expect(body).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' }))
})
```

Run:

```bash
npm run test:integration --workspace @aivoya/api -- --run src/lead-intelligence/lead-intelligence.e2e.test.ts
npm run typecheck --workspace @aivoya/api
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/lead-intelligence apps/api/src/app.module.ts
git commit -m "feat(api): accept durable lead intelligence commands"
```

### Task 5: Worker Processors and Lifecycle Settlement

**Files:**

- Create: `apps/worker/src/leads/lead-provider-runtime.ts`
- Create: `apps/worker/src/processors/job-lifecycle.ts`
- Create: `apps/worker/src/processors/lead-search.processor.ts`
- Create: `apps/worker/src/processors/lead-action.processor.ts`
- Create: `apps/worker/src/processors/lead-provider-diagnostic.processor.ts`
- Create: `apps/worker/src/processors/lead-search.processor.test.ts`
- Create: `apps/worker/src/processors/lead-search.integration.test.ts`
- Modify: `apps/worker/src/processors/job-processor.ts`
- Modify: `apps/worker/src/processors/job-runner.ts`
- Modify: `apps/worker/src/processors/processor-registry.ts`
- Modify: `apps/worker/src/main.ts`

**Interfaces:**

- Produces: all six Task 3 processor results and `JobLifecycleHandler`.
- Consumes: provider runtime, lead stores, Task 3 job contracts, shared JobRunner.

- [ ] **Step 1: Write failing processor and lifecycle tests**

```ts
it('runs the deterministic search pipeline and commits durable results', async () => {
  const fixture = await createLeadWorkerFixture()
  const job = await fixture.seedQueuedLeadSearch()
  await fixture.runner.run(fixture.bullLeadJob(job, 0))
  expect(await fixture.readJob(job)).toMatchObject({
    status: 'SUCCEEDED',
    result: { searchId: job.searchId, resultCount: 2 },
    progress: 100,
  })
  expect(await fixture.readSearch(job.searchId)).toMatchObject({ status: 'SUCCEEDED', resultCount: 2 })
  expect(await fixture.countUsage(job)).toBeGreaterThan(0)
})

it('settles a terminal provider failure with domain failure and quota release', async () => {
  const fixture = await createLeadWorkerFixture({
    tradeData: failingTradeProvider(new LeadProviderError('PROVIDER_AUTHENTICATION_FAILED', false, 'importyeti')),
  })
  const job = await fixture.seedQueuedLeadSearch()
  await expect(fixture.runner.run(fixture.bullLeadJob(job, 0))).rejects.toBeDefined()
  expect(await fixture.readSearch(job.searchId)).toMatchObject({
    status: 'FAILED',
    errorCode: 'PROVIDER_AUTHENTICATION_FAILED',
  })
  expect(await fixture.readQuota()).toEqual({ used: 0n, reserved: 0n })
  expect(await fixture.countDeadLetters(job)).toBe(1)
})
```

- [ ] **Step 2: Run focused Worker tests**

```bash
npm run test:integration --workspace @aivoya/worker -- --run src/processors/lead-search.integration.test.ts
```

Expected: FAIL because Task 3 processors and fixtures do not exist.

- [ ] **Step 3: Add typed processor results**

Extend `JobProcessorResult` with:

```ts
export type LeadSearchJobProcessorResult = Readonly<{
  type: 'lead.search.v1'
  payload: Readonly<{ searchId: string; resultCount: number }>
}>

export type LeadActionJobProcessorResult = Readonly<{
  type: 'lead.verify.v1' | 'lead.trade-profile.v1' | 'lead.enrich.v1' | 'lead.outreach.v1'
  payload: Readonly<{ actionId: string; leadId: string }>
}>

export type LeadProviderDiagnosticJobProcessorResult = Readonly<{
  type: 'lead.provider-diagnostic.v1'
  payload: Readonly<{ providerKey: string; configured: boolean }>
}>
```

- [ ] **Step 4: Implement lifecycle registry and processors**

Define:

```ts
export interface JobLifecycleHandler {
  recoverCommitted(
    tx: Prisma.TransactionClient,
    input: Readonly<{ tenantId: string; jobId: string; generation: number; type: string }>,
  ): Promise<JobProcessorResult | null>
  settleFailure(
    tx: Prisma.TransactionClient,
    input: Readonly<{ tenantId: string; jobId: string; generation: number; code: string; terminal: boolean }>,
  ): Promise<void>
}
```

Inject `Map<string, JobLifecycleHandler>` into JobRunner. Call `recoverCommitted` before converting an uncertain failure into a retry/dead state. Call `settleFailure` inside the same transaction as terminal shared job settlement.

`LeadSearchProcessor` parses `{ searchId }`, loads the search, marks it running with the execution fence, calls configured providers, reports progress `10/30/50/70/90`, and performs one final domain transaction. It returns only `{ searchId, resultCount }`.

`LeadActionProcessor` handles four action types through an explicit `switch` and returns the exact claimed job type. Diagnostic processor calls provider health with a secret-free result.

Register processors only when `processors` Worker role is active. Mock provider configuration must always register them in development/test.

- [ ] **Step 5: Run Worker unit and integration gates**

```bash
npm test --workspace @aivoya/worker
npm run test:integration --workspace @aivoya/worker -- --run src/processors/lead-search.integration.test.ts
npm run typecheck --workspace @aivoya/worker
```

Expected: PASS, including all pre-existing product-parse and generation recovery tests.

- [ ] **Step 6: Commit**

```bash
git add apps/worker/src/leads apps/worker/src/processors apps/worker/src/main.ts apps/worker/src/testing/worker-integration-fixture.ts
git commit -m "feat(worker): execute durable lead intelligence jobs"
```

### Task 6: Backend Mock End-to-End and Recovery Acceptance

**Files:**

- Create: `apps/api/src/lead-intelligence/lead-intelligence.mock.e2e.test.ts`
- Create: `apps/worker/src/processors/lead-recovery.integration.test.ts`
- Modify: `apps/api/src/phase-one/phase-one-security.e2e.test.ts`

**Interfaces:**

- Produces: verified API-to-Outbox-to-Worker-to-query behavior without paid keys.
- Consumes: all previous tasks in this plan.

- [ ] **Step 1: Add the full durable Mock journey**

```ts
it('persists one complete mock search and lead journey across fresh applications', async () => {
  const accepted = await api.postSearch({
    query: 'German seat-system buyers',
    limit: 20,
    idempotencyKey: 'mock-e2e-search',
  })
  await dispatcher.tick()
  await worker.runQueued(accepted.jobId)
  const search = await api.getSearch(accepted.searchId)
  const results = await api.getSearchResults(accepted.searchId)
  expect(search.status).toBe('SUCCEEDED')
  expect(results.items).toHaveLength(2)
  const lead = await api.saveLead(results.items[0]!.id, 'save-first-result')
  await api.close()
  const restarted = await createLeadApiFixture()
  expect((await restarted.getLead(lead.id)).id).toBe(lead.id)
})
```

- [ ] **Step 2: Add crash-boundary recovery cases**

```ts
it('retries after provider response before domain commit without duplicate business rows', async () => {
  const fixture = await createLeadWorkerFixture({ faultPoint: 'after-provider-before-domain-commit' })
  const job = await fixture.seedQueuedLeadSearch()
  await expect(fixture.runner.run(fixture.bullLeadJob(job, 0))).rejects.toBeDefined()
  await fixture.disableFault()
  await fixture.runner.run(fixture.bullLeadJob(job, 1))
  expect(await fixture.countSearchResults(job.searchId)).toBe(2)
  expect(await fixture.countUsageAttempts(job)).toBe(2)
})

it('recovers a committed domain result before shared job success', async () => {
  const fixture = await createLeadWorkerFixture({ faultPoint: 'after-domain-commit-before-job-success' })
  const job = await fixture.seedQueuedLeadSearch()
  await expect(fixture.runner.run(fixture.bullLeadJob(job, 0))).rejects.toBeDefined()
  await fixture.disableFault()
  await fixture.runner.run(fixture.bullLeadJob(job, 1))
  expect(await fixture.readJob(job)).toMatchObject({ status: 'SUCCEEDED' })
  expect(await fixture.countSearchResults(job.searchId)).toBe(2)
  expect(await fixture.countSearchEvidence(job.searchId)).toBeGreaterThan(0)
  expect(await fixture.readQuota()).toEqual({ used: 1n, reserved: 0n })
})
```

- [ ] **Step 3: Run focused acceptance**

```bash
npm run test:integration --workspace @aivoya/api -- --run src/lead-intelligence/lead-intelligence.mock.e2e.test.ts
npm run test:integration --workspace @aivoya/worker -- --run src/processors/lead-recovery.integration.test.ts
npm run test:integration --workspace @aivoya/api -- --run src/phase-one/phase-one-security.e2e.test.ts
```

Expected: PASS.

- [ ] **Step 4: Run backend regression**

```bash
npm run lint --workspace @aivoya/config
npm run lint --workspace @aivoya/provider-sdk
npm run lint --workspace @aivoya/api
npm run lint --workspace @aivoya/worker
npm run typecheck --workspace @aivoya/config
npm run typecheck --workspace @aivoya/provider-sdk
npm run typecheck --workspace @aivoya/api
npm run typecheck --workspace @aivoya/worker
npm test --workspace @aivoya/provider-sdk
npm test --workspace @aivoya/api
npm test --workspace @aivoya/worker
```

Expected: all commands exit `0`.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/lead-intelligence/lead-intelligence.mock.e2e.test.ts apps/worker/src/processors/lead-recovery.integration.test.ts apps/api/src/phase-one/phase-one-security.e2e.test.ts
git commit -m "test(task3): prove durable lead runtime recovery"
```

### Task 7: Durable Runtime Acceptance Gate

**Files:**

- Modify: `docs/superpowers/plans/2026-07-24-task3-durable-runtime.md`

**Interfaces:**

- Produces: a verified canonical backend for the Web integration plan.
- Consumes: all tasks in the persistence and runtime plans.

- [ ] **Step 1: Run Phase 0 and Phase 1 acceptance**

```bash
npm run verify:phase-zero
npm run verify:phase-one
```

Expected: both acceptance commands exit `0`.

- [ ] **Step 2: Scan server output boundaries**

```bash
rg -n \"IMPORTYETI_API_KEY|OUTSCRAPER_API_KEY|APOLLO_API_KEY|ZEROBOUNCE_API_KEY|EMAIL_VERIFIER_API_KEY|OPENAI_API_KEY\" apps/api/src apps/worker/src packages/database/src packages/contracts/src
```

Expected: keys occur only in Worker/config construction or defensive redaction tests; they do not occur in DTO fields, audit payload construction, event payload construction, or database snapshots.

- [ ] **Step 3: Verify clean focused history**

```bash
git status --short
git log --oneline --decorate -7
```

Expected: no uncommitted source changes.

- [ ] **Step 4: Mark this plan complete**

Change completed checkboxes from `[ ]` to `[x]` and commit:

```bash
git add docs/superpowers/plans/2026-07-24-task3-durable-runtime.md
git commit -m "docs: complete task3 runtime plan"
```
