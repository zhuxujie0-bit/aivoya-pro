# Lieying Live Provider Executors Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add explicitly constructed ImportYeti and Outscraper HTTP executors that satisfy the existing shadow discovery provider port without registering or activating live discovery.

**Architecture:** Worker-local provider classes receive credentials, HTTPS endpoints, `fetch`, and a clock through constructor injection. Each class strictly maps an allowlisted durable request into a credential-free GET URL, returns the existing completed/pending result union, and converts failures into a shared sanitized error taxonomy. The production worker registry, Web application, CRM, leads, campaigns, outreach, and sends remain unchanged.

**Tech Stack:** TypeScript 5.9, Node Fetch API, Vitest 4, npm workspaces.

## Global Constraints

- Work only in `/Users/winstonsu/aivoya-pro/.worktrees/lieying-live-discovery-20260810` on `feat/lieying-live-discovery-20260810`.
- Use the approved design in `docs/superpowers/specs/2026-08-11-lieying-live-provider-executors-design.md`.
- Do not modify `apps/worker/src/main.ts`, `apps/worker/src/processors/processor-registry.ts`, or any file under `apps/web/src`.
- Do not add provider polling, timeout/retry/backoff policy, tenant flags, quotas, schedules, live shadow invocation, company resolution, or activation logic.
- Do not place credentials in durable requests, URLs, output, source metadata, errors, logs, fixtures, or committed configuration.
- Preserve the existing request-less D005 shadow path and request-first handoff.
- All production behavior must be written test-first and committed in focused checkpoints.

## File Structure

- `apps/worker/src/discovery/live-discovery-provider-error.ts`: provider-neutral safe error codes, error class, and HTTP status classifier.
- `apps/worker/src/discovery/live-discovery-provider-error.test.ts`: error metadata, status classification, and secret-redaction contract.
- `apps/worker/src/discovery/importyeti-live-discovery-provider.ts`: ImportYeti request validation, URL/header construction, fetch execution, and result mapping.
- `apps/worker/src/discovery/importyeti-live-discovery-provider.test.ts`: ImportYeti behavior and safety coverage.
- `apps/worker/src/discovery/outscraper-live-discovery-provider.ts`: Outscraper request validation, URL/header construction, fetch execution, and result mapping.
- `apps/worker/src/discovery/outscraper-live-discovery-provider.test.ts`: Outscraper behavior and safety coverage.
- `docs/qualification-agent-state.md`: validation record and explicit inactive status.

---

### Task 1: Shared Sanitized Provider Error Contract

**Files:**
- Create: `apps/worker/src/discovery/live-discovery-provider-error.ts`
- Create: `apps/worker/src/discovery/live-discovery-provider-error.test.ts`

**Interfaces:**
- Consumes: `BuyerDiscoveryProviderId` from `buyer-discovery-shadow-orchestrator.ts`.
- Produces: `LiveDiscoveryProviderError`, `LiveDiscoveryProviderErrorCode`, and `classifyLiveProviderStatus(status)` for both provider executors.

- [ ] **Step 1: Write failing error-contract tests**

Cover fixed-code messages, safe public metadata, representative HTTP classifications, and secret absence:

```ts
import { describe, expect, it } from 'vitest'
import {
  classifyLiveProviderStatus,
  LiveDiscoveryProviderError,
} from './live-discovery-provider-error.js'

describe('LiveDiscoveryProviderError', () => {
  it('exposes only fixed safe metadata', () => {
    const error = new LiveDiscoveryProviderError({
      code: 'PROVIDER_RATE_LIMITED',
      providerId: 'outscraper',
      retryable: true,
      statusCode: 429,
    })
    expect(error).toMatchObject({
      name: 'LiveDiscoveryProviderError',
      message: 'PROVIDER_RATE_LIMITED',
      code: 'PROVIDER_RATE_LIMITED',
      providerId: 'outscraper',
      retryable: true,
      statusCode: 429,
    })
    expect(JSON.stringify(error)).not.toContain('api-key-value')
  })

  it.each([
    [401, 'PROVIDER_AUTHENTICATION_FAILED', false],
    [403, 'PROVIDER_AUTHORIZATION_FAILED', false],
    [402, 'PROVIDER_CREDIT_EXHAUSTED', false],
    [429, 'PROVIDER_RATE_LIMITED', true],
    [408, 'PROVIDER_UPSTREAM_FAILED', true],
    [425, 'PROVIDER_UPSTREAM_FAILED', true],
    [503, 'PROVIDER_UPSTREAM_FAILED', true],
    [422, 'PROVIDER_REQUEST_INVALID', false],
    [302, 'PROVIDER_UPSTREAM_FAILED', false],
  ] as const)('classifies HTTP %i', (status, code, retryable) => {
    expect(classifyLiveProviderStatus(status)).toEqual({ code, retryable })
  })
})
```

- [ ] **Step 2: Run the test to verify RED**

Run: `npm test --workspace @aivoya/worker -- live-discovery-provider-error.test.ts`

Expected: FAIL because `live-discovery-provider-error.ts` does not exist.

- [ ] **Step 3: Implement the minimal safe error contract**

Use these exact public types:

```ts
export type LiveDiscoveryProviderErrorCode =
  | 'PROVIDER_CONFIGURATION_INVALID'
  | 'PROVIDER_REQUEST_INVALID'
  | 'PROVIDER_AUTHENTICATION_FAILED'
  | 'PROVIDER_AUTHORIZATION_FAILED'
  | 'PROVIDER_CREDIT_EXHAUSTED'
  | 'PROVIDER_RATE_LIMITED'
  | 'PROVIDER_RESPONSE_INVALID'
  | 'PROVIDER_UPSTREAM_FAILED'

export class LiveDiscoveryProviderError extends Error {
  readonly code: LiveDiscoveryProviderErrorCode
  readonly providerId: BuyerDiscoveryProviderId
  readonly retryable: boolean
  readonly statusCode: number | undefined

  constructor(input: Readonly<{
    code: LiveDiscoveryProviderErrorCode
    providerId: BuyerDiscoveryProviderId
    retryable: boolean
    statusCode?: number
  }>) {
    super(input.code)
    this.name = 'LiveDiscoveryProviderError'
    this.code = input.code
    this.providerId = input.providerId
    this.retryable = input.retryable
    this.statusCode = input.statusCode
  }
}
```

`classifyLiveProviderStatus()` returns authentication for 401, authorization for 403, credit exhaustion for 402, rate limiting for 429, retryable upstream failure for 408/425/5xx, non-retryable request invalid for other 4xx, and non-retryable upstream failure otherwise.

- [ ] **Step 4: Run focused validation**

Run:

- `npm test --workspace @aivoya/worker -- live-discovery-provider-error.test.ts`
- `npm run typecheck --workspace @aivoya/worker`
- `npm run lint --workspace @aivoya/worker`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/worker/src/discovery/live-discovery-provider-error.ts apps/worker/src/discovery/live-discovery-provider-error.test.ts
git commit -m "feat(discovery): add safe live provider errors"
```

---

### Task 2: ImportYeti Live Discovery Executor

**Files:**
- Create: `apps/worker/src/discovery/importyeti-live-discovery-provider.ts`
- Create: `apps/worker/src/discovery/importyeti-live-discovery-provider.test.ts`

**Interfaces:**
- Consumes: `BuyerDiscoveryProviderPort`, `BuyerDiscoveryProviderResult`, `LiveDiscoveryProviderError`, and `classifyLiveProviderStatus()`.
- Produces: `ImportYetiLiveDiscoveryProvider` implementing `BuyerDiscoveryProviderPort` with `providerId = 'importyeti'`.

- [ ] **Step 1: Write failing completed-request tests**

Use an injected fetch double and deterministic clock. Assert the exact request contract:

```ts
const apiKey = 'test-importyeti-key'
const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [{ id: 'buyer-1' }] }), {
  status: 200,
  headers: { 'content-type': 'application/json' },
}))
const provider = new ImportYetiLiveDiscoveryProvider({
  apiKey,
  endpoint: 'https://importyeti.test/v1.0/powerquery/us-import/companies?licensed=true',
  fetch,
  now: () => '2026-08-11T02:00:00.000Z',
})

await expect(provider.execute(executionInput({
  product_description: 'industrial bearings',
  supplier_country: 'China',
  page_size: 20,
  offset: 5,
}))).resolves.toMatchObject({
  state: 'COMPLETED',
  tenantId: TENANT_ID,
  payload: { data: [{ id: 'buyer-1' }] },
  retrievedAt: '2026-08-11T02:00:00.000Z',
  sourceUri: expect.stringContaining('https://importyeti.test/'),
})

const [url, init] = fetch.mock.calls[0]!
expect(String(url)).toContain('licensed=true')
expect(String(url)).toContain('product_description=industrial+bearings')
expect(init).toMatchObject({
  method: 'GET',
  headers: { Accept: 'application/json', IYApiKey: apiKey },
  signal: expect.any(AbortSignal),
})
expect(String(url)).not.toContain(apiKey)
```

Add a defaults case proving `supplier_country=China`, `page_size=25`, and `offset=0` are added only when missing from the configured endpoint.

- [ ] **Step 2: Write failing validation, pending, cancellation, and error tests**

Cover:

- unknown keys, endpoint/header override attempts, empty product description, invalid page size, and non-object requests reject before fetch with `PROVIDER_REQUEST_INVALID`;
- missing/blank key and non-HTTPS endpoint reject before fetch with `PROVIDER_CONFIGURATION_INVALID`;
- HTTP 202 and payload statuses `pending`, `processing`, and `in_progress` return `{ state: 'PENDING', tenantId }`;
- malformed JSON returns `PROVIDER_RESPONSE_INVALID`;
- 401, 429, and 503 use the shared classifier;
- a pre-aborted signal rejects before fetch;
- fetch receives the exact signal;
- non-abort network failure becomes retryable `PROVIDER_UPSTREAM_FAILED`;
- errors, `sourceUri`, and JSON output never contain the API key.

Use a valid execution helper with only credential-free input:

```ts
function executionInput(request: unknown, signal = new AbortController().signal) {
  return {
    tenantId: TENANT_ID,
    providerRequestId: 'iy-request-1',
    requestFingerprint: 'a'.repeat(64),
    requestedAt: '2026-08-11T01:00:00.000Z',
    request,
    signal,
  }
}
```

- [ ] **Step 3: Run tests to verify RED**

Run: `npm test --workspace @aivoya/worker -- importyeti-live-discovery-provider.test.ts`

Expected: FAIL because `ImportYetiLiveDiscoveryProvider` does not exist.

- [ ] **Step 4: Implement strict ImportYeti execution**

Use this constructor and public class shape:

```ts
export interface ImportYetiLiveDiscoveryProviderDependencies {
  apiKey: string
  endpoint?: string
  fetch: typeof globalThis.fetch
  now?: () => string
}

export class ImportYetiLiveDiscoveryProvider implements BuyerDiscoveryProviderPort {
  readonly providerId = 'importyeti' as const
  constructor(private readonly dependencies: ImportYetiLiveDiscoveryProviderDependencies) {}
  async execute(input: Parameters<BuyerDiscoveryProviderPort['execute']>[0]): Promise<BuyerDiscoveryProviderResult> {
    input.signal?.throwIfAborted()
    const configuration = validateImportYetiConfiguration(this.dependencies)
    const request = parseImportYetiRequest(input.request)
    const url = buildImportYetiUrl(configuration.endpoint, request)
    const response = await fetchImportYeti(configuration, url, input.signal)
    if (!response.ok && response.status !== 202) throw statusError('importyeti', response.status)
    const payload = await readImportYetiJson(response)
    if (response.status === 202 || hasPendingStatus(payload)) return { state: 'PENDING', tenantId: input.tenantId }
    return {
      state: 'COMPLETED', tenantId: input.tenantId, payload,
      retrievedAt: (this.dependencies.now ?? (() => new Date().toISOString()))(),
      sourceUri: url.toString(),
      license: IMPORTYETI_LICENSE,
    }
  }
}
```

Define each referenced helper locally in the same file. `validateImportYetiConfiguration()` trims and requires a non-empty key and parses an absolute HTTPS endpoint. `parseImportYetiRequest()` uses a plain-record guard, rejects keys outside the four-field allowlist, and returns the validated/defaulted values. `buildImportYetiUrl()` preserves configured query parameters and sets allowlisted parameters only when missing. `fetchImportYeti()` sends the exact GET headers and signal, rethrows abort errors, and converts every other network exception to a retryable upstream error without attaching a cause. `statusError()` applies the shared classifier. `readImportYetiJson()` parses once and throws `PROVIDER_RESPONSE_INVALID` on failure. `hasPendingStatus()` checks only a top-level string `status` after lowercasing it. Use a fixed `IMPORTYETI_LICENSE` value: `ImportYeti trade-data response; retain normalized buyer evidence according to provider agreement.` A successful payload is returned unchanged.

Network handling must rethrow abort errors and wrap all other fetch failures without retaining the caught error as `cause`.

- [ ] **Step 5: Run focused validation**

Run:

- `npm test --workspace @aivoya/worker -- importyeti-live-discovery-provider.test.ts live-discovery-provider-error.test.ts`
- `npm test --workspace @aivoya/worker -- buyer-discovery-shadow-orchestrator.test.ts`
- `npm run typecheck --workspace @aivoya/worker`
- `npm run lint --workspace @aivoya/worker`

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/worker/src/discovery/importyeti-live-discovery-provider.ts apps/worker/src/discovery/importyeti-live-discovery-provider.test.ts
git commit -m "feat(discovery): add ImportYeti live executor"
```

---

### Task 3: Outscraper Live Discovery Executor

**Files:**
- Create: `apps/worker/src/discovery/outscraper-live-discovery-provider.ts`
- Create: `apps/worker/src/discovery/outscraper-live-discovery-provider.test.ts`

**Interfaces:**
- Consumes: `BuyerDiscoveryProviderPort`, `BuyerDiscoveryProviderResult`, `LiveDiscoveryProviderError`, and `classifyLiveProviderStatus()`.
- Produces: `OutscraperLiveDiscoveryProvider` implementing `BuyerDiscoveryProviderPort` with `providerId = 'outscraper'`.

- [ ] **Step 1: Write failing completed-request tests**

Assert exact request construction and result mapping:

```ts
const apiKey = 'test-outscraper-key'
const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [{ place_id: 'place-1' }] }), {
  status: 200,
  headers: { 'content-type': 'application/json' },
}))
const provider = new OutscraperLiveDiscoveryProvider({
  apiKey,
  endpoint: 'https://outscraper.test/google-maps-search?licensed=true',
  fetch,
  now: () => '2026-08-11T02:00:00.000Z',
})

await expect(provider.execute(executionInput({
  query: 'industrial bearing distributors in United States',
  region: 'US',
  limit: 15,
  fields: ['place_id', 'name', 'site'],
}))).resolves.toMatchObject({
  state: 'COMPLETED',
  tenantId: TENANT_ID,
  payload: { data: [{ place_id: 'place-1' }] },
  retrievedAt: '2026-08-11T02:00:00.000Z',
  sourceUri: expect.stringContaining('https://outscraper.test/'),
})

const [url, init] = fetch.mock.calls[0]!
expect(String(url)).toContain('async=false')
expect(String(url)).toContain('limit=15')
expect(init).toMatchObject({ headers: { 'X-API-KEY': apiKey }, signal: expect.any(AbortSignal) })
expect(String(url)).not.toContain(apiKey)
```

Add a defaults case proving `limit=25`, `async=false`, and the exact default fields are present. Configured query parameters may remain, but `async` is always overwritten to `false`.

- [ ] **Step 2: Write failing validation, pending, cancellation, and error tests**

Cover:

- unknown keys, endpoint/header/async override attempts, empty query, invalid limit, invalid region, duplicate fields, and unsupported fields reject before fetch with `PROVIDER_REQUEST_INVALID`;
- missing/blank key and non-HTTPS endpoint reject with `PROVIDER_CONFIGURATION_INVALID`;
- HTTP 202 and payload statuses `pending`, `processing`, and `in_progress` return `PENDING`;
- malformed JSON returns `PROVIDER_RESPONSE_INVALID`;
- representative HTTP and network failures are sanitized;
- abort behavior matches ImportYeti;
- API keys never occur in URL, result, or serialized error metadata.

The allowed field set is exactly:

```ts
const OUTSCRAPER_FIELDS = [
  'place_id', 'name', 'full_address', 'city', 'state', 'country',
  'site', 'phone', 'type', 'rating', 'reviews',
] as const
```

- [ ] **Step 3: Run tests to verify RED**

Run: `npm test --workspace @aivoya/worker -- outscraper-live-discovery-provider.test.ts`

Expected: FAIL because `OutscraperLiveDiscoveryProvider` does not exist.

- [ ] **Step 4: Implement strict Outscraper execution**

Use this constructor and class shape:

```ts
export interface OutscraperLiveDiscoveryProviderDependencies {
  apiKey: string
  endpoint?: string
  fetch: typeof globalThis.fetch
  now?: () => string
}

export class OutscraperLiveDiscoveryProvider implements BuyerDiscoveryProviderPort {
  readonly providerId = 'outscraper' as const
  constructor(private readonly dependencies: OutscraperLiveDiscoveryProviderDependencies) {}
  async execute(input: Parameters<BuyerDiscoveryProviderPort['execute']>[0]): Promise<BuyerDiscoveryProviderResult> {
    input.signal?.throwIfAborted()
    const configuration = validateOutscraperConfiguration(this.dependencies)
    const request = parseOutscraperRequest(input.request)
    const url = buildOutscraperUrl(configuration.endpoint, request)
    const response = await fetchOutscraper(configuration, url, input.signal)
    if (!response.ok && response.status !== 202) throw statusError('outscraper', response.status)
    const payload = await readOutscraperJson(response)
    if (response.status === 202 || hasPendingStatus(payload)) return { state: 'PENDING', tenantId: input.tenantId }
    return {
      state: 'COMPLETED', tenantId: input.tenantId, payload,
      retrievedAt: (this.dependencies.now ?? (() => new Date().toISOString()))(),
      sourceUri: url.toString(),
      license: OUTSCRAPER_LICENSE,
    }
  }
}
```

Define the referenced helpers locally with the same safe contracts as Task 2, specialized to Outscraper. `parseOutscraperRequest()` rejects keys outside `query`, `region`, `limit`, and `fields`; validates unique supported fields; and applies defaults. `buildOutscraperUrl()` preserves configured unrelated parameters, overwrites `async=false`, and writes the validated query, region, limit, and comma-joined fields. `fetchOutscraper()` sends only `X-API-KEY` plus the signal and uses the same abort/network sanitization rule. `readOutscraperJson()` and `hasPendingStatus()` have the same semantics as their ImportYeti counterparts. Use a fixed `OUTSCRAPER_LICENSE` value: `Outscraper Google Maps API response; retain only normalized fields permitted by provider agreement.` A successful payload is returned unchanged.

- [ ] **Step 5: Run focused validation**

Run:

- `npm test --workspace @aivoya/worker -- outscraper-live-discovery-provider.test.ts live-discovery-provider-error.test.ts`
- `npm test --workspace @aivoya/worker -- buyer-discovery-shadow-orchestrator.test.ts`
- `npm run typecheck --workspace @aivoya/worker`
- `npm run lint --workspace @aivoya/worker`

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/worker/src/discovery/outscraper-live-discovery-provider.ts apps/worker/src/discovery/outscraper-live-discovery-provider.test.ts
git commit -m "feat(discovery): add Outscraper live executor"
```

---

### Task 4: Cross-Provider Regression and Inactive-Scope Gate

**Files:**
- Modify: `docs/qualification-agent-state.md`

**Interfaces:**
- Consumes: both live providers and the shared error contract.
- Produces: verified, documented, explicitly unregistered Step 2 provider capability.

- [ ] **Step 1: Run the combined provider and discovery regression suite**

Run:

- `npm test --workspace @aivoya/worker -- live-discovery-provider-error.test.ts importyeti-live-discovery-provider.test.ts outscraper-live-discovery-provider.test.ts src/discovery buyer-discovery.processor.test.ts`
- `npm test --workspace @aivoya/contracts -- buyer-discovery-request-contracts.test.ts jobs`
- `npm run typecheck --workspace @aivoya/worker`
- `npm run lint --workspace @aivoya/worker`
- `git diff --check`

Expected: PASS.

- [ ] **Step 2: Verify credentials and production actions remain unreachable**

Run:

```bash
rg -n "apiKey|IYApiKey|X-API-KEY" \
  apps/worker/src/discovery/importyeti-live-discovery-provider.ts \
  apps/worker/src/discovery/outscraper-live-discovery-provider.ts
```

Manually verify each hit is limited to constructor configuration and outbound headers. Then run:

```bash
rg -n "ImportYetiLiveDiscoveryProvider|OutscraperLiveDiscoveryProvider" \
  apps/worker/src/main.ts apps/worker/src/processors apps/api packages/database || true
rg -n "createLead|crm|campaign|outreach|send" \
  apps/worker/src/discovery/live-discovery-provider-error.ts \
  apps/worker/src/discovery/importyeti-live-discovery-provider.ts \
  apps/worker/src/discovery/outscraper-live-discovery-provider.ts || true
```

Expected: no registration and no production-action matches.

- [ ] **Step 3: Review the complete branch diff**

Run:

- `git status -sb`
- `git diff --stat 6001695...HEAD`
- `git diff 6001695...HEAD -- apps/worker/src/discovery docs/qualification-agent-state.md`

Confirm no Web source, route, worker bootstrap, processor registry, CRM, lead, campaign, outreach, or send file changed.

- [ ] **Step 4: Update project state**

In `docs/qualification-agent-state.md`:

- mark live discovery item 2 as complete but inactive;
- record exact test/typecheck/lint results;
- retain polling/timeouts, flags, quotas, scheduling, live shadow invocation, tenant validation, company resolution, adapter expansion, and activation reporting as remaining;
- state that neither provider executor is registered and no real provider call was made during tests.

- [ ] **Step 5: Commit documentation**

```bash
git add docs/qualification-agent-state.md
git commit -m "docs(discovery): record live provider executors"
```

---

## Swarm Execution Order

1. Run Task 1 first because both provider tasks consume its exported error contract.
2. After Task 1 passes and is committed, run Tasks 2 and 3 in parallel using separate subagents with non-overlapping files.
3. The primary agent reviews both provider implementations for contract consistency and resolves only integration issues.
4. Run Task 4 centrally so the final evidence and inactive-scope audit cover the combined tree.
