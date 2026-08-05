# AIVO Media Integration (Phase 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace fake content generation in 内容资产 with real job-based generation (images via the AIVO contract, text via aivoya's OpenAI) and back the asset gallery with real database rows.

**Architecture:** `aivo-media-provider.ts` (mock/live, contract §4 of `docs/aivoya-api-catalog.md`) + `aivo-media-api.ts`/runtime (`/api/v1/media/*`) + new Prisma `ContentAsset` model + frontend client replacing the fake timers. Layout/UX of the content page stays unchanged.

**Tech Stack:** TypeScript, Vite middleware, vitest, Prisma 7 (libSQL), React.

## Global Constraints

- One Prisma migration ONLY: add `ContentAsset` model exactly as defined in the spec (`docs/superpowers/specs/2026-08-04-aivo-media-integration-design.md` §4). No other schema changes.
- Never silently fall back to mock when `AIVO_MEDIA_PROVIDER=live`. Live failures surface as honest error states.
- Mock-mode placeholder images must be labeled 「演示」 in the UI (via the asset title or badge).
- UI copy Simplified Chinese. No layout restructuring of the content page or modal — same elements, real data.
- AIVO service token never reaches the browser; all AIVO calls are server-side.
- Operation mapping is exactly spec §3: 海报→`poster`, 产品图→`product_image`, 营销文案→OpenAI `copy`, 视频脚本→OpenAI `script`, 数字人视频→disabled.
- Provider rule (catalog §7): aivoya only calls AIVO server-to-server, always sends `Idempotency-Key` and `X-AIVO-Workspace`, downloads results immediately, never exposes provider fields.
- UI `AssetType` mapping for gallery rows: `poster`→`poster`, `product_image`→`image`, `copy`→`copy`, `script`→`copy`.
- No real AIVO/OpenAI calls in tests.

---

### Task 1: ContentAsset model + migration

**Files:**
- Modify: `prisma/schema.prisma` (append model)
- Create: migration via `npx prisma migrate dev --name add-content-assets`
- Test: `npx tsc -b` + `npm run test` (regression)

**Interfaces:**
- Produces: Prisma client `contentAsset` delegate with fields from spec §4: `id, tenantId, type, title, prompt, market, channel, role, status, textContent?, filePath?, mimeType?, aivoJobId?, operation?, createdAt, updatedAt`.

- [ ] **Step 1:** Append the `ContentAsset` model from spec §4 verbatim to `prisma/schema.prisma`.
- [ ] **Step 2:** Run `npx prisma migrate dev --name add-content-assets`. Expected: migration created and applied to dev.db.
- [ ] **Step 3:** Run `npx tsc -b` and `npm run test` (main tree; `.worktrees/` failures are pre-existing noise). Expected: green.
- [ ] **Step 4:** Commit: `git add prisma && git commit -m "feat: add content asset model"`.

---

### Task 2: AIVO media provider (mock + live)

**Files:**
- Create: `src/server/aivo-media-provider.ts`
- Test: `src/server/aivo-media-provider.test.ts`

**Interfaces:**
- Produces (consumed by Task 3):
```ts
export type AivoMediaOperation = "poster" | "product_image"
export type AivoMediaErrorCategory = "auth_invalid" | "validation_error" | "input_url_not_allowed" | "provider_not_configured" | "provider_rate_limited" | "provider_request_failed" | "job_not_found" | "job_not_cancellable" | "idempotency_conflict" | "provider_unavailable" | "unknown_provider_error"
export interface AivoMediaProviderEnv { AIVO_MEDIA_PROVIDER?: string; AIVO_API_BASE_URL?: string; AIVO_SERVICE_TOKEN?: string }
export interface AivoMediaJobRequest { prompt: string; input_urls?: string[]; aspect_ratio?: string; language?: string; options?: Record<string, unknown>; metadata?: Record<string, unknown> }
export interface AivoMediaJob { id: string; state: "queued" | "running" | "succeeded" | "failed" | "cancelled"; operation: string; statusUrl?: string; result?: { outputUrls: string[]; mimeType?: string }; error?: { code: string; message: string } }
export class AivoMediaProviderError extends Error { category: AivoMediaErrorCategory; statusCode?: number }
export interface AivoMediaProvider {
  mode: "mock" | "live"
  createJob(input: { operation: AivoMediaOperation; request: AivoMediaJobRequest; idempotencyKey: string; workspace: string }): Promise<AivoMediaJob>
  getJob(jobId: string): Promise<AivoMediaJob>
}
export function createAivoMediaProvider(context: { env: AivoMediaProviderEnv; fetch?: typeof fetch; now?: () => string }): AivoMediaProvider
```

**Live mode contract (catalog §4.1–4.3):**
- `POST {baseUrl}/api/v1/media/jobs`, headers: `Authorization: Bearer <token>`, `Content-Type: application/json`, `Idempotency-Key`, `X-AIVO-Workspace`. Body: `{ operation, request: { prompt, input_urls?, aspect_ratio?, language?, options?, metadata? } }` (snake_case in the request body as documented). Expect 202 → map `{ id, state, status_url }`.
- `GET {baseUrl}/api/v1/media/jobs/:id` with the same auth headers → map `{ id, state, result: { output_urls, mime_type } | undefined, error: { code, message } | undefined }`.
- Error mapping: HTTP 401 → `auth_invalid`; 404 → `job_not_found`; 409 → `idempotency_conflict`; 429 → `provider_rate_limited`; 422 → `validation_error`; network failure → `provider_unavailable`. If the JSON body carries `error.code`, prefer it (map `AIVO_SERVICE_AUTH_INVALID`→`auth_invalid`, `VALIDATION_ERROR`→`validation_error`, `INPUT_URL_NOT_ALLOWED`→`input_url_not_allowed`, `PROVIDER_NOT_CONFIGURED`→`provider_not_configured`, `PROVIDER_RATE_LIMITED`→`provider_rate_limited`, `PROVIDER_REQUEST_FAILED`→`provider_request_failed`, `JOB_NOT_FOUND`→`job_not_found`, `JOB_NOT_CANCELLABLE`→`job_not_cancellable`, `IDEMPOTENCY_CONFLICT`→`idempotency_conflict`; unknown codes → `unknown_provider_error`).
- If live mode is configured without `AIVO_SERVICE_TOKEN`, every call throws `provider_not_configured`.

**Mock mode:** in-memory jobs; `createJob` returns `{ id: "mock-job-N", state: "queued", operation }`; `getJob` returns `queued` on first poll, `running` on second, then `succeeded` with `result.outputUrls: ["data:image/svg+xml;base64,<placeholder>"]` where the placeholder is a simple 800×1000 SVG with the text 「演示」 and the operation name (build the SVG string in code, base64 it). Mock jobs never fail.

- [ ] **Step 1: failing test** — cover: live createJob sends exact headers + snake_case body and maps the 202 response; live getJob maps succeeded with output_urls→outputUrls; error-code mapping for a 429 `{error:{code:"PROVIDER_RATE_LIMITED"}}` body and for network failure (provider_unavailable, no mock fallback); missing token → provider_not_configured; mock mode lifecycle (queued→running→succeeded with a `data:image/svg+xml` URL).
- [ ] **Step 2:** `npx vitest run src/server/aivo-media-provider.test.ts` → RED.
- [ ] **Step 3:** Implement per the interfaces above (follow the style of `src/server/linkedin-provider.ts`).
- [ ] **Step 4:** GREEN + `npx tsc -b`.
- [ ] **Step 5:** Commit: `git add src/server/aivo-media-provider.ts src/server/aivo-media-provider.test.ts && git commit -m "feat: aivo media provider with mock and live modes"`.

---

### Task 3: Media API + runtime + persistence

**Files:**
- Create: `src/server/aivo-media-api.ts`
- Create: `src/server/aivo-media-prisma-repository.ts`
- Create: `src/server/aivo-media-runtime.ts`
- Modify: `vite.config.ts` (wire runtime)
- Test: `src/server/aivo-media-api.test.ts`

**Interfaces:**
- Consumes: Task 2 provider; Prisma `contentAsset` (Task 1); OpenAI env pattern (see `search-leads-api.ts:1562-1577` for env names `OPENAI_API_KEY/OPENAI_MODEL/OPENAI_BASE_URL`).
- Produces:
```ts
export type MediaAssetType = "poster" | "product_image" | "copy" | "script"
export interface MediaAssetRecord { id: string; tenantId: string; type: MediaAssetType; title: string; prompt: string; market: string; channel: string; role: string; status: string; textContent: string | null; filePath: string | null; mimeType: string | null; aivoJobId: string | null; operation: string | null; createdAt: Date; updatedAt: Date }
export interface MediaRepository {
  saveJob(job: MediaJobRecord): Promise<void>
  getJob(tenantId: string, jobId: string): Promise<MediaJobRecord | null>
  updateJob(tenantId: string, jobId: string, patch: Partial<MediaJobRecord>): Promise<void>
  createAsset(input: Omit<MediaAssetRecord, "id" | "createdAt" | "updatedAt">): Promise<MediaAssetRecord>
  listAssets(tenantId: string): Promise<MediaAssetRecord[]>
  getAsset(tenantId: string, id: string): Promise<MediaAssetRecord | null>
}
export interface MediaJobRecord { jobId: string; tenantId: string; type: MediaAssetType; provider: "aivo" | "openai" | "mock"; aivoJobId?: string; idempotencyKey: string; input: { productId: string; channel: string; market: string; role: string; prompt?: string }; state: "queued" | "running" | "succeeded" | "failed"; assetId?: string; error?: string; createdAt: string }
```
- `isMediaApiPath(pathname)` — prefix `/api/v1/media`
- `createMediaRuntime(options: { env?, fetch?, repository?, storageDir?, now? }): { handle(request): Promise<Response> }`

**Routes (JSON envelope `{ ok, ... }` / `{ ok: false, error: { message } }`, Chinese messages):**
- `POST /api/v1/media/jobs` body `{ type, productId, channel, market, role, prompt? }`:
  - Validate `type` ∈ poster|product_image|copy|script and required fields; 400 otherwise.
  - Idempotency-Key: header wins; else stable hash of the JSON body. If a job with that key exists and is not failed, return it (200, `duplicate: true`).
  - `copy`/`script` → call OpenAI (`{baseUrl}/v1/chat/completions`, model from env, Chinese system prompt: marketing copy resp. short video script for the product+market+role; on missing `OPENAI_API_KEY` return 503 「未配置 OpenAI」), persist asset with `textContent`, job `succeeded` immediately, `provider: "openai"`.
  - `poster`/`product_image` → build a Chinese prompt from product name + market + role (+ optional user `prompt`), `provider.createJob({ operation, request: { prompt, aspect_ratio: "4:5", metadata: { tenant_id, source: "aivoya.content" } }, idempotencyKey, workspace: tenantId })`, store job `queued` with `aivoJobId`, return 202 `{ ok, jobId }`.
  - Product names come from a lookup passed in via options (`productName(productId): string`) — vite.config supplies one reading the same source the frontend uses (`src/data/mock.ts` PRODUCTS); in tests inject a stub.
- `GET /api/v1/media/jobs/:id`:
  - Job missing → 404.
  - `failed` → `{ ok: true, status: "failed", error }`.
  - `succeeded` → `{ ok: true, status: "done", asset }` (asset serialized with `fileUrl: /api/v1/media/assets/{id}/file` when filePath set).
  - `queued`/`running` → call `provider.getJob(aivoJobId)` (aivo/mock only): still active → `{ ok: true, status: "pending" }`; `failed` → update job, return failed with honest Chinese message (rate limited → 「AIVO 生成限流，请稍后重试」; auth/not-configured → 「AIVO 媒体服务未就绪」; else → the provider message); `succeeded` → download `result.outputUrls[0]` (support `data:` URIs — decode base64; otherwise `fetch` the URL), write bytes to `{storageDir}/{jobId}.<ext from mimeType, default .webp|.svg for data:svg>`, create asset (`filePath` relative, `mimeType`, `aivoJobId`, `operation`), update job succeeded + assetId, return done.
- `GET /api/v1/media/assets` → `{ ok, assets: [...] }` newest first, each with `fileUrl` when applicable.
- `GET /api/v1/media/assets/:id/file` → stream the stored bytes with the stored `Content-Type`; 404 when missing. (Read from disk per request — fine at this scale.)
- Runtime: `createMediaRuntime` wires provider + context like `linkedin-runtime.ts`; no background loop needed (poll-driven). `storageDir` defaults to `data/assets` (create with `fs.mkdirSync(recursive)`); add `data/assets/` to root `.gitignore`.
- vite.config: mount `isMediaApiPath` before the email branch; env passes `AIVO_MEDIA_PROVIDER, AIVO_API_BASE_URL, AIVO_SERVICE_TOKEN, OPENAI_API_KEY, OPENAI_MODEL, OPENAI_BASE_URL`; Prisma repository when `DATABASE_URL` set else in-memory.

**Asset serialization for the gallery** (`GET /assets` rows): `{ id, type, title, prompt, market, channel, role, status, textContent, fileUrl, mimeType, demo: provider === "mock", createdAt }`. `demo: true` flags mock-generated assets so the UI can show the 「演示」 badge. Titles: `${market}·${role}·${TYPE_LABEL}` using the modal's labels (海报/产品图/营销文案/视频脚本).

- [ ] **Step 1: failing test** (`src/server/aivo-media-api.test.ts`, in-memory repo + mock provider + stub fetch):
  - create poster job → 202 with jobId; poll → pending → poll → done with asset whose `fileUrl` matches and `demo: true`; asset file route returns 200 with image content-type; `GET /assets` lists it first.
  - same body twice → second create returns the same jobId with `duplicate: true`.
  - copy type with stubbed OpenAI fetch → done immediately, asset has `textContent`; without `OPENAI_API_KEY` → 503.
  - invalid type → 400; unknown job → 404.
  - live-configured provider error (fetch returning 429 with `PROVIDER_RATE_LIMITED`) → poll reports failed with the rate-limit message, no asset created.
- [ ] **Step 2:** `npx vitest run src/server/aivo-media-api.test.ts` → RED.
- [ ] **Step 3:** Implement (follow `linkedin-api.ts` patterns; `createInMemoryMediaRepository` in aivo-media-api.ts; Prisma impl separate).
- [ ] **Step 4:** GREEN + `npx tsc -b` + full `npm run test` main tree.
- [ ] **Step 5:** Commit server files + vite.config: `git commit -m "feat: media job api with aivo images and openai text"`.

---

### Task 4: Frontend — real generation flow + gallery

**Files:**
- Create: `src/lib/media/client.ts`
- Modify: `src/components/pages/content/GenerateContentModal.tsx`
- Modify: `src/pages/Content.tsx` (and only the minimal glue in `src/components/pages/content/*` if the gallery list lives there — check where the mock `CONTENT_ASSETS` is consumed)
- Test: `src/lib/media/client.test.ts`

**Interfaces:**
- Consumes: Task 3 routes; existing `ContentAsset` UI type (`src/components/pages/content/data.ts`) — map server rows: `type` (poster→poster, product_image→image, copy→copy, script→copy), `cover: fileUrl`, `previewLines` from textContent (split lines, first 3), `title`, `channel` (validate against ChannelKey, default 'email'), `market`, `demo` → `topBadge: '演示'`.
- Produces client functions (same style as `src/lib/linkedin/client.ts`):
```ts
export function createMediaJob(input: { type: "poster" | "product_image" | "copy" | "script"; productId: string; channel: string; market: string; role: string; prompt?: string }, config?): Promise<MediaApiResponse<{ jobId: string; duplicate?: boolean }>>
export function getMediaJob(jobId: string, config?): Promise<MediaApiResponse<{ status: "pending" | "done" | "failed"; asset?: MediaAssetDto; error?: string }>>
export function listMediaAssets(config?): Promise<MediaApiResponse<{ assets: MediaAssetDto[] }>>
```

**GenerateContentModal changes (layout unchanged):**
- `generate()`: call `createMediaJob` with `{ type: TYPE_TO_API[type], ... }` where `TYPE_TO_API = { '海报': 'poster', '产品图': 'product_image', '营销文案': 'copy', '视频脚本': 'script' }`; then poll `getMediaJob` every 2s (max ~60s for images) — loading shimmer while pending; on `done` show the real result: image types render `<img src={asset.fileUrl} className="w-full rounded-md object-cover" />` instead of the hardcoded German text block; text types render the real `textContent` paragraphs. On `failed` show an honest error state (AlertCircle icon + the server message + 重试 button). On client network error same error state with the client's fallback message.
- 数字人视频: the 生成 button becomes disabled with a caption 「数字人视频将在第三阶段开放」 when `type === '数字人视频'`.
- 保存到内容资产: assets are already persisted server-side; the button now just closes + `onSaved()` (keep the label).
- Remove the hardcoded German sample text.

**Gallery changes:**
- Wherever mock `CONTENT_ASSETS` feeds the grid, replace with `useEffect` → `listMediaAssets()` mapped to the UI `ContentAsset` type; keep the existing card components and tabs. Empty state: reuse the card grid area with a simple 「还没有内容资产，点击右上角生成」 message. Remove mock asset imports from the render path (leave the mock data file itself untouched — other things may import its types/constants).
- Mock/demo assets show `topBadge: '演示'` (fits the existing topBadge slot).
- After modal `onSaved`, refetch the list.

- [ ] **Step 1:** Write `src/lib/media/client.test.ts` (request shapes with injected fetch, mirroring `src/lib/linkedin/client.test.ts` patterns).
- [ ] **Step 2:** Implement client + modal + gallery wiring.
- [ ] **Step 3:** `npx tsc -b`, `npm run test` (main tree), `npm run lint` (clean on changed files).
- [ ] **Step 4:** Commit: `git commit -m "feat: real media generation flow and asset gallery"`.

---

### Task 5: Docs + env + final verification

**Files:**
- Modify: `README.md` (extend `## LinkedIn 集成` area with an `## AIVO 媒体集成` section)
- Modify: `.env.example` or `.env.local` template docs (env var names only, no secrets)
- Modify: `.gitignore` if Task 3 didn't add `data/assets/`

- [ ] **Step 1:** Document `AIVO_MEDIA_PROVIDER` (default mock), `AIVO_API_BASE_URL`, `AIVO_SERVICE_TOKEN`, and the dependency on the colleague's unimplemented `/api/v1/media/*` (live mode will report 未就绪 until AIVO ships).
- [ ] **Step 2:** Full verification: `npm run test` (main tree), `npx tsc -b`, `npm run lint`.
- [ ] **Step 3:** Manual smoke in demo mode: `npm run dev` → 内容资产 → 生成海报 → shimmer → 演示 placeholder image → 保存 → appears in gallery.
- [ ] **Step 4:** Commit: `git commit -m "docs: aivo media integration env and status"`.

## Self-Review Notes

- **Spec coverage:** §3 mapping (Task 2 operations + Task 4 TYPE_TO_API + disabled dh), §4 provider/API/migration/UI (Tasks 1-4), §5 env (Tasks 3/5), §6 errors (Task 3 messages), §7 tests (every task), §8 follow-ups documented in spec.
- **Type consistency:** `MediaAssetType`, `AivoMediaJob.state`, DTO field names, and `TYPE_TO_API` are used identically across tasks; gallery type mapping appears in both Task 4 interfaces and the Global Constraints.
