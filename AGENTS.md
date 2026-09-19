# Aivoya Pro

B2B outbound/sales-engagement platform: lead search, buyer intelligence, email outreach, unified inbox, campaigns, analytics. Product code for WhatsApp and LinkedIn channels still exists but is out of scope for the current stage (see below).

**Open work lives in [`docs/OPEN-WORK.md`](docs/OPEN-WORK.md)** — the single active backlog, with stable IDs, current-state evidence, and dependencies. Current state and decisions are recorded in `docs/handoff/` (newest file wins).

**Internal identifiers never reach the UI.** Provider names, enum values, stage codes, and error codes must go through a copy mapping before a user sees them.

## 当前阶段（2026-09-19 起）

- **稳定性第一，其次优化 UI 与使用逻辑，不加新功能。**
- 触达渠道只做 Email；WhatsApp 与 LinkedIn 都不做（代码保留，不投入）。
- 冲突处理：我方自己造成的自己修；与他人共同造成的在不改对方代码的前提下调整我方去适配；纯他人的先本地改通、按原作者思路提 PR。与他人冲突时以他人为准。
- 仓库只有一条 `main`。云端 `origin`（winengintel）、本地 Forgejo `forge`、本机 `main` 三端保持同一提交；`personal`（hackcrr）是迁移前的旧仓库。回退锚点是 tag `snapshot/20260919-before-slim`，完整历史快照见 `docs/handoff/2026-09-19-slim-down.md`。

## Stack

- **Frontend**: React 19 + TypeScript + Vite 7, Tailwind CSS v3 + shadcn/ui, react-router 7, react-hook-form + zod, recharts, framer-motion. Path alias `@/` → `apps/web/src/`.
- **Backend**: canonical API and worker under `apps/api/` and `apps/worker/`; `apps/web/src/server/` is the legacy in-app service layer that the web dev server still uses.
- **Desktop**: `apps/desktop/` (Electron) — browser-first lead collector; released via the `desktop-release` workflow on `desktop-v*` tags.
- **Database**: canonical persistence is Prisma 7 + PostgreSQL in `packages/database/prisma/schema.prisma`. `apps/web/prisma/schema.prisma` is a separate Web database for the legacy service layer and is not the Agent runtime source of truth.
- **Sidecar**: `linkedin-sidecar/` — separate Python/FastAPI service wrapping an unofficial LinkedIn API. Not in scope now; do not refactor it as part of TS work.
- Node.js 26 and npm 11 (`package-lock.json` — do not switch to pnpm/yarn). `.nvmrc` selects the verified patch release. Run repository Node/npm commands through `scripts/use-node26`, which prefers Node 26 from PATH and verifies npm 11 without changing the system default; set `AIVOYA_NODE26_BIN` to pick an explicit toolchain. Historical reports describing Node 24 are not current setup instructions.

## Commands

Prefix with `scripts/use-node26` in automation (e.g. `scripts/use-node26 npm run dev`).

- `npm run infra:up` / `infra:wait` / `infra:down` — Compose stack (PostgreSQL, Redis, MinIO, Mailpit) + runtime role bootstrap
- `npm run dev:web` / `dev:api` / `dev:worker` / `dev:all` — dev servers (web 3344, api 3355). Inject the root `.env` first; the web process must receive `WEB_DATABASE_URL` as `DATABASE_URL` and `VITE_API_BASE_URL=""` (see `docs/handoff/2026-09-19-current-state.md` §5 for the known pitfalls)
- `npm run build` — `prisma generate` + every workspace build
- `npm run lint` / `typecheck` / `test` — all workspaces; `test:scripts` runs the root `scripts/*.test.mjs` contract tests
- `npm run check` — runtime + web contract + memory boundary + lint + build + typecheck + test
- `npm run check:i18n --workspace @aivoya/web` — reject untranslated Han UI copy and invalid bilingual catalogs
- `npm run test:deploy` — offline contract tests for the GitHub Actions workflow and VPS release script; never connects to production
- `npm run validate --workspace @aivoya/agent-contracts` — validate agent manifests, skills, schemas, fixtures, tool boundaries, workflow handoffs
- `npm run agent:run-file -- --case <dir> --out <dir> --module <agent>` — portable file CLI; fails closed while the default registry is empty
- `npm run db:generate` / `db:migrate` / `db:deploy:canonical` — canonical Prisma client / migrate dev / migrate deploy. `db:deploy` is only a compatibility alias for `db:deploy:canonical`; it never migrates both databases.
- `db:deploy:web` — Web Prisma migrate deploy using `apps/web/prisma.config.ts`; run as `DATABASE_URL="$WEB_DATABASE_DIRECT_URL" npm run db:deploy:web`. Never derive the Web target by rewriting the canonical database name.

## Layout

- `apps/web/src/pages/` — route pages; `components/` (`ui/` shadcn generated — prefer wrappers in `shared/`, `layout/`, `pages/`, `shared/`); `lib/` client-side domain logic; `server/` legacy service layer (`feature-service.ts`, `feature-repository.ts`, `feature-provider.ts`, `feature-runtime.ts`, `feature-api.ts`); `i18n/catalogs/` bilingual copy
- `packages/contracts`, `config`, `observability`, `provider-sdk`, `media-engine`, `database`, `memory`, `api-client`, `buyer-qualification`, `outreach-execution-core` — shared runtime packages
- `packages/agent-contracts/` — versioned `AGENT.md`/`SKILL.md` contracts for the buyer-acquisition workflow; they extend domain services and must not embed vendor payloads. `agents/zhibi/skills/manufacturing-export-sales-messaging/` generates drafts only and owns no transport
- `packages/agent-portable-runtime/`, `agent-ports/`, `agent-port-backends/`, `agent-orchestration/` — portable case runner, port contracts/backends, data-defined Skill-chain runner; none of them register production workers or make business decisions
- `prisma/migrations/` (both databases) — managed by `prisma migrate`; never hand-edit applied migrations
- `test/fixtures/product-materials/` — small real DOC/DOCX/XLS/XLSX/PDF/raster fixtures as Base64 text; tests decode in memory, never require LibreOffice
- `docs/` — `handoff/` current-state records, `OPEN-WORK.md` backlog, `architecture/`, `backend/`, `operations/`, `ops/`, `product/`, `product-design/`, API catalogs, `superpowers/specs/` design rationale (historical; does not authorize work)
- `website/` — marketing site and its nginx deploy config; `infra/` — deployment snippets; `scripts/` — verification, deploy, ops and demo drivers (`*.test.mjs` are contract tests run by `test:scripts`)
- **Login trial readiness ledger** — [docs/login-trial-readiness.md](docs/login-trial-readiness.md): read before touching login

## Environment / providers

Without provider env vars the app serves **demo data** — by design, don't "fix" it. Key vars (root `.env`, template in `.env.example`):

- `DATABASE_URL` — canonical runtime URL for API/worker; `DATABASE_DIRECT_URL` — canonical deployment-only migrator URL
- `WEB_DATABASE_URL` / `WEB_DATABASE_DIRECT_URL` — Web runtime / migrator URLs; must target a database independent from canonical
- `AIVO_MEDIA_STORAGE_DIR` — persistent directory for generated media; keep it outside immutable release directories
- `PRODUCT_VISION_BASE_URL` / `PRODUCT_VISION_API_KEY` / `PRODUCT_VISION_MODEL` — server-side vision adapter for raster product evidence; budgets come from matching `PRODUCT_VISION_*` vars, never from browser keys
- Canonical `FACTORY_TOUR` uses Aivo `storyboard` video jobs: server-only `AIVO_API_BASE_URL`, `AIVO_SERVICE_TOKEN`, public HTTPS `S3_PUBLIC_ENDPOINT`, `AIVO_PUBLIC_MEDIA_INPUT_HOSTS`, exact `AIVO_PUBLIC_MEDIA_OUTPUT_HOSTS`. Missing/invalid live configuration fails closed; it never reports the committed fixture as production success.
- `LINKEDIN_*` / `WHATSAPP_*` — channel settings for code paths that are out of scope now; leave defaults (demo) unless explicitly asked
- After changing a `schema.prisma`: run `npm run db:migrate` (or at minimum `db:generate`).

## Conventions

- Tests are **colocated** as `*.test.ts` (Vitest). Add/extend tests for server-layer changes; run the affected workspace's `npm test` before considering work done. `apps/web` has a known failing baseline (see the newest `docs/handoff/*-current-state.md`) — compare against it, don't just look for red.
- TypeScript strict; `tsc -b` must stay green. Also run `npm run lint`.
- UI is bilingual — preserve existing language conventions in the area you're editing; user-visible copy goes through the i18n catalogs.
- Never run `npm install` inside a secondary worktree; the repo is meant to be a single `main` checkout.
- Update this file when commands, structure, or conventions change.

## Warnings

- The LinkedIn sidecar uses an **unofficial API that violates LinkedIn ToS**; it enforces daily caps and delay throttles — do not remove them.
- `.env`, `.aivoya-secrets/`, `dev.db`, and `linkedin-sidecar/.session/` contain real credentials/data — never commit or exfiltrate them.
- Production deploys use the GitHub Environment `VPS_HOST` and its `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY` Secrets. Never place their values in source, logs, fixtures, or local `.env` files.
- `.github/workflows/web-db-*.yml` are one-off, manually triggered production maintenance jobs; do not run them without the owner's say-so.
