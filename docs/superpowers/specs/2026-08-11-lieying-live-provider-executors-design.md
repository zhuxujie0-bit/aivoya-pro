# Lieying Live Provider Executors Design

## Goal

Add explicitly constructed, server-only ImportYeti and Outscraper executors that satisfy the existing `BuyerDiscoveryProviderPort` and feed unchanged provider JSON into the D002/D005 shadow normalization pipeline.

This slice supplies real HTTP execution capability but does not register, schedule, activate, or expose it. It must remain incapable of modifying CRM, leads, campaigns, outreach, or sends.

## Scope

### Included

- A worker-local ImportYeti live discovery provider.
- A worker-local Outscraper live discovery provider.
- Constructor-injected credentials, endpoints, and `fetch` implementation.
- Allowlisted translation from durable provider request payloads to vendor query parameters.
- Abort-signal forwarding.
- Completed and pending result mapping into `BuyerDiscoveryProviderResult`.
- Sanitized provider errors for configuration, request validation, authentication, authorization, credit exhaustion, rate limiting, upstream availability, and malformed JSON.
- Unit tests using injected HTTP doubles; tests consume no provider credits.

### Excluded

- Production worker or processor registration.
- Public routes or Web changes.
- Tenant feature flags.
- Rate limits, quotas, or credit settlement.
- Polling an asynchronous provider request.
- Provider-specific timeout/retry/backoff policy.
- Scheduled or recurring discovery.
- New progress or cancellation persistence.
- Live shadow invocation alongside legacy discovery.
- Real-tenant validation.
- Cross-provider company resolution.
- CRM, lead, campaign, outreach, or send integration.

## Existing Boundaries

The executors implement the current worker-owned `BuyerDiscoveryProviderPort`:

```ts
interface BuyerDiscoveryProviderPort {
  providerId: 'importyeti' | 'outscraper'
  execute(input: {
    tenantId: string
    providerRequestId: string
    requestFingerprint: string
    requestedAt: string
    request: unknown
    signal?: AbortSignal
  }): Promise<BuyerDiscoveryProviderResult>
}
```

The durable request already rejects credential-like keys recursively. The live executor must not weaken that rule or accept credentials, authorization headers, or endpoint overrides through `input.request`.

## Architecture

The implementation stays in `apps/worker/src/discovery` beside the shadow orchestrator:

- `importyeti-live-discovery-provider.ts`
- `outscraper-live-discovery-provider.ts`
- `live-discovery-provider-error.ts`

Each provider owns its vendor request mapping. The shared error module contains only the provider-neutral sanitized error type and HTTP-status classification; it does not become a generic HTTP framework.

The executors are constructed explicitly by tests or future inactive composition code. This slice does not export a default production registry and does not modify `main.ts` or `processor-registry.ts`.

## Configuration

### ImportYeti

Constructor dependencies:

```ts
{
  apiKey: string
  endpoint?: string
  fetch: typeof globalThis.fetch
}
```

The default endpoint matches the repository's existing live server contract:

```text
https://data.importyeti.com/v1.0/powerquery/us-import/companies
```

The API key is sent only in the `IYApiKey` request header. The request also sends `Accept: application/json`.

### Outscraper

Constructor dependencies use the same shape. The default endpoint is:

```text
https://api.outscraper.cloud/google-maps-search
```

The API key is sent only in the `X-API-KEY` request header. The executor always sets `async=false` in this slice. A provider may still respond asynchronously; that response maps to `PENDING` and is not polled here.

### Endpoint rules

Configured endpoints must be absolute HTTPS URLs. Credentials must never be interpolated into URLs. Tests use HTTPS `.test` endpoints.

## Request Mapping

Both executors validate `input.request` as a strict plain JSON object before any fetch. Unknown fields are rejected rather than forwarded.

### ImportYeti allowlist

- `product_description`: non-empty string.
- `supplier_country`: optional non-empty string; defaults to `China` to preserve the established repository contract.
- `page_size`: optional integer from 1 through 100; defaults to 25.
- `offset`: optional nonnegative integer; defaults to 0.

### Outscraper allowlist

- `query`: non-empty string.
- `region`: optional non-empty string.
- `limit`: optional integer from 1 through 100; defaults to 25.
- `fields`: optional array of unique allowlisted Google Maps field names. When absent, use the repository's existing normalized-field selection: `place_id`, `name`, `full_address`, `city`, `state`, `country`, `site`, `phone`, `type`, `rating`, and `reviews`.

The following cannot come from durable request payloads:

- API keys or headers.
- Endpoint or base URL.
- HTTP method.
- Async mode.
- Timeout or retry policy.

## Execution Flow

1. Reject an already-aborted signal before validation or fetch.
2. Validate the configured credential and HTTPS endpoint.
3. Strictly validate the provider request object.
4. Build a GET URL from allowlisted fields.
5. Execute the injected fetch with the caller's abort signal.
6. Read and parse one JSON response body.
7. Map provider pending responses to `{ state: 'PENDING', tenantId }`.
8. Map successful responses to `{ state: 'COMPLETED', tenantId, payload, retrievedAt, sourceUri, license }`.
9. Throw a sanitized provider error for unsuccessful or malformed responses.

`retrievedAt` comes from an injected clock so tests and canonical run construction remain deterministic. `sourceUri` contains the credential-free request URL. The license string is fixed provider metadata, never response-derived prose.

## Pending Semantics

A response is pending when either condition is true:

- HTTP status is `202`; or
- the top-level parsed payload exposes a case-insensitive status value of `pending`, `processing`, or `in_progress`.

Pending responses do not expose their payload to canonical adapters and do not persist a partial graph. Polling that provider request is the next dedicated slice.

## Error Model

`LiveDiscoveryProviderError` contains safe machine-readable fields:

```ts
{
  code:
    | 'PROVIDER_CONFIGURATION_INVALID'
    | 'PROVIDER_REQUEST_INVALID'
    | 'PROVIDER_AUTHENTICATION_FAILED'
    | 'PROVIDER_AUTHORIZATION_FAILED'
    | 'PROVIDER_CREDIT_EXHAUSTED'
    | 'PROVIDER_RATE_LIMITED'
    | 'PROVIDER_RESPONSE_INVALID'
    | 'PROVIDER_UPSTREAM_FAILED'
  providerId: 'importyeti' | 'outscraper'
  retryable: boolean
  statusCode?: number
}
```

Messages are fixed codes. Errors never include credentials, request headers, full response bodies, provider request payloads, or upstream error text.

HTTP classification:

- `401` → authentication, non-retryable.
- `403` → authorization, non-retryable.
- `402` → credit exhausted, non-retryable.
- `429` → rate limited, retryable.
- `408`, `425`, and `5xx` → upstream failure, retryable.
- Other `4xx` → request invalid, non-retryable.
- Other non-success statuses → upstream failure, non-retryable.
- Invalid JSON on a successful or pending response → response invalid, non-retryable.
- Network errors propagate only when they are abort errors; other network failures are wrapped as retryable upstream failures.

## Data and Security Properties

- Durable jobs still carry only the discovery request UUID.
- Durable provider requests remain credential-free.
- Credentials live only in explicitly injected server configuration.
- No browser or Web module imports the executors.
- No response is normalized into CRM or outreach state.
- Provider JSON remains raw evidence input; existing canonical adapters decide which explicit facts are supportable.
- No raw response is logged by these executors.

## Testing

Each provider receives test-first coverage for:

- exact URL/query/header construction;
- configured endpoint overrides;
- completed response mapping and deterministic retrieval time;
- abort forwarding and pre-abort rejection;
- `202` and payload-status pending mapping;
- strict request validation and unknown-field rejection before fetch;
- malformed JSON;
- representative HTTP error classification;
- network failure sanitization;
- proof that thrown errors and output do not contain the API key;
- proof that endpoint/header overrides cannot enter through the durable request payload.

Regression checks cover the D005 shadow orchestrator, request execution boundary, worker typecheck/lint, credential/scope scans, and unchanged production registration.

## Acceptance Criteria

The slice is accepted when:

1. Both provider classes satisfy `BuyerDiscoveryProviderPort`.
2. Recorded successful responses can flow unchanged into D005 shadow orchestration.
3. Pending responses produce no partial canonical graph.
4. Credentials cannot enter durable requests, output, errors, URLs, or source metadata.
5. Neither provider is registered or reachable from production runtime composition.
6. No Web, CRM, lead, campaign, outreach, or send path changes.
7. Focused tests, worker regressions, typecheck, lint, and safety scans pass.

## Next Slice

Add provider polling and explicit timeout handling. That design will define polling tokens, attempt deadlines, retry/backoff policy, and durable provider-state representation before tenant flags or quotas are introduced.
