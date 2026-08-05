# Native WhatsApp Worker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan.

**Goal:** Add employee-owned, multi-number WhatsApp connectivity to Aivoya so inbound one-to-one messages, manual outreach, AI drafts, and replies work through the existing Unibox while tenant admins remain read-only by default.

**Architecture:** Aivoya remains the system of record and public API. A separate internal worker uses a fakeable WhatsApp engine with a `whatsapp-web.js` production adapter, exchanges durable jobs and events through the existing SQLite database, persists account-scoped conversations, and routes replies through a channel-neutral transport boundary. Existing email behavior remains intact.

**Tech Stack:** TypeScript 5.9, React 19, Vite 7, Vitest 4, Prisma 7 with SQLite, `whatsapp-web.js` 1.34.7, Puppeteer/Chromium, existing Nodemailer/IMAP email stack.

## Global Constraints

- Preserve the current Settings and Unibox layout and visual language. Only add the connection state needed inside the existing WhatsApp integration flow and an existing-style read-only notice for admins.
- Do not add campaigns, bulk recipient arrays, groups, broadcasts, newsletters, statuses, media transfer, LinkedIn, an OpenWA dashboard/API/database, or delegated admin sending.
- A sales actor can access and send only through accounts and conversations they own. An admin can read all conversations in its tenant but receives `403` when attempting to send through an employee-owned account. Cross-tenant and cross-owner reads return `404`.
- Use `RequestActor { tenantId, userId, role: "admin" | "sales" }` at every account, conversation, draft, and send boundary. Development fallback identity must be explicit and production must fail closed without an authenticated resolver.
- Keep the existing email `ChannelAccount` table and SMTP/IMAP implementation. WhatsApp uses a dedicated account table and a generic transport registry.
- Preserve unrelated user changes, especially the existing dirty `vite.config.ts` search-leads wiring. Never replace that file wholesale.
- All implementation follows red-green-refactor: add a focused test, run it and confirm the expected failure, add minimal code, then run it green before refactoring.
- No test contacts real WhatsApp users. Worker integration tests use a fake engine; live verification is manual and uses dedicated controlled numbers.
- Pin `whatsapp-web.js` to `1.34.7`. Session credentials stay under a configured worker-owned directory and are never returned by the API or written to routine logs.
- SQLite supports one WhatsApp worker in v1. Job claiming must be atomic and account sends must be serialized.

---

### Task 1: Add the trusted actor boundary and channel-neutral conversation contract

**Files:**
- Create: `src/server/request-actor.ts`
- Create: `src/server/request-actor.test.ts`
- Modify: `src/server/inbound-email-api.ts`
- Modify: `src/server/inbound-email-api.test.ts`
- Modify: `src/server/inbound-email-draft.ts`
- Modify: `src/server/inbound-email-draft.test.ts`
- Modify: `src/server/inbound-email-prisma-repository.ts`
- Modify: `src/server/inbound-email-prisma-repository.test.ts`
- Modify: `src/server/email-runtime.ts`
- Modify: `src/server/email-runtime.test.ts`
- Modify: `src/lib/email/inbox-client.ts`
- Modify: `src/lib/email/inbox-client.test.ts`

**Step 1: Write failing actor and scoping tests**

Test these observable behaviors:

- `createDevelopmentActorResolver(env)` resolves a configured non-production actor and throws during production startup.
- Conversation listing passes the resolved actor, not a hardcoded tenant.
- Sales listing scopes by both `tenantId` and `ownerUserId`; admin listing scopes only by `tenantId`.
- Draft lookup performs a direct actor-scoped lookup and cross-owner/cross-tenant access returns not found.
- Existing email-only records remain visible for the configured development actor.

Use these interfaces exactly:

```ts
export interface RequestActor {
  tenantId: string
  userId: string
  role: "admin" | "sales"
}

export interface ActorResolver {
  resolve(request: Request): Promise<RequestActor>
}
```

Extend the live conversation DTO with `channel: "email" | "whatsapp"`, `channelAccountId: string | null`, `ownerUserId: string | null`, `canReply: boolean`, and message `status: string`.

**Step 2: Run focused tests and confirm RED**

Run:

```bash
npm test -- src/server/request-actor.test.ts src/server/inbound-email-api.test.ts src/server/inbound-email-draft.test.ts src/server/inbound-email-prisma-repository.test.ts src/server/email-runtime.test.ts src/lib/email/inbox-client.test.ts
```

Confirm failures are caused by the missing actor resolver and actor-aware repository/API signatures.

**Step 3: Implement the minimum actor-aware contract**

- Add a resolver factory that accepts explicit development values and throws if production has no real resolver.
- Inject `ActorResolver` into the runtime and resolve once per request.
- Replace hardcoded conversation/draft tenant inputs with `RequestActor`.
- Keep email sync account scheduling tenant behavior unchanged for now; this task only changes browser-facing authorization boundaries.
- Make actor-scoped repository queries direct and avoid loading all conversations to find one ID.
- Calculate `canReply`: owned sales conversations are true; employee-owned conversations seen by admins are false; legacy email conversations follow existing email behavior for the configured development actor.

**Step 4: Run focused tests and confirm GREEN**

Run the Step 2 command and confirm all selected tests pass.

**Step 5: Commit**

```bash
git add src/server/request-actor.ts src/server/request-actor.test.ts src/server/inbound-email-api.ts src/server/inbound-email-api.test.ts src/server/inbound-email-draft.ts src/server/inbound-email-draft.test.ts src/server/inbound-email-prisma-repository.ts src/server/inbound-email-prisma-repository.test.ts src/server/email-runtime.ts src/server/email-runtime.test.ts src/lib/email/inbox-client.ts src/lib/email/inbox-client.test.ts
git commit -m "feat: add actor-scoped conversation boundary"
```

---

### Task 2: Add forward-only WhatsApp persistence and durable coordination

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/20260730120000_native_whatsapp_worker/migration.sql`
- Create: `src/server/whatsapp-types.ts`
- Create: `src/server/whatsapp-prisma-repository.ts`
- Create: `src/server/whatsapp-prisma-repository.test.ts`

**Step 1: Write failing migration and repository tests**

Use temporary SQLite databases and cover both a fresh migration and upgrade from the two existing migrations. Seed legacy email conversations/messages before applying the new migration.

Test:

- Legacy email conversations backfill `channelAccountId` from their messages before the account-scoped unique index is created.
- Ambiguous legacy conversations with messages from multiple accounts abort migration with a clear diagnostic instead of silently choosing an owner.
- Two WhatsApp accounts can have the same external chat ID without collision; the same account cannot duplicate it.
- Provider-event dedupe is account-scoped.
- Job idempotency is account-scoped.
- Two concurrent claimers cannot claim the same job; expired leases become claimable.
- Owner/tenant account lookups enforce the actor policy.

**Step 2: Run the new repository test and confirm RED**

```bash
npm test -- src/server/whatsapp-prisma-repository.test.ts
```

**Step 3: Implement the schema and forward-only migration**

Add nullable `Conversation.channelAccountId` and `Conversation.ownerUserId`, indexes for actor listing, and replace the old unique key with `(tenantId, channel, channelAccountId, externalThreadId)` only after legacy email backfill.

Add:

- `WhatsAppAccount` with opaque `sessionKey`, owner/tenant fields, status, engine, credential key, limits/counters, connection timestamps, error and worker heartbeat fields.
- `WhatsAppJob` with type, JSON payload, idempotency key, lease fields, attempts, availability, terminal status, and indexes for claiming.
- `WhatsAppEvent` with provider event identity, JSON payload, attempts, availability, processed timestamp, and account-scoped uniqueness.

Keep `ownerUserId` scalar-only because no production user table exists. Do not add cross-table cascades. Do not edit historical migrations. Avoid a naïve unique constraint on empty `Message.providerMessageId`; use event uniqueness and guarded repository lookup for message dedupe.

Implement atomic SQLite claiming using a conditional mutation in a short transaction, not `findFirst` followed by an unconditional update. Define repository types for account lifecycle, enqueue/claim/complete/retry/fail jobs, enqueue/claim/complete/fail events, heartbeat, message persistence, and acknowledgment updates.

**Step 4: Generate Prisma and run GREEN**

```bash
npx prisma validate
npm run db:generate
npm test -- src/server/whatsapp-prisma-repository.test.ts
```

**Step 5: Commit**

```bash
git add prisma/schema.prisma prisma/migrations/20260730120000_native_whatsapp_worker/migration.sql src/server/whatsapp-types.ts src/server/whatsapp-prisma-repository.ts src/server/whatsapp-prisma-repository.test.ts
git commit -m "feat: add durable WhatsApp persistence"
```

---

### Task 3: Build the fakeable engine and session lifecycle

**Files:**
- Modify: `package.json`
- Modify: `package-lock.json`
- Create: `src/server/whatsapp-engine.ts`
- Create: `src/server/whatsapp-session-manager.ts`
- Create: `src/server/whatsapp-session-manager.test.ts`
- Create: `src/server/whatsapp-webjs-engine.ts`
- Create: `src/server/whatsapp-webjs-engine.test.ts`

**Step 1: Write failing engine-contract and lifecycle tests**

Create an in-memory fake engine in test utilities and cover:

- start produces QR/pairing events and ready updates account identity/status;
- disconnect transitions through reconnecting with bounded exponential backoff and jitter injection;
- authentication loss transitions to `action-required` without an infinite reconnect loop;
- explicit stop preserves credentials, while delete logs out and requests credential cleanup;
- inbound, acknowledgment, and session events contain only the engine session key and provider fields—never caller-supplied tenant/owner data;
- credential paths reject traversal and remain under the configured session root.

**Step 2: Run focused tests and confirm RED**

```bash
npm test -- src/server/whatsapp-session-manager.test.ts src/server/whatsapp-webjs-engine.test.ts
```

**Step 3: Implement the engine boundary and adapter**

Define an event-emitting `WhatsAppEngine` interface with start, stop, logout, sendText, and session-state operations. Inject clock, random/jitter, credential store, and engine factory into the session manager.

Install exactly:

```bash
npm install whatsapp-web.js@1.34.7
```

Wrap `whatsapp-web.js` and its `LocalAuth`/Puppeteer setup behind the interface. Configure executable path and headless flags from environment; do not instantiate Chromium at module import time. Sanitize engine errors and never log QR values, credentials, or full message bodies.

**Step 4: Run focused tests and confirm GREEN**

Run the Step 2 command.

**Step 5: Commit**

```bash
git add package.json package-lock.json src/server/whatsapp-engine.ts src/server/whatsapp-session-manager.ts src/server/whatsapp-session-manager.test.ts src/server/whatsapp-webjs-engine.ts src/server/whatsapp-webjs-engine.test.ts
git commit -m "feat: add WhatsApp engine session lifecycle"
```

---

### Task 4: Implement durable worker job and inbound-event processing

**Files:**
- Create: `src/server/whatsapp-worker.ts`
- Create: `src/server/whatsapp-worker.test.ts`
- Create: `src/server/whatsapp-message.ts`
- Create: `src/server/whatsapp-message.test.ts`
- Modify: `src/server/whatsapp-prisma-repository.ts`
- Modify: `src/server/whatsapp-prisma-repository.test.ts`

**Step 1: Write failing worker tests**

Using the fake engine and a temporary SQLite database, test:

- start/stop/delete/send-text jobs are leased, processed, completed, retried with bounded backoff, and terminally failed after the configured maximum;
- only one send is in flight per account;
- duplicate idempotency keys do not send twice after worker restart;
- message events reject groups (`@g.us`), broadcasts, newsletters/channels, status, and self-echo;
- text messages normalize international identity and persist account-scoped conversations/messages using tenant and owner from the stored account;
- unsupported media persists a safe placeholder without downloading content;
- duplicate provider messages do not create duplicate messages or drafts;
- acknowledgment events update pending/sent/delivered/read states monotonically;
- incoming messages invoke the existing classification/draft pipeline through an injected channel-neutral evidence/draft service.

**Step 2: Run focused tests and confirm RED**

```bash
npm test -- src/server/whatsapp-message.test.ts src/server/whatsapp-worker.test.ts src/server/whatsapp-prisma-repository.test.ts
```

**Step 3: Implement the worker loop and processors**

- Poll durable jobs/events without a public listener.
- Resolve account/session ownership only from persistence.
- Keep text length, daily limit, short-window limit, randomized delay, and retry constants in one policy object with conservative defaults.
- Persist an outgoing message as `pending` before enqueueing send; on success store provider ID and `sentAt`; on failure retain original text and sanitized failure state.
- For manual first contact, create the conversation only once the durable send is accepted, while still preventing duplicate acceptance via idempotency.
- Reuse the existing AI classifier/draft logic through an adapter; do not duplicate email-specific implementation.

**Step 4: Run focused tests and confirm GREEN**

Run the Step 2 command.

**Step 5: Commit**

```bash
git add src/server/whatsapp-worker.ts src/server/whatsapp-worker.test.ts src/server/whatsapp-message.ts src/server/whatsapp-message.test.ts src/server/whatsapp-prisma-repository.ts src/server/whatsapp-prisma-repository.test.ts
git commit -m "feat: process durable WhatsApp work"
```

---

### Task 5: Add owner-scoped WhatsApp account and manual-outreach APIs

**Files:**
- Create: `src/server/whatsapp-api.ts`
- Create: `src/server/whatsapp-api.test.ts`
- Create: `src/server/whatsapp-runtime.ts`
- Create: `src/server/whatsapp-runtime.test.ts`
- Create: `src/lib/whatsapp/client.ts`
- Create: `src/lib/whatsapp/client.test.ts`
- Modify: `src/server/email-runtime.ts`
- Modify: `src/server/email-runtime.test.ts`

**Step 1: Write failing route/client tests**

Cover:

- list/create/connect/reconnect/stop/delete account routes resolve the actor and enforce ownership/tenant scoping;
- status polling returns status, phone/display name, latest non-expired QR or pairing code, timestamps, and sanitized error—but never credential storage keys or raw engine data;
- admin can list tenant accounts for read visibility but cannot mutate an employee-owned account;
- `POST /api/v1/whatsapp/accounts/:accountId/messages` accepts exactly one E.164-compatible recipient and non-empty text, requires an idempotency key, rejects arrays and bulk-shaped payloads, and returns the persisted pending message/conversation;
- cross-owner/cross-tenant resources return `404`; intentional admin send returns `403`;
- browser client uses the exact routes and surfaces localized sanitized errors.

**Step 2: Run focused tests and confirm RED**

```bash
npm test -- src/server/whatsapp-api.test.ts src/server/whatsapp-runtime.test.ts src/lib/whatsapp/client.test.ts src/server/email-runtime.test.ts
```

**Step 3: Implement the API/runtime/client**

Expose only Aivoya routes. Enqueue durable lifecycle/send jobs; do not call the engine from request handlers. Compose WhatsApp routing alongside existing email routing without removing search/buyer runtime behavior. Use `crypto.randomUUID()` for opaque session keys. Polling reads latest safe connection event and treats QR/pairing values as short-lived.

**Step 4: Run focused tests and confirm GREEN**

Run the Step 2 command.

**Step 5: Commit**

```bash
git add src/server/whatsapp-api.ts src/server/whatsapp-api.test.ts src/server/whatsapp-runtime.ts src/server/whatsapp-runtime.test.ts src/lib/whatsapp/client.ts src/lib/whatsapp/client.test.ts src/server/email-runtime.ts src/server/email-runtime.test.ts
git commit -m "feat: expose native WhatsApp account API"
```

---

### Task 6: Route Unibox replies through channel transports

**Files:**
- Create: `src/server/conversation-transport.ts`
- Create: `src/server/conversation-transport.test.ts`
- Create: `src/server/conversation-service.ts`
- Create: `src/server/conversation-service.test.ts`
- Modify: `src/server/email-api.ts`
- Modify: `src/server/email-api.test.ts`
- Modify: `src/server/email-prisma-repository.ts`
- Modify: `src/server/inbound-email-api.ts`
- Modify: `src/server/inbound-email-prisma-repository.ts`
- Modify: `src/lib/email/client.ts`
- Modify: `src/lib/email/client.test.ts`

**Step 1: Write failing transport and regression tests**

Test:

- registry selects email or WhatsApp from the persisted conversation channel;
- email replies still call SMTP synchronously and preserve attachment/idempotency behavior;
- WhatsApp replies create a pending message and enqueue a `send-text` job without calling SMTP;
- sales can reply only to owned WhatsApp conversations/accounts;
- admin read-only send returns `403`; hidden cross-owner/cross-tenant conversation returns `404`;
- unsupported/forged channel input cannot override the stored channel;
- list endpoint returns email and WhatsApp conversations with status and `canReply`.

**Step 2: Run focused tests and confirm RED**

```bash
npm test -- src/server/conversation-transport.test.ts src/server/conversation-service.test.ts src/server/email-api.test.ts src/server/inbound-email-api.test.ts src/server/inbound-email-prisma-repository.test.ts src/lib/email/client.test.ts
```

**Step 3: Implement generic reply routing**

Move reply orchestration to `ConversationService`; preserve the current SMTP behavior as `EmailConversationTransport`; add `WhatsAppConversationTransport` that enqueues durable sends. Keep a single `POST /api/v1/conversations/:id/reply` route and accept text plus existing email attachment input. Reject attachments when the persisted channel is WhatsApp.

Rename types only where necessary; compatibility exports may remain in the email client to avoid unrelated UI churn.

**Step 4: Run focused tests and confirm GREEN**

Run the Step 2 command, then the focused email regression suite from the end of this plan.

**Step 5: Commit**

```bash
git add src/server/conversation-transport.ts src/server/conversation-transport.test.ts src/server/conversation-service.ts src/server/conversation-service.test.ts src/server/email-api.ts src/server/email-api.test.ts src/server/email-prisma-repository.ts src/server/inbound-email-api.ts src/server/inbound-email-prisma-repository.ts src/lib/email/client.ts src/lib/email/client.test.ts
git commit -m "feat: route Unibox replies by channel"
```

---

### Task 7: Wire live WhatsApp data into the existing Unibox and Settings surfaces

**Files:**
- Modify: `src/components/pages/inbox/live-data.ts`
- Modify: `src/components/pages/inbox/live-data.test.ts`
- Modify: `src/pages/Inbox.tsx`
- Create: `src/components/pages/inbox/whatsapp-unibox.test.tsx`
- Modify: `src/components/pages/settings/IntegrationsSection.tsx`
- Create: `src/components/pages/settings/WhatsAppConnectionDialog.tsx`
- Create: `src/components/pages/settings/WhatsAppConnectionDialog.test.tsx`
- Modify: `src/components/pages/settings/data.ts`

**Step 1: Write failing UI behavior tests**

Cover:

- `mapLiveConversation` uses `dto.channel` and maps message delivery status rather than forcing email;
- WhatsApp composer calls the existing persisted reply route and does not append a fake local sent message;
- `canReply: false` disables the existing composer and shows an existing-style concise admin read-only explanation;
- current email compose/reply behavior remains unchanged;
- clicking the existing WhatsApp integration opens a matching dialog that polls/list accounts, displays QR or pairing code and status, and invokes connect/reconnect/disconnect/delete actions;
- no campaign, bulk recipient, or new navigation control appears.

**Step 2: Run focused tests and confirm RED**

```bash
npm test -- src/components/pages/inbox/live-data.test.ts src/components/pages/inbox/whatsapp-unibox.test.tsx src/components/pages/settings/WhatsAppConnectionDialog.test.tsx
```

**Step 3: Implement minimal UI wiring**

Reuse existing dialog, button, badge, icon, spacing, typography, toast, and polling patterns. Do not redesign the cards or inbox. Keep QR rendering dependency-free if the server returns a displayable data URL; otherwise use the smallest maintained QR renderer and document the dependency. Poll persisted state and refresh the conversation list after a reply is accepted.

**Step 4: Run focused tests and confirm GREEN**

Run the Step 2 command.

**Step 5: Commit**

```bash
git add src/components/pages/inbox/live-data.ts src/components/pages/inbox/live-data.test.ts src/pages/Inbox.tsx src/components/pages/inbox/whatsapp-unibox.test.tsx src/components/pages/settings/IntegrationsSection.tsx src/components/pages/settings/WhatsAppConnectionDialog.tsx src/components/pages/settings/WhatsAppConnectionDialog.test.tsx src/components/pages/settings/data.ts
git commit -m "feat: connect WhatsApp to existing Unibox UI"
```

---

### Task 8: Add worker entrypoint, deployment configuration, and recovery verification

**Files:**
- Modify: `package.json`
- Modify: `.env.example`
- Modify: `.gitignore`
- Modify: `vite.config.ts`
- Create: `src/server/whatsapp-worker-entry.ts`
- Create: `src/server/whatsapp-worker-entry.test.ts`
- Create: `docs/operations/whatsapp-worker.md`

**Step 1: Write failing composition and recovery tests**

Test:

- entrypoint refuses production startup without database URL, authenticated actor configuration for the API, session root, and usable browser configuration;
- worker starts existing persisted sessions, updates heartbeat, recovers expired jobs, and stops sessions/loops gracefully on shutdown;
- API health state detects a stale worker heartbeat without exposing credentials;
- runtime composition preserves all current Vite middleware paths, including user-added search-leads Prisma wiring.

**Step 2: Run focused tests and confirm RED**

```bash
npm test -- src/server/whatsapp-worker-entry.test.ts src/server/whatsapp-runtime.test.ts src/server/email-runtime.test.ts src/server/search-leads-runtime.test.ts
```

**Step 3: Implement scripts and operations documentation**

Add `whatsapp:worker` and `dev:whatsapp` scripts. Add documented variables for database URL, session root, worker ID, poll interval, lease duration, browser executable, headless flags, default limits, and explicit development actor. Ignore only the configured local session directory (for example `.whatsapp-sessions/`), not broad credential paths.

Document:

- separate API and worker processes;
- one-worker SQLite limitation;
- mounted persistent session directory with restrictive permissions;
- Chromium requirements and graceful shutdown;
- dedicated-number/non-zero-ban-risk warning;
- account reconnect/delete recovery;
- manual controlled-number verification steps;
- campaigns/OpenWA dashboard/API/database remain out of scope.

Patch `vite.config.ts` narrowly around current content.

**Step 4: Run focused tests and confirm GREEN**

Run the Step 2 command.

**Step 5: Run full verification**

```bash
npx prisma validate
npm run db:generate
npm test -- \
  src/server/email-service.test.ts \
  src/server/email-api.test.ts \
  src/server/email-runtime.test.ts \
  src/server/inbound-email-message.test.ts \
  src/server/inbound-email-ai.test.ts \
  src/server/inbound-email-draft.test.ts \
  src/server/inbound-email-sync.test.ts \
  src/server/inbound-email-imap.test.ts \
  src/server/inbound-email-api.test.ts \
  src/server/inbound-email-prisma-repository.test.ts \
  src/lib/email/client.test.ts \
  src/lib/email/inbox-client.test.ts \
  src/components/pages/inbox/live-data.test.ts
npm test
npm run lint
npm run build
git diff --check
```

**Step 6: Commit**

```bash
git add package.json .env.example .gitignore vite.config.ts src/server/whatsapp-worker-entry.ts src/server/whatsapp-worker-entry.test.ts docs/operations/whatsapp-worker.md
git commit -m "chore: run and document WhatsApp worker"
```

## Manual Acceptance Checklist

- Connect two dedicated controlled WhatsApp numbers for one employee and confirm both become ready after QR/pairing.
- Receive a text on each number and confirm separate live Unibox conversations.
- Have two employees message the same customer number and confirm conversations do not collide.
- Generate/approve/send a reply and confirm pending, sent, delivered, and read transitions when provided.
- Send one manual first-contact message and confirm recipient arrays are rejected.
- Confirm another salesperson cannot discover the first salesperson's accounts or conversations.
- Confirm an admin can read both employees' conversations but cannot reply through either employee account.
- Restart the worker and confirm linked sessions recover without a new QR.
- Re-run an identical idempotency key and confirm WhatsApp sends only once.
