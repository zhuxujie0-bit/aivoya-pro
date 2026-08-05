# AIVO Media Integration (Phase 1: Images) — Design

Date: 2026-08-04
Status: Approved by user ("lets build it right now then. make sure everything is mapped correctly")
Upstream contract: `docs/aivoya-api-catalog.md` §4 (AIVO service-to-service media API — designed, not yet implemented by AIVO)

## 1. Goal

Replace the fake generation flows in the 内容资产 (Content Assets) page with real job-based generation against the AIVO contract, and back the asset gallery with real database rows. Everything the UI claims must be true; when live AIVO is unreachable/unconfigured, the UI shows honest demo or error states — never fake results presented as real.

## 2. Scope (Phase 1)

**In scope:**
- 海报 (poster) and 产品图 (product_image) generation via AIVO job contract
- 营销文案 (marketing copy) and 视频脚本 (video script) generation via aivoya's existing OpenAI (text is aivoya's job, not AIVO's — per catalog's responsibility split: "AIVOYA：…执笔 Agent、内容资产")
- Asset gallery backed by a new `ContentAsset` database table (generated results downloaded and stored locally — catalog rule 3: never depend on provider temp URLs)
- 数字人视频 (digital human video): button stays but is honestly disabled with a "Phase 3 即将上线" note — generating a fake one is worse than saying it's not ready

**Out of scope (later phases):** video generation, storyboard flow, digital human, AI toolbox operations (cutout/upscale/recolor/translate/scene), SSE events, job cancellation UI.

## 3. Operation mapping (from catalog §2/§5)

| aivoya UI (GenerateContentModal type) | Provider | AIVO operation | Notes |
|---|---|---|---|
| 海报 | AIVO | `poster` | aspect_ratio from market/platform defaults |
| 产品图 | AIVO | `product_image` | optional input_urls from product images |
| 营销文案 | aivoya OpenAI | — | same LLM path as lead outreach drafts |
| 视频脚本 | aivoya OpenAI | — | same |
| 数字人视频 | — | — | disabled until Phase 3 |

## 4. Architecture (same pattern as LinkedIn connector)

**Server:**
- `src/server/aivo-media-provider.ts` — `AivoMediaProvider` interface, `mock` | `live` modes:
  - `createJob({ operation, request, idempotencyKey })` → `{ id, state, statusUrl }`
  - `getJob(jobId)` → `{ id, state, result? | error? }`
  - Live mode calls `POST {AIVO_API_BASE_URL}/api/v1/media/jobs` with `Authorization: Bearer $AIVO_SERVICE_TOKEN`, `Idempotency-Key`, `X-AIVO-Workspace: default`; polls `GET /api/v1/media/jobs/:id`. Errors map the catalog's stable codes (`AIVO_SERVICE_AUTH_INVALID`, `VALIDATION_ERROR`, `PROVIDER_RATE_LIMITED`, …) to aivoya error categories. **No silent mock fallback in live mode.**
  - Mock mode: in-process job that transitions queued → running → succeeded over ~2 polls, producing a clearly-labeled demo placeholder image (inline SVG, marked 「演示」).
- `src/server/aivo-media-api.ts` + `aivo-media-runtime.ts` — routes under `/api/v1/media`:
  - `POST /api/v1/media/jobs` `{ type: "poster" | "product_image" | "copy" | "script", productId, channel, market, role, prompt? }` → validates, builds prompt from product + market + role, creates provider job (idempotency key = hash of inputs), returns `{ jobId }`
  - `GET /api/v1/media/jobs/:id` → poll: pending | succeeded (asset created) | failed (honest message)
  - `GET /api/v1/media/assets` → list ContentAsset rows (newest first)
  - `GET /api/v1/media/assets/:id/file` → serve the locally stored image
  - Text types (`copy`/`script`) run synchronously via OpenAI inside the POST (no job needed) but reuse the same job table for UI uniformity.
- Job worker: when a poll observes `succeeded`, the server downloads `result.output_urls[0]` and stores bytes under `data/assets/<assetId>.<ext>`, then creates the ContentAsset row. Same honesty rule: download failure → job failed with real error.
- Wired into `vite.config.ts` like the other runtimes; Prisma repository when `DATABASE_URL` set, in-memory otherwise.

**Database (one migration):**
```prisma
model ContentAsset {
  id          String   @id @default(cuid())
  tenantId    String   @default("default")
  type        String   // poster | product_image | copy | script
  title       String   @default("")
  prompt      String   @default("")
  market      String   @default("")
  channel     String   @default("")
  role        String   @default("")
  status      String   @default("draft") // draft | approved
  textContent String?  // copy/script bodies
  filePath    String?  // images: data/assets/...
  mimeType    String?
  aivoJobId   String?
  operation   String?
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt
}
```

**Frontend (layout unchanged):**
- `GenerateContentModal`: `generate()` calls `POST /api/v1/media/jobs`, then polls `GET /jobs/:id` every 2s (images) — loading shimmer shows while pending, result card shows the real image (`<img src=/api/v1/media/assets/:id/file>`) or real text. Failure shows the server error message. 保存到内容资产 becomes a no-op confirmation when the asset was already persisted (or flips status to approved). 数字人视频 type: disabled button + tooltip 「第三阶段开放」.
- Content gallery (`Content.tsx` / `AssetCard` list): fetch `GET /api/v1/media/assets` and render real rows (thumbnail = file route for images; text preview for copy/script). Mock `content/data.ts` asset list removed from render path; empty state when no assets.
- New client: `src/lib/media/client.ts`.

## 5. Env

- `AIVO_MEDIA_PROVIDER=mock|live` (default mock)
- `AIVO_API_BASE_URL=https://aivo.szyqai.com` (live)
- `AIVO_SERVICE_TOKEN=<token>` (live; server-side only, never in browser)

## 6. Error handling

| Case | Behavior |
|---|---|
| Live mode, AIVO 404/401 (not built yet) | Job fails with 「AIVO 媒体服务未就绪」— shown in modal, no fake image |
| Provider rate limited | Failed job with retry-later message |
| Download of result fails | Failed job, real error |
| OpenAI not configured (text types) | Failed job with 「未配置 OpenAI」 |
| Mock mode | Works fully offline; placeholder images labeled 演示 |

## 7. Testing

- vitest: provider contract normalization (contract §4 fixtures: 202 shape, succeeded/failed terminal shapes, error-code mapping), job API routes (create → poll → asset persisted), idempotency (same inputs → same job), gallery list ordering, no-mock-fallback in live mode.
- Component-level: modal state machine tested through client mocks where existing patterns allow.
- No live AIVO calls in any test.

## 8. Known follow-ups (not this phase)

- Track 2 dependency: AIVO must implement `/api/v1/media/jobs` etc.; until then live mode will honestly report 未就绪.
- Phase 2 (video), Phase 3 (digital human + voice), AI toolbox operations.
