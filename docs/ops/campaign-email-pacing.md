# Campaign email pacing

Campaign email settings are stored in the independent Web PostgreSQL database.
Defaults are 30 emails per campaign calendar day, a three-minute minimum interval,
and Asia/Shanghai. The campaign detail Send Sequence section and creation wizard
expose daily cap and interval. Saving settings never starts a campaign or sends an
email. A mailbox's stricter cap or interval still applies; an existing six-minute
mailbox interval remains six minutes unless its owner separately changes it.

## Migration and startup

Deploy the additive Web migration `20260910180000_campaign_email_pacing` before
starting the new Web runtime. Use the Web migrator URL, scoped to the child process:

```sh
DATABASE_URL="$WEB_DATABASE_DIRECT_URL" scripts/use-node26 npm run db:deploy:web
```

The canonical database is not involved. Do not derive the Web target by rewriting
a canonical URL. Production contexts require a durable queue repository and fail
closed if it is missing. All Web instances must run the new send path together;
an old application instance cannot participate in the new advisory-lock gate.

The Web dev/preview runtime starts a bounded queue drain every 15 seconds, up to
25 due approved items per tick. It only reads already authorized JobRun rows. It
does not promote drafts or create sequence steps. `CAMPAIGN_FOLLOWUP_WORKER` remains
independent and off unless explicitly enabled. Stopping the Web runtime stops
new ticks and waits for its current drain. Queued delivery requires a running
Web process with its normal SMTP credentials.

## Outcomes and recovery

Version-one JobRun payloads pin tenant, actor, campaign, sender account, recipient,
approved rendered content, idempotency identity, and optional review/SendJob IDs.
Credentials and attachment bytes are not stored in these payloads.
First-round delivery identity is campaign plus recipient, shared across approval
and send-now request keys; scheduled steps retain their separate step identity.
Known legacy request/review journals continue to block replay after rollout.
Queued responses
use HTTP 202 with `status: queued` and `nextAttemptAt`; their sent count stays zero.
Review messages and scheduled SendJobs become sent only after successful transport
and local recording. SMTP remains the sole email transport.

Claims serialize account then campaign using PostgreSQL transaction advisory
locks. Claims use the current clock, campaign timezone and mailbox timezone, and
include historical successful SendAttempt records from before rollout. Running
reservations block their account and campaign. Successful completion extends the
spacing boundary conservatively to completion time. Midnight does not clear that
boundary. Conversation replies share mailbox reservations but stay synchronous;
reply content and attachments are never queued for background sending.

Definite temporary SMTP rejections and connection refusal/name-resolution failures
retry with 5/10/15/20 minute backoff, at most five actual attempts. Replaying an
HTTP request cannot bypass that backoff. Failed reservations remain in the daily
capacity ledger; pacing deferrals create neither transport calls, credit charges,
nor attempts. Suppressed recipients and ended campaigns cancel pending work;
paused campaigns or unavailable pinned senders defer it.

Suppression discovered after admission is also definite non-delivery: cancel the
queue and scheduled SendJob, and mark its review failed without a sent timestamp.
Quota refusal uses the same bounded backoff; its fifth refusal ends as a known
failure, not an ambiguous hold. Terminal failures leave SendJob attempts unchanged
and clear its retry schedule. Replenished credits permit other approved recipients
after ordinary spacing/capacity checks. Review/API results never report these
unsent outcomes as sent.

Transport timeouts/resets, provider acceptance followed by local write failure,
and abandoned running reservations are held. They never automatically expire into
another send. An ambiguous outcome blocks related work even on the next day.
An operator must compare SMTP provider logs with the deterministic Message-Id,
recipient, approved content and local journal before deciding any recovery. Do
not delete reservations, refund ambiguous capacity, or change an idempotency key
to force a retry. A held record is not proof that delivery failed. Recovery that
changes delivery state is a separate reviewed operational action.

This change adds no follow-up steps and does not authorize live activation or
deployment. Local tests use a disposable PostgreSQL database named
`aivoya_pacing_test`; the opt-in integration suite requires
`CAMPAIGN_PACING_TEST_DATABASE_URL` on localhost and rejects other hosts/names.

## Deferred follow-ups from review

- Bound reservation and historical-attempt queries under the pacing locks using
  equivalent indexed/windowed accounting; retain multiprocess and historical-send
  regression coverage before changing their capacity semantics.
- Isolate the queue worker in mocked Vite startup tests so they do not start a
  real worker against an offline fixture URL. The current warning is disclosed;
  production dev/preview startup must keep its independent queue drain.
