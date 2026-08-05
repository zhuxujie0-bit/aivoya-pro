# Native WhatsApp Worker Design

## Goal

Add native WhatsApp connectivity to Aivoya without redesigning the current Settings or Unibox experience. Each company can connect multiple WhatsApp numbers, each number belongs to the employee who connected it, employees can see and reply only to conversations owned by their numbers, and company admins can read all tenant conversations but cannot send through an employee's number by default.

The first release supports account connection, inbound one-to-one messages, manual one-to-one outreach, Unibox replies, delivery-state ingestion, AI draft generation, and session recovery. Automated WhatsApp campaigns, groups, newsletters, broadcasts, and bulk sending are out of scope.

## Scope

### Included

- A native Aivoya WhatsApp worker under the same repository and deployment.
- `whatsapp-web.js` as the first engine, using the safer real-browser profile described by OpenWA.
- Multiple employee-owned WhatsApp sessions per tenant.
- QR-code and pairing-code authentication through Aivoya's existing WhatsApp integration surface.
- Incoming and outgoing text messages for one-to-one chats.
- Backend support for manual first-contact outreach.
- Existing Unibox conversation listing, filtering, AI draft, approval, and reply flow.
- Admin read-only access across the tenant.
- Message deduplication, idempotent sending, retries, connection health, and audit-ready ownership fields.
- A transport abstraction that preserves the current email implementation and allows later LinkedIn work without adding LinkedIn schema now.

### Excluded

- WhatsApp campaigns or bulk-send user flows.
- OpenWA dashboard, public REST API, API-key model, database, or tenant system.
- LinkedIn account schema or transport.
- Group, status, channel/newsletter, broadcast-list, reaction, edit, delete, call, catalog, and contact-management features.
- Media send and receive in the first text-only slice.
- Admin delegated sending.
- Redesign of Settings or Unibox.
- Full company authentication and membership implementation. The WhatsApp API consumes a narrow trusted actor interface so the real authentication layer can supply identity later; development fallback identity must be explicit and disabled in production.

## Current State

WhatsApp is currently represented by mock Settings data, mock campaign content, and mock Unibox conversations. The real `/api/v1/conversations` endpoint lists only persisted email conversations, `mapLiveConversation` forces every returned record to `channel: "email"`, and the Unibox performs real transport only when the selected channel is email. Non-email sends currently append a local message without contacting a provider.

The existing `Conversation` and `Message` tables already contain a channel field, but `Conversation` does not identify the connected sending account or employee owner. Its uniqueness key, `(tenantId, channel, externalThreadId)`, would merge the same customer chat reached through two employee-owned numbers. The backend also currently uses a development tenant and has no persistent user, membership, or role models.

## Architecture

OpenWA functionality is incorporated as an internal Aivoya worker rather than deployed as a user-visible OpenWA product. The worker reuses the relevant engine patterns: multi-session lifecycle, `whatsapp-web.js`, QR and pairing events, message events, delivery acknowledgements, credential persistence, reconnection, and rate limiting. Aivoya remains the only system of record and the only public API.

```text
Aivoya browser
      |
      v
Aivoya API and authorization
      |
      +---- Prisma/SQLite ---- conversations, accounts, jobs, events
      |
      v
Aivoya WhatsApp worker
      |
      v
whatsapp-web.js session(s) -> WhatsApp
```

The API and worker run as separate operating-system processes so Chromium crashes, memory pressure, session restarts, and worker deployments do not take down the main Aivoya API. They live in the same repository, share focused domain types, and communicate through database-backed jobs and events. The worker has no public listener in the first release.

OpenWA's dashboard, NestJS API, API keys, webhooks, database, and campaign endpoints are not embedded. Aivoya takes only the functionality required for its native worker and keeps a replaceable engine boundary.

## Account and Ownership Model

The existing `ChannelAccount` remains email-specific to avoid destabilizing the completed SMTP/IMAP workflow. WhatsApp receives a dedicated table:

```text
WhatsAppAccount
- id
- tenantId
- ownerUserId
- sessionKey
- phoneNumber
- displayName
- status
- engine
- credentialStorageKey
- dailyLimit
- sentToday
- sentTodayDate
- lastConnectedAt
- lastActivityAt
- lastError
- createdAt
- updatedAt
```

`sessionKey` is a server-generated opaque identifier and never derives directly from a phone number or user-controlled label. `credentialStorageKey` points to worker-owned session storage; Aivoya does not expose raw WhatsApp credentials through APIs.

`Conversation` gains `channelAccountId` and `ownerUserId`. Its account-scoped uniqueness key becomes `(tenantId, channel, channelAccountId, externalThreadId)`. Email persistence must populate `channelAccountId`; email `ownerUserId` may remain empty until email account ownership is introduced. WhatsApp always requires both fields.

`Message.channelAccountId` already exists and is required for new WhatsApp messages. Provider message IDs are unique within a WhatsApp account and are used for deduplication.

## Actor and Authorization Boundary

All account, conversation, draft, and reply handlers consume a trusted actor:

```ts
interface RequestActor {
  tenantId: string
  userId: string
  role: "admin" | "sales"
}
```

Authorization rules are enforced in repository queries and command handlers, not only in the browser:

- Sales can create, connect, inspect, stop, and delete only their own WhatsApp accounts.
- Sales list and read only conversations whose `ownerUserId` equals their actor user ID.
- Sales can send only when the conversation and WhatsApp account belong to them.
- Admins list and read all conversations in their tenant.
- Admin WhatsApp send attempts return `403` unless the account is owned by the admin. There is no implicit send-as-employee behavior.
- No actor may address another tenant's account, conversation, message, job, or session.
- The worker ignores tenant and owner identifiers embedded in provider payloads and resolves them from the stored `WhatsAppAccount` session mapping.

Because the repository does not yet contain production users or memberships, runtime identity is injected through an `ActorResolver`. Tests use real multi-tenant and multi-user actors. A named development resolver may return a fixed actor only outside production; production startup fails if no authenticated resolver is configured.

## Worker Coordination

The first release uses SQLite-backed durable work rather than adding Redis. Two focused tables provide the process boundary:

```text
WhatsAppJob
- id
- tenantId
- accountId
- type: start-session | stop-session | delete-session | send-text
- idempotencyKey
- payload
- status: pending | processing | completed | retryable | failed
- attempts
- availableAt
- lockedAt
- lockedBy
- lastError
- createdAt
- updatedAt
```

```text
WhatsAppEvent
- id
- accountId
- providerEventId
- type: qr | pairing-code | session-status | message-received | message-ack
- payload
- status: pending | processing | completed | failed
- attempts
- availableAt
- processedAt
- lastError
- createdAt
```

Unique keys prevent duplicate sends and duplicate provider events. Jobs are claimed using a short lease. Expired leases return to pending/retryable state. SQLite supports a single WhatsApp worker in v1; horizontal worker scaling and Redis/BullMQ are deferred until the main persistence architecture moves beyond the current SQLite deployment.

## Session Lifecycle

1. An employee starts connection from the existing WhatsApp integration card.
2. Aivoya creates a disconnected `WhatsAppAccount` owned by the actor and enqueues `start-session`.
3. The worker launches a `whatsapp-web.js` session and records QR or pairing events.
4. Aivoya exposes current connection state and the latest non-expired QR/pairing value through its own authenticated account endpoint.
5. After WhatsApp reports ready, the worker stores the phone number and display name and marks the account connected.
6. Disconnects transition the account to reconnecting and apply bounded backoff.
7. Explicit disconnect stops the engine but retains credentials. Explicit delete logs out, removes worker credentials, cancels pending sends, and removes the Aivoya account only after cleanup succeeds or is recorded for retry.

The worker stores session credentials in an Aivoya-owned mounted directory with restrictive filesystem permissions. The storage adapter is isolated so encrypted object storage can replace the mounted directory later.

## Incoming Message Flow

1. The engine emits a one-to-one message event.
2. The worker resolves the engine session to `WhatsAppAccount` and writes a durable `message-received` event.
3. The event processor rejects group, broadcast, newsletter, status, and self-echo events in v1.
4. It normalizes the provider message ID, remote chat ID, sender handle, timestamp, and text.
5. It inserts the message idempotently by account and provider message ID.
6. It finds or creates the account-scoped WhatsApp conversation and assigns `tenantId`, `ownerUserId`, and `channelAccountId` from the account record.
7. It updates preview, unread state, status, and last-message time.
8. It runs the existing evidence lookup, intent classification, and AI draft pipeline without inventing channel-specific claims.
9. The existing conversation endpoint returns the new conversation on its next poll.

Provider media metadata may be retained in the raw event for diagnostics, but v1 does not download, render, or expose media messages. Such events become a safe placeholder text indicating an unsupported attachment instead of being silently lost.

## Outgoing Reply and Manual Outreach Flow

The existing `POST /api/v1/conversations/:id/reply` becomes channel-aware through a transport registry:

```ts
interface ConversationTransport {
  readonly channel: "email" | "whatsapp"
  sendReply(input: SendReplyInput): Promise<SendResult>
}
```

Email continues through its existing SMTP implementation. WhatsApp authorization verifies the conversation and account owner, creates a pending outgoing message, and enqueues an idempotent `send-text` job. The worker sends only when the session is ready and records the provider message ID and timestamp. The API exposes pending, sent, delivered, read, retryable, and failed states through the existing message DTO without changing message layout.

Manual first-contact outreach is available through `POST /api/v1/whatsapp/accounts/:accountId/messages`. It accepts one normalized international phone number and text body, applies the same owner check, rate limit, idempotency, and job flow, and creates the account-scoped conversation only after the send is accepted. Bulk recipient arrays are rejected.

Failed sends never append a falsely sent local message. The existing Unibox updates only from persisted server state.

## Conversation API and Minimal Interface Impact

`GET /api/v1/conversations` becomes actor-scoped and channel-neutral. Its DTO adds `channel`, `channelAccountId`, `ownerUserId` visibility where appropriate, and message delivery state. The frontend's `mapLiveConversation` uses `dto.channel` instead of hardcoding email.

No layout or aesthetic changes are made. The minimum required interface behavior is:

- Wire the existing WhatsApp integration card to a WhatsApp-specific dialog matching the existing visual system.
- Display QR or pairing code, connection status, connected phone number, reconnect, and disconnect actions inside that dialog.
- Reuse the existing channel icon and conversation components for live WhatsApp data.
- Route the existing composer through the generic reply endpoint.
- Disable the composer for an admin viewing an employee-owned WhatsApp conversation and show a concise read-only explanation using existing component styles.

No campaign, bulk-send, new inbox layout, or new navigation is introduced.

## Rate Limits and Safety

OpenWA and its underlying engines are unofficial and carry a non-zero account restriction risk. The engine therefore defaults to `whatsapp-web.js`, not Baileys. Each account has conservative daily and short-window limits, randomized inter-message delays, one in-flight send per account, and bounded retries. V1 rejects bulk requests and does not automatically contact imported lead lists.

Users should connect dedicated numbers rather than primary personal or critical business numbers. Product copy must not claim Meta affiliation or zero ban risk. Campaign support requires a separate future design covering consent, templates, scheduling, approval, rate policy, attribution, and official Cloud API fallback.

## Failure Handling

- QR expiry: replace the stored QR event and let the existing dialog poll the newest value.
- Session disconnect: transition to reconnecting and retry with exponential backoff and jitter.
- Authentication loss: transition to action-required and request a new QR; do not loop indefinitely.
- Worker crash: leased jobs become available after lease expiry; persisted sessions restart from credential storage.
- Duplicate provider event: unique account/provider event key returns the existing record without duplicating messages or drafts.
- Duplicate send request: idempotency key returns the existing pending or completed send.
- Session not ready: keep the job retryable for a bounded window; then mark failed with a sanitized reason.
- Provider rejection: mark the message failed and preserve the employee's original text for retry.
- Unsupported message type: persist a safe placeholder and diagnostic type without processing untrusted media.
- Account deletion: prevent new jobs, cancel unsent jobs, log out, remove credentials, and record cleanup failure for retry.
- Cross-owner or cross-tenant access: return `404` for reads to avoid resource discovery and `403` for an authenticated admin send that is intentionally read-only.

Errors exposed to the browser are sanitized and localized consistently with the existing email APIs. Raw engine traces remain server-side and must not include session credentials or full message bodies in routine logs.

## Testing Strategy

### Unit tests

- Actor scoping for employee, admin read-only, cross-user, and cross-tenant cases.
- Session-state transitions and retry/backoff behavior.
- Job leasing, expiry, idempotency, and terminal failure.
- Incoming payload normalization, group filtering, self-echo filtering, and deduplication.
- Account-scoped conversation matching for the same customer on two employee numbers.
- Channel-aware transport selection and email regression behavior.
- Live DTO mapping uses the returned channel and delivery state.

### Integration tests

- Fake WhatsApp engine drives QR, ready, disconnect, message, and acknowledgment events.
- Worker consumes durable jobs and persists durable events without a real WhatsApp account.
- Employee connects two numbers, receives separate conversations, and replies through the correct session.
- Two employees contact the same customer without thread collision.
- Admin sees both conversations but receives `403` on send.
- Email synchronization, drafts, attachments, and SMTP replies continue passing unchanged.

### Manual verification

- Connect a dedicated test number using the existing Settings card.
- Receive a customer text and confirm it appears in the existing Unibox.
- Generate, approve, and send a reply; confirm it reaches the phone.
- Confirm sent, delivered, and read updates when available.
- Confirm a second employee cannot see the first employee's conversation.
- Confirm an admin can read but not send.
- Restart the worker and confirm the linked session reconnects without a new QR.

No test suite sends unsolicited messages to third parties. Live tests use dedicated, explicitly controlled numbers.

## Deployment

The repository gains a focused WhatsApp worker entry point and shared WhatsApp domain modules. Development can run the API and worker as separate npm processes. Production runs the application, worker, and shared database under the same Aivoya deployment. Only the Aivoya application remains publicly reachable.

Worker health includes process liveness, job-loop heartbeat, active-session count, reconnecting-session count, oldest pending job age, and last successful event time. A stale heartbeat surfaces as a sanitized connection error in Aivoya without exposing an OpenWA dashboard.

## Future Campaign Extension

OpenWA-style bulk transport does not constitute a campaign system. A future campaign design may enqueue one approved, consented recipient per job through the same WhatsApp transport. Aivoya must continue to own audience selection, consent, templates, approvals, scheduling, throttling, retries, attribution, and suppression. No v1 API accepts recipient arrays, which prevents accidental campaign behavior from being introduced through the manual-outreach endpoint.
