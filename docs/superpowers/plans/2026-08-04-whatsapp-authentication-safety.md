# WhatsApp Authentication Safety Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every QR login a single bounded, user-initiated attempt that never turns provider failures, QR refreshes, disconnects, or worker restarts into uncontrolled WhatsApp authentication retries.

**Architecture:** Persist authentication-window and circuit-breaker state on `WhatsAppAccount`, enforce admission transactionally, and let the session manager own one cancelable deadline for one engine. Start-session failures become terminal; recovery restores connected credentials once while fencing interrupted QR attempts. Existing Settings and Unibox layout stays unchanged.

**Tech Stack:** TypeScript 5.9, Prisma 7 with SQLite, Vitest 4, React 19, `whatsapp-web.js` 1.34.7, Node.js 20.

## Global Constraints

- One Connect or Reconnect action creates at most one `start-session` job, one engine, and one five-minute authentication window.
- QR refreshes update the code but never create jobs, engines, attempts, retries, or deadline extensions.
- `ready` keeps one linked-device engine running, clears attempt/cooldown state, and hides historical QR codes.
- Authentication failure, startup failure, timeout, and connected-session disconnect never call `engine.start` automatically.
- The first consecutive authentication failure requires explicit action; the second and later failures impose a six-hour cooldown.
- Restart restores only connected accounts once; interrupted login attempts require explicit action and are not counted as provider failures.
- Stop/delete cancel deadline work without incrementing failures.
- Preserve current UI layout, email behavior, ownership, and admin read-only behavior.
- Tests use fake engines and clocks and never contact WhatsApp.
- Production worker runtime remains Node.js 20.

---

### Task 1: Persist the authentication guard

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/20260804090000_whatsapp_authentication_safety/migration.sql`
- Modify: `src/server/whatsapp-types.ts`
- Modify: `src/server/whatsapp-prisma-repository.ts`
- Test: `src/server/whatsapp-prisma-repository.test.ts`

**Interfaces:**
- Add `authAttemptStartedAt`, `authAttemptExpiresAt`, `reconnectAllowedAt`, and `consecutiveAuthFailures` to `WhatsAppAccountRecord`.
- Extend `AcceptWhatsAppLifecycleInput` with optional `authAttemptExpiresAt`.
- Export `WhatsAppLifecycleCooldownError` with `reconnectAllowedAt: Date`.
- Add `completeAuthenticationAttempt(input)`, `failAuthenticationAttempt(input)`, and `interruptAuthenticationAttempts(at)` repository methods.

- [ ] **Step 1: Write the failing migration/projection test**

Assert a migrated real account has literal defaults:

```ts
expect(account).toMatchObject({
  authAttemptStartedAt: null,
  authAttemptExpiresAt: null,
  reconnectAllowedAt: null,
  consecutiveAuthFailures: 0,
})
```

The production break caught is a missing migration column or discarded persisted state.

- [ ] **Step 2: Run RED**

Run `npm test -- src/server/whatsapp-prisma-repository.test.ts`. Expect failure because the fields do not exist.

- [ ] **Step 3: Add schema, migration, and projections**

Add:

```prisma
authAttemptStartedAt    DateTime?
authAttemptExpiresAt    DateTime?
reconnectAllowedAt      DateTime?
consecutiveAuthFailures Int       @default(0)
```

The migration uses four `ALTER TABLE ... ADD COLUMN` statements, with `consecutiveAuthFailures INTEGER NOT NULL DEFAULT 0`. Extend `AccountRow`, record/input types, `toAccountRecord`, and `accountLifecycleData`. Run `npx prisma generate`.

- [ ] **Step 4: Write failing admission tests**

Prove two start requests with different idempotency keys reuse one job and retain the first literal deadline. Set `reconnectAllowedAt` six hours ahead and prove a new start throws `WhatsAppLifecycleCooldownError`, creates no job, and changes no timestamp.

- [ ] **Step 5: Run RED**

Run the named repository tests. Expect failure because start admission neither persists a deadline nor checks cooldown.

- [ ] **Step 6: Implement atomic admission**

For `start-session`, validate `availableAt` and `authAttemptExpiresAt`, reject an active cooldown, reuse active work before mutation, and set attempt timestamps only with a newly created job. Stop/delete clear attempt timestamps. The error contract is:

```ts
export class WhatsAppLifecycleCooldownError extends Error {
  constructor(readonly reconnectAllowedAt: Date) {
    super("WhatsApp authentication is cooling down")
  }
}
```

- [ ] **Step 7: Write failing finalization/recovery tests**

With real SQLite state, prove:
- the same attempt fails only once;
- first failure has no cooldown;
- the second distinct failure sets exactly six hours;
- success resets failures and all attempt/cooldown timestamps;
- a stale attempt timestamp cannot mutate a newer attempt;
- recovery changes connecting/reconnecting to `action-required`, clears attempt fields, terminally fails unfinished start jobs, does not increment failures, and leaves connected accounts unchanged.

- [ ] **Step 8: Run RED**

Expect failure because finalization APIs do not exist.

- [ ] **Step 9: Implement fenced finalization**

Implement:

```ts
completeAuthenticationAttempt(input: {
  accountId: string
  authAttemptStartedAt: Date
  connectedAt: Date
  phoneNumber: string
  displayName?: string
}): Promise<boolean>

failAuthenticationAttempt(input: {
  accountId: string
  authAttemptStartedAt: Date
  failedAt: Date
  error: string
  failureThreshold: 2
  cooldownMs: 21_600_000
}): Promise<boolean>

interruptAuthenticationAttempts(at: Date): Promise<number>
```

Use an exact account/start-timestamp predicate and a transaction so competing timeout/provider paths cannot both increment. Recovery fails nonterminal start jobs before polling.

- [ ] **Step 10: Verify and commit**

Run `npx prisma generate`, the repository test file, and `git diff --check`. Commit as `feat: persist WhatsApp authentication safety state`.

---

### Task 2: Bound one session and remove automatic reconnect

**Files:**
- Modify: `src/server/whatsapp-session-manager.ts`
- Test: `src/server/whatsapp-session-manager.test.ts`
- Modify: `src/server/whatsapp-webjs-engine.ts`
- Test: `src/server/whatsapp-webjs-engine.test.ts`

**Interfaces:**
- Consume Task 1 finalization methods.
- Extend `WhatsAppSessionAccount` with nullable attempt timestamps.
- Extend `WhatsAppSessionClock` with cancelable `schedule(milliseconds)`.
- Keep public manager method names unchanged.
- Make engine stop able to abort an in-progress start instead of waiting behind it.

- [ ] **Step 1: Write failing explicit-action disconnect test**

Replace reconnect expectations: after `disconnected`, the engine stops once, status becomes `action-required`, the session becomes unusable, and advancing time never calls `engine.start` again. This catches reintroduction of provider-driven authentication.

- [ ] **Step 2: Run RED**

Run `npm test -- src/server/whatsapp-session-manager.test.ts`. It must fail because `reconnectSession` currently invokes `engine.start`.

- [ ] **Step 3: Remove automatic reconnect**

Delete reconnect policy/delay/task logic. A disconnected session claims one terminal generation, cancels deadline work, stops the engine, removes listeners/session state, clears active attempt fields, and persists `action-required`. Credentials remain.

- [ ] **Step 4: Write failing five-minute-window tests**

Start an account with literal timestamps five minutes apart, emit several QRs, trigger the controlled deadline, and assert one stop and one `failAuthenticationAttempt` using the original timestamp. Prove QR events do not reschedule; stop/delete cancels without recording failure.

- [ ] **Step 5: Run RED**

Expect failure because no authentication deadline exists.

- [ ] **Step 6: Implement one cancelable deadline**

Store one scheduled wait on `ActiveSession`. Create it only when both timestamps exist. QR/pairing handlers only enqueue. Expiry claims terminal handling, stops once, conditionally finalizes failure once, and removes the session. Ready, stop, delete, auth failure, start failure, and disconnect cancel it.

- [ ] **Step 7: Write failing ready/failure race tests**

Prove ready before expiry calls `completeAuthenticationAttempt`, cancels timeout, preserves the engine, and a later timer cannot mutate state. Prove auth-failure racing timeout yields one stop and one durable failure.

- [ ] **Step 8: Implement success/failure handling**

Explicit attempts use Task 1 conditional methods. Restored connected sessions have null attempt timestamps: ready uses the existing identity update, while restore failure becomes `action-required` without retry or counter increment.

- [ ] **Step 8a: Make timeout teardown preempt an in-progress engine start**

Add a failing adapter test where provider initialization remains pending and `stop()` is invoked. Prove `stop()` destroys the active provider client without waiting for initialization, the pending start settles safely, and a later provider event cannot revive the engine. Implement a lifecycle generation/abort fence in the adapter without changing its public interface.

- [ ] **Step 9: Verify and commit**

Run the session-manager tests and `git diff --check`. Commit as `feat: bound WhatsApp login sessions`.

---

### Task 3: Make authentication jobs terminal and recovery safe

**Files:**
- Modify: `src/server/whatsapp-worker.ts`
- Modify: `src/server/whatsapp-worker-entry.ts`
- Test: `src/server/whatsapp-worker.test.ts`
- Test: `src/server/whatsapp-worker-entry.test.ts`

**Interfaces:**
- Consume Task 1 recovery/finalization methods.
- Pass full attempt timestamps through `sessionAccount(account)`.
- Leave send-text retry policy unchanged.

- [ ] **Step 1: Write failing terminal-start-job test**

Make session start reject. Assert the start job fails after one attempt, has no retry time, finalizes the original attempt, and does not alter send-text retries. This catches generic five-attempt authentication retry.

- [ ] **Step 2: Run RED**

Run `npm test -- src/server/whatsapp-worker.test.ts`. Expect failure because start currently calls `retryJob`.

- [ ] **Step 3: Implement terminal start failure**

Give `start-session` its own failure branch. The attempt fence makes duplicate finalization a no-op. Fail the claimed job with a sanitized message and never call `retryJob` for authentication. Preserve other job/event retry behavior.

- [ ] **Step 4: Write failing restart tests**

Prove one connected account restores exactly once; connecting/reconnecting accounts and unfinished start jobs are interrupted before first poll; stopped/action-required accounts never start; a connected restore failure remains action-required without another start.

- [ ] **Step 5: Run RED**

Run `npm test -- src/server/whatsapp-worker-entry.test.ts`. Expect failure because interrupted attempts are not fenced before polling.

- [ ] **Step 6: Fence startup recovery**

Call `interruptAuthenticationAttempts(now())` before `listRecoveryAccounts()`. Restore only connected accounts. Include nullable attempt timestamps in `sessionAccount`. Restore failure never queues work.

- [ ] **Step 7: Verify and commit**

Run worker and entrypoint tests plus `git diff --check`. Commit as `fix: stop WhatsApp authentication retry loops`.

---

### Task 4: Enforce API cooldown and QR visibility

**Files:**
- Modify: `src/server/whatsapp-api.ts`
- Modify: `src/server/whatsapp-runtime.ts`
- Modify: `src/lib/whatsapp/client.ts`
- Modify: `src/components/pages/settings/WhatsAppConnectionDialog.tsx`
- Test: corresponding API, runtime, client, and dialog test files.

**Interfaces:**
- Public account/status add `reconnectAllowedAt: string | null`.
- HTTP 409 error code is `authentication_cooldown` with a sanitized ISO `reconnectAllowedAt`.
- Existing endpoint names and UI layout remain unchanged.

- [ ] **Step 1: Write failing API tests**

Prove connect/reconnect passes an expiry exactly 300,000 ms after `now`; cooldown maps to 409 without work; status returns a code only when account status is connecting/reconnecting, its attempt deadline is future, and the event TTL is future. Connected, stopped, action-required, and expired attempts return `connectionCode: null`.

- [ ] **Step 2: Run RED**

Run `npm test -- src/server/whatsapp-api.test.ts`. Expect failure because current status gates only on event TTL.

- [ ] **Step 3: Implement API guard**

Use fixed `AUTH_ATTEMPT_WINDOW_MS = 300_000`. Catch only `WhatsAppLifecycleCooldownError` around admission and return:

```json
{
  "ok": false,
  "error": {
    "code": "authentication_cooldown",
    "message": "WhatsApp authentication is temporarily paused.",
    "reconnectAllowedAt": "<ISO timestamp>"
  }
}
```

Gate QR and pairing codes by lifecycle status plus account/event expiry.

- [ ] **Step 4: Write failing client/dialog tests**

Prove the client allowlists a valid cooldown timestamp, rejects malformed values, and localizes `authentication_cooldown`. Prove the existing dialog disables Connect/Reconnect while cooldown is future and uses existing error/toast regions without new layout.

- [ ] **Step 5: Run RED**

Run client and dialog test files; expect failure.

- [ ] **Step 6: Implement minimal projection/UI feedback**

Add `reconnectAllowedAt` to public types and optional validated client error metadata. Reuse current buttons, status text, and toast; do not add/reposition elements.

- [ ] **Step 7: Verify and commit**

Run API, runtime, client, and dialog tests plus `git diff --check`. Commit as `feat: expose WhatsApp authentication safety state`.

---

### Task 5: Document and verify

**Files:**
- Modify: `docs/operations/whatsapp-worker.md`
- Modify: `.env.example` only if current text incorrectly suggests retry overrides.

- [ ] **Step 1: Update operations guide**

Document one five-minute attempt, in-attempt QR refresh, persistent connected engine, explicit reconnect, two-failure/six-hour breaker, connected-only restoration, and restriction handling without account recreation/restarts.

- [ ] **Step 2: Run focused suites**

Run all WhatsApp repository, manager, worker, entrypoint, API, runtime, client, and dialog tests. Expect no fake-timer leaks or unhandled rejections.

- [ ] **Step 3: Apply migration locally**

Run `npx prisma migrate deploy`. Confirm existing accounts receive null timestamps and zero failures. Do not reconnect a real number.

- [ ] **Step 4: Run complete verification**

Run `npm test`, `npm run build`, `git diff --check`, and `git status --short`.

- [ ] **Step 5: Commit documentation**

Commit changed operational documentation as `docs: explain WhatsApp authentication safeguards`.
