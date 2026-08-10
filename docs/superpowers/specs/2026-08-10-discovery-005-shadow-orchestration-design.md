# DISCOVERY-005 Shadow Orchestration Design

## Purpose

Connect explicit product/profile and search-strategy identity to injected provider results, canonical discovery evidence, canonical candidates, optional trade timing evidence, and the existing append-only discovery store. The workflow is shadow-only and has no legacy route, UI, CRM, campaign, send, or production qualification effect.

## Boundary

The orchestrator is an explicitly constructed backend service. No default instance is registered in `apps/web`, `apps/worker`, or any HTTP route. Provider access is represented by injected ports so tests may use recorded responses and a future runtime may supply live implementations only through a separate activation decision.

The orchestration call supplies:

- tenant ID;
- caller-supplied evaluation timestamp;
- exact product qualification profile version and fingerprint;
- exact search strategy version and fingerprint;
- deterministic provider request IDs and request fingerprints;
- provider source confidence and provenance metadata;
- optional deterministic trade-timing policy.

No hard-coded tenant, profile, strategy, timestamp, provider confidence, or provider request identity is permitted.

## Two-Phase Provider Normalization

The current D002 adapters require a canonical discovery run to create candidate snapshots, while the run fingerprint requires the adapters' raw evidence IDs. To remove that cycle without breaking D002 callers, each adapter gains two pure phases:

1. `prepare...` parses a recorded provider payload and returns immutable raw discovery evidence plus provider-neutral candidate drafts and warnings.
2. `finalize...` binds those drafts to the newly created canonical discovery run and returns canonical candidate snapshots.

The existing one-call adapter functions remain as compatibility wrappers around these phases. Given the same inputs, they keep returning the same raw evidence, candidates, and warnings.

## Orchestration Flow

1. Validate tenant/profile/strategy/request identity before provider work.
2. Execute enabled provider ports concurrently with the caller's abort signal.
3. If any provider reports `PENDING`, return `PENDING` without persisting a partial run.
4. Prepare all completed provider payloads into raw evidence and candidate drafts.
5. Create one canonical discovery run referencing every provider request and its prepared evidence IDs.
6. Finalize all candidate drafts against that run.
7. Deduplicate exact canonical IDs only. Cross-provider companies are not merged because corporate/entity resolution is not part of DISCOVERY-005.
8. Optionally normalize shipment-level ImportYeti rows and group them by explicit buyer identity into relationship-timeline inputs. Company aggregates or incomplete shipment rows yield warnings. Because the current adapter preserves raw descriptions but does not prove seller-product relevance, the report exposes a `PRODUCT_RELEVANCE_UNVERIFIED` gap and does not emit the existing “relevant import” purchase-timing signals.
9. Persist the discovery evidence/run/candidate graph in one caller-supplied tenant transaction.
10. Return a deterministic, machine-readable shadow report with run identity, candidate IDs, warnings, optional timing results, and persistence replay status.

## Failure and Safety Semantics

- Mixed tenant input fails before persistence.
- Provider errors are returned with their provider/request identity; the orchestrator does not silently drop a failed provider.
- `PENDING` does not create a partial canonical run.
- Cancellation is checked before provider calls, after provider completion, before persistence, and is passed to every provider port.
- Missing trade fields remain warnings/UNKNOWN and never become purchase timing facts. Raw shipment descriptions cannot become “relevant imports” until deterministic product normalization/matching supplies that evidence.
- Persistence idempotency is delegated to DISCOVERY-003 and remains scoped by tenant/run/candidate fingerprints.
- The orchestrator performs no product-profile writes, company merge, lead creation, qualification activation, CRM mutation, campaign action, or send.

## Testing

Tests cover two-phase adapter compatibility, parallel provider execution, deterministic output across provider response ordering, pending/no-write behavior, tenant mismatch, cancellation, provider failure attribution, exact deduplication, optional shipment timing, aggregate-only timing gaps, store replay, and absence of legacy route/runtime registration.

## Explicit Non-Goals

- UI and public HTTP endpoints;
- replacing or wrapping the existing live search route;
- default live-provider registration;
- cross-provider entity resolution;
- product relevance inference or probabilistic matching;
- qualification/CRM/campaign/send activation;
- creating a discovery quota entitlement or commercial quota policy.
