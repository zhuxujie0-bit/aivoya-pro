# Streaming Conversation Replies Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restore the 5-file, 50 MiB-per-file, 250 MiB-total email attachment contract with disk-backed multipart staging, safe cleanup, accurate pending replay, and deterministic legacy journal dedupe.

**Architecture:** Only multipart conversation reply requests are parsed from the Node request stream with Busboy and staged in a unique temporary directory. A WeakMap associates the converted `Request` with staged payload/file descriptors, the email runtime sends staged files by path, and a shared request-lifecycle wrapper removes the directory in every terminal path.

**Tech Stack:** TypeScript, Node streams/filesystem, Busboy, Web `Request`, Nodemailer, Vitest, SQLite migrations, Prisma.

## Global Constraints

- At most 5 attachments.
- At most 50 MiB per attachment.
- At most 250 MiB across attachments.
- JSON and multipart `payload` fields stay within 1 MiB.
- Only `POST /api/v1/conversations/:id/reply` multipart requests use staging.
- Temporary files must be removed after success, validation failure, runtime error, request abort, and parse error.
- Other Vite API middleware retains its existing request conversion behavior.

---

### Task 1: Stream multipart conversation replies to disk

**Files:**
- Create: `src/server/conversation-reply-multipart.ts`
- Modify: `vite.config.ts`
- Modify: `vite.config.test.ts`
- Modify: `package.json`
- Modify: `package-lock.json`

**Interfaces:**
- Produces: `stageConversationReplyMultipart(request: IncomingMessage): Promise<StagedConversationReply>`
- Produces: `registerStagedConversationReply(request: Request, staged: StagedConversationReply): void`
- Produces: `stagedConversationReply(request: Request): StagedConversationReply | undefined`
- Produces: `cleanupStagedConversationReply(request: Request): Promise<void>`

- [ ] **Step 1: Write the failing conversion regression**

Create a real multipart stream with two valid PDF attachments totaling 66 MiB.
Call `toWebRequest` and assert it resolves, has no in-memory body, and exposes
two staged file descriptors whose sizes total `69_206_016`.

- [ ] **Step 2: Run RED**

Run:

```bash
npx vitest run vite.config.test.ts -t "stages valid conversation multipart above 64 MiB"
```

Expected: FAIL because the current 64 MiB request ceiling throws
`RequestBodyTooLargeError`.

- [ ] **Step 3: Add Busboy and the minimal staging bridge**

Install:

```bash
npm install busboy
npm install --save-dev @types/busboy
```

Implement a Busboy parser that writes each `attachments` file stream into a
unique `mkdtemp(join(tmpdir(), "aivoya-reply-"))` directory and records:

```ts
interface StagedConversationReplyAttachment {
  filename: string
  contentType: string
  size: number
  path: string
}

interface StagedConversationReply {
  payload: string
  attachments: StagedConversationReplyAttachment[]
  cleanup(): Promise<void>
}
```

Update `toWebRequest` to select this path only when method/path/content type
match the multipart conversation reply route. Construct the Web `Request`
without a body and register the staged data.

- [ ] **Step 4: Run GREEN**

Run the focused Vitest command from Step 2 and expect one passing test.

---

### Task 2: Enforce boundaries, deliver paths, and clean every lifecycle

**Files:**
- Modify: `src/server/conversation-reply-multipart.ts`
- Modify: `src/server/conversation-transport.ts`
- Modify: `src/server/email-api.ts`
- Modify: `src/server/email-api.test.ts`
- Modify: `vite.config.ts`
- Modify: `vite.config.test.ts`
- Create: `src/lib/email/attachment-rules.test.ts`

**Interfaces:**
- Consumes: staged multipart interfaces from Task 1.
- Produces: `withWebRequest<T>(incoming: IncomingMessage, handle: (request: Request) => Promise<T>): Promise<T>`
- Produces: `ConversationReplyAttachment` union with either `{ content: Buffer; size: number }` or `{ path: string; size: number }`.

- [ ] **Step 1: Write failing boundary and cleanup tests**

Add literal boundary cases:

```ts
expect(validateAttachmentSelection(five50MiBFiles)).toBeNull()
expect(validateAttachmentSelection(sixFiles)?.code).toBe("too-many")
expect(validateAttachmentSelection(one50MiBPlusOne)?.code).toBe("file-too-large")
expect(validateAttachmentSelection(over250MiB)?.code).toBe("total-too-large")
```

Add streamed parser tests for the sixth file, 50 MiB + 1 byte file, aggregate
overflow, malformed payload, and aborted request. Assert stable status/message
and that the per-request directory no longer exists. Add `withWebRequest`
success and throwing-handler tests that assert cleanup after the callback.

- [ ] **Step 2: Run RED**

Run:

```bash
npx vitest run vite.config.test.ts src/lib/email/attachment-rules.test.ts
```

Expected: FAIL for missing lifecycle cleanup and missing staged streaming
validation.

- [ ] **Step 3: Implement streaming limits and cleanup**

Track file count, current file bytes, and aggregate attachment bytes during
Busboy events. Abort parsing on the first violation with a typed error carrying
only the existing localized safe message/status. Remove partial artifacts in
the parser rejection path. Implement idempotent cleanup with:

```ts
await rm(directory, { recursive: true, force: true })
```

Implement `withWebRequest` using `try/finally` and use it in the Vite
middleware. Keep non-conversation requests on `readRequestBody` with the 1 MiB
default.

- [ ] **Step 4: Write failing staged delivery test**

Register a staged attachment on a multipart `Request`, call
`handleEmailApiRequest`, and assert the SMTP input uses `path`, the persisted
attachment metadata uses the exact staged size, and no `Buffer` copy is
created.

- [ ] **Step 5: Run delivery RED**

Run:

```bash
npx vitest run src/server/email-api.test.ts -t "sends staged reply attachments by path"
```

Expected: FAIL because `parseConversationReplyBody` calls `request.formData()`
and `ConversationReplyAttachment` requires `content`.

- [ ] **Step 6: Implement staged consumption**

Read staged data before the FormData fallback. Parse `payload`, validate the
staged descriptors, and map them to path-backed attachments. Update hashing and
persisted metadata to use explicit `size`. Convert in-memory FormData files to
`{ content, size }`; pass path-backed attachments through to Nodemailer.

- [ ] **Step 7: Run GREEN**

Run:

```bash
npx vitest run vite.config.test.ts src/lib/email/attachment-rules.test.ts src/server/email-api.test.ts
```

Expected: all focused tests pass.

---

### Task 3: Map pending email replays to processing

**Files:**
- Modify: `src/server/conversation-transport.ts`
- Modify: `src/server/email-api.ts`
- Modify: `src/server/email-api.test.ts`
- Modify: `src/lib/email/client.ts`

**Interfaces:**
- Produces: email conversation result `{ status: "processing"; channel: "email"; message: string }`.

- [ ] **Step 1: Write the failing replay test**

Start two same-key replies with the first SMTP promise held open. Assert the
second response is `202` with:

```json
{ "ok": true, "channel": "email", "status": "processing" }
```

and assert its message does not claim provider acceptance or manual review.

- [ ] **Step 2: Run RED**

Run:

```bash
npx vitest run src/server/email-api.test.ts -t "reports a pending concurrent replay as processing"
```

Expected: FAIL because `pending` currently maps to email `manual-review`.

- [ ] **Step 3: Implement state-specific replay mapping**

Add a `processing` execution result for `pending`. Keep
`provider-accepted`/`manual-review` mapped to manual review, `failed` to failed,
and `completed` to duplicate success. Return the processing response as `202`.

- [ ] **Step 4: Run GREEN**

Run the command from Step 2 and expect one passing test.

---

### Task 4: Deterministically retain the safest migration receipt

**Files:**
- Modify: `prisma/migrations/20260731130000_email_send_idempotency/migration.sql`
- Modify: `src/server/email-prisma-repository.test.ts`

**Interfaces:**
- Produces: one unique `JobRun` per `(tenantId, kind, idempotencyKey)`.

- [ ] **Step 1: Write a failing legacy migration fixture**

Create a pre-round-2 SQLite database and insert duplicate JSON-only journal
rows for one key with `pending`, `failed`, `provider-accepted`,
`manual-review`, and `completed` states plus controlled timestamps. Apply the
migration and assert only the `completed` newest deterministic row remains.
Add a second key without `completed` and assert `manual-review` wins.

- [ ] **Step 2: Run RED**

Run:

```bash
npx vitest run src/server/email-prisma-repository.test.ts -t "keeps the safest deterministic legacy email receipt"
```

Expected: FAIL because the migration currently retains `MIN(id)`.

- [ ] **Step 3: Rank rows before deleting duplicates**

Replace `MIN(id)` with a window-ranked survivor query using:

```sql
ROW_NUMBER() OVER (
  PARTITION BY "tenantId", "kind", "idempotencyKey"
  ORDER BY
    CASE json_extract("payload", '$.state')
      WHEN 'completed' THEN 6
      WHEN 'manual-review' THEN 5
      WHEN 'provider-accepted' THEN 4
      WHEN 'failed' THEN 3
      WHEN 'pending' THEN 2
      ELSE 1
    END DESC,
    "updatedAt" DESC,
    "createdAt" DESC,
    "id" DESC
)
```

Delete rows ranked above 1, then create the unique index.

- [ ] **Step 4: Run GREEN**

Run the command from Step 2 and expect one passing test.

---

### Task 5: Verify and report

**Files:**
- Modify: `.superpowers/sdd/2026-07-30-native-whatsapp-worker/task-6-report.md`
- Modify: `.superpowers/sdd/2026-07-30-native-whatsapp-worker/progress.md`

- [ ] **Step 1: Run focused tests**

```bash
npx vitest run vite.config.test.ts src/lib/email/attachment-rules.test.ts src/server/email-api.test.ts src/server/email-prisma-repository.test.ts
```

- [ ] **Step 2: Run the full gate**

```bash
npm test
npm run build
npx eslint <all changed TypeScript files>
git diff --check
```

- [ ] **Step 3: Update the report and ledger**

Append round-3 RED/GREEN evidence, exact boundaries, cleanup paths, migration
winner policy, and final verification counts.

- [ ] **Step 4: Commit**

```bash
git add <round-3 files>
git commit -m "fix: stream large conversation attachments"
```
