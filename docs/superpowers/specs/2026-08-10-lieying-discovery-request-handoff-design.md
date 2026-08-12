# Lieying Discovery Request Handoff Design

## Goal

Correct the durable buyer-discovery lifecycle so an immutable, tenant-scoped discovery request and its background job are accepted atomically before any canonical discovery run exists. The worker must execute by discovery-request identity and create a canonical run only after provider work completes.

## Problem

The current `buyer.discovery.v1` job accepts a `discoveryRunId`. `DiscoveryJobStore` therefore requires a canonical run to be persisted before it can enqueue the job. That ordering is valid only for the existing shadow substrate, where provider evidence and the canonical run have already been constructed. It cannot truthfully initiate live discovery because a canonical run describes completed provider requests and their evidence.

Three identities must remain distinct:

- a discovery request is the durable business command to find buyers;
- a background job is the reliable execution ticket for that request;
- a discovery run is the immutable report created from completed provider evidence.

## Scope

This slice adds the request-first domain and durable-worker handoff. It does not:

- expose a public HTTP endpoint or change the legacy search route;
- register ImportYeti, Outscraper, or another live provider executor;
- add polling policy, feature flags, quotas, schedules, or recurring execution;
- resolve companies across providers;
- create or modify leads, CRM records, campaigns, outreach, or sends.

## Selected Approach

Add a dedicated immutable `BuyerDiscoveryRequest` record. Atomically accept that record with one `buyer.discovery.v1` background job, Outbox row, and accepted event. Put only `discoveryRequestId` in the job input. The worker reloads and validates the request, delegates it through the existing injected execution boundary, and receives a canonical run ID only after provider work completes.

Rejected alternatives:

1. A placeholder discovery run would preserve the incorrect meaning of a run and allow incomplete evidence graphs.
2. Putting the complete request in the background-job JSON would omit the durable domain request, weaken tenant-safe replay, and make later scheduling and auditing harder.

## Persistence Model

Add `BuyerDiscoveryRequest` with:

- UUID `id` and `tenantId`;
- unique, tenant-scoped `backgroundJobId`;
- `requestedById`, `requestedAt`, and `createdAt`;
- a request schema version and deterministic request fingerprint;
- product-qualification profile version and fingerprint;
- search-strategy version and fingerprint;
- immutable JSON provider plan parsed through a strict shared contract;
- optional immutable trade-timeline policy parsed through the same contract.

The provider plan contains no credentials. It stores provider IDs, caller-assigned provider request IDs, request fingerprints, requested timestamps, source-confidence declarations, provider query payloads, and optional source/license metadata. Provider execution state belongs in a later provider-execution model, not in this immutable request.

Add an optional `discoveryRequestId` foreign key to `BuyerDiscoveryRun`. Existing shadow runs remain valid with `NULL`. Runs created through the new durable lifecycle must include the request ID at insert time. A tenant-scoped unique constraint permits at most one canonical run per request.

Request status is derived from its background job and optional linked run. No duplicate mutable request-status column is introduced.

All new tables and relations use tenant-leading composite foreign keys, forced RLS, runtime-role grants, and immutable-row triggers consistent with Discovery 003. Existing migrations are not edited; this work adds a new forward migration.

## Atomic Acceptance

`DiscoveryJobStore` becomes request-scoped:

1. Lock `tenantId + buyer-discovery-request:<discoveryRequestId>`.
2. Return the existing request/job pair for an idempotent replay.
3. Validate the request contract and tenant/actor bindings.
4. Create the background job, Outbox row, and accepted event.
5. Create the immutable request linked to that job in the same transaction.

The immediate foreign key requires the job row to be inserted before the request row inside the transaction. This is not an externally visible ordering problem: neither row is visible until the transaction commits, and no run exists at acceptance time. A failure at any step rolls back all four artifacts.

The background-job business key becomes `buyer-discovery-request:<discoveryRequestId>`. Repeated scheduled discoveries can intentionally use distinct request IDs even when their profile and strategy fingerprints are identical.

## Shared Contracts

Add a strict, versioned discovery-request payload contract shared by database and worker code. Change `buyerDiscoveryJobInputSchema` from canonical `discoveryRunId` to UUID `discoveryRequestId`.

The completed job result remains:

```ts
{
  discoveryRunId: "discovery-run:<sha256>",
  candidateCount: number
}
```

This preserves downstream job-result semantics: a completed job still reports the canonical run it produced.

## Worker Flow

`BuyerDiscoveryProcessor` parses `discoveryRequestId` and passes it, the tenant ID, job ID, and abort signal to the injected execution port.

The concrete request execution boundary must:

1. Load the request under the worker tenant role.
2. Reject a missing request, tenant mismatch, or request/background-job mismatch as non-retryable.
3. Reconstruct the shadow-orchestrator input from the immutable request.
4. Return `PENDING` without creating a run when provider work is incomplete.
5. On completion, persist evidence, the canonical run linked to the request, and candidates through the existing tenant transaction boundary.
6. Return the resulting run ID and candidate count.

The processor no longer compares the resulting run ID with its input ID because those are intentionally different identities. It still validates the canonical run-ID format and a nonnegative integer candidate count.

No production executor is registered in this slice. Tests inject a deterministic execution fake, preserving the existing human-approval boundary for live providers.

## Failure and Safety Semantics

- Missing or cross-tenant requests fail without provider calls.
- A request bound to a different background job fails as stale/invalid execution.
- `PENDING` remains retryable and creates no canonical run.
- Cancellation is checked before request execution, after provider completion, and before persistence.
- Provider or normalization failure creates no partial run through the existing D005 semantics.
- Idempotent completion replays the same request/run link and candidate graph.
- No request field can contain provider credentials.
- No component in this slice imports or calls CRM, lead, campaign, outreach, or send services.

## Compatibility With Discovery 001–005

- **D001:** canonical evidence, run, and candidate contracts remain unchanged.
- **D002:** ImportYeti and Outscraper canonical adapters remain unchanged.
- **D003:** append-only evidence/candidate persistence remains intact; run persistence gains only an optional request link.
- **D004:** this is the intentional correction. Job input and idempotency move from run identity to request identity.
- **D005:** the shadow orchestrator remains the execution substrate. Its standalone explicitly invoked mode continues to support request-less shadow runs; the new durable path supplies a request link at persistence.

The new branch is based on commit `7b8f159`, so all earlier work is preserved. No changes are made on `feat/buyer-acquisition-engine-v2-20260807`.

## Validation

Tests must prove:

- strict request-contract parsing and credential rejection;
- atomic request/job/Outbox/event creation and rollback;
- concurrent idempotent acceptance returns one request and one job;
- RLS, tenant isolation, composite foreign keys, and request immutability;
- job input contains only `discoveryRequestId`;
- no run exists after acceptance or a `PENDING` execution;
- missing, cross-tenant, and wrong-job requests fail before execution;
- completion creates exactly one request-linked canonical run;
- replay returns the same run and candidate graph;
- cancellation and provider failures create no partial run;
- existing D001–D005 focused suites continue to pass;
- source scans confirm the new lifecycle has no CRM, campaign, outreach, or send dependency.
