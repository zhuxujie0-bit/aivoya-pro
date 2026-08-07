# Streaming conversation reply multipart design

## Scope

Preserve the existing email reply attachment contract:

- at most 5 attachments;
- at most 50 MiB per attachment;
- at most 250 MiB across attachments;
- JSON requests remain limited to 1 MiB.

Only multipart `POST /api/v1/conversations/:id/reply` requests use the new
staging flow. Buyer-intelligence, lead-search, inbound email, WhatsApp, and
other Vite middleware requests keep their current conversion behavior.

## Request conversion and staging

The Vite request bridge detects the conversation-reply multipart route and
uses Busboy to parse the incoming Node stream. Each attachment is written
incrementally into a unique per-request temporary directory. The parser keeps
only field text, attachment descriptors, counters, and file paths in memory.

The parser enforces the attachment contract while streaming:

- the sixth attachment is rejected;
- a file is rejected after its 50 MiB boundary is crossed;
- aggregate attachment bytes are rejected after 250 MiB is crossed;
- empty, unsupported, or MIME-mismatched attachments use the existing
  validation messages and status mapping;
- the small JSON `payload` field is separately bounded to 1 MiB.

The converted `Request` is associated with its staged multipart data through
module-owned request metadata. Other requests continue through the ordinary
JSON/body conversion path.

## Consumption and delivery

The conversation reply parser first checks for staged multipart data. Staged
attachments carry sanitized names, MIME types, exact sizes, and temporary
paths. Direct `Request` callers that provide `FormData` retain the existing
in-memory `Buffer` fallback for compatibility.

Conversation attachments become a union of in-memory and staged-path sources.
Idempotency hashing and persisted attachment metadata use the explicit size.
Nodemailer receives a `path` for staged attachments and a `Buffer` for direct
FormData attachments.

## Cleanup and errors

The staging owner exposes one idempotent cleanup operation. The Vite middleware
invokes it in `finally` after the runtime finishes, regardless of success,
validation failure, or runtime error. Incoming request abort/error and staging
parse failures also remove partial files and the temporary directory.

Size violations return the existing sanitized `413` response. File validation
uses the existing localized `400`, `413`, and `415` responses. Raw temporary
paths and parser errors are never returned.

## Idempotency replay and migration

A concurrent replay that observes `pending` maps to a processing response with
neutral in-progress language. Only `provider-accepted` and `manual-review`
states use provider-accepted/manual-review wording.

The existing forward migration ranks duplicate email journal rows
deterministically before adding the unique index. The retained row is selected
by durable safety in this order:

1. `completed`;
2. `manual-review`;
3. `provider-accepted`;
4. `failed`;
5. `pending`;
6. unknown legacy state.

Within one state, the newest `updatedAt`, then `createdAt`, then lexically
highest `id` wins. This is deterministic for both fresh and legacy databases.

## Verification

Regression coverage proves:

- valid multipart requests above 64 MiB pass request conversion without a
  whole-body `ArrayBuffer`;
- exact file/count/total boundaries are accepted and each over-boundary case
  is rejected;
- staged files are cleaned after success, validation error, runtime error, and
  request abort;
- non-conversation middleware retains its existing request conversion;
- pending replay reports processing rather than manual review;
- migration dedupe keeps the safest deterministic journal row.

The final gate is the focused suite, full test suite, production build,
changed-file ESLint, and `git diff --check`.
