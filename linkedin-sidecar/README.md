# Aivoya LinkedIn Sidecar

Local helper that connects the Aivoya platform to LinkedIn via `open-linkedin-api`.
Binds to 127.0.0.1 only. Session cookies are stored in `.session/` (never committed).

## Setup

    python -m venv .venv
    .venv/bin/pip install -r requirements.txt

## Run

    .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8100

## Environment

- `LINKEDIN_SIDECAR_MIN_DELAY_SECONDS` — min seconds between outbound LinkedIn actions (default 3)

## Platform env (root .env)

- `LINKEDIN_PROVIDER=live` — without this the platform serves demo data
- `LINKEDIN_SIDECAR_URL=http://127.0.0.1:8100`
- `LINKEDIN_SYNC_INTERVAL_SECONDS=300` — Unibox sync interval
- `LINKEDIN_ATTACHMENT_ROOT` — where downloaded LinkedIn message media is stored on disk (default `.linkedin-attachments/`); bytes are served via `GET /api/v1/attachments/:id/content`
- `DATABASE_URL` — required for account persistence and Unibox sync

Inbound message media (files, photos) is downloaded at sync time through the
sidecar's authenticated session via `GET /media/download` (params: `urn` for
file attachments, or `root_url` + `artifact` for images). LinkedIn CDN URLs are
signed and expire, so only the downloaded bytes are persisted — never the URL.
Downloads are capped at 50 MB.

## Warning

This uses an unofficial library that violates LinkedIn's Terms of Service.
The connected account can be restricted or banned. Daily caps apply (default 40/day).
If LinkedIn shows a security challenge, log into LinkedIn in your browser,
then reconnect in Settings → API 集成 → LinkedIn.
