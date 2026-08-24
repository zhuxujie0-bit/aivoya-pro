# Task 4 Real Email Sending

## What Changed

- Aivoya Pro now has a server-side SMTP email runtime under `/api/v1/channel-accounts`, `/api/v1/campaigns/:id/send-now`, and `/api/v1/conversations/:id/reply`.
- The existing Settings integration card for 企业邮箱 opens a real SMTP setup modal instead of the simulated OAuth flow.
- Inbox email replies attempt a real send first, then append the sent message locally only after the server succeeds.
- Buyer-intelligence campaign drafts can send the first email when the draft has a usable recipient email.

## Security Model

- SMTP passwords/app passwords are encrypted with `EMAIL_CREDENTIAL_KEY`.
- Secrets are never returned to the browser.
- Do not put mailbox passwords in any `VITE_*` variable.
- `.env.local` is intentionally gitignored.

## Manual Test

1. Start the app with `DATABASE_URL="postgresql://aivoya_app:password@127.0.0.1:5432/aivoya"` and `EMAIL_CREDENTIAL_KEY` set.
2. Open `/#/settings`.
3. In 企业邮箱（SMTP / IMAP）, click connect or reconfigure.
4. Enter a mailbox, SMTP host/port, and app password.
5. Click `测试连接`.
6. Click `保存并启用`.
7. Open `/#/inbox`, choose an email conversation, type a reply, and confirm send.

If no mailbox is connected or the lead has no email address, the UI should show a blocker instead of pretending to send.
