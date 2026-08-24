# WhatsApp worker operations

The native WhatsApp worker is a separate process from the Aivoya API. The API accepts authenticated account and reply requests into Prisma/SQLite; the worker owns Chromium, persisted WhatsApp sessions, durable jobs, and inbound events. Do not expose the worker as a public HTTP service.

## Start

Run the WhatsApp worker on Node.js 20.x. `whatsapp-web.js` can terminate the worker on newer Node releases when WhatsApp Web navigates during authentication; production startup rejects unsupported Node versions.

For local development, run both processes from separate terminals:

```bash
npm run dev
npm run dev:whatsapp
```

For a production worker process, install production dependencies (the `tsx` runner is a runtime dependency) and run:

```bash
npm run whatsapp:worker
```

Run Prisma migrations and `npm run db:generate` before starting either process. PostgreSQL supports the worker persistence model and shared API/worker access. Do not scale worker replicas until the queue and persistence design has changed.

## Required environment

`DATABASE_URL` is required by the worker and must be a PostgreSQL URL, for example `postgresql://aivoya_worker:password@127.0.0.1:5432/aivoya`. The API and worker must use the same PostgreSQL database.

`WHATSAPP_API_AUTH_MODE=development` is only for a local, explicit development actor, which also requires `DEVELOPMENT_TENANT_ID`, `DEVELOPMENT_USER_ID`, and `DEVELOPMENT_USER_ROLE` (`sales` or `admin`). Production requires `WHATSAPP_API_AUTH_MODE=authenticated` and a real authenticated `ActorResolver` in the API host. The Vite middleware is not a production authentication integration and remains fail-closed without one.

`WHATSAPP_SESSION_ROOT` is the worker-owned session directory. In production it must be a persistent mounted volume, not container-local ephemeral storage. Mount it only into the worker, owned by the worker user, with restrictive permissions such as `0700`; never mount or serve it to the API/browser. The repository ignores only the local `.whatsapp-sessions/` development directory.

`WHATSAPP_BROWSER_EXECUTABLE_PATH` is required in production and must point to an executable Chromium/Chrome binary available to the worker user. `WHATSAPP_BROWSER_HEADLESS` must be `true` or `false`; `WHATSAPP_BROWSER_ARGS` is a comma-separated Chromium argument list. Provide the host libraries required by that Chromium build.

Worker coordination variables:

- `WHATSAPP_WORKER_ID` — optional stable identifier; the hostname-based default is suitable only for a single worker.
- `WHATSAPP_POLL_INTERVAL_MS` (default `1000`) and `WHATSAPP_LEASE_DURATION_MS` (default `30000`) — durable job/event polling and lease timing.
- `WHATSAPP_HEARTBEAT_INTERVAL_SECONDS` (default `30`) and `WHATSAPP_HEARTBEAT_STALE_AFTER_SECONDS` (default `90`) — persisted heartbeat cadence and API stale threshold. The stale threshold must be at least three heartbeat intervals, preventing routine scheduling delay from falsely reporting a healthy worker as unavailable.
- `WHATSAPP_MAX_TEXT_LENGTH` (`4096`), `WHATSAPP_DAILY_SEND_LIMIT` (`30`), `WHATSAPP_SHORT_WINDOW_LIMIT` (`3`), `WHATSAPP_SHORT_WINDOW_MS` (`60000`), `WHATSAPP_MIN_SEND_DELAY_MS` (`2000`), `WHATSAPP_MAX_SEND_DELAY_MS` (`5000`), `WHATSAPP_MAX_JOB_ATTEMPTS` (`5`), and `WHATSAPP_MAX_EVENT_ATTEMPTS` (`5`) — conservative v1 limits.

## Authentication safeguards

Each operator-initiated **Connect** or **Reconnect** starts one authentication attempt with one engine and a fixed five-minute window. Do not press Connect/Reconnect again while that attempt is pending. A refreshed QR or pairing code replaces the code displayed for the same attempt; it does not create another job or engine and does not extend the five-minute deadline. Scan the most recently displayed code before the deadline.

When WhatsApp reports that the account is ready, the worker keeps that connected engine running and clears the authentication-attempt and cooldown state. Connected accounts do not show a historical QR. If a connected session disconnects, the worker stops it and marks the account `action-required`; it never starts the engine again automatically. Use the existing Settings dialog to explicitly reconnect when it is appropriate.

Authentication/startup failures and an expired five-minute window end the attempt and require explicit operator action. The first consecutive failure has no timed cooldown. The second and later consecutive failures enforce a six-hour cooldown; Connect/Reconnect is rejected until the displayed `reconnectAllowedAt` time. These are fixed safeguards: no environment retry, timeout, or cooldown override is provided. A successful connection resets the failure count and cooldown. Stop and delete cancel an active deadline without counting a failure.

On worker startup, persisted connected accounts are restored once. Interrupted `connecting` or `reconnecting` attempts are instead fenced to `action-required`, their authentication timestamps are cleared, and they are not counted as provider failures. Restarting the worker is not a way to resume or retry a QR attempt.

If WhatsApp restricts an account, stop using the Aivoya session and wait for the provider restriction to end. Do **not** restart the worker, delete/recreate the account, or recreate credentials to bypass a restriction or cooldown. This worker cannot guarantee that WhatsApp will not restrict an account; use the official WhatsApp Business Platform where that risk is unacceptable.

## Recovery and shutdown

On startup the worker directly reopens persisted `connected` accounts once. Interrupted `connecting` and `reconnecting` attempts become `action-required` and are not reopened automatically. Accounts with unfinished lifecycle jobs recover through durable job claiming, except interrupted start-session jobs, which are terminally fenced rather than retried. Expired job/event leases are recovered by the existing repository claim path. A recovered account receives a safe per-account heartbeat; the authenticated API projects only `healthy`, `stale`, or `unknown` plus timestamp, never a session key, credential storage path, browser configuration, or provider payload.

On `SIGTERM` or `SIGINT`, the entrypoint stops the worker loop, waits for active leased work, stops tracked sessions, and removes signal handlers. Allow the process enough termination grace time for Chromium to close. If a worker is killed, wait for the configured lease to expire before expecting durable work to be claimed again.

If an account becomes `action-required`, reconnect it from the existing Settings dialog and complete QR/pairing again. An explicit disconnect retains its credentials; an explicit delete logs out and removes its worker credentials through the durable delete job. A failed delete remains recoverable through its durable job state—do not manually erase a session directory while an account record still exists.

## Safety and controlled verification

`whatsapp-web.js` is unofficial. It has a non-zero account restriction/ban risk; use dedicated, controlled numbers rather than personal or critical business numbers. Do not send unsolicited messages, use recipient arrays, or infer consent from imported leads.

Before enabling a deployment, use only two dedicated controlled numbers and verify:

1. Connect both numbers for one employee and wait for each to become ready after QR/pairing.
2. Receive a one-to-one text on each number and confirm two separate persisted Unibox conversations.
3. Have two employees contact the same controlled customer number and confirm their threads do not collide.
4. Generate/approve/send a reply and confirm pending, sent, delivered, and read transitions when the provider reports them.
5. Send exactly one manual first-contact message and confirm recipient arrays are rejected.
6. Confirm another salesperson cannot discover the first employee's accounts/conversations, while an admin can read but cannot reply through employee-owned accounts.
7. Restart only the worker and confirm linked sessions recover without a new QR.
8. Repeat an idempotency key and confirm the controlled number receives only one send.

## Explicitly out of scope

This worker does not add WhatsApp campaigns, bulk sending, an OpenWA dashboard, OpenWA public API/API keys, or an OpenWA database. Aivoya remains the only API and system of record. Campaigns require a separate consent, approval, scheduling, throttling, attribution, and official-provider design.
