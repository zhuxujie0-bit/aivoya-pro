# Unibox Outbound Attachments Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the existing Unibox paperclip and picture controls send up to five validated files through the connected SMTP account while preserving the current composer UI and persisting metadata only.

**Architecture:** Keep text-only replies backward compatible with JSON and use direct `multipart/form-data` for replies containing files. A shared pure validation module enforces browser and server rules; the server keeps validated bytes in memory only, passes them to Nodemailer, and transactionally stores attachment metadata after SMTP succeeds.

**Tech Stack:** React 19, TypeScript 5.9, Vite 7 middleware, Web `FormData`/`Request.formData`, Nodemailer 9, Prisma 7/SQLite, Vitest 4.

## Global Constraints

- Preserve the existing Unibox layout, paperclip icon, picture icon, textarea, send button, AI suggestion flow, and human approval step.
- Allow at most 5 files, 50 MB per file, and 250 MB total.
- Document types: PDF, Office/OpenDocument, text, CSV, CAD, and ZIP.
- Image types: JPG/JPEG, PNG, WebP, GIF, HEIC/HEIF, and TIFF.
- Reject executables, scripts, empty files, unsafe filenames, unsupported extensions, and incompatible MIME types.
- Support text-only, attachment-only, and text-plus-attachment replies.
- Retain selected files after failure; clear them only after success or conversation change.
- Persist filename, MIME type, and size only. Never persist or log attachment bytes.
- Do not include campaign attachments, incoming attachment-body storage, previews, thumbnails, drag-and-drop, or clipboard paste.
- Preserve all unrelated dirty-worktree changes and commit only attachment-scope files.

---

## File Structure

- Create `src/lib/email/attachment-rules.ts`: shared constants, supported families, filename sanitation, metadata validation, and combined-selection validation.
- Create `src/lib/email/attachment-rules.test.ts`: boundary, type, sanitation, and duplicate tests without large buffer allocation.
- Modify `src/lib/email/client.ts`: optional files and multipart reply requests.
- Modify `src/lib/email/client.test.ts`: JSON compatibility and multipart request assertions.
- Modify `src/server/email-api.ts`: multipart parsing, server validation, Nodemailer attachment buffers, stable errors, and attachment metadata forwarding.
- Modify `src/server/email-api.test.ts`: multipart success, attachment-only, validation rejection, SMTP failure, and byte fidelity.
- Modify `src/server/email-prisma-repository.ts`: transactional outgoing message and attachment metadata persistence.
- Create `src/server/email-prisma-repository.test.ts`: isolated SQLite metadata persistence and failure-safety checks.
- Modify `src/server/inbound-email-prisma-repository.ts`: return every attachment for each message.
- Modify `src/server/inbound-email-prisma-repository.test.ts`: multi-attachment DTO coverage.
- Modify `src/lib/email/inbox-client.ts`: attachment-array DTO.
- Modify `src/components/pages/inbox/inbox-data.ts`: attachment arrays in `ChatMessage`.
- Modify `src/components/pages/inbox/live-data.ts`: map all attachment metadata.
- Modify `src/components/pages/inbox/live-data.test.ts`: map multiple attachments.
- Create `src/components/pages/inbox/attachment-selection.ts`: pure browser selection merge and error mapping.
- Create `src/components/pages/inbox/attachment-selection.test.ts`: picker separation, duplicates, and combined limits.
- Modify `src/components/pages/inbox/MessageThread.tsx`: hidden inputs, existing icon wiring, chips, removal, and all-attachment rendering.
- Modify `src/components/pages/inbox/SendConfirmDialog.tsx`: filename/size confirmation list.
- Modify `src/pages/Inbox.tsx`: selected-file lifecycle, attachment-only send, success/failure state, and conversation-change clearing.
- Modify `vite.config.ts`: reject oversized request bodies from `Content-Length` and streamed bytes.
- Create `src/server/request-body-limit.test.ts`: pure limit helper coverage if the adapter helper is extracted; otherwise cover the exported helper colocated with the adapter.

### Task 1: Shared Attachment Validation

**Files:**
- Create: `src/lib/email/attachment-rules.ts`
- Create: `src/lib/email/attachment-rules.test.ts`

**Interfaces:**
- Produces:

```ts
export const MAX_ATTACHMENT_COUNT = 5
export const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024
export const MAX_TOTAL_ATTACHMENT_BYTES = 250 * 1024 * 1024

export type AttachmentKind = "document" | "image"

export interface AttachmentDescriptor {
  name: string
  size: number
  type: string
  lastModified?: number
}

export type AttachmentValidationErrorCode =
  | "too-many"
  | "empty"
  | "file-too-large"
  | "total-too-large"
  | "unsupported-type"
  | "mime-mismatch"

export interface AttachmentValidationError {
  code: AttachmentValidationErrorCode
  fileName?: string
}

export function sanitizeAttachmentName(value: string): string
export function attachmentKind(value: Pick<AttachmentDescriptor, "name" | "type">): AttachmentKind | null
export function validateAttachmentSelection(files: readonly AttachmentDescriptor[]): AttachmentValidationError | null
export function mergeAttachmentSelection<T extends AttachmentDescriptor>(
  current: readonly T[],
  incoming: readonly T[],
  expectedKind: AttachmentKind,
): { files: T[]; error: AttachmentValidationError | null }
export function attachmentErrorMessage(error: AttachmentValidationError): string
```

- [ ] **Step 1: Write failing boundary and type tests**

Test literal metadata at exactly 5 files, exactly 50 MB per file, and exactly 250 MB total. Assert a sixth file returns `too-many`, `50 MB + 1` returns `file-too-large`, `250 MB + 1` returns `total-too-large`, zero bytes returns `empty`, `.exe` returns `unsupported-type`, and a PNG selected through the document path returns `unsupported-type`.

Also assert supported examples: `quote.pdf`, `spec.docx`, `parts.csv`, `housing.step`, `drawing.dwg`, `bundle.zip`, `photo.jpg`, `render.webp`, and `scan.heic`.

- [ ] **Step 2: Write failing sanitation and duplicate tests**

Assert:

```ts
expect(sanitizeAttachmentName("../../quote\u0000 final.pdf")).toBe("quote final.pdf")
expect(mergeAttachmentSelection([file("a.pdf", 10)], [file("a.pdf", 10)], "document").files).toHaveLength(1)
```

The duplicate key is normalized filename + size + last modified.

- [ ] **Step 3: Run RED**

Run: `npm test -- src/lib/email/attachment-rules.test.ts`

Expected: FAIL because `attachment-rules.ts` does not exist.

- [ ] **Step 4: Implement the pure rules**

Use extension allowlists split into document and image sets. Reject control characters and path components in names. Treat `application/octet-stream` as compatible only for CAD/ZIP extensions. Require declared image MIME types to begin with `image/`; accept empty MIME for platform-specific files and validate by extension.

- [ ] **Step 5: Run GREEN**

Run: `npm test -- src/lib/email/attachment-rules.test.ts`

Expected: all attachment rule tests pass without allocating large buffers.

### Task 2: Multipart Client and SMTP Boundary

**Files:**
- Modify: `src/lib/email/client.test.ts`
- Modify: `src/lib/email/client.ts`
- Modify: `src/server/email-api.test.ts`
- Modify: `src/server/email-api.ts`

**Interfaces:**
- `sendConversationEmailReply` accepts `attachments?: File[]`.
- Multipart field `payload` contains the existing reply JSON.
- Repeated multipart field `attachments` contains each `File`.
- `EmailSendMailInput` gains:

```ts
attachments?: Array<{ filename: string; contentType: string; content: Buffer }>
```

- `RecordOutboundMessageInput` gains:

```ts
attachments?: Array<{ fileName: string; mimeType: string; size: number }>
```

- [ ] **Step 1: Write failing client compatibility tests**

Keep the existing JSON expectation for a request with no files. Add a multipart test with a small PDF and PNG and assert:

```ts
expect(init.headers).not.toHaveProperty("Content-Type")
expect(init.body).toBeInstanceOf(FormData)
expect(form.get("payload")).toContain('"conversationId"')
expect(form.getAll("attachments")).toHaveLength(2)
```

- [ ] **Step 2: Run client RED**

Run: `npm test -- src/lib/email/client.test.ts`

Expected: FAIL because attachments are ignored and the body remains JSON.

- [ ] **Step 3: Implement multipart client selection**

Use JSON when `attachments` is empty. Otherwise validate metadata with Task 1, create `FormData`, append `payload`, and append sanitized files. Do not manually set the multipart content type.

- [ ] **Step 4: Run client GREEN**

Run: `npm test -- src/lib/email/client.test.ts`

Expected: text-only and multipart tests pass.

- [ ] **Step 5: Write failing API multipart success test**

Construct a real `FormData` request with `body: ""`, one PDF byte sequence, and one PNG byte sequence. Assert the response sends once and the transport receives exact `filename`, `contentType`, and `Buffer` bytes. This test proves attachment-only delivery.

- [ ] **Step 6: Write failing API validation and failure tests**

Use descriptor-level validation tests for large boundaries and small real multipart bodies for unsupported extensions. Assert malformed `payload` returns 400, oversized metadata returns 413, unsupported type returns 415, and SMTP failure records no outbound message metadata.

- [ ] **Step 7: Run API RED**

Run: `npm test -- src/server/email-api.test.ts`

Expected: multipart requests fail JSON parsing or transport attachment expectations.

- [ ] **Step 8: Implement request parsing and delivery**

Add a parser that branches on `Content-Type`. For multipart, call `request.formData()`, parse and normalize the `payload` JSON, collect `File` values named `attachments`, validate count/metadata, read each `arrayBuffer`, validate actual byte length, and build Nodemailer buffers. Map known validation codes to 400/413/415 without exposing raw provider details.

Change readiness so a reply is sendable when subject is present and either trimmed body or at least one validated attachment is present. Pass attachments to `sendMail` and metadata to `recordOutboundMessage` only after SMTP succeeds.

- [ ] **Step 9: Run API GREEN**

Run: `npm test -- src/server/email-api.test.ts src/lib/email/client.test.ts`

Expected: all email client/API tests pass.

### Task 3: Transactional Attachment Metadata and Live DTOs

**Files:**
- Create: `src/server/email-prisma-repository.test.ts`
- Modify: `src/server/email-prisma-repository.ts`
- Modify: `src/server/inbound-email-prisma-repository.test.ts`
- Modify: `src/server/inbound-email-prisma-repository.ts`
- Modify: `src/lib/email/inbox-client.ts`
- Modify: `src/components/pages/inbox/inbox-data.ts`
- Modify: `src/components/pages/inbox/live-data.test.ts`
- Modify: `src/components/pages/inbox/live-data.ts`

**Interfaces:**
- Live messages expose:

```ts
attachments: Array<{ name: string; mimeType: string; size: number }>
```

- `ChatMessage` uses `attachments?: Array<{ name: string; size: string; mimeType?: string }>`.

- [ ] **Step 1: Write failing Prisma persistence test**

Use the repository test database pattern already established by `inbound-email-prisma-repository.test.ts`. Record one outbound message with two attachment metadata entries. Assert one message and two linked `Attachment` rows exist, with no content/blob field. Assert no attachment rows exist when no outbound message is recorded.

- [ ] **Step 2: Run repository RED**

Run: `npm test -- src/server/email-prisma-repository.test.ts`

Expected: FAIL because outbound metadata is not persisted.

- [ ] **Step 3: Implement one transaction**

Create or update the conversation, create the outgoing message, and create all attachment rows inside one Prisma transaction. Preserve current campaign/conversation threading behavior.

- [ ] **Step 4: Run repository GREEN**

Run: `npm test -- src/server/email-prisma-repository.test.ts`

Expected: message and both attachment metadata rows persist atomically.

- [ ] **Step 5: Write failing multi-attachment DTO tests**

Persist two attachments for the same message and assert `listLiveConversations` returns both in insertion order. Update `live-data.test.ts` to expect both formatted attachments instead of one optional attachment.

- [ ] **Step 6: Run DTO RED**

Run: `npm test -- src/server/inbound-email-prisma-repository.test.ts src/components/pages/inbox/live-data.test.ts`

Expected: FAIL because the repository map currently keeps only one attachment per message.

- [ ] **Step 7: Implement attachment arrays end to end**

Group attachment rows by message ID, return arrays from the server DTO, mirror the shape in the browser client, format every size in `live-data.ts`, and keep `attachments` absent only when the array is empty.

- [ ] **Step 8: Run DTO GREEN**

Run: `npm test -- src/server/inbound-email-prisma-repository.test.ts src/components/pages/inbox/live-data.test.ts`

Expected: all attachments are retained and mapped.

### Task 4: Existing Composer Controls and File Lifecycle

**Files:**
- Create: `src/components/pages/inbox/attachment-selection.test.ts`
- Create: `src/components/pages/inbox/attachment-selection.ts`
- Modify: `src/components/pages/inbox/MessageThread.tsx`
- Modify: `src/components/pages/inbox/SendConfirmDialog.tsx`
- Modify: `src/pages/Inbox.tsx`

**Interfaces:**
- `MessageThread` gains:

```ts
attachments: readonly File[]
onAddAttachments(files: File[], kind: AttachmentKind): void
onRemoveAttachment(index: number): void
```

- `SendConfirmDialog` gains `attachments: readonly File[]`.
- Parent send requests use `requestSend(text, attachments)` and `doSend(text, attachments)`.

- [ ] **Step 1: Write failing selection-state tests**

Test merging across two picker actions, duplicate suppression, a document passed through the picture picker, an image passed through the paperclip picker, sixth-file rejection, and aggregate limits using metadata-only `File`-like fixtures.

- [ ] **Step 2: Run selection RED**

Run: `npm test -- src/components/pages/inbox/attachment-selection.test.ts`

Expected: FAIL because the selection helper does not exist.

- [ ] **Step 3: Implement selection helper**

Wrap Task 1's merge result in UI-specific Chinese toast copy and return the accepted combined file list without mutating the previous array.

- [ ] **Step 4: Run selection GREEN**

Run: `npm test -- src/components/pages/inbox/attachment-selection.test.ts`

Expected: all selection lifecycle tests pass.

- [ ] **Step 5: Wire the existing icons**

Add two hidden multiple file inputs to `MessageThread`. Paperclip `accept` lists document extensions; picture `accept` lists image MIME/extensions. Existing buttons call their respective input refs. Reset each input value after selection so selecting the same file again works after removal.

- [ ] **Step 6: Render compact chips and all message attachments**

Place selected chips immediately above the current textarea row, using the existing sand border/background, file/image icon, filename, formatted size, and an accessible remove button. Map over `msg.attachments` in customer and sender bubbles using the existing attachment visual treatment.

- [ ] **Step 7: Update send and confirmation lifecycle**

Store `pendingAttachments` in `Inbox.tsx`. Enable request sending when text or files exist. Pass files through the existing confirmation dialog. On success append a local outgoing message containing all attachment metadata, clear input/files, and close confirmation. On failure leave both unchanged. Clear files when `selectedId` changes.

- [ ] **Step 8: Run focused UI/domain tests and type check**

Run: `npm test -- src/components/pages/inbox/attachment-selection.test.ts src/components/pages/inbox/live-data.test.ts src/lib/email/client.test.ts`

Run: `npx tsc -b --pretty false`

Expected: focused tests and TypeScript pass.

### Task 5: Request-Body Limit and End-to-End Verification

**Files:**
- Modify: `vite.config.ts`
- Create: `src/server/request-body-limit.test.ts`
- Create: `src/server/request-body-limit.ts`
- Modify: `.env.example` only if the limit becomes configurable; otherwise keep the approved constants in code.

**Interfaces:**
- Produces:

```ts
export const MAX_EMAIL_MULTIPART_REQUEST_BYTES = MAX_TOTAL_ATTACHMENT_BYTES + 2 * 1024 * 1024
export function assertRequestLength(contentLength: string | undefined): void
export function appendRequestChunk(total: number, chunkLength: number): number
```

- [ ] **Step 1: Write failing request-limit tests**

Assert a declared/content-stream size at the cap is accepted and cap + 1 throws a typed payload-too-large error. Test invalid/negative content length is rejected.

- [ ] **Step 2: Run limit RED**

Run: `npm test -- src/server/request-body-limit.test.ts`

Expected: FAIL because the helper does not exist.

- [ ] **Step 3: Implement and integrate the limit**

Call `assertRequestLength` before reading non-GET/HEAD bodies and `appendRequestChunk` for every received chunk. On the typed limit error, return HTTP 413 with stable Chinese copy. Do not log or echo request bodies. The 2 MB allowance covers multipart headers/boundaries; per-file and aggregate limits remain enforced after parsing.

- [ ] **Step 4: Run focused integration tests**

Run:

```bash
npm test -- \
  src/lib/email/attachment-rules.test.ts \
  src/lib/email/client.test.ts \
  src/server/email-api.test.ts \
  src/server/email-prisma-repository.test.ts \
  src/server/inbound-email-prisma-repository.test.ts \
  src/components/pages/inbox/attachment-selection.test.ts \
  src/components/pages/inbox/live-data.test.ts \
  src/server/request-body-limit.test.ts
```

Expected: every attachment-focused test passes.

- [ ] **Step 5: Run complete verification**

Run: `npm test`

Expected: all test files pass.

Run: `npx tsc -b --pretty false`

Expected: exit 0.

Run: `npm run lint`

Expected: attachment-scope files introduce no errors; report any pre-existing errors from excluded dirty-worktree files separately.

Run: `npm run build`

Expected: Prisma generation, TypeScript, and Vite production build succeed.

Run: `git diff --check`

Expected: exit 0.

- [ ] **Step 6: Perform manual SMTP acceptance**

Using the connected `winston@szyqai.com` account, select one small supported image and one small PDF, send them to an explicitly approved test address, and verify the API summary reports `sent: 1`, the database has two metadata rows, and the recipient receives both intact. Do not send externally without explicit recipient authorization.

- [ ] **Step 7: Commit only attachment-scope changes**

Stage explicit files from this plan, inspect `git diff --cached`, verify no credentials or unrelated Search/UI changes are included, and commit:

```bash
git commit -m "implement Unibox outbound attachments"
```
