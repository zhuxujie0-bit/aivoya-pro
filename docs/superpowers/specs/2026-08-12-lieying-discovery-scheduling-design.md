# Lieying Scheduled and Recurring Discovery Design

**Date:** 2026-08-12  
**Status:** Approved for implementation under the user's instruction to execute the previously outlined scheduling scope autonomously  
**Branch:** `feat/lieying-discovery-scheduling-20260812`

## Objective

Add durable, tenant-scoped one-time and recurring buyer-discovery schedules that materialize the existing request-first discovery workflow only when an occurrence becomes due. Scheduling must reuse the existing feature gate, monthly quota, hourly provider-request admission, BackgroundJob, Outbox, and JobRunner settlement path.

This slice remains shadow-only and inactive. It adds no HTTP route, UI, production worker role, provider registration, CRM mutation, campaign enrollment, outreach, or send capability.

## Scope

Included:

- one-time schedules at an absolute instant;
- daily and weekly recurring schedules at a local wall-clock time in a validated IANA time zone;
- durable schedule definitions and immutable occurrence history;
- active, paused, disabled, and completed lifecycle states;
- leased, crash-safe claiming of due schedules;
- deterministic occurrence, discovery-request, and background-job identities;
- execution-time requester, tenant-feature, monthly-quota, and hourly-rate enforcement;
- pause, resume, and terminal disable behavior;
- explicit missed-run, capacity, configuration, and infrastructure-failure policies;
- PostgreSQL 16 concurrency, RLS, privilege, and recovery verification.

Excluded:

- arbitrary user-authored cron expressions, monthly calendars, holiday calendars, or catch-up backfills;
- automatic entitlement, subscription, quota-bucket, or commercial-limit provisioning;
- production registration of a scheduler or discovery processor;
- progress/cancellation expansion, legacy-vs-live comparison, real-tenant activation, company resolution, additional providers, or activation reporting;
- any CRM, campaign, outreach, or send mutation.

## Considered Approaches

### Durable PostgreSQL schedule plus leased materializer — selected

PostgreSQL remains the schedule source of truth. A materializer claims due rows using a bounded lease, then calls the existing `DiscoveryJobStore` in a tenant transaction. This preserves durable tenant isolation, deterministic replay, quota timing, and auditability.

### BullMQ repeatable jobs — rejected

Repeatable jobs would make Redis the schedule source of truth, split schedule lifecycle from tenant RLS, and make edits, disabling, and missed-run semantics harder to prove. It would also risk bypassing request-first admission.

### Pre-created future Outbox jobs — rejected

Creating future jobs would consume or reserve admission too early. Updating recurring definitions would require changing or cancelling already-durable future job state, contrary to the append-only request model.

## Contracts

Add strict contracts under `@aivoya/contracts`.

### Request template

`BuyerDiscoveryScheduleRequestTemplate` contains the existing discovery request fields except occurrence timestamps:

- `schemaVersion: 'buyer-discovery/request-v1'`;
- `tenantId`;
- product-profile version and fingerprint;
- search-strategy version and fingerprint;
- one to twenty credential-free provider request templates;
- optional trade-timeline policy.

Each provider template omits `requestedAt`. At materialization, both the request's `requestedAt` and every provider request's `requestedAt` are set to the occurrence's exact `scheduledFor` instant. The resulting payload must pass `buyerDiscoveryRequestPayloadSchema`.

### Schedule definition

The definition is a discriminated union:

- `ONCE`: an offset-bearing `runAt` instant;
- `DAILY`: `localTime` in exact `HH:mm` form and an IANA `timeZone`;
- `WEEKLY`: `localTime`, IANA `timeZone`, and a non-empty unique set of ISO weekdays `1..7`.

All inputs are strict. Time zones are validated with `Intl.DateTimeFormat`. Weekly days are canonicalized in ascending order before fingerprinting. Arbitrary cron input is not accepted.

`maxAttempts` is an integer from 1 through 20. Schedule IDs and actor IDs are UUIDs.

## Persistence

### `buyer_discovery_schedules`

The mutable schedule control row contains:

- UUID `id` and `tenant_id`;
- `created_by_id`, retaining the original human requester;
- `status`: `ACTIVE`, `PAUSED`, `DISABLED`, or `COMPLETED`;
- `schedule_kind`: `ONCE`, `DAILY`, or `WEEKLY`;
- canonical `definition` JSON and `definition_fingerprint`;
- strict credential-free `request_template` JSON and its fingerprint;
- `max_attempts`;
- `next_occurrence_at` and nullable `last_occurrence_at`;
- `revision`, incremented by material schedule changes;
- nullable safe `pause_code`;
- claim `lease_owner`, `lease_token`, and `lease_until`;
- created/updated timestamps.

Indexes support `(tenant_id, status, next_occurrence_at)` and global due claiming by `(status, next_occurrence_at, lease_until)`. Tenant/id and tenant/creator composite constraints prevent cross-tenant references.

### `buyer_discovery_schedule_occurrences`

Occurrence rows are immutable and contain:

- deterministic UUID `id`;
- tenant and schedule IDs;
- schedule `revision` and exact `scheduled_for` instant;
- outcome `ADMITTED`, `SKIPPED_CAPACITY`, or `SKIPPED_RATE_LIMIT`;
- nullable deterministic discovery request and background-job IDs, required only for `ADMITTED`;
- definition and request-template fingerprints used for the occurrence;
- created timestamp.

`(tenant_id, schedule_id, scheduled_for)` is unique. An admitted occurrence has unique tenant-scoped request/job references. Database checks enforce outcome/reference consistency.

Both tables use forced RLS. `aivoya_app` receives only the CRUD needed for explicit schedule authoring and materialization. `aivoya_worker` receives SELECT only in this inactive slice. `PUBLIC` receives nothing. Occurrences have an immutable trigger; schedule updates are fenced by revision and lease identity.

## Recurrence and Time Zones

The recurrence calculator is pure and deterministic. It generates internal cron expressions only from validated daily/weekly definitions and uses `cron-parser` as a direct dependency with the supplied IANA time zone.

- Daily: the next matching local `HH:mm` instant.
- Weekly: the next matching local `HH:mm` on any configured ISO weekday.
- DST gap: use the library's next valid occurrence; never invent an invalid instant.
- DST overlap: use the library's deterministic first result and persist the resulting UTC instant.
- All stored occurrence times are UTC `TIMESTAMPTZ`; the IANA zone remains in the definition.

Creation computes the first occurrence strictly after the caller's validated clock for recurring schedules. A future one-time schedule uses its exact `runAt`; a past one-time schedule is rejected.

After any recurring occurrence is settled, the next occurrence is calculated strictly after the materializer's current time, not after the old scheduled instant. Therefore downtime never backfills a burst of missed runs. A one-time schedule becomes `COMPLETED` after an admitted or capacity-skipped occurrence.

## Requester Policy

Schedules execute under the original human requester, never an invented system user.

- Creation requires an active membership linking `createdById` to the active tenant.
- Every occurrence revalidates that membership before admission.
- If the requester or tenant is no longer active, the schedule is paused with `REQUESTER_INACTIVE` and no request, quota ledger entry, job, Outbox row, or occurrence is created.
- Resume requires an active requester membership and recomputes the next recurring instant strictly after the resume clock.

This preserves existing request ownership and audit fields without granting a worker synthetic human authority.

## Claiming and Materialization

`DiscoveryScheduleStore.claimDue` runs per active tenant transaction and uses `FOR UPDATE SKIP LOCKED`. It claims only active schedules with `next_occurrence_at <= now` and no live lease. Each claim receives a random token and bounded lease expiration.

For each claim, `DiscoveryScheduleMaterializer.materialize`:

1. Validates the claim, clock, definition, and request template.
2. Rechecks the original active requester membership.
3. Derives deterministic UUIDs from `tenantId + scheduleId + revision + scheduledFor` using a domain-separated SHA-256-to-UUID helper.
4. Builds the strict discovery payload with `requestedAt = scheduledFor` at both request levels.
5. Opens one tenant transaction and verifies the matching unexpired lease.
6. Calls `DiscoveryJobStore.createDiscoveryJob` using the deterministic identities.
7. Inserts the immutable `ADMITTED` occurrence.
8. Advances or completes the schedule and clears the lease.
9. Commits the existing monthly reservation, hourly reserve/commit, request, job, Outbox, accepted event, occurrence, and schedule transition atomically.

A replay of the same occurrence converges through deterministic IDs plus the unique occurrence key. It cannot create a second request or consume quota twice.

## Failure and Retry Policy

Admission errors are allowed to escape the materialization transaction so every quota and durable-artifact change rolls back. The materializer then settles only stable policy failures in a new tenant transaction, fenced by the original lease token and scheduled instant.

| Admission result | Schedule action | Occurrence |
| --- | --- | --- |
| `DISCOVERY_QUOTA_EXCEEDED` | advance recurring / complete one-time | `SKIPPED_CAPACITY` |
| `DISCOVERY_RATE_LIMITED` | advance recurring / complete one-time | `SKIPPED_RATE_LIMIT` |
| feature disabled | pause with `FEATURE_DISABLED` | none |
| monthly/hourly bucket not configured | pause with `ADMISSION_NOT_CONFIGURED` | none |
| requester or tenant inactive | pause with `REQUESTER_INACTIVE` | none |
| unexpected/uncertain admission failure | retain claim until lease expiry | none |

Infrastructure uncertainty never advances a schedule and never records a false skip. The outer loop reports only stable error codes and retries after lease expiry. No database/provider prose, credentials, payloads, URLs, or error causes are persisted as schedule failure state.

Pause clears any lease. Resume is idempotent and recomputes recurring `nextOccurrenceAt`. Disable is terminal and clears `nextOccurrenceAt`; it does not delete history. Completed one-time schedules cannot resume.

## Inactive Runtime Boundary

The store and materializer are exported for explicit construction and tests, but this slice does not:

- add `scheduler` to `WORKER_ROLES`;
- construct a scheduler in `apps/worker/src/main.ts`;
- register `buyer.discovery.v1` in the production processor registry;
- construct live ImportYeti or Outscraper providers;
- expose schedule HTTP endpoints or Web UI.

The implementation is therefore incapable of causing a live provider call in production. A later activation step must separately approve runtime credentials, commercial provisioning, role grants, and live-shadow execution.

## Testing

### Contract and unit tests

- strict once/daily/weekly definitions, canonical weekdays, IANA zones, bounds, and credential rejection;
- request timestamp materialization and deterministic IDs;
- recurrence across ordinary dates, DST gaps, DST overlaps, and multiple weekdays;
- create/replay/conflict, pause/resume/disable/completed transitions;
- error mapping and no cause/prose retention;
- admission success, stable policy settlement, infrastructure retry, and lease loss.

### PostgreSQL 16 integration

- migration, forced RLS, grants, immutable occurrences, and tenant isolation;
- concurrent claimers admit one occurrence and consume one quota allocation;
- crash/expired-lease reclaim;
- atomic admitted occurrence plus request/job/Outbox/event/quota state;
- capacity/rate skip without partial monthly reservation or artifacts;
- configuration/feature/requester pause without quota or occurrence;
- recurring missed-run skipping and one-time completion;
- cross-tenant claim, update, and occurrence access denial.

### Safety and regression gates

- existing discovery, quota, JobRunner, contracts, database, and worker suites;
- no production scheduler/discovery/provider registration;
- no CRM, campaign, outreach, send, or Web changes;
- full build, typecheck, lint, root test, and committed-range whitespace check.

## Completion Criteria

- One-time, daily, and weekly schedules are strict, durable, tenant isolated, and auditable.
- Every occurrence enters the existing discovery admission path at its scheduled time.
- Concurrent/replayed occurrences cannot duplicate jobs or quota use.
- Missed, capacity, configuration, requester, and infrastructure cases follow the explicit policies above.
- Pause, resume, disable, and one-time completion are deterministic.
- PostgreSQL 16 and package regressions pass with zero open Critical or Important review findings.
- Production remains unregistered and incapable of provider, CRM, campaign, outreach, or send activity.

After this slice, richer discovery progress and cancellation is the next Lieying roadmap item.
