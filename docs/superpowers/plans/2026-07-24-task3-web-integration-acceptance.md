# Task 3 Web Integration and Acceptance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Connect the Task 3 Search, Leads, Settings, and campaign-handoff UI to the canonical durable backend, preserve temporary route compatibility, remove the Vite server bridge, and prove the complete local journey.

**Architecture:** `packages/api-client` is the only connected browser transport. The Search page submits one durable canonical search and follows the shared job until completion. Leads and handoffs reload from PostgreSQL; browser demo data is available only in an explicit disconnected preview mode.

**Tech Stack:** React 19, Vite, TypeScript 5.9, `@aivoya/api-client`, Zod, Vitest, Playwright/browser smoke testing, NestJS compatibility controllers.

## Global Constraints

- Complete the domain-persistence and durable-runtime plans before this plan.
- Connected mode uses `VITE_API_BASE_URL`, `credentials: "include"`, and no silent demo fallback.
- One Search-page execution creates exactly one provider-search job.
- Vite must not read provider secrets or mount Task 3 API middleware.
- Durable leads and handoffs must survive Web/API/Worker restarts.
- Existing visual layout and product copy remain intact unless a state label must reflect queued/running/failed behavior.
- Temporary compatibility routes may translate DTOs but must not execute a second provider pipeline.
- Follow TDD and commit each reviewable task independently.

---

## File Structure

- `packages/api-client/src/lead-intelligence.ts`: canonical Task 3 search, lead, action, readiness, and usage client.
- `packages/api-client/src/task3-client.ts`: composed Task 3 client including shared jobs.
- `packages/api-client/src/index.ts`: exports.
- `packages/api-client/src/task3-client.test.ts`: exact route, cookie, body, and schema tests.
- `apps/web/src/lib/task3/task3-runtime.ts`: explicit connected/preview mode and client construction.
- `apps/web/src/lib/task3/use-lead-search.ts`: durable search state machine and polling.
- `apps/web/src/lib/task3/lead-adapters.ts`: canonical DTO-to-existing-view-model mapping.
- `apps/web/src/pages/Search.tsx`: one canonical search flow.
- `apps/web/src/pages/Leads.tsx`: durable lead list and actions.
- `apps/web/src/pages/Campaigns.tsx`: durable Task 3 handoff section.
- `apps/web/src/components/pages/settings/BuyerIntelligenceProviderSection.tsx`: authenticated safe readiness/diagnostics.
- `apps/api/src/lead-intelligence/task3-compatibility.controller.ts`: temporary legacy URL facade.
- `apps/web/vite.config.ts`: normal frontend-only Vite configuration.
- `scripts/verify-task3.mjs`: Task 3 static and command acceptance gate.
- `docs/backend/task-3-foundation-local-runbook.md`: local setup and validation.
- `.env.example`: safe provider mode/key names.

### Task 1: Typed Task 3 API Client

**Files:**

- Create: `packages/api-client/src/lead-intelligence.ts`
- Create: `packages/api-client/src/task3-client.ts`
- Create: `packages/api-client/src/task3-client.test.ts`
- Modify: `packages/api-client/src/index.ts`

**Interfaces:**

- Produces: `Task3Client` with `searches`, `leads`, `providers`, `usage`, and existing `jobs`.
- Consumes: canonical contracts and generic `ApiClient`.

- [ ] **Step 1: Write failing exact-route tests**

```ts
it('submits one canonical search and reads its durable result', async () => {
  const responses = [
    { searchId: ID, jobId: OTHER_ID, status: 'ACCEPTED', cacheState: 'MISS' },
    {
      id: ID,
      jobId: OTHER_ID,
      query: { query: 'German buyers', limit: 20 },
      status: 'SUCCEEDED',
      resultCount: 0,
      errorCode: null,
      createdAt: NOW,
      startedAt: NOW,
      completedAt: NOW,
    },
    { items: [], nextCursor: null },
  ]
  const fetchImpl = vi.fn(async () => Response.json(responses.shift()))
  const client = createTask3Client(createApiClient({
    baseUrl: 'http://127.0.0.1:3355/api/v1',
    fetchImpl,
  }))
  await client.searches.create({ query: 'German buyers', limit: 20 }, { idempotencyKey: 'search-one' })
  await client.searches.get(ID)
  await client.searches.results(ID)
  expect(fetchImpl.mock.calls.map(([url, init]) => [url, init?.method, init?.credentials])).toEqual([
    ['http://127.0.0.1:3355/api/v1/lead-searches', 'POST', 'include'],
    [`http://127.0.0.1:3355/api/v1/lead-searches/${ID}`, 'GET', 'include'],
    [`http://127.0.0.1:3355/api/v1/lead-searches/${ID}/results`, 'GET', 'include'],
  ])
})
```

- [ ] **Step 2: Run the focused client test**

```bash
npm test --workspace @aivoya/api-client -- --run src/task3-client.test.ts
```

Expected: FAIL because `createTask3Client` does not exist.

- [ ] **Step 3: Implement the exact client surface**

```ts
export interface LeadSearchesClient {
  estimate(body: CreateLeadSearchRequest, options?: RequestControlOptions): Promise<LeadSearchEstimate>
  create(body: CreateLeadSearchRequest, options: CommandOptions): Promise<AcceptedLeadSearch>
  get(id: string, options?: RequestControlOptions): Promise<LeadSearchView>
  results(id: string, options?: RequestControlOptions): Promise<LeadSearchResultPage>
}

export interface LeadsClient {
  list(query?: PageQuery, options?: RequestControlOptions): Promise<LeadPage>
  get(id: string, options?: RequestControlOptions): Promise<LeadDetailView>
  save(searchResultId: string, options: CommandOptions): Promise<LeadView>
  changeStage(id: string, body: ChangeLeadStageRequest, options: CommandOptions): Promise<LeadView>
  verify(id: string, options: CommandOptions): Promise<AcceptedLeadAction>
  tradeProfile(id: string, options: CommandOptions): Promise<AcceptedLeadAction>
  enrich(id: string, options: CommandOptions): Promise<AcceptedLeadAction>
  outreach(id: string, options: CommandOptions): Promise<AcceptedLeadAction>
  campaignHandoff(id: string, options: CommandOptions): Promise<CampaignHandoffView>
}

export interface Task3Client {
  readonly searches: LeadSearchesClient
  readonly leads: LeadsClient
  readonly providers: LeadProvidersClient
  readonly usage: LeadUsageClient
  readonly jobs: JobsClient
}
```

Implement every method with canonical schemas, `requestWithBody`, encoded UUID path segments, and `CommandOptions` for all writes.

- [ ] **Step 4: Run client tests and typecheck**

```bash
npm test --workspace @aivoya/api-client -- --run src/task3-client.test.ts
npm run typecheck --workspace @aivoya/api-client
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/api-client/src/lead-intelligence.ts packages/api-client/src/task3-client.ts packages/api-client/src/task3-client.test.ts packages/api-client/src/index.ts
git commit -m "feat(client): add typed lead intelligence API"
```

### Task 2: Connected Runtime and One-Search State Machine

**Files:**

- Create: `apps/web/src/lib/task3/task3-runtime.ts`
- Create: `apps/web/src/lib/task3/use-lead-search.ts`
- Create: `apps/web/src/lib/task3/use-lead-search.test.tsx`
- Create: `apps/web/src/lib/task3/lead-adapters.ts`
- Create: `apps/web/src/lib/task3/lead-adapters.test.ts`
- Modify: `apps/web/src/pages/Search.tsx`

**Interfaces:**

- Produces: `createTask3Runtime`, `useLeadSearch`, and canonical result adapters.
- Consumes: `Task3Client` and existing Search view models/components.

- [ ] **Step 1: Write the failing one-search state test**

```tsx
it('submits once, polls the shared job, and loads results after success', async () => {
  const client = fakeTask3Client({
    create: vi.fn().mockResolvedValue({
      searchId: ID,
      jobId: OTHER_ID,
      status: 'ACCEPTED',
      cacheState: 'MISS',
    }),
    jobs: [
      jobView({ status: 'QUEUED', progress: 0 }),
      jobView({ status: 'RUNNING', progress: 50 }),
      jobView({ status: 'SUCCEEDED', progress: 100, result: { searchId: ID, resultCount: 2 } }),
    ],
    results: resultPage(2),
  })
  const { result } = renderHook(() => useLeadSearch(client, { pollMs: 1 }))
  await act(() => result.current.start({ query: 'German buyers', limit: 20 }))
  await waitFor(() => expect(result.current.state.status).toBe('succeeded'))
  expect(client.searches.create).toHaveBeenCalledOnce()
  expect(client.searches.results).toHaveBeenCalledWith(ID, expect.anything())
  expect(result.current.state.results).toHaveLength(2)
})
```

- [ ] **Step 2: Run focused Web tests**

```bash
npm test --workspace @aivoya/web -- --run src/lib/task3/use-lead-search.test.tsx src/lib/task3/lead-adapters.test.ts
```

Expected: FAIL because the runtime and hook do not exist.

- [ ] **Step 3: Implement explicit runtime mode**

```ts
export type Task3Runtime =
  | Readonly<{ mode: 'connected'; client: Task3Client }>
  | Readonly<{ mode: 'preview' }>

export function createTask3Runtime(input: {
  apiBaseUrl: string | undefined
  previewEnabled: boolean
  fetchImpl?: typeof fetch
}): Task3Runtime {
  const baseUrl = input.apiBaseUrl?.trim().replace(/\/+$/, '')
  if (baseUrl) {
    return {
      mode: 'connected',
      client: createTask3Client(createApiClient({
        baseUrl,
        ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
      })),
    }
  }
  if (input.previewEnabled) return { mode: 'preview' }
  throw new Error('TASK3_API_BASE_URL_REQUIRED')
}
```

`useLeadSearch` owns `idle | accepting | queued | running | succeeded | failed`. It aborts polling on unmount/new search, polls `jobs.get` with a bounded interval, and loads results only after `SUCCEEDED`. `DEAD`, `CANCELLED`, and `BLOCKED` become explicit failed states.

- [ ] **Step 4: Replace the dual Search flow**

In `Search.tsx`:

- remove the sequential buyer-intelligence prefetch followed by `createSearchLeadJob`;
- invoke one `useLeadSearch.start`;
- map canonical results through `lead-adapters.ts`;
- save with `client.leads.save(searchResultId, { idempotencyKey })`;
- keep existing search/result visual components;
- display backend error codes with safe Chinese messages;
- do not call local-storage buyer save or campaign-handoff functions in connected mode.

- [ ] **Step 5: Run Search tests and Web gates**

```bash
npm test --workspace @aivoya/web -- --run src/lib/task3/use-lead-search.test.tsx src/lib/task3/lead-adapters.test.ts src/pages/Search.test.tsx
npm run typecheck --workspace @aivoya/web
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/web/src/lib/task3 apps/web/src/pages/Search.tsx apps/web/src/pages/Search.test.tsx
git commit -m "feat(web): use one durable lead search"
```

### Task 3: Durable Leads, Provider Settings, and Campaign Handoffs

**Files:**

- Create: `apps/web/src/lib/task3/use-leads.ts`
- Create: `apps/web/src/lib/task3/use-leads.test.tsx`
- Modify: `apps/web/src/pages/Leads.tsx`
- Modify: `apps/web/src/pages/Campaigns.tsx`
- Modify: `apps/web/src/components/pages/settings/BuyerIntelligenceProviderSection.tsx`
- Modify: related focused component tests.

**Interfaces:**

- Produces: database-backed lead list, action refresh, readiness/diagnostic UI, and durable handoff section.
- Consumes: Task 3 client from Task 1 and runtime from Task 2.

- [ ] **Step 1: Write failing refresh-persistence tests**

```tsx
it('renders durable leads without merging duplicate fixture rows', async () => {
  const client = fakeTask3Client({ leads: leadPage([leadView({ id: ID, companyId: OTHER_ID })]) })
  render(<LeadsPage runtime={{ mode: 'connected', client }} />)
  expect(await screen.findByText('Example GmbH')).toBeVisible()
  expect(screen.getAllByText('Example GmbH')).toHaveLength(1)
})

it('shows only safe provider readiness fields', async () => {
  const client = fakeTask3Client({
    readiness: {
      checkedAt: NOW,
      providers: [{ key: 'importyeti', configured: true, mode: 'LIVE' }],
    },
  })
  render(<BuyerIntelligenceProviderSection runtime={{ mode: 'connected', client }} />)
  expect(await screen.findByText(/ImportYeti/)).toBeVisible()
  expect(screen.queryByText(/api[_-]?key|secret|bearer/i)).toBeNull()
})
```

- [ ] **Step 2: Run focused tests**

```bash
npm test --workspace @aivoya/web -- --run src/lib/task3/use-leads.test.tsx src/pages/Leads.test.tsx src/components/pages/settings/BuyerIntelligenceProviderSection.test.tsx
```

Expected: FAIL because pages still use legacy clients, fixtures, or local storage.

- [ ] **Step 3: Implement durable page behavior**

`useLeads` loads cursor pages and exposes:

```ts
export interface UseLeadsResult {
  readonly status: 'loading' | 'ready' | 'error'
  readonly leads: readonly LeadView[]
  readonly errorCode?: string
  refresh(): Promise<void>
  verify(leadId: string): Promise<string>
  changeStage(leadId: string, version: number, stage: LeadStage, reason: string): Promise<void>
  createCampaignHandoff(leadId: string): Promise<CampaignHandoffView>
}
```

Pages use durable rows in connected mode. Preview mode may use existing fixtures but never merges them with connected results. Provider test buttons submit diagnostic jobs and show queued/succeeded/failed state by polling the shared jobs endpoint.

- [ ] **Step 4: Run page tests and Web suite**

```bash
npm test --workspace @aivoya/web
npm run typecheck --workspace @aivoya/web
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/task3/use-leads.ts apps/web/src/lib/task3/use-leads.test.tsx apps/web/src/pages/Leads.tsx apps/web/src/pages/Leads.test.tsx apps/web/src/pages/Campaigns.tsx apps/web/src/components/pages/settings/BuyerIntelligenceProviderSection.tsx apps/web/src/components/pages/settings/BuyerIntelligenceProviderSection.test.tsx
git commit -m "feat(web): load durable leads and handoffs"
```

### Task 4: Compatibility Facade and Vite Server Removal

**Files:**

- Create: `apps/api/src/lead-intelligence/task3-compatibility.controller.ts`
- Create: `apps/api/src/lead-intelligence/task3-compatibility.e2e.test.ts`
- Modify: `apps/api/src/lead-intelligence/lead-intelligence.module.ts`
- Modify: `apps/web/vite.config.ts`
- Delete: `apps/web/src/server/buyer-intelligence-runtime.ts`
- Delete: `apps/web/src/server/search-leads-runtime.ts`
- Delete or move server-only provider/handler tests after coverage exists in provider-sdk/API/Worker.
- Modify: legacy Web client tests so they assert deprecation adapters or remove them when no import remains.

**Interfaces:**

- Produces: temporary `/search-jobs*` and `/buyer-intelligence/*` translation routes.
- Consumes: canonical API service only; it does not import Worker/provider code.

- [ ] **Step 1: Write the no-duplicate compatibility test**

```ts
it('maps both legacy search routes to one canonical cached search', async () => {
  const first = await request(app.getHttpServer()).post('/api/v1/search-jobs')
    .set('Cookie', fixture.cookie)
    .set('Idempotency-Key', 'legacy-search-one')
    .send({ query: 'German buyers', limit: 20 })
    .expect(202)
  const second = await request(app.getHttpServer()).post('/api/v1/buyer-intelligence/searches')
    .set('Cookie', fixture.cookie)
    .set('Idempotency-Key', 'legacy-search-one')
    .send({ query: 'German buyers', maxResults: 20 })
    .expect(202)
  expect(second.body.jobId).toBe(first.body.jobId)
  expect(await admin.backgroundJob.count({ where: { tenantId: fixture.tenantId } })).toBe(1)
})
```

- [ ] **Step 2: Run compatibility test**

```bash
npm run test:integration --workspace @aivoya/api -- --run src/lead-intelligence/task3-compatibility.e2e.test.ts
```

Expected: FAIL with 404 for legacy routes.

- [ ] **Step 3: Implement transport-only compatibility**

Map legacy request bodies into `CreateLeadSearchRequest`, call the canonical service with the same normalized idempotency scope, and translate canonical responses to legacy shapes. Add `Deprecation: true` and a `Link` header pointing to `/api/v1/lead-searches`.

Do not instantiate providers, repositories, fetch handlers, or memory maps in the compatibility controller.

- [ ] **Step 4: Remove Vite middleware**

Reduce `vite.config.ts` imports to frontend plugins and path helpers. The plugin array must be:

```ts
plugins: [inspectAttr(), react(), viteSingleFile()]
```

Delete `buyerIntelligenceApiPlugin`, `toWebRequest`, request-body conversion, and Task 3 runtime imports. Remove server-only Web files only after their behavior is covered by packages/API/Worker tests and `rg` shows no production imports.

- [ ] **Step 5: Run boundary checks**

```bash
rg -n \"src/server|buyerIntelligenceApiPlugin|createSearchLeadsRuntime|createBuyerIntelligenceRuntime\" apps/web/vite.config.ts apps/web/src --glob '!**/*.test.ts'
npm run verify:web
npm test --workspace @aivoya/api -- --run src/lead-intelligence/task3-compatibility.e2e.test.ts
npm test --workspace @aivoya/web
```

Expected: `rg` returns no connected production imports; all verification commands PASS.

- [ ] **Step 6: Commit**

```bash
git add -A apps/api/src/lead-intelligence apps/web/vite.config.ts apps/web/src/server apps/web/src/lib
git commit -m "refactor(task3): retire vite server bridge"
```

### Task 5: Local Runbook and Task 3 Acceptance Command

**Files:**

- Create: `scripts/verify-task3.mjs`
- Create: `scripts/verify-task3.test.mjs`
- Create: `docs/backend/task-3-foundation-local-runbook.md`
- Modify: `.env.example`
- Modify: `package.json`

**Interfaces:**

- Produces: `npm run verify:task3` and exact local setup instructions.
- Consumes: existing Phase 0/Phase 1 verification scripts and Docker Compose services.

- [ ] **Step 1: Write failing verifier contract tests**

```js
test('task3 verifier checks boundary, packages, backend, web, and build', () => {
  const source = readFileSync(new URL('./verify-task3.mjs', import.meta.url), 'utf8')
  for (const required of [
    'verify-task3-boundary',
    '@aivoya/contracts',
    '@aivoya/database',
    '@aivoya/provider-sdk',
    '@aivoya/api',
    '@aivoya/worker',
    '@aivoya/api-client',
    '@aivoya/web',
    'verify:phase-zero',
    'verify:phase-one',
  ]) assert.match(source, new RegExp(required.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')))
})
```

- [ ] **Step 2: Run verifier test**

```bash
node --test scripts/verify-task3.test.mjs
```

Expected: FAIL because the script does not exist.

- [ ] **Step 3: Implement deterministic verifier**

`verify-task3.mjs` runs child processes sequentially, preserves exit codes, terminates spawned processes on signal, and executes:

```text
static Task 3 boundary scanner
contracts/provider/database/API/Worker/API-client/Web focused tests
database/API/Worker integration tests
Web typecheck and build
verify:phase-zero
verify:phase-one
```

Add:

```json
"verify:task3": "node scripts/verify-task3.mjs"
```

- [ ] **Step 4: Document exact local environment**

The runbook must specify:

```dotenv
TRADE_DATA_PROVIDER=mock
LEAD_SEARCH_PROVIDER=mock
LEAD_ENRICHMENT_PROVIDER=mock
EMAIL_VERIFICATION_PROVIDER=mock
LEAD_INTELLIGENCE_PROVIDER=mock
VITE_API_BASE_URL=http://127.0.0.1:3355/api/v1
```

It must list:

```bash
npm run infra:up
npm run db:migrate
npm run db:seed --workspace @aivoya/database
npm run dev:all
npm run verify:task3
```

Document live key names without values and state that API/Worker must be restarted after changing `.env`.

- [ ] **Step 5: Run tests**

```bash
node --test scripts/verify-task3.test.mjs
npm run verify:task3
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add scripts/verify-task3.mjs scripts/verify-task3.test.mjs docs/backend/task-3-foundation-local-runbook.md .env.example package.json
git commit -m "test(task3): add local acceptance gate"
```

### Task 6: Browser Smoke and Full Regression

**Files:**

- Modify: `docs/superpowers/plans/2026-07-24-task3-web-integration-acceptance.md`

**Interfaces:**

- Produces: final evidence that the merged Task 3 user journey is durable.
- Consumes: all three Task 3 implementation plans.

- [ ] **Step 1: Start local Mock environment**

```bash
npm run infra:up
npm run db:migrate
npm run db:seed --workspace @aivoya/database
npm run dev:all
```

Expected: Web listens on `127.0.0.1:3344`, API on `127.0.0.1:3355`, Worker reports started, and readiness succeeds.

- [ ] **Step 2: Execute browser journey**

Load the `browser:control-in-app-browser` skill, open `http://127.0.0.1:3344`, and verify:

1. Development login succeeds.
2. Search page submits “German seat-system buyers”.
3. Only one `POST /api/v1/lead-searches` appears.
4. Progress reaches success and results render.
5. First result is saved to Leads.
6. Page refresh preserves the lead.
7. Outreach job completes and campaign handoff appears.
8. Restart Web/API/Worker without recreating PostgreSQL.
9. Search, lead, usage, and handoff remain visible.
10. Browser network responses and UI contain no provider key values.

- [ ] **Step 3: Run complete automated verification**

```bash
npm run verify:runtime
npm run verify:web
npm run verify:phase-zero
npm run verify:phase-one
npm run verify:task3
npm run lint
npm run typecheck
npm test
npm run build
```

Expected: every command exits `0`.

- [ ] **Step 4: Inspect final repository state**

```bash
git status --short --branch
git diff --check
git log --oneline --decorate -20
```

Expected: no uncommitted source changes, no whitespace errors, and focused Task 3 commits following the three plans.

- [ ] **Step 5: Mark all Task 3 plans complete**

Change completed checkboxes from `[ ]` to `[x]` in all three Task 3 plan files, update the design status to `implemented and verified`, and commit:

```bash
git add docs/superpowers/plans/2026-07-24-task3-domain-persistence.md docs/superpowers/plans/2026-07-24-task3-durable-runtime.md docs/superpowers/plans/2026-07-24-task3-web-integration-acceptance.md docs/superpowers/specs/2026-07-24-task3-lead-intelligence-foundation-integration-design.md
git commit -m "docs: complete task3 foundation integration"
```
