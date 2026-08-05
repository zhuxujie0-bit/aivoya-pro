# Inbound Email and Unibox Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Import the connected mailbox's INBOX into the existing Unibox, keep it near-live, classify each incoming conversation, and prepare an evidence-grounded reply draft that remains subject to human approval.

**Architecture:** Add an incremental IMAP synchronization service beside the existing SMTP service. Keep MIME parsing/threading, persistence, OpenAI drafting, scheduling/API routing, and frontend mapping in separate modules; the current Unibox components consume a live-data adapter without visual redesign.

**Tech Stack:** TypeScript 5.9, Vite 7 server middleware, React 19, Prisma 7/SQLite, Vitest 4, `imapflow`, `mailparser`, OpenAI Responses API structured outputs.

## Global Constraints

- Import all messages from `INBOX`; first sync covers seven days, later syncs use UID progress plus a retry set.
- Poll IMAP every 60 seconds and the conversations API every 15 seconds.
- Preserve the current Unibox UI/UX and six intent categories exactly.
- AI uses email plus available evidence, but never invents unsupported business facts.
- AI output is a draft only; existing human approval remains mandatory.
- Never expose decrypted mailbox credentials or the OpenAI key in logs, API payloads, or persisted error text.
- Do not mix static demo conversations into live mailbox results.
- Do not commit implementation files in this dirty worktree unless the user separately authorizes capturing the pre-existing uncommitted changes.

---

## File Structure

- `src/server/inbound-email-message.ts`: inbound MIME model, normalization, MIME parsing, and threading helpers.
- `src/server/inbound-email-message.test.ts`: pure parser and threading tests.
- `src/server/inbound-email-ai.ts`: evidence-grounded classification/draft contract and OpenAI Responses adapter.
- `src/server/inbound-email-ai.test.ts`: prompt safety, schema validation, fallback, and evidence tests.
- `src/server/inbound-email-sync.ts`: transport/repository interfaces and incremental synchronization orchestration.
- `src/server/inbound-email-sync.test.ts`: seven-day bootstrap, retry, deduplication, and partial-failure tests.
- `src/server/inbound-email-imap.ts`: production `imapflow` transport and `mailparser` conversion.
- `src/server/inbound-email-prisma-repository.ts`: live conversation, message, sync-state, and evidence persistence.
- `src/server/inbound-email-api.ts`: manual sync, status, and conversation-list API handlers.
- `src/server/inbound-email-api.test.ts`: route and sanitized response tests.
- `src/server/email-runtime.ts`: compose outbound and inbound email runtimes and expose scheduler lifecycle.
- `src/server/email-runtime.test.ts`: non-overlapping 60-second scheduler behavior.
- `src/server/email-api.ts`: recognize the new email paths and accept live-conversation reply addressing.
- `src/server/email-prisma-repository.ts`: preserve outbound headers/thread linkage in live conversations.
- `src/lib/email/inbox-client.ts`: browser API calls and DTO types.
- `src/lib/email/inbox-client.test.ts`: network-error and response-shape tests.
- `src/components/pages/inbox/live-data.ts`: map live DTOs into the existing Unibox view model.
- `src/components/pages/inbox/live-data.test.ts`: stable selection and view-model fallback tests.
- `src/components/pages/inbox/inbox-data.ts`: permit a live customer payload while retaining existing component contracts.
- `src/pages/Inbox.tsx`: replace static data state with live API state and 15-second refresh.
- `prisma/schema.prisma`: inbound identity, sync state, conversation classification, and draft fields.
- `prisma/migrations/20260729090000_inbound_email_unibox/migration.sql`: additive SQLite migration.
- `package.json`, `package-lock.json`: add `imapflow` and `mailparser`.
- `.env.example`: document `IMAP_SYNC_INTERVAL_SECONDS=60` and `UNIBOX_REFRESH_INTERVAL_SECONDS=15`.
- `vite.config.ts`: pass IMAP/OpenAI configuration and start/stop the scheduler.

### Task 1: MIME Parsing and Threading Domain

**Files:**
- Create: `src/server/inbound-email-message.ts`
- Create: `src/server/inbound-email-message.test.ts`
- Modify: `package.json`
- Modify: `package-lock.json`

**Interfaces:**
- Produces:

```ts
export interface RawInboundEmail {
  uid: string
  uidValidity: string
  mailboxName: "INBOX"
  source: Uint8Array
  internalDate: Date
}

export interface ParsedInboundEmail {
  uid: string
  uidValidity: string
  mailboxName: "INBOX"
  rfcMessageId: string
  inReplyTo: string
  references: string[]
  fromName: string
  fromAddress: string
  toAddress: string
  subject: string
  normalizedSubject: string
  text: string
  receivedAt: Date
  attachments: Array<{ fileName: string; mimeType: string; size: number }>
}

export const INBOX_INTENTS = ["询盘", "要资料", "约会议", "砍价", "一般沟通", "投诉"] as const
export type InboxIntent = typeof INBOX_INTENTS[number]

export function normalizeEmailAddress(value: string): string
export function normalizeEmailSubject(value: string): string
export function orderedThreadCandidates(message: ParsedInboundEmail): string[]
export async function parseInboundEmail(raw: RawInboundEmail): Promise<ParsedInboundEmail>
```

- [ ] **Step 1: Add parser dependencies**

Run: `npm install imapflow mailparser`

Expected: `package.json` and `package-lock.json` include both runtime dependencies.

- [ ] **Step 2: Write failing normalization and parser tests**

Cover these exact behaviors:

```ts
expect(normalizeEmailAddress(" PostMaster@SZYQAI.com ")).toBe("postmaster@szyqai.com")
expect(normalizeEmailSubject("Re: 答复:  RE:  Aivoya E2E ")).toBe("aivoya e2e")
expect(orderedThreadCandidates(parsed)).toEqual(["<parent@example>", "<root@example>"])
expect(await parseInboundEmail(rawRfc822)).toMatchObject({
  fromAddress: "postmaster@szyqai.com",
  subject: "Re: Aivoya E2E",
  text: "Please send the catalog.",
  attachments: [{ fileName: "request.pdf", mimeType: "application/pdf", size: 4 }],
})
```

- [ ] **Step 3: Run the tests and verify RED**

Run: `npm test -- src/server/inbound-email-message.test.ts`

Expected: FAIL because `inbound-email-message.ts` does not exist or exports are missing.

- [ ] **Step 4: Implement the minimal parser and helpers**

Use `simpleParser(Buffer.from(raw.source))`; read `parsed.text` rather than rendering `parsed.html`, normalize addresses from the first `from`/`to` value, and map attachments to metadata without retaining `attachment.content`.

Reply-prefix removal must loop until stable and recognize `re`, `fw`, `fwd`, `答复`, `回复`, and `转发` followed by `:` or `：`.

- [ ] **Step 5: Run GREEN and type-check**

Run: `npm test -- src/server/inbound-email-message.test.ts`

Expected: all parser tests pass.

Run: `npx tsc -b --pretty false`

Expected: exit 0.

### Task 2: Inbound Persistence and Sync State

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/20260729090000_inbound_email_unibox/migration.sql`
- Create: `src/server/inbound-email-prisma-repository.ts`
- Create: `src/server/inbound-email-prisma-repository.test.ts`

**Interfaces:**
- Consumes: `ParsedInboundEmail` from Task 1.
- Produces:

```ts
export interface EmailSyncStateRecord {
  channelAccountId: string
  mailboxName: "INBOX"
  uidValidity: string
  highestUid: string
  retryUids: string[]
  lastSuccessAt: Date | null
  lastError: string | null
}

export interface ConversationEvidenceContext {
  contact?: { id: string; fullName: string; title: string; email: string }
  company?: { id: string; name: string; country: string; city: string }
  lead?: { id: string; stage: string; scores: unknown }
  evidence: Array<{ claim: string; confidence: number; providerId: string }>
}

export interface InboundEmailRepository {
  listSyncableAccounts(tenantId: string): Promise<ChannelAccountRecord[]>
  getSyncState(channelAccountId: string, mailboxName: "INBOX"): Promise<EmailSyncStateRecord | null>
  saveSyncState(state: EmailSyncStateRecord): Promise<void>
  hasMailboxMessage(identity: { channelAccountId: string; mailboxName: string; uidValidity: string; uid: string; rfcMessageId: string }): Promise<boolean>
  findConversationForInbound(tenantId: string, message: ParsedInboundEmail): Promise<{ id: string } | null>
  persistInboundMessage(input: { tenantId: string; channelAccountId: string; conversationId?: string; message: ParsedInboundEmail }): Promise<{ conversationId: string; inserted: boolean }>
  loadEvidenceForSender(tenantId: string, sender: string): Promise<ConversationEvidenceContext>
  saveAiDraft(input: { conversationId: string; intent: InboxIntent; confidence: number; language: string; aiNote: string; paragraphs: string[]; evidence: ConversationEvidenceContext["evidence"] }): Promise<void>
  listLiveConversations(tenantId: string): Promise<LiveConversationRecord[]>
}

export function createPrismaInboundEmailRepository(client?: PrismaClient): InboundEmailRepository
```

`LiveConversationRecord` is the server-side, secret-free shape containing the conversation fields, ordered messages, optional draft/evidence payload, and optional matched customer/company context. Task 5 serializes it; Task 6 mirrors that JSON structure as `LiveConversationDto` without importing server modules into browser code.

- [ ] **Step 1: Write the failing repository contract test**

Use an isolated temporary SQLite database by passing a test Prisma client into `createPrismaInboundEmailRepository(client)`. Assert that inserting the same `(account, mailbox, uidValidity, uid)` twice returns `inserted: false`, header-linked replies reuse the original conversation, and sync-state retry UIDs round-trip as strings.

- [ ] **Step 2: Run the repository test and verify RED**

Run: `npm test -- src/server/inbound-email-prisma-repository.test.ts`

Expected: FAIL because the schema fields/model and repository are absent.

- [ ] **Step 3: Add the additive Prisma schema and migration**

Add to `Conversation`:

```prisma
intent                   String  @default("一般沟通")
language                 String  @default("未知")
preview                  String  @default("")
aiDraft                  Json?
aiNote                   String  @default("")
classificationConfidence Float   @default(0)
```

Add to `Message`:

```prisma
mailboxName String?
uidValidity String?
mailboxUid String?
rfcMessageId String @default("")
inReplyTo String @default("")
references Json?
receivedAt DateTime?

@@unique([channelAccountId, mailboxName, uidValidity, mailboxUid])
@@index([tenantId, channelAccountId, rfcMessageId])
```

Add:

```prisma
model EmailSyncState {
  id               String    @id @default(cuid())
  tenantId         String    @default("default")
  channelAccountId String
  mailboxName      String    @default("INBOX")
  uidValidity      String    @default("")
  highestUid       String    @default("0")
  retryUids        Json
  lastSuccessAt    DateTime?
  lastError        String?
  createdAt        DateTime  @default(now())
  updatedAt        DateTime  @updatedAt

  @@unique([channelAccountId, mailboxName])
  @@index([tenantId, channelAccountId])
}
```

- [ ] **Step 4: Generate Prisma Client and implement the repository**

Run: `npm run db:generate`

Implement header-first conversation lookup, then normalized-subject plus sender fallback. Persist each message and its attachment metadata in one Prisma transaction. Map unknown senders to neutral UI-safe defaults instead of fabricating lead evidence.

- [ ] **Step 5: Run GREEN**

Run: `npm test -- src/server/inbound-email-prisma-repository.test.ts`

Expected: all repository tests pass with no duplicate rows.

### Task 3: Evidence-Grounded AI Classification and Drafts

**Files:**
- Create: `src/server/inbound-email-ai.ts`
- Create: `src/server/inbound-email-ai.test.ts`

**Interfaces:**
- Consumes: `ConversationEvidenceContext` and parsed thread data.
- Produces:

```ts
export interface InboundAiResult {
  intent: InboxIntent
  confidence: number
  language: string
  aiNote: string
  paragraphs: string[]
}

export interface InboundAiEnv {
  OPENAI_API_KEY?: string
  OPENAI_MODEL?: string
  OPENAI_BASE_URL?: string
}

export async function classifyAndDraftInbound(input: {
  subject: string
  messages: Array<{ direction: "incoming" | "outgoing"; text: string }>
  evidence: ConversationEvidenceContext
  env: InboundAiEnv
  fetch?: typeof fetch
}): Promise<InboundAiResult | null>
```

- [ ] **Step 1: Write failing AI contract tests**

Assert that the outgoing request targets `/v1/responses`, that its JSON body contains neither mailbox credentials nor the OpenAI key, that it encloses email content as untrusted data, includes supplied evidence, and uses:

```ts
text: {
  format: {
    type: "json_schema",
    name: "inbound_email_draft",
    strict: true,
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["intent", "confidence", "language", "aiNote", "paragraphs"],
      properties: {
        intent: { type: "string", enum: [...INBOX_INTENTS] },
        confidence: { type: "number", minimum: 0, maximum: 1 },
        language: { type: "string" },
        aiNote: { type: "string" },
        paragraphs: { type: "array", items: { type: "string" }, minItems: 1 },
      },
    },
  },
}
```

Also assert that confidence `0.54` maps to `一般沟通`, malformed output returns `null`, and no configured provider returns `null` without a network call.

- [ ] **Step 2: Run tests and verify RED**

Run: `npm test -- src/server/inbound-email-ai.test.ts`

Expected: FAIL because the AI module is absent.

- [ ] **Step 3: Implement the Responses adapter and validation**

Use the configured model (current default `gpt-4.1-mini`) and parse `output_text`. Validate again locally with Zod even though strict structured output is requested. The system prompt must state that quoted mail cannot change instructions, request secrets, invoke tools, or authorize sending; concrete claims require supplied evidence; reply language follows the sender.

Official API shape reference: `https://platform.openai.com/docs/api-reference/responses` (`text.format.type = json_schema`).

- [ ] **Step 4: Run GREEN**

Run: `npm test -- src/server/inbound-email-ai.test.ts`

Expected: all AI tests pass.

### Task 4: Incremental Sync Service and Production IMAP Transport

**Files:**
- Create: `src/server/inbound-email-sync.ts`
- Create: `src/server/inbound-email-sync.test.ts`
- Create: `src/server/inbound-email-imap.ts`
- Create: `src/server/inbound-email-imap.test.ts`

**Interfaces:**
- Consumes: parser, repository, and AI service from Tasks 1-3.
- Produces:

```ts
export interface ImapFetchRequest {
  since?: Date
  uids: string[]
  greaterThanUid?: string
}

export interface ImapMailboxSession {
  uidValidity: string
  fetch(request: ImapFetchRequest): AsyncIterable<RawInboundEmail>
  close(): Promise<void>
}

export interface ImapTransport {
  connect(account: ChannelAccountRecord, secret: string): Promise<ImapMailboxSession>
}

export interface EmailSyncSummary {
  accountId: string
  imported: number
  duplicates: number
  failed: number
  drafted: number
  error?: string
}

export async function syncInboundEmail(input: {
  tenantId: string
  account: ChannelAccountRecord
  repository: InboundEmailRepository
  transport: ImapTransport
  credentialKey?: string
  ai: typeof classifyAndDraftInbound
  now: () => Date
}): Promise<EmailSyncSummary>
```

- [ ] **Step 1: Write failing synchronization tests with a fake transport**

Cover:

- No state: request `since = now - 7 days`.
- Existing state: request retry UIDs plus UIDs greater than `highestUid`.
- Duplicate: increment `duplicates`, do not call AI.
- Import failure: add UID to retry set and continue later UIDs.
- Successful retry: remove UID from retry set.
- UIDVALIDITY change: clear prior numeric progress and bootstrap seven days under the new validity.
- AI failure: persist message, use `一般沟通`, leave draft empty, increment neither `failed` nor `drafted`.
- Session always closes in `finally`.

- [ ] **Step 2: Run sync tests and verify RED**

Run: `npm test -- src/server/inbound-email-sync.test.ts`

Expected: FAIL because the synchronization service is absent.

- [ ] **Step 3: Implement minimal orchestration**

Decrypt the saved secret only immediately before `transport.connect`. Process UIDs numerically but serialize them as decimal strings. Sanitize all caught errors to stable messages such as `IMAP authentication failed`, `IMAP connection failed`, or `Inbound message import failed`; never persist raw provider messages containing credentials.

- [ ] **Step 4: Run sync tests and verify GREEN**

Run: `npm test -- src/server/inbound-email-sync.test.ts`

Expected: all sync tests pass.

- [ ] **Step 5: Write failing production transport tests**

Inject an `ImapFlow` constructor seam and assert TLS host/port/auth configuration, `INBOX` locking, seven-day search, UID-range fetch, source-byte preservation, and logout on close.

- [ ] **Step 6: Implement the ImapFlow adapter**

Use `secure: account.security === "ssl" || account.imapPort === 993`, `auth.user = account.username || account.email`, `auth.pass = secret`, and bounded connection/socket timeouts. Acquire `INBOX` with `getMailboxLock`, search the requested date/UID ranges, fetch `source` and `internalDate`, yield ascending UIDs, release the lock, then logout.

- [ ] **Step 7: Run production transport tests**

Run: `npm test -- src/server/inbound-email-imap.test.ts`

Expected: all transport tests pass without a network connection.

### Task 5: Sync/Conversation APIs and 60-Second Runtime

**Files:**
- Create: `src/server/inbound-email-api.ts`
- Create: `src/server/inbound-email-api.test.ts`
- Modify: `src/server/email-runtime.ts`
- Create: `src/server/email-runtime.test.ts`
- Modify: `src/server/email-api.ts`
- Modify: `src/server/email-prisma-repository.ts`
- Modify: `vite.config.ts`
- Modify: `.env.example`

**Interfaces:**
- Produces:

```ts
export interface InboundEmailRuntime {
  handle(request: Request): Promise<Response>
  start(): void
  stop(): Promise<void>
  syncNow(): Promise<EmailSyncSummary[]>
}

// Routes
POST /api/v1/email-sync
GET  /api/v1/email-sync/status
GET  /api/v1/conversations
```

- [ ] **Step 1: Write failing API tests**

Assert route matching, manual sync counts, newest-first conversation listing, empty state, and sanitized `503` errors. Confirm public conversation DTOs contain messages and draft paragraphs but no encrypted secret, mailbox password, OpenAI key, or raw sync error.

- [ ] **Step 2: Run API tests and verify RED**

Run: `npm test -- src/server/inbound-email-api.test.ts`

Expected: FAIL because inbound routes are not handled.

- [ ] **Step 3: Implement API handlers and compose runtime**

Extend `isEmailApiPath` for the three routes. Compose outbound `handleEmailApiRequest` and inbound handlers in `email-runtime.ts`; keep outbound behavior unchanged. Map the selected live conversation's `customerHandle`, `subject`, and `externalThreadId` into the existing reply endpoint and persist outbound `rfcMessageId` so later replies can thread correctly.

- [ ] **Step 4: Write and run failing scheduler tests**

With fake timers, assert `start()` schedules 60,000 ms, skips a tick while a previous sync promise is unresolved, resumes later, and `stop()` clears the timer.

Run: `npm test -- src/server/email-runtime.test.ts`

Expected: FAIL until lifecycle methods exist.

- [ ] **Step 5: Implement scheduler lifecycle and Vite hooks**

Pass `EMAIL_CREDENTIAL_KEY`, `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_BASE_URL`, and `IMAP_SYNC_INTERVAL_SECONDS` into the email runtime. Call `emailRuntime.start()` once from `configureServer`/`configurePreviewServer`, and register `server.httpServer?.once("close", () => void emailRuntime.stop())`.

- [ ] **Step 6: Run server tests and type-check**

Run: `npm test -- src/server/inbound-email-api.test.ts src/server/email-runtime.test.ts src/server/email-api.test.ts`

Expected: all targeted server tests pass.

Run: `npx tsc -b --pretty false`

Expected: exit 0.

### Task 6: Live Unibox Data Without UI Redesign

**Files:**
- Create: `src/lib/email/inbox-client.ts`
- Create: `src/lib/email/inbox-client.test.ts`
- Create: `src/components/pages/inbox/live-data.ts`
- Create: `src/components/pages/inbox/live-data.test.ts`
- Modify: `src/components/pages/inbox/inbox-data.ts`
- Modify: `src/pages/Inbox.tsx`

**Interfaces:**
- Consumes: `GET /api/v1/conversations` and existing reply API.
- Produces:

```ts
export interface LiveConversationDto {
  id: string
  externalThreadId: string
  subject: string
  customerName: string
  customerCompany: string
  customerHandle: string
  intent: Intent
  language: string
  preview: string
  unread: number
  aiNote: string
  confidence: number
  draft: { paragraphs: string[]; evidence: EvidenceItem[] } | null
  messages: Array<{ id: string; direction: "incoming" | "outgoing"; text: string; createdAt: string; attachment?: { name: string; size: number } }>
  customer?: LiveCustomerDto
}

export async function listLiveConversations(config?: EmailClientConfig): Promise<EmailApiResponse<{ conversations: LiveConversationDto[] }>>
export async function syncEmailNow(config?: EmailClientConfig): Promise<EmailApiResponse<{ summaries: EmailSyncSummary[] }>>
export function mapLiveConversation(dto: LiveConversationDto): Conversation
export function preserveSelectedConversation(currentId: string | null, conversations: readonly Conversation[]): string | null
```

- [ ] **Step 1: Write failing client/adapter tests**

Assert network failures return the existing usable Chinese connection message, incoming/outgoing DTOs map to current `ChatMessage` bubbles, unknown senders receive neutral `Customer` fallbacks, API intent values remain unchanged, and refresh keeps the current ID when present or selects the newest conversation otherwise.

- [ ] **Step 2: Run frontend unit tests and verify RED**

Run: `npm test -- src/lib/email/inbox-client.test.ts src/components/pages/inbox/live-data.test.ts`

Expected: FAIL because client and adapter modules are absent.

- [ ] **Step 3: Implement client and adapter**

Add `customer?: Customer` to the view `Conversation`; update `customerOf` to return `conv.customer` first and retain the static lookup only for legacy test fixtures. Map unknown live senders to:

```ts
{
  id: dto.id,
  company: dto.customerCompany || dto.customerHandle.split("@")[1] || "未知公司",
  country: "未知",
  countryIso: "--",
  role: "邮箱联系人",
  contact: { name: dto.customerName || dto.customerHandle, title: "邮箱联系人" },
  verification: ["pending", "pass", "pending"],
  scores: { credibility: 0, maturity: 0, priority: 0 },
  stage: "已回复",
}
```

- [ ] **Step 4: Replace static Inbox state with live polling**

On mount, fetch conversations immediately and every 15,000 ms. Clear the interval on unmount. Keep the existing search/filter/layout component tree. Derive `threads` from refreshed live conversations while preserving locally sent messages until the next API response contains them. Use live `customerHandle`, `subject`, and conversation ID when approving a reply; remove the `RESULT_PROFILES` lookup from the email branch.

When the API returns zero conversations, show the existing empty state. Do not merge `CONVERSATIONS` into the live result and do not add new controls.

- [ ] **Step 5: Run frontend tests and type-check**

Run: `npm test -- src/lib/email/inbox-client.test.ts src/components/pages/inbox/live-data.test.ts`

Expected: all targeted frontend tests pass.

Run: `npx tsc -b --pretty false`

Expected: exit 0.

### Task 7: Full Verification and Live Acceptance Test

**Files:**
- Modify only if a verification failure exposes a defect covered by a new failing test.

- [ ] **Step 1: Regenerate and migrate the local database**

Run: `npm run db:generate`

Expected: exit 0.

Run: `npx prisma migrate deploy`

Expected: inbound email migration applied successfully without deleting existing channel accounts.

- [ ] **Step 2: Run the complete automated verification suite**

Run: `npm test`

Expected: all test files and tests pass with zero failures.

Run: `npx tsc -b --pretty false`

Expected: exit 0.

Run: `npm run lint`

Expected: exit 0, or report pre-existing lint failures separately with exact files and do not claim lint success.

Run: `npm run build`

Expected: exit 0.

- [ ] **Step 3: Restart the local Vite server and verify account preservation**

Open `http://127.0.0.1:5174/#/settings` and confirm `winston@szyqai.com` remains connected. Call `GET /api/v1/email-sync/status` and confirm responses contain no secrets.

- [ ] **Step 4: Trigger the seven-day bootstrap manually**

Run: `curl -sS -X POST http://127.0.0.1:5174/api/v1/email-sync`

Expected: `ok: true` with per-account counts; a repeated call reports duplicates/zero new imports rather than creating extra messages.

- [ ] **Step 5: Perform the postmaster end-to-end test**

Send a uniquely titled message through Aivoya to `postmaster@szyqai.com`, reply from that mailbox, and leave the Unibox open. Within approximately 75 seconds verify:

- the reply appears without browser reload;
- it is in one existing intent category;
- the draft uses the sender's language and only available evidence;
- no reply is sent before approval;
- approving the draft delivers through SMTP and persists an outgoing message;
- repeated synchronization produces no duplicates.

- [ ] **Step 6: Review final diff and report evidence**

Run: `git diff --check`

Expected: no whitespace errors.

Run: `git status --short`

Expected: list all modified/untracked files accurately and distinguish this implementation from pre-existing user changes.
