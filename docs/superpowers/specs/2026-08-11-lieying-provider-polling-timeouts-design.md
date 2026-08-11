# Lieying Provider Polling and Timeouts Design

## Status

Approved for implementation on 2026-08-11. This is live-discovery roadmap item 3. It extends the inactive provider executors from item 2 and does not activate production discovery.

## Goal

Add provider-accurate polling and bounded timeout handling:

- Outscraper submits asynchronous Google Maps searches and resumes them by provider request ID.
- ImportYeti remains a synchronous request with an explicit HTTP deadline.
- Provider polling survives worker/job retries without resubmitting a known Outscraper task.
- The existing JobRunner timeout remains the outer execution deadline.

The implementation must remain incapable of changing CRM, leads, campaigns, outreach, or sends.

## Provider Contracts

Outscraper documents asynchronous submission with `async=true`. A pending response contains an `id` and a `results_location`; results are fetched through `GET /requests/{requestId}` and may remain pending before becoming successful or failed. ImportYeti documents synchronous PowerQuery endpoints and no request-ID polling contract.

Primary references:

- <https://docs.outscraper.com/endpoints/google-maps-search/>
- <https://docs.outscraper.com/endpoints/requests-requestid/>
- <https://data.importyeti.com/>

The implementation therefore does not invent an ImportYeti polling token or endpoint.

## Architectural Approach

Use a durable provider-execution checkpoint plus a bounded polling loop inside each worker attempt.

The alternatives were rejected:

1. An in-memory-only loop loses the Outscraper request ID after a process failure and can resubmit a paid request.
2. One poll per ordinary JobRunner retry consumes the default five attempts too quickly for Outscraper's documented multi-minute completion window.
3. A generic polling protocol for both providers would invent unsupported ImportYeti behavior.

The approved design combines:

- a worker-local polling state port;
- a PostgreSQL implementation with tenant isolation and execution fencing;
- an asynchronous Outscraper executor;
- a synchronous ImportYeti executor with a local HTTP timeout;
- pollable-first orchestration so a pending Outscraper task does not repeatedly call ImportYeti.

All construction remains explicit. No production registry, worker bootstrap, API route, or Web module constructs these components.

## Durable Provider Execution State

Add `buyer_discovery_provider_executions` as mutable operational state. It is not canonical discovery evidence and is not part of an immutable discovery run.

Each row contains:

- `id`: UUID.
- `tenant_id`: UUID.
- `discovery_request_id`: UUID.
- `provider_id`: `outscraper` for this slice.
- `provider_request_id`: the caller-authored request identity.
- `request_fingerprint`: the immutable 64-character request fingerprint.
- `state`: `SUBMITTING`, `POLLING`, `READY`, `FAILED`, `TIMED_OUT`, or `SUBMISSION_UNKNOWN`.
- `remote_request_id`: nullable provider request ID, at most 256 characters.
- `submitted_at`: nullable timestamp.
- `next_poll_at`: nullable timestamp.
- `deadline_at`: nullable timestamp.
- `last_polled_at`: nullable timestamp.
- `poll_count`: nonnegative integer.
- `failure_code`: nullable fixed machine code, at most 128 characters.
- `submission_lease_token`: nullable UUID used only for optimistic submission ownership.
- `submission_lease_expires_at`: nullable timestamp.
- `resource_version`: monotonically increasing integer.
- `created_at` and `updated_at`: timestamps.

The unique execution identity is:

```text
(tenant_id, discovery_request_id, provider_request_id)
```

The row has a composite tenant/request foreign key to `buyer_discovery_requests`, forced row-level security, and tenant-scoped indexes. The worker role receives only `SELECT`, `INSERT`, and `UPDATE`; deletion is not granted.

The row never contains:

- provider credentials or headers;
- the original provider request payload;
- provider response payloads;
- `results_location` or another provider URL;
- upstream error prose;
- CRM, lead, campaign, outreach, or send state.

## Submission Safety and Concurrency

Before the first Outscraper HTTP request, the state store atomically reserves a `SUBMITTING` row with a 15-second submission lease and a random lease token. Only the caller holding that exact token may submit or record the response.

State transitions are fenced by `resource_version` and the exact tenant/request/provider identity. Concurrent executions converge on one reservation.

After a valid `202` response, the executor stores only the validated provider `id`, clears the lease, moves the row to `POLLING`, records `submitted_at`, sets the four-minute `deadline_at`, and schedules the first poll.

There is an unavoidable ambiguity if a process dies after Outscraper accepts the request but before its ID is committed. A submission transport failure or local submission timeout is ambiguous for the same reason. In either case, the state becomes `SUBMISSION_UNKNOWN`, immediately for an observed transport failure or after the lease expires for a lost worker. It is terminal and is never automatically resubmitted. This favors avoiding duplicate paid work over silent retry.

An active `SUBMITTING` lease returns `PENDING` without issuing another HTTP request.

## Outscraper Flow

`OutscraperLiveDiscoveryProvider` declares itself pollable and requires `discoveryRequestId` for live execution.

### Initial submission

1. Validate the caller signal, configuration, durable request, and execution identity.
2. Reserve or load durable provider state.
3. If no remote request ID exists and this caller owns the reservation, submit the allowlisted request with `async=true`.
4. Continue using `X-API-KEY` only in the request header and `redirect: 'manual'`.
5. Accept `202 Pending` only with a non-empty `id` of at most 256 safe URL-path characters, then enter `POLLING`.
6. Accept `200 Success` only with the same valid `id` plus response data, record `READY`, and return the completed payload without persisting it.
7. Validate `results_location` when present, but never trust or persist it. Its origin and requests-path prefix must exactly match the configured polling base, and its final decoded path segment must equal the response ID.
8. Reject every other successful status/payload combination as invalid state and mark the checkpoint `FAILED`.

The executor builds polling URLs itself from an injected HTTPS polling base. The default is:

```text
https://api.outscraper.cloud/requests
```

The untrusted `results_location` is never followed directly.

### Polling

1. Load the checkpoint by tenant, discovery request, provider request, and request fingerprint.
2. Reject scope/fingerprint conflicts as terminal safe state errors.
3. Poll `GET {pollingBase}/{encodeURIComponent(remoteRequestId)}` with `X-API-KEY`, `Accept: application/json`, manual redirects, and the caller signal.
4. Treat case-insensitive `pending`, `processing`, and `in_progress` as pending.
5. Treat case-insensitive `success` as completed only when the JSON payload passes the existing credential-echo guard.
6. Treat `failure` as a terminal sanitized provider failure.
7. Preserve successful provider JSON unchanged for the existing canonical adapter.
8. Mark a successful checkpoint `READY`. A retry may re-fetch the same remote ID; no successful payload is placed in the operational checkpoint.

The executor must not submit a second Outscraper task once a remote ID exists.

## Pollable-First Orchestration

Add an optional provider execution mode:

```ts
executionMode?: 'SYNCHRONOUS' | 'POLLABLE'
```

Providers without the property remain `SYNCHRONOUS`, preserving existing D005 mocks and request-less shadow behavior.

When pollable providers are present, the orchestrator executes all pollable providers concurrently first. If any are pending, it returns the existing deterministic `PENDING` result without invoking synchronous providers. Once every pollable provider completes in the current attempt, the orchestrator invokes all synchronous providers concurrently and continues canonical preparation/persistence.

This intentional staging prevents a pending Outscraper task from repeatedly charging ImportYeti across job retries. It does not persist a partial canonical graph. Request-less D005 orchestration remains supported for non-live providers; the live pollable Outscraper executor requires a durable discovery request ID.

`discoveryRequestId` becomes an optional field on the provider execution input and shadow request so existing request-less tests remain compatible. The request-first execution path supplies it. The stateful Outscraper executor rejects a missing durable ID with a fixed non-retryable state error before fetch.

## Timeout Policy

All timing dependencies are injectable for deterministic tests.

### Per-request HTTP timeout

- Default: 8,000 milliseconds.
- Applies independently to ImportYeti submission, Outscraper submission, and each Outscraper poll.
- The effective HTTP timeout is the minimum of 8 seconds, the remaining current execution budget, and the remaining durable overall deadline.
- Caller cancellation remains `AbortError`/`CANCELLED` and is not rewritten as a timeout.
- An ImportYeti request timeout or Outscraper poll timeout throws `PROVIDER_REQUEST_TIMEOUT`, retryable `true`, with no caught cause or URL. An Outscraper initial-submission timeout is instead terminal `PROVIDER_SUBMISSION_UNKNOWN` because acceptance cannot be disproved safely.

### Current execution budget

- Default: 20,000 milliseconds per call to the Outscraper executor.
- This stays below the default 30-second JobRunner timeout and leaves time for request loading, orchestration, and settlement.
- When the budget cannot fit the next delay/request, return `PENDING` and retain the checkpoint.

### Durable overall deadline

- Default: four minutes from accepted Outscraper submission.
- It spans job attempts and process restarts.
- At or beyond the deadline, atomically mark `TIMED_OUT` and throw `PROVIDER_POLL_DEADLINE_EXCEEDED`, retryable `false`.

### Poll schedule

Use deterministic exponential intervals based on durable `poll_count`:

```text
1 second, 2 seconds, 4 seconds, then 8 seconds maximum
```

The executor uses abort-aware waiting. It never calls a blocking sleep and never leaves timers active after completion, timeout, or cancellation.

The JobRunner's configured timeout remains authoritative. If the outer deadline aborts first, existing cancellation/timeout fencing applies.

## Safe Error Additions

Extend the live-provider error taxonomy with fixed messages only:

- `PROVIDER_REQUEST_TIMEOUT`: retryable; one bounded provider HTTP call expired.
- `PROVIDER_POLL_DEADLINE_EXCEEDED`: non-retryable; durable four-minute deadline expired.
- `PROVIDER_POLL_STATE_INVALID`: non-retryable; scope, fingerprint, transition, or remote-ID validation failed.
- `PROVIDER_SUBMISSION_UNKNOWN`: non-retryable; submission acceptance is ambiguous after an expired lease.
- `PROVIDER_REMOTE_FAILED`: non-retryable; Outscraper reported terminal failure.

None includes provider payloads, request data, remote IDs, URLs, credentials, abort reasons, or upstream prose.

### Retryability propagation

The existing shadow orchestrator currently wraps provider errors without a retryability field, so the eventual job boundary would classify a safe provider timeout as an unexpected terminal error. This slice closes that gap without activating the workflow.

`BuyerDiscoveryShadowError` gains a boolean `retryable` field and an optional fixed `providerErrorCode`. When the orchestrator receives a structurally valid sanitized live-provider error, it copies only the fixed code and retryable flag; it does not retain the provider error as `cause`. Unknown provider exceptions become non-retryable `PROVIDER_EXECUTION_FAILED` with no cause or upstream text.

`BuyerDiscoveryRequestExecution` translates a `BuyerDiscoveryShadowError` into a `JobExecutionError` using `providerErrorCode ?? code`, the same fixed value as its message, and the explicit retryable flag. Cancellation remains governed by the caller signal and existing JobRunner timeout fencing.

## ImportYeti Flow

ImportYeti keeps its existing strict synchronous request mapping and successful payload behavior. Its injected configuration gains `requestTimeoutMs`, defaulting to 8 seconds, plus injectable timer functions for tests.

It performs one bounded fetch. It does not create provider-execution state and does not invent polling behavior. A local HTTP timeout becomes retryable `PROVIDER_REQUEST_TIMEOUT`; caller cancellation remains sanitized cancellation.

## Database State Port

The worker consumes a provider-neutral port with operations equivalent to:

```ts
reserveSubmission(input): Promise<ReservationResult>
recordSubmitted(input): Promise<ProviderExecutionCheckpoint>
recordPollPending(input): Promise<ProviderExecutionCheckpoint>
recordReady(input): Promise<ProviderExecutionCheckpoint>
recordTerminal(input): Promise<ProviderExecutionCheckpoint>
load(input): Promise<ProviderExecutionCheckpoint | null>
```

The PostgreSQL store validates every transition, tenant/request ownership, request fingerprint, expected `resource_version`, and provider identity. Illegal or stale transitions fail closed. Tests cover concurrent reservation and tenant isolation.

## Security Properties

- Durable discovery requests remain credential-free and immutable.
- Provider execution checkpoints contain no credential, payload, provider URL, or upstream prose.
- API keys stay constructor-injected and header-only.
- Polling follows only a locally constructed, validated HTTPS URL with redirects disabled.
- Response and URL credential guards apply to submissions and polls.
- Caller abort reasons never enter provider or orchestration errors.
- No raw response is logged.
- No production registry, API route, Web module, CRM, lead, campaign, outreach, or send path changes.

## Testing

Use test-first coverage for:

- ImportYeti per-request timeout, caller cancellation precedence, timer cleanup, and safe error serialization.
- Outscraper exact `async=true` submission, pending ID validation, approved results-location validation, and header-only credentials.
- Durable resume from `POLLING` and `READY` without resubmission.
- `SUBMITTING` concurrency, active leases, expired ambiguous submission, and terminal no-resubmit behavior.
- Poll transitions from pending to success and pending to failure.
- Per-call timeout, 20-second execution budget, four-minute durable deadline, exponential delays, and timer cleanup.
- malformed, cross-origin, credential-bearing, oversized, or mismatched remote IDs/results locations.
- credential echoes in submission and polling responses, including encoded forms.
- pollable-first orchestration and proof that ImportYeti is not invoked while Outscraper is pending.
- no partial canonical persistence while any provider is pending.
- database migration, RLS, grants, tenant isolation, optimistic fencing, and concurrent reservation.
- request-less D005 regression behavior.
- worker, contracts, and database typecheck/lint/test gates plus registration, Web, credential, and CRM/outreach safety scans.

## Acceptance Criteria

The slice is accepted when:

1. Outscraper asynchronous work resumes by durable request ID and never automatically resubmits a known or ambiguous submission.
2. ImportYeti and every Outscraper HTTP call have bounded local deadlines below the outer JobRunner deadline.
3. Durable polling state survives retries without storing credentials, provider payloads, URLs, or unsafe error text.
4. Polling cancellation and timeout classification are deterministic and sanitized.
5. Pending providers produce no partial canonical run or candidates.
6. Synchronous providers are not invoked while a pollable provider is pending.
7. Existing request-less D005 behavior remains compatible.
8. Live provider execution remains explicitly constructed, unregistered, inactive, and unreachable from production composition.
9. No Web, CRM, lead, campaign, outreach, or send path changes.
10. Focused tests, PostgreSQL integration, workspace regression, typecheck, lint, diff, and security scans pass, with inherited environment failures reported honestly.

## Out of Scope

- Tenant feature flags.
- Commercial rate limits or quotas.
- Scheduled or recurring discovery.
- User-facing progress or cancellation controls beyond existing signal propagation.
- Live-vs-legacy shadow invocation.
- Real-tenant activation or validation.
- Cross-provider company resolution.
- Additional provider adapters.
- Activation reporting.

## Next Slice

Add tenant feature flags while leaving the provider executors and polling composition inactive by default.
