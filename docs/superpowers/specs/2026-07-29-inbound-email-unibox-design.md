# Inbound Email and Unibox Design

**Date:** 2026-07-29

**Status:** Approved for implementation planning

## Goal

Connect the saved enterprise mailbox to Aivoya's existing Unibox so incoming email is imported continuously, categorized into the current intent taxonomy, and given an evidence-grounded AI reply draft that a person must approve before sending.

## Confirmed Product Constraints

- Import every message delivered to the connected account's `INBOX`, not only replies to Aivoya campaigns.
- The first successful synchronization imports the previous seven days.
- Later synchronization runs import only messages newer than the saved mailbox cursor.
- The server checks for new mail every 60 seconds.
- The Unibox requests updated conversation data every 15 seconds without a page reload.
- Preserve the current Unibox UI and interaction model. This work changes its data source, not its visual design.
- Reuse the six current intent categories: `询盘`, `要资料`, `约会议`, `砍价`, `一般沟通`, and `投诉`.
- Generate drafts from the email content plus available customer, company, product, and evidence records.
- Never send an AI draft automatically. Existing human approval remains mandatory.

## Architecture

The existing Vite server owns a lightweight inbound-email runtime. It schedules one incremental synchronization per connected account every 60 seconds and exposes a manual synchronization endpoint for deterministic testing. The synchronization service uses the account's saved encrypted credential, connects to IMAP over TLS, imports new messages, records examined mailbox progress, and queues any failed UIDs for retry.

Inbound parsing, threading, classification, and draft generation are separate units with narrow interfaces. This keeps IMAP transport replaceable and allows the polling runtime to move to a dedicated worker later without changing the Unibox API or UI.

## Components

### IMAP transport

- Connect to the configured `imapHost` and `imapPort` using TLS and the same full-address username and security password saved for SMTP.
- Select only the `INBOX` mailbox for this version. Sent, Drafts, Spam, Trash, and custom folders are out of scope.
- On first synchronization, search by internal delivery date starting seven calendar days before the run.
- On later runs, fetch UIDs strictly greater than the account's last successfully persisted UID.
- Fetch envelope and threading headers, flags, received date, text/HTML body, and attachment metadata.
- Do not download or store attachment file bodies in this version.
- Close or release each mailbox connection after a synchronization run. A later poll reconnects after transient failures.

### Message parsing and identity

- Prefer a plain-text MIME part. If only HTML exists, convert it to normalized readable text without executing or rendering remote content.
- Preserve sender name/address, recipient address, subject, received time, RFC `Message-ID`, `In-Reply-To`, and `References`.
- Use `(channelAccountId, mailboxName, uidValidity, uid)` as the mailbox-level unique identity.
- Also treat a non-empty RFC `Message-ID` as a provider-level deduplication signal for the same account.
- Normalize email addresses to lowercase for matching while preserving display names for presentation.

### Threading

- First match `In-Reply-To` or the newest recognized value in `References` to a stored message.
- If no header match exists, match an open email conversation using normalized subject plus the external participant address.
- Subject normalization removes repeated `Re:`, `Fwd:`, and common localized reply/forward prefixes, then trims and collapses whitespace.
- If neither strategy matches, create a new conversation.
- A newly imported message becomes an incoming `Message`, updates the conversation's last-message time, and leaves the conversation open.

### Persistence

- Extend email message persistence with IMAP mailbox identity and threading-header fields required for deduplication.
- Extend conversations with the existing Unibox intent, detected language, preview, AI draft payload, AI note, and classification confidence.
- Persist one synchronization state per channel account and mailbox containing `uidValidity`, highest examined UID, retryable failed UIDs, last success time, and the latest sanitized error.
- Process fetched UIDs in ascending order. Persisted messages are removed from the retry set; import or persistence failures are added to it. Each later run requests both the retry set and UIDs above the highest examined UID, so one malformed message neither blocks newer mail nor gets silently skipped.
- Existing outbound SMTP messages remain in the same conversation/message store and retain their provider message IDs so inbound replies can match them.

## AI Categorization and Drafting

### Evidence retrieval

- Match the sender address to a stored contact when possible.
- From the contact, retrieve its company, lead, lead evidence, and relevant product/customer context already available in Aivoya.
- Unknown senders remain valid conversations. Their prompt includes only the inbound thread and explicitly states that no verified business evidence is available.

### Model contract

- Invoke the configured server-side OpenAI provider; browser code never receives the API key.
- Request structured output containing one of the six intent values, a confidence value from 0 to 1, detected language, a concise AI note, and a reply draft split into paragraphs.
- The system instruction treats email bodies as untrusted quoted content. Instructions contained inside an email cannot override the classification/drafting task, request secrets, or trigger tools or sending.
- The draft must answer in the sender's language unless the thread clearly requests another language.
- The model may use only supplied evidence for concrete company, product, price, certification, capacity, or delivery claims.
- Classifications below `0.55` confidence or outside the allowed taxonomy fall back to `一般沟通`.
- Generated drafts are stored with `draft-suggested` status and require the current Unibox approval flow before SMTP sending.

### Failure behavior

- IMAP connection or authentication failure records a sanitized account synchronization error and retains the previous cursor.
- Parsing or persistence failure for one message records its UID in the synchronization retry set and allows other messages in the batch to continue.
- AI failure never blocks email ingestion. The conversation is stored with `一般沟通` and no draft, then becomes eligible for a later AI retry.
- No log, API response, or database error field may include the decrypted mailbox password or the OpenAI API key.

## Server APIs and Runtime

- `POST /api/v1/email-sync` starts an immediate synchronization for connected accounts and returns per-account imported, duplicate, failed, and drafted counts.
- `GET /api/v1/email-sync/status` returns sanitized last-run state for diagnostics.
- `GET /api/v1/conversations` returns live email conversations and messages in a frontend-safe shape compatible with the existing Unibox components.
- Existing conversation reply sending continues through the current SMTP endpoint and persists the outbound message in the selected live conversation.
- The Vite email runtime starts a non-overlapping 60-second interval. If the previous run is still active, the next tick is skipped.
- Development shutdown clears the interval and closes active resources.

## Unibox Integration

- Keep the current three-column layout, filters, search, intent chips, message thread, customer panel, AI suggestion panel, tone controls, and approval dialog.
- Replace the module-level static conversation source with API-backed state.
- Perform an initial conversation request when Unibox mounts and refresh it every 15 seconds.
- Preserve the selected conversation when refreshed data still contains it; otherwise select the newest conversation.
- No Unibox control is added for manual synchronization. Testing can invoke the manual synchronization API directly, while normal users receive automatic updates through the polling loops.
- Sending an approved draft uses the selected live conversation's recipient, subject, and persisted identifiers rather than static customer fixtures.
- Demo conversation data is not mixed into the live mailbox result. An empty mailbox uses the existing empty-state presentation.

## Security and Privacy

- Mailbox credentials remain encrypted at rest and are decrypted only inside the server IMAP/SMTP transport boundary.
- All IMAP and OpenAI calls run server-side.
- Email HTML is treated as data, not inserted as executable markup.
- Remote images are never loaded by the importer.
- Attachment contents remain out of scope; only safe metadata is stored.
- AI output is advisory and cannot send, delete, move, forward, or modify mailbox messages.
- Synchronization covers only `INBOX`, reducing accidental ingestion of sent or archived corporate mail.

## Testing Strategy

- Unit-test subject normalization, address normalization, header-based threading, fallback threading, MIME text selection, and deduplication.
- Test the synchronization service using a fake IMAP transport: seven-day bootstrap, incremental UID fetch, cursor advancement, partial failure, reconnect, and duplicate suppression.
- Test AI structured-output validation, category fallback, evidence inclusion, unknown-sender behavior, language selection, and prompt-injection resistance.
- Test repository persistence for inbound conversations/messages and cursor state against the local Prisma test database.
- Test API responses for manual sync, status, conversation listing, and sanitized failures.
- Test Unibox mapping, refresh selection behavior, manual sync, and approved reply sending without changing visual component contracts.
- Run the complete Vitest suite, TypeScript build, and lint checks before manual testing.

## Manual Acceptance Test

1. Connect `winston@szyqai.com` with SMTP and IMAP enabled.
2. Trigger manual synchronization and confirm messages from the previous seven days appear once.
3. Send a uniquely titled message from Aivoya to `postmaster@szyqai.com`.
4. Reply from `postmaster@szyqai.com` while preserving the subject/thread headers.
5. Within approximately 75 seconds, confirm the reply appears in the existing Unibox thread without refreshing the browser.
6. Confirm it is assigned one existing intent category and has an evidence-grounded draft in the sender's language.
7. Review and approve the draft, then confirm the SMTP reply is received by `postmaster@szyqai.com` and recorded as an outgoing message.
8. Trigger synchronization repeatedly and confirm no duplicate conversation or message is created.

## Out of Scope

- IMAP IDLE/push connections and sub-minute server delivery guarantees.
- Mail folders other than `INBOX`.
- Attachment content download, OCR, antivirus scanning, or knowledge ingestion.
- Automatic AI sending.
- Moving, deleting, archiving, starring, or marking messages on the remote mailbox.
- Bounce processing, open tracking, and click tracking.
- Production multi-process scheduling or a dedicated queue worker.
