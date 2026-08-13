# Lieying Tenant Feature Flags Design

**Date:** 2026-08-12

**Status:** Approved for implementation

## Objective

Add a durable, tenant-scoped rollout gate for live buyer discovery without activating the discovery worker or either live provider in production. The gate must fail closed before provider execution, checkpoint mutation, canonical persistence, CRM mutation, campaign enrollment, outreach, or sending.

The feature key is exactly `lieying.live_buyer_discovery`.

## Scope

This slice includes:

- a dedicated tenant feature-flag record;
- forced tenant isolation and least-privilege database access;
- a provider-neutral worker gate;
- a PostgreSQL-backed gate adapter;
- enforcement after durable request validation and before discovery delegation;
- sanitized, stable job failure codes;
- unit and PostgreSQL 16 integration coverage;
- state documentation.

This slice excludes:

- production registration of `buyer.discovery.v1`;
- construction or registration of ImportYeti or Outscraper in the production worker;
- a feature-flag administration API or Web UI;
- plan-entitlement changes;
- quotas, schedules, recurring execution, richer progress, or cancellation controls;
- live-shadow execution or real-tenant provider calls;
- CRM, campaign, outreach, or send mutations.

## Alternatives Considered

### Dedicated tenant rollout flag — selected

A dedicated flag supports explicit per-tenant rollout and defaults to deny. It does not overload commercial plan entitlements with operational activation state.

### Plan entitlement

The existing `PlanEntitlement` model represents commercial features and quotas. Reusing it would activate every tenant on a plan unless rollout-only plans were created. That is too broad for the later small-tenant shadow trial and conflates commercial policy with operational activation.

### Environment allowlist

An environment allowlist would not be durable, tenant-isolated, or safely observable. It would also make rollout state depend on deployment configuration rather than tenant data.

## Data Model

Add `TenantFeatureFlag` with:

- `tenantId UUID`;
- `key VARCHAR(96)`;
- `enabled BOOLEAN NOT NULL DEFAULT false`;
- `createdAt TIMESTAMPTZ NOT NULL DEFAULT now()`;
- `updatedAt TIMESTAMPTZ NOT NULL` maintained by Prisma;
- primary key `(tenantId, key)`;
- a tenant foreign key with restrictive deletion behavior.

The table contains no provider credentials, headers, payloads, URLs, remote identifiers, error prose, abort reasons, or discovery inputs.

The migration must:

- enable and force row-level security;
- create the standard tenant policy using `app.current_tenant_id`;
- grant the application API role no access in this slice;
- grant the worker role `SELECT` only;
- retain provisioning writes for the existing privileged administrative/database owner path;
- avoid seed rows, so every tenant is disabled by default.

The feature flag is independent of commercial plan entitlements. No plan or subscription row grants access. An inactive tenant or ambiguous/missing commercial state can never enable discovery because only an explicit enabled tenant flag can do so; quota and subscription policy remain a later gate.

## Database Store

Add a small database store with one read operation:

```ts
export const LIVE_BUYER_DISCOVERY_FEATURE_KEY = 'lieying.live_buyer_discovery' as const

export interface TenantFeatureFlagStore {
  isEnabled(
    tx: Prisma.TransactionClient,
    input: Readonly<{ tenantId: string; key: string }>,
  ): Promise<boolean>
}
```

The implementation must:

- validate tenant and key inputs before querying;
- query by the composite tenant/key identity;
- require the related tenant to be `ACTIVE`;
- return `false` for a missing row, disabled row, inactive tenant, or tenant mismatch;
- allow RLS and database errors to propagate only to the worker adapter, which sanitizes them.

No method for mutating flags is exported through the runtime package API in this slice.

## Worker Gate

Define a provider-neutral port:

```ts
export interface LiveBuyerDiscoveryFeatureGate {
  isEnabled(input: Readonly<{
    tenantId: string
    discoveryRequestId: string
    jobId: string
    signal: AbortSignal
  }>): Promise<boolean>
}
```

The PostgreSQL adapter opens one short tenant transaction for the flag lookup. It passes only tenant/request/job identity into the transaction context, performs no network call, and closes the transaction before returning. It checks cancellation both before and after the lookup.

Adapter failures are mapped to a sanitized `LiveBuyerDiscoveryFeatureGateError` with the stable code `DISCOVERY_FEATURE_GATE_UNAVAILABLE`. Raw database errors, query data, and configuration are not retained as causes or messages.

## Enforcement Flow

`BuyerDiscoveryRequestExecution` enforces this sequence:

1. Check cancellation.
2. Load the durable discovery request by discovery request, tenant, and job identity.
3. Validate the request payload and all tenant/job/request bindings.
4. Check cancellation.
5. Evaluate `lieying.live_buyer_discovery` through the injected gate.
6. If missing or disabled, throw non-retryable `JobExecutionError('DISCOVERY_FEATURE_DISABLED', ..., false)`.
7. If the gate is unavailable, throw retryable `JobExecutionError('DISCOVERY_FEATURE_GATE_UNAVAILABLE', ..., true)`.
8. Check cancellation again.
9. Invoke the existing discovery delegate.

The gate is checked before the delegate. Therefore a denied request cannot submit to a provider, poll a provider, create or update a provider checkpoint, or persist a canonical discovery run.

The `BuyerDiscoveryRequestExecution` constructor requires a gate explicitly. There is no permissive default implementation. Existing tests must inject an enabled test gate where they exercise downstream behavior.

## Failure and Retry Semantics

| Condition | Job code | Retryable | Delegate called |
|---|---|---:|---:|
| Flag enabled | none | n/a | yes |
| Flag missing | `DISCOVERY_FEATURE_DISABLED` | no | no |
| Flag disabled | `DISCOVERY_FEATURE_DISABLED` | no | no |
| Tenant inactive or mismatched | `DISCOVERY_FEATURE_DISABLED` | no | no |
| Gate/database unavailable | `DISCOVERY_FEATURE_GATE_UNAVAILABLE` | yes | no |
| Caller cancellation | existing sanitized cancellation path | determined by existing runner | no |

The existing durable job failure record is the denial audit surface. It stores only the stable code already supported by job execution; this slice adds no provider payload or separate mutable audit log.

## Production Activation Boundary

The flag is necessary but not sufficient for production activation. This implementation must not:

- register `buyer.discovery.v1` in the production processor registry;
- construct the request execution, PostgreSQL gate adapter, provider checkpoint adapter, or live providers in production bootstrap;
- add provider credentials to request, job, flag, or checkpoint rows;
- add any API route that accepts or changes the flag.

Production composition remains a later approval boundary after quotas and the remaining rollout controls.

## Testing

### Store and migration integration

Using a fresh PostgreSQL 16 fixture, verify:

- no row and explicit `false` both deny;
- explicit `true` allows only the owning active tenant;
- inactive tenants deny;
- cross-tenant reads cannot observe or borrow another tenant's flag;
- forced RLS is enabled;
- the worker role can select but cannot insert, update, or delete;
- the API role receives no new flag-table capability;
- the complete migration chain applies cleanly.

### Worker unit tests

Verify:

- enabled calls the delegate exactly once;
- missing/disabled returns non-retryable `DISCOVERY_FEATURE_DISABLED` and never calls the delegate;
- gate failure returns retryable `DISCOVERY_FEATURE_GATE_UNAVAILABLE` without leaking raw error text;
- cancellation before and during/after lookup prevents delegation;
- request, tenant, and job validation still precede the flag lookup;
- existing provider pending and completion behavior is unchanged behind an enabled gate.

### Static safety checks

Verify no new construction or registration in production bootstrap, no Web changes, and no CRM, campaign, outreach, or send capability in the changed discovery/database files.

## Completion Criteria

This slice is complete when:

- the schema, migration, store, adapter, and enforcement tests pass;
- PostgreSQL 16 RLS and role integration tests pass;
- independent task and whole-range reviews have no open Critical or Important findings;
- state documentation marks tenant feature flags complete but inactive;
- rate limits and quotas are recorded as the next Lieying slice;
- the branch remains unpushed and unmerged unless the user explicitly chooses otherwise.
