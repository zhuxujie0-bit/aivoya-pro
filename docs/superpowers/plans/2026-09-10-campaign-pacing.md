# Campaign Pacing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** Make campaign email dispatch durably honor 30/day and a three-minute minimum interval.

**Architecture:** A server-owned per-recipient dispatch queue and atomic database pacing gate wrap the existing SMTP/idempotency path. Campaign settings persist in the Web database. All campaign send entry points submit to this queue; a bounded worker drains only explicitly authorized queued work.

**Tech Stack:** TypeScript, React, Vitest, Web Prisma/PostgreSQL, existing JobRun storage and email transport.

**Spec:** `docs/superpowers/specs/2026-09-10-campaign-pacing.md`

## Global Constraints

- Work only in `/Users/winstonsu/aivoya-pro/.worktrees/fix-campaign-pacing-20260910`, branch `fix/campaign-pacing-20260910`.
- Node/npm commands use `AIVOYA_NODE24_BIN=/usr/local/bin scripts/use-node24`.
- Use apply_patch; do not commit secrets, generated assets, local databases, or node_modules.
- No production access, emails, deployment, push, merge, or changes to other worktrees.
- Daily default 30; spacing default 3 minutes; default campaign timezone Asia/Shanghai.
- Preserve stricter mailbox restrictions and never alter mailbox credentials.
- Durable concurrency control, tenant isolation, exact approved content, and fail-closed ambiguous sends are mandatory.
- Internal identifiers never reach the UI; use bilingual copy mappings.

### Task 1: Persist and enforce paced campaign dispatch end to end

**Files:**
- New focused queue/pacing modules and colocated tests under `apps/web/src/server/`.
- `apps/web/src/server/email-api.ts`, `email-prisma-repository.ts`, `email-runtime.ts`.
- `apps/web/src/server/campaign-api.ts`, `campaign-prisma-repository.ts`, `campaign-send-worker.ts`, `apps/web/vite.config.ts` as needed for composition.
- `apps/web/prisma/schema.prisma` and a new Web migration if settings require columns.
- `apps/web/src/lib/campaigns/client.ts`, `apps/web/src/lib/email/client.ts`.
- `apps/web/src/components/pages/campaigns/CreateCampaignWizard.tsx`, campaign/approval consumers and i18n catalogs that display queued results.
- `docs/OPEN-WORK.md` and focused operational documentation for migration, worker startup, and recovery.

**Interfaces:**
- Queue payload is versioned and records tenantId, campaignId, actorId, pinned channelAccountId, recipient, subject, body, origin, idempotencyKey, optional reviewMessageId. No plaintext credentials.
- Submission distinguishes `{status: 'sent'}` from `{status: 'queued', nextAttemptAt}` and permanent/ambiguous errors. Adapt existing DTOs without counting queued recipients as sent.
- Repository atomically enqueues/replays, claims due work under pacing constraints, records known outcomes, and holds uncertain work. SQL locking or compare-and-swap must be multi-process safe.
- In-memory implementation matches repository semantics for deterministic tests; production uses PostgreSQL, never an in-memory fallback.
- Existing SMTP path remains the only transport implementation.

- [ ] **Step 1: Write failing behavioral tests before implementation.**

Use a fake clock and transport recorder with literal expectations. The minimal test must demonstrate the current burst problem, e.g. two distinct authorized campaign sends at the same timestamp cause only one transport call after the fix. Required boundary assertions:

```ts
expect(sentAt).toEqual([Date.parse('2026-09-10T01:00:00Z')])
// tick at +179999: still one; tick at +180000: second send allowed
expect(dayOneAccepted).toBe(30)
expect(thirtyFirst.status).toBe('queued')
expect(replayedTransportCalls).toBe(1)
```

Also cover concurrent claims, restart from persisted state, new day rollover
without interval bypass, pause, suppression, stopped/errored sender, retries,
and the three campaign entry paths. Assert no credit/transport call on deferral.

- [ ] **Step 2: Run focused tests and record the expected red failure.**

Run with an offline dummy DATABASE_URL only for code generation. Existing baseline:
`npm test --workspace @aivoya/web -- src/server/email-api.test.ts src/server/campaign-api.test.ts src/server/campaign-send-worker.test.ts`: 60 passed.

- [ ] **Step 3: Implement the queue, atomic gate, and settings persistence.**

Use JobRun for versioned queued items when appropriate; store pacing counters or reservations durably. Serialize competing account/campaign claims in a fixed lock order. Check actual current time at each claim, never reuse a tick's old timestamp for every send. Prevent an in-flight or ambiguous send from freeing a slot unsafely. Do not refund ambiguous capacity. Use timezone calendar boundaries, not host-local date arithmetic. Add validated create/read/update settings and migration without altering existing applied migrations.

- [ ] **Step 4: Wire all campaign entry points and worker; update UI truthfully.**

First-round approval and send-now submit authorized work, preserving sender/recipient/content and idempotency. Scheduled steps use the same queue. Queued/deferred results neither mark Message/SendJob sent nor increment metrics/retry failures. Drain only approved queued work; do not activate old draft/paused campaigns or turn on follow-up behavior. Wire wizard daily cap and spacing into the API; provide an update path for existing drafts. Leave conversation-reply behavior unchanged unless required to preserve a stricter account-wide restriction, and test any touched path.

- [ ] **Step 5: Verify and document.**

User-added requirement: expose editable sending interval and daily limit within
the existing campaign detail/settings UI as well as creation. Persist changes
through the campaign API and explain that stricter mailbox restrictions win.

Run focused queue, email, campaign, worker, client and UI tests, i18n checks,
Prisma validation/generation for the Web schema, typecheck, lint, and git diff
--check. Use a disposable local PostgreSQL target for true race/transaction
tests when available; never use production URLs. Report unavailable or failing
checks honestly. Existing broader security/lint failures are not in scope.
Document migration and rollout requirements and conservative crash recovery.

- [ ] **Step 6: Self-review and commit the isolated task.**

Review the diff against every acceptance criterion. Commit only task files;
do not push, deploy, or send live mail. Write a report containing red/green
evidence, tests, commits, implementation decisions, and limitations.
