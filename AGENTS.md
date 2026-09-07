# Aivoya Pro

B2B outbound/sales-engagement platform: lead search, buyer intelligence, email + WhatsApp + LinkedIn outreach, unified inbox (Unibox), campaigns, analytics.

**Open work lives in [`docs/OPEN-WORK.md`](docs/OPEN-WORK.md)** — the single active backlog,
with stable IDs, current-state evidence, and dependencies. Plans under
`docs/superpowers/plans/` are historical and do not authorize work; the three-phase
plan sketched around 2026-09-04 is void and is not a planning frame.

**Internal identifiers never reach the UI.** Provider names, enum values, stage codes,
and error codes must go through a copy mapping before a user sees them.

## Stack

- **Frontend**: React 19 + TypeScript + Vite 7, Tailwind CSS v3 + shadcn/ui (40+ components in `src/components/ui`), react-router 7, react-hook-form + zod, recharts, framer-motion. Path alias `@/` → `src/`.
- **Backend**: canonical API and worker applications live under `apps/api/` and `apps/worker/`; `apps/web/src/server/` remains the legacy in-app service layer.
- **Database**: canonical business/runtime persistence is Prisma 7 + PostgreSQL in `packages/database/prisma/schema.prisma`. `apps/web/prisma/schema.prisma` is a separate PostgreSQL Web database for the legacy in-app service layer and is not the Agent runtime source of truth.
- **Sidecar**: `linkedin-sidecar/` — separate Python/FastAPI service (uvicorn, port 8100) wrapping an unofficial LinkedIn API. Has its own venv, deps (`requirements.txt`), and tests. Do not refactor it as part of TS work.
- Node.js 24 and npm 11 (`package-lock.json` — do not switch to pnpm/yarn).
- The host default may point at an unsupported newer Node. Run repository Node/npm commands through `scripts/use-node24`, which selects and verifies Node 24 + npm 11 without changing the system default. Examples: `scripts/use-node24 npm test`, `scripts/use-node24 npm run build`, `scripts/use-node24 node scripts/verify-runtime.mjs`. Set `AIVOYA_NODE24_BIN` only when Node 24 is installed outside the standard Homebrew paths.

## Commands

The commands below assume the verified wrapper prefix `scripts/use-node24`, for example `scripts/use-node24 npm run dev`. Do not invoke bare `node` or `npm` in automation for this repository.

- `npm run dev` — Vite dev server
- `npm run build` — `prisma generate` + `tsc -b` + `vite build`
- `npm run lint` — ESLint
- `npm test` — Vitest (jsdom; config in `vite.config.test.ts`)
- `npm run test:deploy` — offline contract tests for the GitHub Actions workflow and fail-safe VPS release script; never connects to production.
- `npm run validate --workspace @aivoya/agent-contracts` — validate all Aivoya agent manifests, skills, schemas, fixtures, tool boundaries, and workflow handoffs
- `npm run agent:run-file -- --case <dir> --out <dir> --module <agent>` — portable file CLI entry; it fails closed while the default registry is empty and does not activate production modules
- `npm run db:generate` / `db:migrate` / `db:deploy:canonical` — canonical Prisma client generation / migrate dev / migrate deploy. `db:deploy` remains only a compatibility alias for `db:deploy:canonical`; it never migrates both databases.
- `db:deploy:web` — Web Prisma migrate deploy, using the sole Web config at `apps/web/prisma.config.ts`. Web migrations must authenticate with the Web migrator URL in a child-process scope:
  `DATABASE_URL="$WEB_DATABASE_DIRECT_URL" npm run db:deploy:web`. Never replace the canonical database name in a URL to guess the Web target. Runtime URLs use least-privilege roles; direct URLs use deployment-only migrator roles.
- `npm run infra:up` / `infra:wait` / `infra:down` — start the Compose stack and bootstrap runtime roles / wait for readiness / tear down
- `npm run dev:whatsapp` — WhatsApp worker entry (`src/server/whatsapp-worker-entry.ts`, uses whatsapp-web.js)
- `npm run dev:linkedin-board:web` — LinkedIn 看板最快主路径；只在 `127.0.0.1:3377` 启动 localhost，优先用正式 Microsoft Edge 打开、失败时仅回退 Edge Dev，追加 `-- --no-open` 可只启动服务
- `npm run dev:linkedin-board` — 可选 Electron 回退；左侧中文监控台，右侧隔离会话中的完整 LinkedIn 页面
- `npm run install:linkedin-board:mac` — 使用本机 Apple Development 身份构建并安装个人长期使用版到 `~/Applications`
- LinkedIn sidecar: `cd linkedin-sidecar && .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8100`

## Layout

- `src/pages/` — route pages (Dashboard, Leads, Campaigns, Inbox, Analytics, Agents, Content, Login)
- `src/components/` — `ui/` (shadcn, generated — prefer editing wrappers in `shared/`), `layout/`, `pages/`, `shared/`
- `src/lib/` — client-side domain logic: `buyer-intelligence/`, `email/`, `linkedin/`, `search-leads/`, `whatsapp/`
- `src/server/` — server-side services; naming convention `feature-service.ts`, `feature-repository.ts` (Prisma), `feature-provider.ts` (external API), `feature-runtime.ts`, `feature-api.ts`
- `src/data/mock.ts` — demo/mock data
- `prisma/migrations/` — managed by `prisma migrate`; never hand-edit applied migrations
- `docs/` — architecture diagram (`architecture/aivoya-current-system-flow.mmd`), backend task runbooks/summaries, API catalogs (`aivoya-api-catalog.md`), ops docs
- **Login trial readiness ledger** — [docs/login-trial-readiness.md](docs/login-trial-readiness.md): 本地正式登录入口、已强制执行项与 tracked 延期/Owner-only 生产硬化清单；涉及登录任务时先读此文。
- `packages/agent-contracts/` — versioned `AGENT.md` and `SKILL.md` contracts for the buyer-acquisition workflow; these contracts extend existing domain services and must not embed vendor-specific provider payloads
- `packages/agent-contracts/agents/zhibi/skills/manufacturing-export-sales-messaging/` — Zhibi's manufacturing/export sales-message Workflow Skill: strict trigger/result schemas, local deterministic router and quality gates, behavioral tests, and source-backed method/culture/cognitive-load references; it generates drafts only and owns no transport or sending interface
- `packages/agent-portable-runtime/` — shared strict case reader, explicit module registry, runner, atomic output/replay store, and file/PostgreSQL semantic parity harness; it never dispatches handoffs or registers production workers
- `test/fixtures/product-materials/` — small real DOC/DOCX/XLS/XLSX/PDF/raster parser fixtures stored as reviewable Base64 text; tests decode them in memory and never require LibreOffice at runtime
- `packages/agent-orchestration/` — data-defined, injected-module Skill-chain runner with resumable file records, approval gates, and machine-readable expectation diffs; it never imports production Agent implementations or makes business decisions

## Environment / providers

Without provider env vars the app serves **demo data** — this is by design, don't "fix" it. Key vars (root `.env`):

- `DATABASE_URL` — canonical runtime URL for API/worker processes; a Web process receives its separate `WEB_DATABASE_URL` as `DATABASE_URL`
- `DATABASE_DIRECT_URL` — canonical deployment-only migrator URL
- `WEB_DATABASE_URL` — Web runtime PostgreSQL URL; it must target a database independent from canonical
- `WEB_DATABASE_DIRECT_URL` — Web deployment-only migrator URL; map it to `DATABASE_URL` only for `db:deploy:web`
- `AIVO_MEDIA_STORAGE_DIR` — persistent directory for generated media files; keep it outside immutable release directories
- `PRODUCT_VISION_BASE_URL` / `PRODUCT_VISION_API_KEY` / `PRODUCT_VISION_MODEL` — dedicated server-side Luna adapter for raster product evidence; transport bytes/dimension/JPEG quality come from the matching `PRODUCT_VISION_*` budget vars and never from browser keys
- Canonical `FACTORY_TOUR` uses Aivo `storyboard` video jobs and requires server-only `AIVO_API_BASE_URL`, `AIVO_SERVICE_TOKEN`, public HTTPS `S3_PUBLIC_ENDPOINT`, `AIVO_PUBLIC_MEDIA_INPUT_HOSTS` matching that public storage hostname, and exact `AIVO_PUBLIC_MEDIA_OUTPUT_HOSTS` for downloaded results. Missing/invalid live configuration fails closed; it never selects the committed factory-tour fixture as production success. Aivo itself must allow the same input hostname.
- `LINKEDIN_PROVIDER=live` enables real LinkedIn (otherwise demo); `LINKEDIN_SIDECAR_URL=http://127.0.0.1:8100`, `LINKEDIN_SYNC_INTERVAL_SECONDS=300`
- `WHATSAPP_ATTACHMENT_ROOT` — where inbound WhatsApp media is stored on disk (default `<WHATSAPP_SESSION_ROOT>/attachments`); bytes are served via `GET /api/v1/attachments/:id/content`
- `LINKEDIN_ATTACHMENT_ROOT` — where inbound LinkedIn message media (files/photos) downloaded at sync time is stored (default `.linkedin-attachments/`); same content route. LinkedIn CDN URLs expire — only bytes are persisted, never URLs
- After changing `prisma/schema.prisma`: run `npm run db:migrate` (or at minimum `db:generate`).

## Conventions

- Tests are **colocated** with source as `*.test.ts` and run with Vitest. Add/extend tests for server-layer changes; run `npm test` before considering work done.
- TypeScript strict; build runs `tsc -b` — keep it green. Also run `npm run lint`.
- UI is bilingual (some Chinese labels, e.g. Settings → API 集成) — preserve existing language conventions in the area you're editing.
- Commit `AGENTS.md`-relevant changes: if you change commands, structure, or conventions, update this file.

## Warnings

- The LinkedIn sidecar uses an **unofficial API that violates LinkedIn ToS**; accounts can be restricted/banned. It enforces daily caps (default 40/day) and delay throttles — do not remove them.
- `dev.db`, `.env`, and `linkedin-sidecar/.session/` contain real data/credentials — never commit or exfiltrate them.
- Production deploys use the GitHub Environment `VPS_HOST` and its `VPS_HOST`, `VPS_USER`, and `VPS_SSH_KEY` Secrets. Never place their values in source, logs, fixtures, or local `.env` files.
- `README.md` is mostly the stock Vite template; trust this file and `docs/` over it.

## Qualification-agent autonomous backend work

- Treat `docs/qualification-agent-roadmap.md` as the task/dependency ledger and `docs/qualification-agent-state.md` as durable session state.
- After each eligible slice: inspect actual state, use TDD, run focused and regression tests, typecheck, lint, applicable schema/migration checks, `git diff --check`, self-review, fix defects, update state, and continue to the next eligible task.
- Preserve deterministic historical replay, explicit model/profile versions, immutable evidence provenance, tenant isolation, `UNKNOWN != FALSE`, and the separation between read-only evaluation and explicit profile authoring.
- Stop for user approval before UI/customer-workflow changes, production qualification activation, CRM/campaign/send mutations, destructive migrations, unresolved security or tenant-isolation risks, material commercial choices, or the production-activation boundary.
