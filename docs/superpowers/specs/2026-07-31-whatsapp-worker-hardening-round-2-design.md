# WhatsApp Worker Hardening Round 2 Design

## Goal

Keep one worker's ownership continuously live throughout every claimed WhatsApp
job, make the provider-accepted state a one-way boundary, recover exhausted send
jobs consistently for the UI, and make the provider-ID uniqueness migration
safe to retry when legacy duplicates exist.

## Scope

This change is limited to the WhatsApp worker, its Prisma repository and tests,
the existing hardening migration, and the Task 4 report. It does not add a new
queue, change the provider API, or claim strict exactly-once delivery across a
hard process crash after provider acceptance.

## Architecture

Every claimed job runs under one owner-scoped lease guard. The guard renews the
lease immediately before job work and then every one third of the configured
lease duration while lifecycle calls, provider calls, and send finalization are
in flight. A false renewal records ownership loss; renewal errors do not assert
ownership and are retried by the periodic guard. Before an external call, the
worker requires a successful immediate renewal and aborts if it cannot prove
ownership.

The send flow has a one-way `providerAccepted` boundary. Before crossing it,
ordinary failures may use the existing bounded job retry path. After the
provider returns a message ID, the worker never invokes the provider again in
that claim and never enters the generic retry/message-failure path.
`finalizeSentJob` is attempted locally a bounded number of times. Transient
errors are retried while the lease guard remains active; `finalized` and
`already-finalized` complete the flow; `lost-lease` is explicitly consumed and
stops local mutation. If all local finalization attempts fail, the job remains
processing and is not explicitly made retryable.

## Persistence

Claim-time recovery of expired jobs runs in one database transaction. When an
exhausted expired job is `send-text`, its associated account-scoped pending
message is changed to `failed` in the same transaction that terminally fails
the job with the existing sanitized error. Non-send recovery retains its
existing behavior.

The hardening migration starts an explicit SQLite transaction and runs a
preflight before either schema change. A temporary guard trigger raises
`ROLLBACK` with a clear diagnostic if any non-empty WhatsApp
`(channelAccountId, providerMessageId)` duplicates exist. A failed preflight
therefore leaves neither `maxAttempts` nor the partial unique index behind.
After operators resolve the duplicates, the unchanged migration can be rerun.

## Error Handling

- Ownership loss before an external call aborts the claim without retry writes.
- Ownership loss after provider acceptance never marks the message failed and
  never schedules a provider resend.
- Transient finalization errors receive bounded in-process retries.
- Persistent post-acceptance database errors leave the leased job untouched
  until normal crash/lease recovery; this preserves the documented
  provider/local ambiguity without adding a deliberate resend path.
- Exhausted crash recovery exposes a failed outgoing message rather than a
  permanently pending UI row.
- Duplicate legacy provider IDs produce a deterministic migration diagnostic.

## Tests

- A real send test makes the first `finalizeSentJob` call throw and verifies one
  provider call followed by successful atomic finalization.
- Deterministic two-worker tests hold a lifecycle operation and a provider send
  longer than the lease while heartbeat ticks advance; the competitor cannot
  claim or send.
- A lost-lease finalization test verifies that the result is handled without
  retrying or marking the pending message failed.
- Repository recovery starts with an expired final-attempt send job and verifies
  the job/message terminal state together.
- A legacy upgrade containing duplicate non-empty WhatsApp provider IDs fails
  with the diagnostic and no partial schema; after deleting the duplicate, the
  same migration succeeds.

## Residual Limitation

The provider API has no idempotency key. A hard process crash after the provider
accepts a send but before local finalization remains an at-least-once boundary.
This design prevents live-worker replay and explicit post-acceptance retry; it
does not represent that external/local boundary as exactly once.
