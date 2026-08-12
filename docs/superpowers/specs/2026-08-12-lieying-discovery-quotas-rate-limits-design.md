# Lieying Discovery Quotas and Rate Limits Design

**Date:** 2026-08-12

**Status:** Approved for implementation planning

## Objective

Add durable, tenant-scoped admission controls for live buyer discovery by reusing the existing quota ledger. A new discovery request must reserve its monthly run quota and consume its hourly provider-request admission capacity in the same transaction that creates the durable request, job, Outbox record, and accepted event.

This slice remains inactive. It does not register the discovery worker, construct live providers in production, call a provider, or add CRM, campaign, outreach, or send capabilities.

## Scope

This slice includes:

- a monthly discovery-run quota;
- an hourly provider-request admission rate limit;
- exact entitlement keys and UTC period helpers;
- atomic, idempotent admission enforcement in `DiscoveryJobStore`;
- a second feature-flag check at admission, while retaining execution-time revocation protection;
- stable, sanitized discovery admission errors;
- PostgreSQL 16 concurrency, rollback, RLS, and ledger tests;
- verification that the existing `JobRunner` settles the monthly reservation correctly;
- state documentation.

This slice excludes:

- numeric plan limits or tenant bucket provisioning APIs;
- Web or public API routes;
- production registration of `buyer.discovery.v1`;
- provider execution, provider-local throttling, or new retry/backoff behavior;
- schedules, recurring discovery, richer progress/cancellation, live-shadow comparison, real-tenant validation, company resolution, new adapters, or activation reporting;
- CRM mutation, campaign enrollment, outreach, or sending.

## Alternatives Considered

### Existing quota ledger for both controls — selected

The current `QuotaService` already provides tenant-scoped row locking, atomic balance changes, idempotent operation replay, and durable reserve/commit/release entries. Reusing it avoids a second concurrency mechanism and fits the existing `JobRunner` settlement model.

### Dedicated token-bucket table

A new table could support sub-hour refill behavior, but that flexibility is not needed before live-shadow validation. It would duplicate locking, RLS, operation idempotency, and accounting logic.

### In-memory or provider-local limiting

Local counters cannot enforce limits across worker replicas, deployments, job replays, or concurrent API processes. They are not an acceptable billing or spend boundary.

## Entitlements and Units

Two existing `QUOTA`-kind entitlement/bucket records are used. This slice defines keys and behavior but creates no global definitions, plans, tenant buckets, or hardcoded numeric limits.

### Monthly run quota

- Key: `buyer.discovery.runs`
- Period key: UTC `YYYY-MM`
- Amount: exactly `1` per newly accepted discovery request
- Lifecycle: `RESERVE` during acceptance; existing `JobRunner` `COMMIT`s on success and `RELEASE`s on terminal failure
- Retries, polling, duplicate delivery, and request replay do not reserve another unit for the same job generation

The reservation operation key is the existing `jobQuotaOperationKeys(jobId, 0).reserve`. This keeps generic JobRunner settlement and manual recovery compatible. A manually recovered generation uses the previous reservation's entitlement, period, and amount through the existing recovery logic.

### Hourly provider-request admission rate limit

- Key: `buyer.discovery.provider_requests`
- Period key: UTC `YYYY-MM-DDTHH`
- Amount: the validated request's `providerRequests.length`, from `1` through `20`
- Lifecycle: `RESERVE` and immediately `COMMIT` inside the acceptance transaction
- Meaning: admitted planned provider requests, not HTTP attempts, polls, or retries

Immediate commit makes capacity durable after acceptance even if later execution fails. This is an admission-rate control, not customer billing. Job retries, provider polling, manual recovery, and request replay do not consume another hourly admission unit because they are not new discovery admissions.

Use generation-zero operation keys:

```ts
export function buyerDiscoveryRateLimitOperationKeys(jobId: string) {
  const prefix = `job:${jobId}:g0:discovery-rate`
  return {
    reserve: `${prefix}:reserve`,
    commit: `${prefix}:commit`,
  } as const
}
```

Both keys remain below the existing 128-character ledger limit for a UUID job ID.

## Period Boundaries

Add pure helpers to the shared job quota module:

```ts
export const BUYER_DISCOVERY_RUN_ENTITLEMENT_KEY = 'buyer.discovery.runs' as const
export const BUYER_DISCOVERY_RATE_ENTITLEMENT_KEY = 'buyer.discovery.provider_requests' as const
export const BUYER_DISCOVERY_RUN_QUOTA_AMOUNT = 1n

export function buyerDiscoveryMonthPeriodKey(date = new Date()): string {
  return date.toISOString().slice(0, 7)
}

export function buyerDiscoveryHourPeriodKey(date = new Date()): string {
  return date.toISOString().slice(0, 13)
}
```

The acceptance transaction reads one injected clock value and derives both period keys from that same instant. Invalid dates are rejected before database writes.

## Admission Architecture

`DiscoveryJobStore` receives explicit dependencies for:

- `JobStore`;
- `DiscoveryRequestStore`;
- the exact live-discovery entitlement reader exposed by `TenantFeatureFlagStore`;
- `QuotaService`;
- `now(): Date`.

There is no permissive feature gate, no no-op quota service, and no implicit numeric limit.

Admission runs as `aivoya_app`, while the feature-flag table deliberately denies that role direct reads. Preserve that boundary with a narrowly scoped, `SECURITY DEFINER` PostgreSQL function named `app_private.live_buyer_discovery_enabled()`. The function takes no tenant or key argument, derives the tenant exclusively from `app_private.current_tenant_id()`, hard-codes `lieying.live_buyer_discovery`, requires the tenant to be active, and returns only a boolean. Revoke its execution from `PUBLIC`, grant execution to `aivoya_app` and `aivoya_worker`, and retain all existing table-level revocations. `TenantFeatureFlagStore.isLiveBuyerDiscoveryEnabled(tx)` is the only admission-facing store method and calls this function; the generic worker-side reader remains unchanged for execution-time revocation checks.

The new-request flow is:

1. Parse and validate the strict request payload and tenant binding.
2. Acquire the existing tenant/business-key advisory transaction lock.
3. Load a matching existing request.
4. If a valid replay exists, return it without rechecking or changing feature/quota/rate state.
5. Require `lieying.live_buyer_discovery` to be enabled for the active tenant in the same transaction through the exact boolean reader.
6. Read and validate the injected current time once.
7. Reserve one monthly `buyer.discovery.runs` unit using `jobQuotaOperationKeys(jobId, 0).reserve`.
8. Reserve `providerRequests.length` hourly `buyer.discovery.provider_requests` units.
9. Commit the hourly reservation immediately.
10. Invoke the existing fault-injection callback.
11. Create the background job, discovery request, Outbox record, and accepted event.
12. Commit the transaction.

Any failure rolls back every quota ledger, bucket, request, job, event, and Outbox change. A concurrent identical request produces one request/job and one monthly and hourly admission effect. A conflicting replay produces no new quota effect.

The execution-time `LiveBuyerDiscoveryFeatureGate` remains unchanged. It rechecks the feature before delegation so an administrator can revoke access after admission but before provider work.

## Stable Failure Semantics

`DiscoveryJobStoreError` expands to these stable codes:

| Condition | Code | Retry guidance | Durable artifacts |
|---|---|---|---:|
| Feature missing/disabled/inactive | `DISCOVERY_FEATURE_DISABLED` | Do not retry until enabled | none |
| Monthly bucket missing | `DISCOVERY_QUOTA_NOT_CONFIGURED` | Do not retry until provisioned | none |
| Monthly balance exhausted | `DISCOVERY_QUOTA_EXCEEDED` | Retry in a later/provisioned period | none |
| Hourly bucket missing | `DISCOVERY_RATE_LIMIT_NOT_CONFIGURED` | Do not retry until provisioned | none |
| Hourly balance exhausted | `DISCOVERY_RATE_LIMITED` | Retry after a later UTC hour/bucket | none |
| Unexpected quota/ledger failure | `DISCOVERY_ADMISSION_UNAVAILABLE` | Retryable infrastructure failure | none |
| Payload/replay conflict | existing stable discovery request codes | Existing behavior | none/new effects none |

Error objects contain only the stable code. They do not retain database messages, SQL, bucket balances, plan configuration, provider payloads, or causes.

`QuotaError` mapping occurs separately for the monthly and hourly operations so a missing or exhausted bucket cannot be misreported as the other control. Unknown thrown values are translated without inspecting attacker-controlled properties.

## Settlement and Recovery

The generic `JobRunner` already derives `jobQuotaOperationKeys(jobId, generation)`:

- success commits the monthly reservation in the same transaction as job completion;
- retryable intermediate failures keep it reserved;
- terminal failure releases it in the same transaction as dead-letter/failure state;
- duplicate settlement replays idempotently.

The hourly admission entry is already committed and is intentionally not passed to `JobRunner`.

Manual job recovery keeps its existing behavior: it derives a new generation reservation from the prior monthly reservation. Recovery is not a new discovery admission and does not consume hourly admission capacity again.

## Provisioning Boundary

This slice deliberately does not invent commercial limits. Before a tenant can be admitted, a privileged operator must provision:

- an active tenant and enabled `lieying.live_buyer_discovery` flag;
- a `buyer.discovery.runs` entitlement/bucket for the current UTC month;
- a `buyer.discovery.provider_requests` entitlement/bucket for the current UTC hour.

Missing provisioning fails closed. Runtime roles retain the existing quota-table permissions; this slice adds no flag, entitlement, plan, or bucket mutation endpoint.

## Security and Mutation Boundary

- Tenant transactions and existing forced RLS isolate quota buckets and ledger entries.
- Caller-provided tenant, amount, entitlement, period, or operation keys are never accepted. Amounts derive from the validated server-side payload.
- The accepted job payload remains only the discovery request UUID.
- No provider credential or provider result enters quota records.
- No database transaction spans an HTTP call or polling delay.
- No production bootstrap constructs the discovery job store, request execution, quota admission path, or providers in this slice.
- No code path can create or modify CRM records, campaigns, outreach, or sends.

## Testing

### Pure helper tests

Verify exact entitlement keys, UTC month/hour boundaries, one-unit run amount, deterministic operation keys, invalid-date rejection, and maximum operation-key length for UUID job IDs.

### Discovery store unit tests

Verify dependency call order, one injected clock read, exact amounts and keys, replay without quota calls, disabled flag before quota, and stable sanitized mapping for every known and hostile failure.

### PostgreSQL 16 integration tests

Using real tenant transactions and the real `QuotaService`, verify:

- enabled/configured admission atomically creates one request/job/Outbox/event, one monthly reservation, and an hourly reserve/commit pair;
- missing/false/inactive flag creates no artifacts or ledger changes;
- missing and exhausted monthly/hourly buckets create no artifacts or partial quota changes;
- eight concurrent identical requests yield one durable request/job and one quota/rate effect;
- a different request that exceeds the same hourly or monthly bucket is denied;
- provider request count, including the maximum 20, determines only the hourly amount;
- injected failure after both quota operations rolls back balances and ledger entries;
- cross-tenant buckets cannot authorize or fund another tenant;
- full migration chain and existing quota RLS/grants remain valid.

### JobRunner settlement integration

Verify a discovery job with the monthly reservation:

- commits exactly one unit on success;
- retains the reservation across a retryable failure;
- releases exactly one unit on terminal failure;
- does not alter the already committed hourly admission usage;
- remains idempotent under duplicate delivery.

### Static safety checks

Verify no discovery production registration, provider construction, Web changes, or CRM/campaign/outreach/send capability.

## Completion Criteria

This slice is complete when:

- exact helpers and atomic admission behavior are implemented test-first;
- PostgreSQL 16 concurrency, rollback, isolation, and settlement tests pass;
- independent task and whole-range reviews have no open Critical or Important findings;
- state documentation marks quotas/rate limits complete but inactive;
- scheduled and recurring discovery is recorded as the next Lieying slice;
- root-gate environment failures are reported separately;
- the branch is neither pushed nor merged without explicit user direction.
