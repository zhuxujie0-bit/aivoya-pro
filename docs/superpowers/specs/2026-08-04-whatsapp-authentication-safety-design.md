# WhatsApp Authentication Safety Design

**Date:** 2026-08-04

## Objective

Reduce account-restriction risk in the existing QR-based WhatsApp engine by
turning authentication into a bounded, durable, user-initiated state machine.
One user action may create one browser session and one login window. The worker
must not convert QR refreshes, failures, process restarts, or disconnect events
into uncontrolled authentication attempts.

This hardening reduces risk but does not make `whatsapp-web.js` an official or
risk-free integration. Migration to Meta's WhatsApp Business Platform remains a
separate project requiring Meta Business credentials and webhook configuration.

## Scope

This change is limited to the WhatsApp account lifecycle, session manager,
worker recovery, status API, and their tests and operational documentation. It
does not change the Settings or Unibox layout, email behavior, message sending
limits, tenant ownership, or admin read-only rules.

## Selected Approach

Use a persistent server-side authentication guard around the current
`whatsapp-web.js` adapter.

Alternatives considered:

1. Disable all session restoration. This minimizes automated startup but breaks
   inbound messaging after every worker deployment.
2. Keep the existing automatic reconnect policy with longer delays. This still
   lets failures and worker restarts create authentication activity without a
   user decision.
3. Move directly to Meta's official Cloud API. This is the durable production
   direction, but it cannot be completed as part of this hardening change
   because it requires external Meta account setup and credentials.

The selected approach restores a previously connected credential set once at
worker startup, while requiring an explicit employee action for every fresh or
failed authentication attempt.

## Durable Account State

`WhatsAppAccount` gains these nullable or defaulted fields:

- `authAttemptStartedAt: DateTime?` — start of the active five-minute login
  window.
- `authAttemptExpiresAt: DateTime?` — server-authoritative end of that window.
- `reconnectAllowedAt: DateTime?` — cooldown boundary; explicit connect and
  reconnect requests before this time are rejected.
- `consecutiveAuthFailures: Int` — defaults to zero and is reset only after a
  successful `ready` event.

The fields are tenant-owned account state and are never supplied by the client.
They are exposed through the account status response only as a nullable
`reconnectAllowedAt` timestamp so the existing UI can present a useful error.

The migration is forward-only and gives existing accounts a zero failure count
with all timestamps null.

## Authentication State Machine

### Starting a login

An explicit `connect` or `reconnect` request is accepted only when:

- the actor owns the account;
- no start, stop, or delete lifecycle operation is active for the account;
- no in-memory session is already active;
- `reconnectAllowedAt` is null or is not later than the current time; and
- no unexpired authentication window exists.

Acceptance atomically sets the account to `connecting` or `reconnecting`, sets
`authAttemptStartedAt` to now, sets `authAttemptExpiresAt` to five minutes after
now, and creates exactly one `start-session` job. Repeated requests for the same
active lifecycle return the existing operation and do not extend the deadline.

### QR refreshes

`whatsapp-web.js` may emit several QR values during a single login window. Each
QR is persisted as a short-lived connection-code event for the UI, but QR events
do not create jobs, engines, browser processes, attempts, retries, or deadline
extensions.

The status API returns a QR only while the account is `connecting` or
`reconnecting`, the authentication deadline is still in the future, and the QR
event itself is unexpired.

### Successful authentication

The first valid `ready` event:

- marks the account `connected`;
- stores the phone number and optional display name;
- clears `authAttemptStartedAt`, `authAttemptExpiresAt`, and
  `reconnectAllowedAt`;
- resets `consecutiveAuthFailures` to zero;
- cancels the login deadline task; and
- makes all earlier QR and pairing codes unavailable through the status API.

The authenticated engine stays running as one persistent linked-device session
so inbound messages continue to reach the Unibox. No further authentication
session is started while it remains active.

### Failed or expired authentication

Authentication failure, engine startup failure, or expiration of the five-minute
window terminates the engine, removes the in-memory session, clears the active
attempt timestamps, increments `consecutiveAuthFailures`, and marks the account
`action-required` with a sanitized error.

The first consecutive failure requires another explicit employee action but has
no timed cooldown. The second and later consecutive failures set
`reconnectAllowedAt` to six hours after the failure. Requests during cooldown
return a conflict response and do not enqueue work or touch the engine.

Failure counting must be idempotent for a single attempt. Multiple engine events
or competing timeout/failure paths cannot increment the counter more than once.

### Disconnect after connection

A `disconnected` event terminates and removes the current engine and marks the
account `action-required`. It does not call `engine.start`, enqueue another start
job, or create a browser automatically. The employee must explicitly reconnect.
The prior credential directory is retained so that explicit reconnect can reuse
it.

### Stop and delete

Stop and delete cancel any authentication deadline before touching the engine.
Stop retains credentials and clears active attempt timestamps. Delete logs out,
removes credentials, and deletes the account through the existing lifecycle.
Neither path increments authentication failures.

## Worker Restart Recovery

At startup the worker may restore only accounts whose durable status is
`connected`. Each connected account is opened once using its saved credential
directory. A successful `ready` event keeps it connected. Startup failure marks
it `action-required` without an automatic retry.

Accounts left in `connecting` or `reconnecting` by a previous process are not
reopened. The recovery pass marks them `action-required`, clears their active
attempt timestamps, and records that the interrupted login requires an explicit
retry. This interruption does not count as a failed authentication attempt
because the worker cannot determine whether the provider rejected it.

`stopped`, `action-required`, `error`, and `deleting` accounts are never opened
by recovery.

## Repository and Concurrency Rules

Lifecycle acceptance and failure finalization remain transactional. The
repository is responsible for:

- rejecting lifecycle starts during cooldown;
- reusing an existing active start operation without extending its deadline;
- persisting one attempt deadline with the accepted start job;
- completing an attempt success or failure exactly once; and
- clearing attempt state during stop and delete.

The in-memory session map remains the second line of defense against duplicate
engines. Repository rules are authoritative across process restarts.

## API and Existing UI Behavior

No new screen, card, modal, or layout is introduced.

- Connect and Reconnect continue using the existing endpoints.
- A cooldown request returns HTTP 409 with a stable error code and
  `reconnectAllowedAt`.
- Account status includes `reconnectAllowedAt` and never returns stale
  connection codes outside an active login window.
- The existing dialog uses its current error/status area and toast behavior. A
  minimal localized cooldown message may be added without changing layout.
- Connected accounts show no QR even if a historical QR event remains stored.

## Configuration

The production defaults are fixed conservatively:

- authentication window: five minutes;
- failures before cooldown: two; and
- cooldown duration: six hours.

Tests inject shorter durations through the existing manager/worker policy
boundaries. Production environment overrides are not added in this change so a
deployment cannot accidentally weaken the safety defaults.

## Testing

Tests use the fake engine and fake clock; they never contact WhatsApp.

Coverage must prove:

- repeated connect requests create one job and one unchanged deadline;
- repeated QR events stay within one session and do not extend the deadline;
- `ready` clears all attempt/cooldown state and hides QR values;
- an expired login stops the engine and requires explicit action;
- failure finalization increments once despite competing failure paths;
- a first failure has no cooldown and a second failure creates a six-hour
  cooldown;
- lifecycle requests during cooldown create no job;
- disconnect never calls `engine.start` automatically;
- worker recovery opens connected accounts exactly once;
- worker recovery does not reopen interrupted login accounts;
- stopped and action-required accounts expose no historical QR; and
- stop/delete cancel deadline work without counting a failure.

Focused repository, session-manager, worker-entry, API, client, and dialog tests
run before the full test suite and production build.

## Operational Safety

Operators must use Node.js 20 as already required by the worker. When an account
is restricted by WhatsApp, operators stop the Aivoya session and wait for the
provider restriction to end. They must not delete/recreate accounts or restart
the worker to bypass a cooldown.

This implementation cannot guarantee that Meta will not restrict an account.
The official WhatsApp Business Platform remains the required long-term transport
for production accounts where restriction risk is unacceptable.
