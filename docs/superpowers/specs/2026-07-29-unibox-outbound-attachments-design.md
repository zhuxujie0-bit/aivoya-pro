# Unibox Outbound Attachments Design

**Date:** 2026-07-29

**Status:** Approved for implementation planning

## Goal

Make the existing Unibox attachment and picture controls fully functional without redesigning the composer. Users can send documents, images, or a combination of text and files through the connected SMTP mailbox, while Aivoya retains only safe attachment metadata after delivery.

## Confirmed Constraints

- Preserve the existing Unibox layout, paperclip icon, picture icon, textarea, send button, AI suggestion flow, and human approval step.
- Allow at most 5 files per reply.
- Allow at most 50 MB per file.
- Allow at most 250 MB total selected file size.
- Document picker types: PDF, Microsoft Office/OpenDocument files, text, CSV, supported CAD files, and ZIP archives.
- Picture picker types: JPG/JPEG, PNG, WebP, GIF, HEIC/HEIF, and TIFF.
- Reject executables and unsupported file types.
- Support text-only, attachment-only, and text-plus-attachment replies.
- Keep selected files after a failed send and clear them only after a successful send.
- Do not persist outbound file contents to SQLite or local disk.

## Chosen Architecture

Use direct multipart delivery through the existing conversation reply endpoint. Text-only replies remain JSON requests for backward compatibility. Replies containing files use `multipart/form-data` with one JSON metadata field and repeated attachment fields.

The Vite request adapter enforces a bounded request size while reading the incoming body. The email API parses multipart data, validates it independently from the browser, and passes validated in-memory buffers to Nodemailer. After SMTP succeeds, the repository persists one `Attachment` metadata row per file alongside the outgoing message. Buffers become unreachable when the request completes.

Upload-first storage and base64 JSON are intentionally excluded. Temporary storage would require authorization, cleanup, and orphan-file lifecycle work. Base64 would add roughly one-third payload overhead and is unsuitable for the approved limits.

## Composer Interaction

- The existing paperclip button opens a hidden multiple-file input restricted to supported document and archive types.
- The existing picture button opens a separate hidden multiple-file input restricted to supported images.
- Selected files appear as compact removable chips directly above the existing textarea. Each chip shows the sanitized filename and formatted size.
- Selecting more files merges them with the current selection, rejects duplicates by name/size/last-modified identity, and applies limits to the combined selection.
- Invalid files are not added. A Chinese toast explains unsupported type, excessive count, per-file size, or total-size rejection.
- The send button is enabled when either trimmed text or at least one valid file is present.
- Ctrl/Cmd+Enter follows the same rule.
- The existing confirmation dialog lists selected filenames so human authorization covers both message text and files.
- Removing a chip removes only that file from the pending reply.
- Changing conversations clears pending files to prevent sending one customer's document to another customer accidentally.

## Client and API Contract

Introduce a shared browser-safe attachment input shape:

```ts
interface EmailAttachmentInput {
  fileName: string
  mimeType: string
  size: number
  file: File
}
```

`sendConversationEmailReply` accepts `attachments?: File[]`. With no files it preserves the current JSON request. With files it creates `FormData`, appends a `payload` JSON field containing conversation metadata, and appends each file under `attachments` using its sanitized filename. The browser must not set `Content-Type` manually because it would omit the multipart boundary.

The campaign send path remains text-only in this scope. The multipart contract applies to `/api/v1/conversations/:conversationId/reply`.

## Validation

Validation is implemented as a pure shared domain module with browser-safe constants and functions. The server treats browser validation as advisory and repeats all checks.

Rules:

- Count: 1-5 attachments when multipart is used.
- Per-file size: greater than 0 and at most 52,428,800 bytes.
- Aggregate size: at most 262,144,000 bytes.
- Filename: strip directory components and control characters, collapse unsafe whitespace, and cap the resulting name length while preserving a supported extension.
- Type: require an allowed extension. When the browser or multipart parser supplies a non-empty MIME type, require it to be compatible with the extension family; permit `application/octet-stream` for CAD and archive formats whose MIME reporting is inconsistent.
- Executable and script extensions are always rejected.
- The Vite adapter rejects bodies above the approved aggregate payload plus bounded multipart overhead before further parsing and also aborts if streamed chunks exceed that cap.

Supported document extensions include `pdf`, `doc`, `docx`, `xls`, `xlsx`, `ppt`, `pptx`, `odt`, `ods`, `odp`, `txt`, `rtf`, `csv`, `dwg`, `dxf`, `step`, `stp`, `iges`, `igs`, `stl`, `obj`, `3mf`, and `zip`.

Supported image extensions include `jpg`, `jpeg`, `png`, `webp`, `gif`, `heic`, `heif`, `tif`, and `tiff`.

## SMTP Delivery

Extend the transport message contract with Nodemailer-compatible attachments:

```ts
attachments?: Array<{
  filename: string
  contentType: string
  content: Buffer
}>
```

The API passes only validated files to the transporter. SMTP failures use the existing safe error mapping and do not persist outgoing message or attachment metadata. Provider-specific maximum message sizes may be lower than Aivoya's selection limits; such rejection remains a send failure and the browser retains the selected files for retry.

## Persistence and Live Conversation Mapping

Extend outbound message recording with attachment metadata. The Prisma repository creates the outgoing `Message` and all associated `Attachment` rows in one transaction after SMTP success.

Conversation DTOs change from one optional attachment per message to an attachment array:

```ts
attachments: Array<{ name: string; mimeType: string; size: number }>
```

The live-data adapter maps every item to the existing display shape. Incoming attachment behavior remains metadata-only. Message bubbles render all attachments in their existing attachment style rather than discarding all but the first.

## Error Handling

- Client validation errors prevent network requests and identify the rejected file and rule.
- Malformed multipart payloads return `400` with a stable Chinese message.
- Limit violations return `413` with a stable Chinese message.
- Unsupported file types return `415` with a stable Chinese message.
- SMTP rejection returns the existing sanitized sending error; raw credentials and provider internals are never returned.
- A failed request leaves text and selected files unchanged.
- A successful request clears text and files, closes the confirmation state, and appends the outgoing message with its attachment metadata.

## Security and Privacy

- Never trust `File.type`, multipart MIME type, filename, or browser-reported size without server validation.
- Never interpolate filenames into filesystem paths.
- Do not write outbound attachment bytes to disk, SQLite, logs, API errors, or analytics.
- Do not log multipart bodies or buffer contents.
- Keep existing SMTP credentials encrypted at rest and isolated from browser code.
- Switching conversations clears pending files to reduce cross-customer disclosure risk.

## Testing and Acceptance

Automated tests cover:

- Supported document, CAD, ZIP, and image types.
- Unsupported and executable rejection.
- Five-file, 50 MB per-file, and 250 MB aggregate boundaries.
- Filename sanitization and duplicate selection.
- Backward-compatible JSON text replies.
- Multipart reply parsing and exact Nodemailer filename, MIME type, and bytes.
- Attachment-only delivery.
- No persistence after rejection or SMTP failure.
- Transactional metadata persistence after successful SMTP delivery.
- All attachments returned and mapped for existing message bubbles.
- Composer picker separation, removal, conversation-change clearing, failure retention, and success clearing.

Manual acceptance:

1. Select one supported image and one supported document using the two existing icons.
2. Confirm both appear as removable chips without changing the composer layout.
3. Send them with a short reply through the existing approval dialog.
4. Confirm the recipient receives both files with correct names and contents.
5. Confirm Unibox displays both attachments on the outgoing message.
6. Trigger an invalid-type and oversized-file case and confirm no request is sent.
7. Trigger an SMTP failure and confirm the selected files remain available for retry.

## Out of Scope

- Campaign attachments.
- Persistent file storage, attachment download, or resend from stored bytes.
- Antivirus scanning, content inspection, OCR, previews, image editing, or thumbnails.
- Drag-and-drop and clipboard paste.
- Cloud-link conversion for providers with lower message-size limits.
- Downloading or retaining incoming attachment bodies.
