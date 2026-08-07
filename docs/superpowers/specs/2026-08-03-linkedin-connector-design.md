# LinkedIn Connector (open-linkedin-api) — Design

Date: 2026-08-03
Status: Approved by user (Option A)

## 1. Goal

Connect the platform's existing LinkedIn-touching features to real LinkedIn data and actions via the open-source `open-linkedin-api` Python library, so that everything currently visible on the site is backed by real behavior — no fake OAuth popups, no dead-end drafts, no hardcoded channel labels.

In scope (user-selected, all four):

1. Enrich leads with real LinkedIn profile data
2. Send LinkedIn invites & messages (approve-before-send)
3. Sync LinkedIn conversations into the Unibox
4. LinkedIn people search as a lead source

Decisions confirmed with user:

- One LinkedIn account for everything
- Python helper runs on the user's Mac (localhost), not the Chinese server (datacenter login IPs raise ban risk)
- Approve-before-send with daily cap (not fully automatic)

Out of scope (YAGNI): multiple LinkedIn accounts, auto-accepting incoming connection requests, LinkedIn company search, post reactions.

## 2. Architecture

Two pieces:

**Piece 1 — `linkedin-sidecar/` (new, Python ≥3.10).** A small FastAPI + uvicorn service wrapping `open-linkedin-api`. Binds to `127.0.0.1` only (default port 8100, env `LINKEDIN_SIDECAR_PORT`). It owns all direct LinkedIn interaction: login, session persistence, profile fetch, people search, conversations, sending. The platform never imports Python — it talks to the sidecar over plain HTTP, exactly like it talks to ImportYeti/Apollo/OpenAI today.

**Piece 2 — TypeScript provider + API (existing patterns).** A new `src/server/linkedin-provider.ts` implements the same provider shape as `buyer-intelligence-provider.ts`: `mock` mode (fixture data, default when unconfigured) and `live` mode (HTTP calls to the sidecar). A new `src/server/linkedin-runtime.ts` mounts `/api/v1/linkedin/*` in the existing Vite middleware plugin in `vite.config.ts`, next to the buyer-intelligence, email, and search-leads runtimes.

```
React UI ──> /api/v1/linkedin/* (vite middleware)
                 │
                 ▼
       linkedin-runtime → linkedin-api → linkedin-provider ──mock──> fixtures
                                              │
                                              └──live──> HTTP localhost:8100 ──> linkedin-sidecar ──> LinkedIn
```

## 3. Sidecar API (`linkedin-sidecar/`)

Files: `app/main.py` (FastAPI app), `app/client.py` (thin wrapper around `open_linkedin_api.Linkedin`), `app/session_store.py` (cookie persistence), `requirements.txt`, `README.md`, `tests/` (pytest, fake client — no real LinkedIn in tests).

Endpoints (all JSON):

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | liveness: `{ ok, version }` |
| POST | `/session` | body `{ email, password }` → login; returns `{ status: "connected" \| "challenge_required" \| "error", message? }` |
| GET | `/session/status` | `{ connected, email?, since? }` |
| DELETE | `/session` | logout + delete stored cookies |
| GET | `/profile?publicId=...` | normalized profile: `{ publicId, fullName, headline, title?, companyName?, about?, location?, profileUrl }` |
| GET | `/search/people?keywords=...&limit=...` | `[{ publicId, fullName, headline, profileUrl }]` |
| GET | `/conversations` | `[{ conversationId, counterpartName, counterpartProfileUrl, preview, lastMessageAt, unreadCount }]` |
| GET | `/conversations/{id}/messages` | `[{ messageId, direction, senderName, text, sentAt }]` |
| POST | `/messages` | `{ profileUrl \| publicId, text }` → `{ messageId, sentAt }` |
| POST | `/invites` | `{ profileUrl \| publicId, message? }` → `{ status: "sent" }` |

Behavior:

- **Session persistence:** after successful login, cookies are written to `linkedin-sidecar/.session/<email-hash>.json` (gitignored, `chmod 600`). On startup the sidecar reloads stored cookies and only re-authenticates with password when cookies are missing/expired — repeated password logins look suspicious to LinkedIn.
- **CHALLENGE handling:** `open-linkedin-api` does not solve LinkedIn security challenges (documented upstream). When LinkedIn issues a challenge, all endpoints return HTTP 409 `{ error: "challenge_required" }` until the user re-authenticates. The platform surfaces this as "needs attention" — it is never swallowed.
- **Rate hygiene:** sidecar enforces a minimum delay between outbound LinkedIn calls (default 3 s, env `LINKEDIN_SIDECAR_MIN_DELAY_SECONDS`) and returns 429 with `Retry-After` when its own queue is saturated.
- **No silent mock:** the sidecar never fabricates data. No session → 401 `{ error: "not_connected" }`.

## 4. Platform changes (TypeScript)

### 4.1 `src/server/linkedin-provider.ts`

```ts
interface LinkedInProvider {
  mode: "mock" | "live"
  getStatus(): Promise<LinkedInAccountStatus>          // connected | challenge_required | offline | not_configured
  testConnection(creds): Promise<LinkedInAccountStatus>
  getProfile(ref: string): Promise<LinkedInProfile>     // ref = publicId or full profile URL
  searchPeople(input: { keywords: string; limit: number }): Promise<LinkedInPersonResult[]>
  listConversations(): Promise<LinkedInConversationSummary[]>
  getConversationMessages(conversationId: string): Promise<LinkedInMessageItem[]>
  sendMessage(input: { profileRef: string; text: string }): Promise<{ externalId: string; sentAt: string }>
  sendInvite(input: { profileRef: string; message?: string }): Promise<void>
}
```

- Env: `LINKEDIN_PROVIDER` (`mock` default | `live`), `LINKEDIN_SIDECAR_URL` (default `http://127.0.0.1:8100`).
- Error categories (own union, mirrors buyer-intelligence style): `authentication_failed`, `challenge_required`, `not_connected`, `rate_limited`, `provider_unavailable`, `validation_failed`, `record_not_found`, `unknown_provider_error`.
- **No silent fallback:** when `LINKEDIN_PROVIDER=live` and the sidecar is unreachable, status is `offline` and operations throw `provider_unavailable`. Mock data is only ever served in explicit `mock` mode.
- Normalization functions (`normalizeLinkedInProfile`, `normalizeLinkedInConversation`, …) are pure and unit-tested against fixtures.

### 4.2 `src/server/linkedin-api.ts` + `linkedin-runtime.ts`

Routes under `/api/v1/linkedin`:

| Method | Path | Purpose |
|---|---|---|
| GET | `/status` | account + sidecar status for Settings card |
| POST | `/account/test` | test email+password without saving |
| POST | `/account` | save account (encrypted) |
| DELETE | `/account` | disconnect |
| POST | `/enrich-contact` | `{ contactId }` → fetch profile, update Contact |
| POST | `/search` | `{ keywords, limit }` → normalized people results |
| POST | `/outreach` | `{ contactId, kind: "invite" \| "message", text }` → creates `Message` with status `pending-approval` |
| GET | `/outreach` | list pending/sent LinkedIn outreach |
| POST | `/outreach/{id}/approve` | send via provider, honoring daily cap |
| POST | `/outreach/{id}/reject` | mark rejected |
| POST | `/sync` | manual conversation sync trigger |

Runtime: `createLinkedInRuntime({ env, fetch, repository })`; `start()` launches a conversation-sync loop (same pattern as `emailRuntime.start()` IMAP loop, interval env `LINKEDIN_SYNC_INTERVAL_SECONDS`, default 300). Wired into `vite.config.ts` alongside existing runtimes; prefix check `isLinkedInApiPath`.

### 4.3 Account storage — reuse `ChannelAccount`

`ChannelAccount` (prisma/schema.prisma:181) already has every needed field. LinkedIn accounts are stored as rows with `provider = "linkedin"`:

- `email` = LinkedIn login email, `encryptedSecret` = password encrypted with the existing `encryptEmailSecret` / `EMAIL_CREDENTIAL_KEY` (email-service.ts:226)
- `dailyLimit` (default 40) and `sentToday` / `sentTodayDate` enforce the send cap, reusing the email daily-counter logic
- `status`: `connected | paused | error | challenge_required` (new status value for the challenge case)
- SMTP/IMAP fields stay null. No schema migration required.

### 4.4 Unibox sync + reply

- Sync loop pulls `listConversations()` + `getConversationMessages()` and upserts into the existing `Conversation` / `Message` models with `channel = "linkedin"`, `externalThreadId` = LinkedIn conversation id (unique key `[tenantId, channel, externalThreadId]` already exists, schema.prisma:353).
- Frontend fix: `src/components/pages/inbox/live-data.ts:13` currently hardcodes `channel: 'email'` — map from the DTO instead (DTO gains `channel`).
- Reply: `Inbox.tsx` `doSend()` (line ~119) currently skips non-email channels. Extend the existing `POST /api/v1/conversations/:id/reply` handler to dispatch on conversation channel: `email` → nodemailer (today's behavior), `linkedin` → `linkedinProvider.sendMessage`. Same SendConfirmDialog approval UX as email.

### 4.5 Approve-before-send outreach

- Lead intelligence already generates `drafts.linkedin` (search-leads-api.ts:145-149). New UI action on the lead ("Send LinkedIn draft") calls `POST /api/v1/linkedin/outreach`, creating a `Message` row with status `pending-approval` — the first real use of that existing status value (schema.prisma:376).
- Approval list surfaces in the Inbox sidebar section (pending items) and/or lead drawer; `approve` sends via provider and flips status to `sent`; daily cap enforced: when `sentToday >= dailyLimit`, approve returns 429 with a "queued for tomorrow" message — nothing sends.
- Invites vs messages: if the contact is not a 1st-degree connection, send path is `sendInvite` (note text ≤ 300 chars — LinkedIn limit; the API validates and returns `validation_failed` otherwise).

### 4.6 Lead enrichment

`POST /api/v1/linkedin/enrich-contact { contactId }`: looks up `Contact.linkedinUrl` (schema.prisma:88), calls `getProfile`, updates `fullName` / `title` and stores headline/about in the contact's existing source metadata. No new tables.

### 4.7 LinkedIn search as lead source

`POST /api/v1/linkedin/search` returns normalized people. The Search page gets "LinkedIn" as an additional source option; saving results uses the existing `POST /api/v1/leads` endpoint — each person becomes a `Contact` (with `linkedinUrl`) attached to a name-only `Company` (from profile headline/company). This reuses the existing lead pipeline instead of inventing a parallel one.

### 4.8 Settings UI

- `IntegrationsSection.tsx` currently fakes the LinkedIn card with `setTimeout` (lines 38-74). Replace with a real `LinkedInConnectionDialog` modeled on `EmailConnectionDialog.tsx`: email + password fields, "Test connection" → `POST /account/test`, "Save" → `POST /account`. Card status (connected / error / challenge_required / offline) driven by `GET /api/v1/linkedin/status`, same as the SMTP card is driven today.
- Challenge state shows: "LinkedIn asks for a security check — log into LinkedIn in your browser, then reconnect."

## 5. Data flow summaries

**Enrich:** Lead drawer → `POST /enrich-contact` → provider.getProfile → update Contact → UI refreshes lead.

**Approve & send:** Lead draft → `POST /outreach` → `Message(pending-approval)` → user approves → cap check (`sentToday < dailyLimit`) → provider.sendInvite/sendMessage → `Message(sent)` + `incrementSentToday` → `InteractionEvent(channel="linkedin")`.

**Unibox:** sync loop → provider.listConversations/getConversationMessages → upsert Conversation/Message(`channel="linkedin"`) → Inbox poll (existing 15 s) shows them under the LinkedIn filter → reply dispatches through `/conversations/:id/reply` → provider.sendMessage.

## 6. Error handling

| Case | Behavior |
|---|---|
| LinkedIn challenge | account `status=challenge_required`, sends paused, Settings shows "needs attention" |
| Sidecar offline (live mode) | status `offline`; API returns `provider_unavailable`; **no** mock fallback |
| Daily cap hit | approve → 429 "daily limit reached, queued for tomorrow"; nothing sends |
| Rate limited by LinkedIn | exponential backoff in provider; repeated 429 → account `paused` |
| Bad credentials | `authentication_failed`; Settings shows error, no retry loop |
| Library breakage upstream | contained to sidecar; platform code unchanged |

## 7. Testing

- **TS unit tests (vitest):** provider normalization against recorded fixtures; API route tests with mock provider + in-memory repository (same style as `search-leads-api.test.ts`); cap-enforcement test; challenge-status test; no-mock-fallback-in-live-mode test.
- **Sidecar tests (pytest):** endpoint behavior with a fake `Linkedin` client injected; cookie persistence; challenge mapping to 409.
- **Manual verification checklist (real account):** connect in Settings → enrich a contact → create + approve an invite → receive a reply → see it appear in Unibox → reply from Unibox.
- No real LinkedIn credentials in any automated test.

## 8. Risks (accepted by user)

- `open-linkedin-api` violates LinkedIn ToS; the connected account can be restricted or banned. Mitigations: localhost residential IP, cookie reuse, daily caps, min-delay, approve-before-send.
- Library breaks every 2–3 months when LinkedIn changes endpoints; maintenance is confined to the sidecar.
