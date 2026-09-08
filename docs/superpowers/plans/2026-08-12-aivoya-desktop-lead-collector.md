# Aivoya Desktop Lead Collector Implementation Plan

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已转发到26，不要按旧 PATH 强制切回24。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a signed Windows/macOS Electron client that turns a short Chinese product term or product image into a guided, editable search plan, visibly collects public company/contact data through Google and Bing surfaces, and safely imports selected companies into Aivoya through previewed, idempotent APIs.

**Architecture:** Add `apps/desktop` as an Electron 43 application with a trusted React renderer, a minimal typed preload bridge, a main-process SQLite task store, and an isolated `WebContentsView` for untrusted external pages. Add shared Zod contracts plus NestJS planner, desktop-auth, lead-list, import-preview, and import-commit APIs; PostgreSQL remains the system of record while the desktop database is a resumable local work queue. AI creates only schema-validated drafts and plans; deterministic surface adapters, extraction, evidence capture, deduplication, permissions, and import mutation enforce the boundaries.

**Tech Stack:** Node.js 24, npm 11 workspaces, TypeScript 5.9, Electron 43.2.0, React 19.2, Vite 7.2, Tailwind CSS 3.4, Vitest 4, Playwright Electron, `node:sqlite`, NestJS 11, Zod 4, Prisma/PostgreSQL, Aivoya provider SDK, Electron Builder 26.15.3.

## Global Constraints

- Support Windows and macOS desktop installation; minimum application viewport is 1280×800 and UI must remain usable at 100%–200% DPI.
- Do not require or automate Google/Bing account login.
- Keep the external browser visible while collection runs; one automated browser action stream may run at a time.
- A short input such as `汽车冲压件` is valid; guide the user through clickable company type, market, location/radius, quantity, and channel choices before execution.
- Do not visit Google/Bing or upload an image to an external surface until the user confirms the generated plan.
- Text plans require at least one company role, one enabled channel, and a target count from 1–500; map tasks require a city or map-selected center; visual tasks require an attached JPG/PNG/WebP image of at most 10 MB, with at most five images per task.
- Generate 3–12 editable English search terms and execute each enabled term as an attributable task.
- Never bypass CAPTCHA, bot checks, paywalls, authentication, or access controls; enter `needs_user` and stop automation.
- Extract only public business information. Every imported website, phone, email, address, social link, place identifier, and classification must retain field-level source evidence.
- Retain relevant discovered manufacturers, distributors, importers, wholesalers, retailers, service providers, and possible end users as labels; do not discard a role unless the user explicitly adds it to exclusions.
- Renderer processes use `nodeIntegration: false`, `contextIsolation: true`, and `sandbox: true`; external pages receive no preload bridge.
- Persist password, access token, and refresh token outside SQLite; encrypt the refresh token with Electron `safeStorage` and keep the short-lived access token in main-process memory.
- AI output and renderer IPC input must pass strict Zod validation. Page text is untrusted data and cannot create arbitrary browser, filesystem, shell, or IPC actions.
- Import is tenant-scoped, permission-checked, previewed, explicitly confirmed, and idempotent. Existing Aivoya fields marked as manually edited are not overwritten by default.
- Keep existing Aivoya Web behavior and design tokens intact; desktop visual tokens mirror `apps/web/src/index.css` without moving or rewriting unrelated Web components.
- Preserve unrelated worktree changes. Stage only files listed by the current task.

---

## Scope and delivery gates

The product crosses contracts, API, database, desktop runtime, automation, and Web visibility, but these units are not independent products: the first useful release is the authenticated end-to-end collection/import loop. Keep one plan and use four review gates:

1. **Gate A — server foundation:** Tasks 1–5; contracts, schema, desktop auth, planner, and import API pass integration tests.
2. **Gate B — safe desktop foundation:** Tasks 6–9; shell, secure IPC, encrypted auth, resumable state, and guided UI pass unit/build tests.
3. **Gate C — collection loop:** Tasks 10–14; visible browser search, visual search, extraction, evidence, deduplication, review, import, and Web visibility pass fixture/integration tests.
4. **Gate D — release readiness:** Task 15; cross-platform Electron e2e and signed-platform build checks pass.

## File responsibility map

### Shared contracts and client

- `packages/contracts/src/desktop-auth.ts`: desktop login/refresh/logout response and request schemas.
- `packages/contracts/src/lead-search.ts`: guided `TaskDraft`, images, plan, task, status, and planner schemas.
- `packages/contracts/src/lead-import.ts`: candidate/evidence, preview, commit, list, and import-result schemas.
- `packages/contracts/src/index.ts`: public exports.
- `packages/api-client/src/client.ts`: optional bearer credential support without changing cookie defaults.
- `packages/api-client/src/desktop-auth-client.ts`: typed desktop login and refresh calls.
- `packages/api-client/src/lead-client.ts`: typed planner, preview, commit, and lead-list calls.

### PostgreSQL and database package

- `packages/database/prisma/schema.prisma`: production password credential, desktop access token, lead, evidence, source, contact, import batch, and import item models.
- `packages/database/prisma/migrations/20260812160000_desktop_lead_collector/migration.sql`: tables, indexes, RLS, password lookup function, and access-token resolver.
- `packages/database/src/leads/lead-store.ts`: tenant-aware lead list and import merge operations.
- `packages/database/src/leads/import-batch-store.ts`: immutable preview batch and idempotent commit state.
- `packages/database/src/leads/lead-normalization.ts`: canonical domain, phone, email, company name, and address functions.
- `packages/database/src/index.ts`: store exports.

### NestJS API

- `apps/api/src/auth/desktop/*`: production password login, rotating refresh session, 15-minute access token, logout, and tests.
- `apps/api/src/auth/auth-credential.extractor.ts`: cookie-or-bearer extraction.
- `apps/api/src/auth/session-auth.guard.ts`: authenticate cookie sessions or desktop access tokens.
- `apps/api/src/lead-search-plans/*`: interpret short input/image and generate validated plans.
- `apps/api/src/leads/*`: list, preview, commit, permissions, audit, and tests.
- `apps/api/src/app.module.ts`: register planner and lead modules when required providers are configured.

### Provider SDK

- `packages/provider-sdk/src/llm/llm-provider.ts`: backward-compatible text/image message parts.
- `packages/provider-sdk/src/llm/openai-compatible-llm-provider.ts`: serialize multimodal messages and count bounded input.
- `packages/provider-sdk/src/llm/openai-compatible-llm-provider.test.ts`: text and image payload tests.

### Electron main/preload

- `apps/desktop/src/main/app.ts`: app lifecycle and custom `app://` renderer protocol.
- `apps/desktop/src/main/window.ts`: local renderer window and untrusted `WebContentsView` composition.
- `apps/desktop/src/main/security.ts`: permissions, navigation, popups, downloads, and external URL policy.
- `apps/desktop/src/main/ipc.ts`: validates and dispatches the typed bridge.
- `apps/desktop/src/main/auth/*`: main-process API session and encrypted refresh-token persistence.
- `apps/desktop/src/main/storage/*`: `node:sqlite` migrations, repositories, and crash recovery.
- `apps/desktop/src/main/automation/*`: scheduler, allow-listed commands, task checkpoints, and user takeover.
- `apps/desktop/src/main/surfaces/*`: versioned Google/Bing Search, Maps, and visual-search recognizers.
- `apps/desktop/src/main/extraction/*`: official-site ranking, contact extraction, evidence, and deduplication.
- `apps/desktop/src/preload/index.ts`: frozen minimal `window.aivoyaDesktop` API.

### Electron renderer

- `apps/desktop/src/renderer/*`: login, browser-first shell, guided Chatbox, plan confirmation, browser controls, task/result tray, evidence review, duplicate resolution, import preview, and status pages.
- `apps/desktop/src/renderer/index.css`: Aivoya semantic tokens copied from the Web source of truth and desktop layout rules.
- `apps/desktop/src/shared/ipc.ts`: shared Zod IPC channel schemas used by main and preload.
- `apps/desktop/src/shared/models.ts`: local task/candidate/view-model types.

### Aivoya Web and release tooling

- `apps/web/src/lib/leads/lead-api.ts`: official API adapter.
- `apps/web/src/pages/Leads.tsx`: render imported leads and accept `?leadId=` deep links.
- `apps/desktop/electron-builder.yml`: DMG/ZIP and NSIS targets, file inclusion, protocol, and artifact names.
- `apps/desktop/tests/e2e/*`: Electron workflow and security tests.
- `.github/workflows/desktop-release.yml`: macOS and Windows build, sign, notarize, smoke test, and artifact publication.

---

### Task 1: Define the desktop-auth, guided-search, and import contracts

**Files:**
- Create: `packages/contracts/src/desktop-auth.ts`
- Create: `packages/contracts/src/lead-search.ts`
- Create: `packages/contracts/src/lead-import.ts`
- Create: `packages/contracts/src/lead-search.test.ts`
- Create: `packages/contracts/src/lead-import.test.ts`
- Modify: `packages/contracts/src/index.ts`

**Interfaces:**
- Consumes: `MeResponseSchema` and `PERMISSION_KEYS` from the existing contracts package.
- Produces: `DesktopLoginRequestSchema`, `DesktopSessionResponseSchema`, `TaskDraftSchema`, `SearchPlanSchema`, `SearchTaskSchema`, `LeadCandidatePayloadSchema`, `LeadImportPreviewResponseSchema`, `LeadImportCommitResponseSchema`, and their inferred TypeScript types.

- [ ] **Step 1: Write failing validation tests for vague-input drafts and gated map/visual tasks**

```ts
import { describe, expect, it } from 'vitest'
import { SearchPlanSchema, TaskDraftSchema, executableDraftIssues } from './lead-search.js'

describe('guided lead-search contracts', () => {
  it('accepts a one-term Chinese draft and reports the missing guided fields', () => {
    const draft = TaskDraftSchema.parse({
      originalInput: '汽车冲压件', companyRoles: [], exclusions: [],
      location: { mode: 'global' }, targetCount: 50, channels: [], images: [],
    })
    expect(executableDraftIssues(draft)).toEqual(['company_roles', 'channels'])
  })

  it('rejects a map task without a center and a visual task without an image', () => {
    const parsed = SearchPlanSchema.safeParse({
      id: crypto.randomUUID(), originalInput: '汽车冲压件', translatedIntent: 'automotive stampings',
      companyRoles: ['buyer'], exclusions: [], location: { mode: 'global' }, targetCount: 50, images: [],
      tasks: [
        { id: crypto.randomUUID(), surface: 'google_maps', englishQuery: 'automotive stamping buyer', resultLimit: 25, status: 'draft' },
        { id: crypto.randomUUID(), surface: 'google_lens', englishQuery: 'automotive stamped part', resultLimit: 25, status: 'draft' },
      ],
    })
    expect(parsed.success).toBe(false)
  })
})
```

- [ ] **Step 2: Run the contract test and confirm it fails because the modules do not exist**

Run: `npm exec vitest run packages/contracts/src/lead-search.test.ts`

Expected: FAIL with module resolution errors for `./lead-search.js`.

- [ ] **Step 3: Implement strict schemas and cross-field validation**

```ts
export const SearchSurfaceSchema = z.enum([
  'google_search', 'bing_search', 'google_maps',
  'bing_maps', 'google_lens', 'bing_visual_search',
])
export const CompanyRoleSchema = z.enum(['buyer', 'distributor', 'importer', 'manufacturer', 'all'])
export const TaskStatusSchema = z.enum([
  'draft', 'queued', 'running', 'paused', 'needs_user',
  'user_controlled', 'completed', 'failed', 'cancelled',
])
export const TaskDraftSchema = z.object({
  originalInput: z.string().trim().min(1).max(2_000),
  companyRoles: z.array(CompanyRoleSchema).max(5),
  exclusions: z.array(z.string().trim().min(1).max(120)).max(20),
  location: z.discriminatedUnion('mode', [
    z.object({ mode: z.literal('global') }),
    z.object({ mode: z.literal('area'), country: z.string().min(2).max(80), region: z.string().max(120).optional() }),
    z.object({ mode: z.literal('radius'), country: z.string().min(2).max(80), city: z.string().min(1).max(120), center: z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) }).optional(), radiusKm: z.number().min(1).max(500) }),
  ]),
  targetCount: z.number().int().min(1).max(500),
  channels: z.array(SearchSurfaceSchema).max(6),
  images: z.array(z.object({ localAssetId: z.string().uuid(), uploadId: z.string().uuid(), sha256: z.string().regex(/^[a-f0-9]{64}$/), mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']), size: z.number().int().positive().max(10 * 1024 * 1024) })).max(5),
}).strict()

export const SearchTaskSchema = z.object({
  id: z.string().uuid(),
  surface: SearchSurfaceSchema,
  englishQuery: z.string().trim().min(1).max(500),
  resultLimit: z.number().int().min(1).max(500),
  imageAssetIds: z.array(z.string().uuid()).max(5).default([]),
  enabled: z.boolean().default(true),
  status: TaskStatusSchema,
}).strict()

export const SearchPlanSchema = z.object({
  id: z.string().uuid(), originalInput: z.string().trim().min(1).max(2_000),
  translatedIntent: z.string().trim().min(1).max(2_000),
  companyRoles: z.array(CompanyRoleSchema).min(1).max(5),
  exclusions: z.array(z.string().trim().min(1).max(120)).max(20),
  location: TaskDraftSchema.shape.location,
  targetCount: z.number().int().min(1).max(500),
  images: TaskDraftSchema.shape.images,
  tasks: z.array(SearchTaskSchema).min(1).max(72),
}).strict().superRefine(validatePlanCrossFields)

export function executableDraftIssues(draft: TaskDraft): GuidedField[] {
  const issues: GuidedField[] = []
  if (draft.companyRoles.length === 0) issues.push('company_roles')
  if (draft.channels.length === 0) issues.push('channels')
  if (draft.channels.some(isMapSurface) && draft.location.mode !== 'radius') issues.push('map_location')
  if (draft.channels.some(isVisualSurface) && draft.images.length === 0) issues.push('image')
  return issues
}
```

Define `SearchPlanSchema.superRefine` to enforce the same map/image rules for enabled tasks and require at least one enabled task. The planner output must initially contain 3–12 distinct, non-empty English queries; after generation the user may delete or disable tasks down to one executable task. Define candidate evidence as `{ field, value, sourceUrl, pageTitle, collectedAt, method, excerpt }`; cap `excerpt` at 500 characters and every candidate collection at 200 evidence rows. Define import preview outcomes exactly as `create | enrich | unchanged | conflict | invalid | forbidden`.

- [ ] **Step 4: Add desktop auth contracts with 15-minute access and rotating refresh metadata**

```ts
export const DesktopLoginRequestSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(320),
  password: z.string().min(12).max(256),
  tenantSlug: z.string().trim().toLowerCase().min(1).max(63).optional(),
  remember: z.boolean().default(true),
}).strict()

export const DesktopSessionResponseSchema = z.object({
  accessToken: z.string().min(32).max(256),
  accessExpiresAt: z.string().datetime(),
  refreshToken: z.string().min(32).max(256),
  refreshExpiresAt: z.string().datetime(),
  principal: MeResponseSchema,
})
```

- [ ] **Step 5: Run package tests, typecheck, and commit**

Run: `npm exec vitest run packages/contracts/src/lead-search.test.ts packages/contracts/src/lead-import.test.ts && npm run typecheck --workspace @aivoya/contracts`

Expected: PASS with zero Zod or TypeScript errors.

```bash
git add packages/contracts/src/desktop-auth.ts packages/contracts/src/lead-search.ts packages/contracts/src/lead-import.ts packages/contracts/src/lead-search.test.ts packages/contracts/src/lead-import.test.ts packages/contracts/src/index.ts
git commit -m "feat(contracts): define desktop lead collection APIs"
```

### Task 2: Add tenant-safe lead and import persistence

**Files:**
- Modify: `packages/database/prisma/schema.prisma`
- Modify: `packages/database/prisma/seed.ts`
- Modify: `packages/database/prisma/seed.integration.test.ts`
- Modify: `packages/database/src/identity-schema.integration.test.ts`
- Create: `packages/database/prisma/migrations/20260812160000_desktop_lead_collector/migration.sql`
- Create: `packages/database/src/leads/lead-normalization.ts`
- Create: `packages/database/src/leads/lead-normalization.test.ts`
- Create: `packages/database/src/leads/lead-store.ts`
- Create: `packages/database/src/leads/import-batch-store.ts`
- Create: `packages/database/src/leads/lead-store.integration.test.ts`
- Modify: `packages/database/src/index.ts`

**Interfaces:**
- Consumes: `LeadCandidatePayload` and preview outcome types from Task 1; `withTenantTransaction(context, callback)` from the database package.
- Produces: `normalizeDomain`, `normalizeEmail`, `normalizePhone`, `normalizeCompanyName`, `LeadStore.list`, `LeadStore.count`, `LeadStore.previewCandidate`, `LeadStore.commitCandidate`, `ImportBatchStore.createPreview`, and `ImportBatchStore.commit`.

- [ ] **Step 1: Write failing normalization tests**

```ts
describe('lead normalization', () => {
  it('canonicalizes identity fields without inventing data', () => {
    expect(normalizeDomain('https://www.Example.de/kontakt?x=1')).toBe('example.de')
    expect(normalizeEmail(' SALES@Example.DE ')).toBe('sales@example.de')
    expect(normalizePhone('+49 (0) 711 123-456')).toBe('+49711123456')
    expect(normalizeCompanyName('  Müller & Söhne GmbH  ')).toBe('muller and sohne gmbh')
  })
})
```

- [ ] **Step 2: Run the unit test and verify the imports fail**

Run: `npm exec vitest run packages/database/src/leads/lead-normalization.test.ts`

Expected: FAIL because `lead-normalization.ts` does not exist.

- [ ] **Step 3: Implement pure normalization and matching inputs**

Use `URL`, Unicode NFKD, locale-independent lowercase, and a fixed corporate punctuation map. Do not remove corporate suffixes from the stored normalized name; suffix stripping is a separate comparison projection. Phone normalization removes formatting, removes the literal optional trunk marker `(0)` only when an international `+` prefix is present, and never guesses a country calling code.

```ts
export type DeterministicIdentity = Readonly<{
  domain?: string
  placeIds: readonly string[]
  phones: readonly string[]
  normalizedName: string
  normalizedAddress?: string
}>

export function deterministicMatch(a: DeterministicIdentity, b: DeterministicIdentity):
  | 'domain' | 'place_id' | 'phone_geo' | 'name_address' | null
```

- [ ] **Step 4: Write a failing integration test for preview-without-lead-mutation and idempotent commit**

```ts
it('stores a preview batch without creating a lead and commits it once', async () => {
  const preview = await batches.createPreview(context, {
    clientBatchId: crypto.randomUUID(), requestHash: 'a'.repeat(64), candidates: [candidate],
  })
  expect(await leads.count(context)).toBe(0)
  const first = await batches.commit(context, preview.batchId)
  const second = await batches.commit(context, preview.batchId)
  expect(first).toEqual(second)
  expect(await leads.count(context)).toBe(1)
})
```

- [ ] **Step 5: Add the Prisma models and migration**

Rename `User.devCredentialHash` to `User.credentialHash @map("credential_hash")`, add `DesktopAccessToken`, `Lead`, `LeadContactPoint`, `LeadExternalIdentity`, `LeadSource`, `LeadEvidence`, `LeadImportBatch`, and `LeadImportItem`. The migration renames the existing database column so present development credentials survive; it replaces `resolve_dev_login_identity` with a compatibility result that aliases `credential_hash AS dev_credential_hash`, while the new production endpoint calls `resolve_password_login_identity`. Update seed and identity tests to the Prisma property `credentialHash`. The lead uniqueness keys are tenant plus primary domain and tenant plus `(provider, externalId)`. `Lead.manualFields` is a `String[]` containing contract field names; merge code skips those fields unless the committed preview item contains an explicit user override.

```prisma
model Lead {
  id              String   @id @default(uuid()) @db.Uuid
  tenantId        String   @map("tenant_id") @db.Uuid
  displayName     String   @map("display_name") @db.VarChar(240)
  normalizedName  String   @map("normalized_name") @db.VarChar(240)
  primaryDomain   String?  @map("primary_domain") @db.VarChar(253)
  websiteUrl      String?  @map("website_url") @db.Text
  companyRoles    String[] @default([]) @map("company_roles")
  manualFields    String[] @default([]) @map("manual_fields")
  country         String?  @db.VarChar(80)
  region          String?  @db.VarChar(120)
  city            String?  @db.VarChar(120)
  address         String?  @db.Text
  createdAt       DateTime @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt       DateTime @updatedAt @map("updated_at") @db.Timestamptz(6)
  tenant          Tenant   @relation(fields: [tenantId], references: [id], onDelete: Restrict)
  contacts        LeadContactPoint[]
  identities      LeadExternalIdentity[]
  sources         LeadSource[]
  evidence        LeadEvidence[]
  @@unique([tenantId, id])
  @@unique([tenantId, primaryDomain])
  @@index([tenantId, updatedAt(sort: Desc)])
  @@map("leads")
}
```

The migration must enable and force RLS on every tenant table, use `current_setting('app.tenant_id', true)::uuid`, grant only required table/function permissions to the runtime role, and add `resolve_password_login_identity(email)` plus `resolve_desktop_access_principal(token_digest)` as `SECURITY DEFINER` functions with a fixed `search_path`.

- [ ] **Step 6: Implement stores inside tenant transactions**

`createPreview` inserts batch/item JSON and predicted dispositions but never calls `LeadStore.commitCandidate`. `commit` locks the batch `FOR UPDATE`, returns stored results for `COMPLETED`, rejects expired batches, applies candidate merges, saves committed IDs/results, and transitions the batch atomically.

- [ ] **Step 7: Generate Prisma, validate, run tests, and commit**

Run: `npm run db:generate && npm run db:validate && npm exec vitest run packages/database/src/leads/lead-normalization.test.ts && npm run test:integration --workspace @aivoya/database -- --run src/leads/lead-store.integration.test.ts`

Expected: schema validation succeeds; unit and integration tests pass; a second commit creates no second lead.

```bash
git add packages/database/prisma/schema.prisma packages/database/prisma/migrations/20260812160000_desktop_lead_collector/migration.sql packages/database/prisma/seed.ts packages/database/prisma/seed.integration.test.ts packages/database/src/identity-schema.integration.test.ts packages/database/src/leads packages/database/src/index.ts
git commit -m "feat(database): persist lead import previews and evidence"
```

---

### Task 3: Implement production desktop login with rotating credentials

**Files:**
- Create: `apps/api/src/auth/desktop/desktop-auth.controller.ts`
- Create: `apps/api/src/auth/desktop/desktop-auth.service.ts`
- Create: `apps/api/src/auth/desktop/desktop-access-token.repository.ts`
- Create: `apps/api/src/auth/desktop/password-login.repository.ts`
- Create: `apps/api/src/auth/desktop/desktop-auth.integration.test.ts`
- Create: `apps/api/src/auth/auth-credential.extractor.ts`
- Modify: `apps/api/src/auth/auth.module.ts`
- Modify: `apps/api/src/auth/session-auth.guard.ts`
- Modify: `apps/api/src/auth/session-principal.ts`
- Modify: `packages/api-client/src/client.ts`
- Modify: `packages/api-client/src/client.test.ts`
- Create: `packages/api-client/src/desktop-auth-client.ts`
- Modify: `packages/api-client/src/index.ts`

**Interfaces:**
- Consumes: desktop auth schemas from Task 1; `SessionService.issue/authenticate/logout`; `DesktopAccessToken` from Task 2.
- Produces: `POST /api/v1/auth/desktop/login`, `POST /api/v1/auth/desktop/refresh`, `POST /api/v1/auth/desktop/logout`; `createApiClient({ baseUrl, getAccessToken })`.

- [ ] **Step 1: Write a failing integration test for login, bearer access, refresh rotation, and logout**

```ts
it('issues short access, rotates refresh, and revokes desktop credentials', async () => {
  const login = await request(app).post('/api/v1/auth/desktop/login').send(credentials).expect(201)
  await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${login.body.accessToken}`).expect(200)
  const refreshed = await request(app).post('/api/v1/auth/desktop/refresh')
    .send({ refreshToken: login.body.refreshToken }).expect(201)
  await request(app).post('/api/v1/auth/desktop/refresh')
    .send({ refreshToken: login.body.refreshToken }).expect(401)
  await request(app).post('/api/v1/auth/desktop/logout')
    .send({ refreshToken: refreshed.body.refreshToken }).expect(204)
  await request(app).get('/api/v1/auth/me')
    .set('Authorization', `Bearer ${refreshed.body.accessToken}`).expect(401)
})
```

- [ ] **Step 2: Run the integration test and confirm the route is missing**

Run: `npm run test:integration --workspace @aivoya/api -- --run src/auth/desktop/desktop-auth.integration.test.ts`

Expected: FAIL with HTTP 404 for `/auth/desktop/login`.

- [ ] **Step 3: Implement password authentication and constant-time failure behavior**

`PasswordLoginRepository.resolve(email)` calls `app_private.resolve_password_login_identity`. `DesktopAuthService.login` always verifies either the stored Argon2id hash or the existing fixed invalid hash, rejects inactive users/tenants/memberships with `AUTH_INVALID_CREDENTIALS`, and returns `AUTH_TENANT_REQUIRED` when one valid account has multiple active memberships and no `tenantSlug`.

- [ ] **Step 4: Issue and rotate credentials**

Use the existing `Session` as the refresh session. Issue a separate 32-byte opaque access token whose SHA-256 digest is stored in `desktop_access_tokens`, expires in exactly 15 minutes, and references the refresh session. Refresh resolves the refresh token, revokes the old session with `ROTATED`, revokes its access tokens, issues a new refresh session and access token, and returns the new pair. Logout revokes both.

```ts
export type ExtractedAuthCredential =
  | { kind: 'cookie_session'; token: string }
  | { kind: 'desktop_access'; token: string }

export function extractAuthCredential(request: Request): ExtractedAuthCredential | null
```

Bearer syntax must be exactly one `Authorization: Bearer <token>` value with a maximum token length of 256. Cookie behavior remains unchanged.

- [ ] **Step 5: Add optional bearer injection to the shared API client**

```ts
export interface ApiClientOptions {
  readonly baseUrl: string
  readonly fetchImpl?: typeof fetch
  readonly getAccessToken?: () => string | undefined
}
```

Set `Authorization` only when `getAccessToken()` returns a value; continue setting `credentials: 'include'` so Web callers are unaffected. Never log the header.

- [ ] **Step 6: Run auth regressions and commit**

Run: `npm run test:integration --workspace @aivoya/api -- --run src/auth/desktop/desktop-auth.integration.test.ts src/auth/auth.controller.integration.test.ts && npm run test --workspace @aivoya/api && npm run typecheck --workspace @aivoya/api && npm run typecheck --workspace @aivoya/api-client`

Expected: desktop and cookie session tests pass; old refresh tokens and logged-out access tokens return 401.

```bash
git add apps/api/src/auth packages/api-client/src/client.ts packages/api-client/src/client.test.ts packages/api-client/src/desktop-auth-client.ts packages/api-client/src/index.ts
git commit -m "feat(auth): add secure desktop sessions"
```

---

### Task 4: Add schema-validated AI draft interpretation, image analysis, and plan generation

**Files:**
- Modify: `packages/provider-sdk/src/llm/llm-provider.ts`
- Modify: `packages/provider-sdk/src/llm/openai-compatible-llm-provider.ts`
- Modify: `packages/provider-sdk/src/llm/openai-compatible-llm-provider.test.ts`
- Create: `apps/api/src/lead-search-plans/lead-search-plans.module.ts`
- Create: `apps/api/src/lead-search-plans/lead-search-plans.controller.ts`
- Create: `apps/api/src/lead-search-plans/lead-search-planner.service.ts`
- Create: `apps/api/src/lead-search-plans/lead-search-prompts.ts`
- Create: `apps/api/src/lead-search-plans/image-input.ts`
- Create: `apps/api/src/lead-search-plans/lead-search-planner.test.ts`
- Modify: `apps/api/src/app.module.ts`
- Create: `packages/api-client/src/lead-client.ts`
- Modify: `packages/api-client/src/index.ts`

**Interfaces:**
- Consumes: Task 1 draft/plan schemas, `OBJECT_STORAGE_PROVIDER`, `UploadStore`, authenticated tenant context, configured `OpenAiCompatibleLlmProvider`.
- Produces: `POST /api/v1/lead-search-plans/interpret` and `POST /api/v1/lead-search-plans/generate`; multimodal `LlmContentPart`.

- [ ] **Step 1: Write failing provider tests for mixed text/image messages**

```ts
it('sends a strict multimodal structured-completion request', async () => {
  await provider.completeStructured({
    schemaName: 'product_image', jsonSchema: schema,
    messages: [{ role: 'user', content: [
      { type: 'text', text: 'Identify the manufactured product.' },
      { type: 'image_url', image_url: { url: 'data:image/webp;base64,UklGRg==', detail: 'low' } },
    ] }], parse: ImageAnalysisSchema.parse,
  }, context)
  expect(fetchMock).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
    body: expect.stringContaining('data:image/webp;base64,UklGRg=='),
  }))
})
```

- [ ] **Step 2: Run the provider test and verify the string-only type fails**

Run: `npm exec vitest run packages/provider-sdk/src/llm/openai-compatible-llm-provider.test.ts`

Expected: FAIL at TypeScript/build or assertion because `content` accepts only strings.

- [ ] **Step 3: Extend the provider without breaking text callers**

```ts
export type LlmContentPart =
  | Readonly<{ type: 'text'; text: string }>
  | Readonly<{ type: 'image_url'; image_url: Readonly<{ url: string; detail: 'low' }> }>

export type LlmMessage = Readonly<{
  role: 'system' | 'user' | 'assistant'
  content: string | readonly LlmContentPart[]
}>
```

Measure input characters with `typeof content === 'string' ? content.length : JSON.stringify(content).length`; retain all existing schema-name, timeout, refusal, token-usage, and error mappings.

- [ ] **Step 4: Write planner tests for the exact short-input flow**

```ts
it('does not invent geography and asks for the first missing choice', async () => {
  const result = await service.interpret(principal, {
    message: '汽车冲压件', draft: null, imageUploadIds: [],
  })
  expect(result.draft.originalInput).toBe('汽车冲压件')
  expect(result.draft.location).toEqual({ mode: 'global' })
  expect(result.nextField).toBe('company_roles')
  expect(result.choices[0]).toMatchObject({ value: 'buyer', recommended: true })
})

it('generates distinct editable English tasks only after draft validation', async () => {
  const result = await service.generate(principal, executableDraft)
  expect(new Set(result.tasks.map((task) => task.englishQuery)).size).toBeGreaterThanOrEqual(3)
  expect(result.tasks.every((task) => task.status === 'draft')).toBe(true)
})
```

- [ ] **Step 5: Implement deterministic guidance around structured AI output**

`interpret` merges AI-extracted values into the supplied draft, but a supplied user selection wins. Determine `nextField` with the fixed order `company_roles → market → map_location → radius → target_count → channels`; return one primary question plus 2–6 click choices. Mark recommendations without selecting them. If a user explicitly says “按推荐继续”, apply only the currently displayed recommendation and return the next field.

`generate` calls `executableDraftIssues`, rejects incomplete drafts with `SEARCH_DRAFT_INCOMPLETE`, and asks the model for 3–12 English queries. Re-parse with `SearchPlanSchema`, trim exact duplicates case-insensitively, distribute task limits so total planned raw results is at most `targetCount * 3`, and never add a channel that the user did not enable.

- [ ] **Step 6: Read authorized image uploads with a hard byte cap and perform vision analysis**

Verify every upload is owned by the principal tenant, completed, has an allowed MIME type, and is at most 10 MB. Read with `getObject` into a bounded buffer that throws `IMAGE_TOO_LARGE` before exceeding 10 MB; encode a data URL only in memory; do not persist base64 or log it. Parse the response as:

```ts
const ProductImageAnalysisSchema = z.object({
  productNames: z.array(z.string().min(1).max(120)).min(1).max(8),
  visibleAttributes: z.array(z.string().min(1).max(120)).max(12),
  probableCategories: z.array(z.string().min(1).max(120)).max(8),
  applications: z.array(z.string().min(1).max(120)).max(8),
  alternativeInterpretations: z.array(z.string().min(1).max(160)).max(5),
  confidence: z.number().min(0).max(1),
}).strict()
```

Return the image analysis to the user for confirmation before allowing plan generation.

- [ ] **Step 7: Protect the controller and register only with configured LLM/storage providers**

Use `SessionAuthGuard`, `AuthenticatedRequestContextGuard`, `TenantGuard`, and `PermissionGuard` with `lead.manage`. Register the module only when `config.llm.enabled && config.storage.enabled`; otherwise expose a structured `LEAD_PLANNER_UNAVAILABLE` health/status response rather than accepting a plan request.

- [ ] **Step 8: Run provider/API tests and commit**

Run: `npm exec vitest run packages/provider-sdk/src/llm/openai-compatible-llm-provider.test.ts apps/api/src/lead-search-plans/lead-search-planner.test.ts && npm run typecheck --workspace @aivoya/provider-sdk && npm run typecheck --workspace @aivoya/api`

Expected: text and multimodal provider tests pass; the Chinese one-term test asks for company role and retains global location.

```bash
git add packages/provider-sdk/src/llm apps/api/src/lead-search-plans apps/api/src/app.module.ts packages/api-client/src/lead-client.ts packages/api-client/src/index.ts
git commit -m "feat(planner): guide vague lead searches with AI"
```

---

### Task 5: Implement lead list, import preview, and idempotent commit APIs

**Files:**
- Create: `apps/api/src/leads/leads.module.ts`
- Create: `apps/api/src/leads/leads.controller.ts`
- Create: `apps/api/src/leads/leads.service.ts`
- Create: `apps/api/src/leads/leads.e2e.test.ts`
- Modify: `apps/api/src/app.module.ts`
- Modify: `packages/api-client/src/lead-client.ts`

**Interfaces:**
- Consumes: Task 1 import contracts, Task 2 stores, existing `IdempotentCommandService`, `AuditService`, and auth guards.
- Produces: `GET /api/v1/leads`, `GET /api/v1/leads/:id`, `POST /api/v1/leads/imports/preview`, `POST /api/v1/leads/imports/:batchId/commit`.

- [ ] **Step 1: Write failing e2e tests for tenant isolation, permission checks, preview purity, conflicts, and idempotency**

```ts
it('previews without writing and commits one tenant-scoped result once', async () => {
  const preview = await authed.post('/api/v1/leads/imports/preview')
    .send({ clientBatchId, candidates: [candidate] }).expect(201)
  expect(preview.body.items[0].disposition).toBe('create')
  await authed.get('/api/v1/leads').expect(200, expect.objectContaining({ items: [] }))
  const first = await authed.post(`/api/v1/leads/imports/${preview.body.batchId}/commit`)
    .set('Idempotency-Key', idempotencyKey).send({ resolutions: [] }).expect(201)
  const second = await authed.post(`/api/v1/leads/imports/${preview.body.batchId}/commit`)
    .set('Idempotency-Key', idempotencyKey).send({ resolutions: [] }).expect(201)
  expect(second.body).toEqual(first.body)
})
```

- [ ] **Step 2: Run the e2e test and verify the module is absent**

Run: `npm run test:integration --workspace @aivoya/api -- --run src/leads/leads.e2e.test.ts`

Expected: FAIL with 404.

- [ ] **Step 3: Implement list/detail endpoints and opaque cursor pagination**

Use `lead.read`; default page size 50, maximum 100; order by `(updatedAt DESC, id DESC)`. Return source/evidence counts in list rows and full sources/evidence in detail. Do not expose another tenant's record as distinguishable from a missing record.

- [ ] **Step 4: Implement preview and commit**

Preview parses all candidates, hashes the canonical request JSON, reuses a non-expired batch with the same tenant/client batch ID and hash, and returns 409 `IMPORT_BATCH_PAYLOAD_MISMATCH` for a changed payload. It returns field conflicts containing existing value, incoming value, manual-edit flag, and default resolution.

Commit requires `lead.manage`, an `Idempotency-Key`, and explicit resolutions for conflicts the user overrides. Default resolution is `keep_aivoya`. Wrap commit in `IdempotentCommandService` and the import-batch transaction. Emit audit events `LEAD_IMPORT_PREVIEWED` and `LEAD_IMPORT_COMMITTED` with counts and IDs only, never contact values.

- [ ] **Step 5: Add typed API-client functions**

```ts
export interface LeadApi {
  interpretDraft(input: InterpretDraftRequest, options?: RequestControlOptions): Promise<InterpretDraftResponse>
  generatePlan(input: GenerateSearchPlanRequest, options?: RequestControlOptions): Promise<SearchPlan>
  previewImport(input: LeadImportPreviewRequest, options: CommandOptions): Promise<LeadImportPreviewResponse>
  commitImport(batchId: string, input: LeadImportCommitRequest, options: CommandOptions): Promise<LeadImportCommitResponse>
  listLeads(query: LeadListQuery, options?: RequestControlOptions): Promise<LeadListResponse>
}
```

- [ ] **Step 6: Run API security/regression tests and commit Gate A**

Run: `npm run test:integration --workspace @aivoya/api -- --run src/leads/leads.e2e.test.ts src/phase-one/phase-one-security.e2e.test.ts && npm run build --workspace @aivoya/api && npm run typecheck --workspace @aivoya/api-client`

Expected: preview creates zero leads; repeated commit returns identical output; cross-tenant and missing-permission access are denied.

```bash
git add apps/api/src/leads apps/api/src/app.module.ts packages/api-client/src/lead-client.ts
git commit -m "feat(api): preview and import collected leads"
```

---

### Task 6: Scaffold the Electron app, local renderer protocol, and minimal typed IPC

**Files:**
- Modify: `package.json`
- Create: `apps/desktop/package.json`
- Create: `apps/desktop/scripts/dev.mjs`
- Create: `apps/desktop/tsconfig.json`
- Create: `apps/desktop/tsconfig.main.json`
- Create: `apps/desktop/vite.config.ts`
- Create: `apps/desktop/index.html`
- Create: `apps/desktop/src/main/app.ts`
- Create: `apps/desktop/src/main/window.ts`
- Create: `apps/desktop/src/main/security.ts`
- Create: `apps/desktop/src/main/ipc.ts`
- Create: `apps/desktop/src/preload/index.ts`
- Create: `apps/desktop/src/shared/ipc.ts`
- Create: `apps/desktop/src/renderer/main.tsx`
- Create: `apps/desktop/src/renderer/App.tsx`
- Create: `apps/desktop/src/renderer/index.css`
- Create: `apps/desktop/src/renderer/index-css.test.ts`
- Create: `apps/desktop/src/renderer/global.d.ts`
- Create: `apps/desktop/src/main/security.test.ts`

**Interfaces:**
- Consumes: workspace TypeScript/Vitest tooling and current Web semantic color/font values.
- Produces: `window.aivoyaDesktop`, custom `app://aivoya/index.html`, and `createDesktopWindow()`.

- [ ] **Step 1: Write a failing security-policy unit test**

```ts
it('allows only the trusted renderer origin and public http links', () => {
  expect(classifyNavigation('app://aivoya/index.html')).toBe('trusted_renderer')
  expect(classifyNavigation('https://www.google.com/search?q=test')).toBe('external_web')
  expect(classifyNavigation('file:///Users/me/.ssh/id_ed25519')).toBe('blocked')
  expect(classifyNavigation('javascript:alert(1)')).toBe('blocked')
})
```

- [ ] **Step 2: Run the test and verify the desktop workspace is missing**

Run: `npm exec vitest run apps/desktop/src/main/security.test.ts`

Expected: FAIL because `apps/desktop` and `security.ts` do not exist.

- [ ] **Step 3: Add the workspace and pinned desktop dependencies**

Add `apps/desktop` to root workspaces and scripts `dev:desktop`, `test:desktop`, and `build:desktop`. Pin Electron to `43.2.0` and Electron Builder to `26.15.3`; use the repo's React/Vite/TypeScript versions. Desktop runtime dependencies are `@aivoya/api-client`, `@aivoya/contracts`, `lucide-react`, `react`, `react-dom`, and `zod`. Desktop dev dependencies are `@playwright/test`, `@testing-library/react`, `@testing-library/user-event`, `@types/react`, `@types/react-dom`, `@vitejs/plugin-react`, `autoprefixer`, `electron`, `electron-builder`, `jsdom`, `postcss`, `tailwindcss`, `typescript`, `vite`, and `vitest`.

Use these workspace scripts and implement `scripts/dev.mjs` as the process supervisor that starts Vite on `127.0.0.1`, watches the main/preload TypeScript build, launches Electron with `AIVOYA_DESKTOP_DEV_URL`, restarts Electron only when main/preload output changes, and terminates all children on SIGINT/SIGTERM:

```json
{
  "main": "dist/main/app.js",
  "scripts": {
    "dev": "node scripts/dev.mjs",
    "build": "npm run build:renderer && npm run build:main",
    "build:renderer": "vite build",
    "build:main": "tsc -p tsconfig.main.json",
    "typecheck": "tsc -p tsconfig.json --noEmit && tsc -p tsconfig.main.json --noEmit",
    "test": "vitest run",
    "test:e2e": "npm run build && playwright test",
    "dist": "npm run build && electron-builder"
  }
}
```

- [ ] **Step 4: Implement the safe local renderer and frozen preload bridge**

Register `app://` as standard and secure before `app.whenReady()`. Serve only normalized paths inside the packaged renderer directory and reject `..`, encoded traversal, query-selected file paths, and missing assets. Create the renderer `BrowserWindow` with:

```ts
webPreferences: {
  preload: join(import.meta.dirname, '../preload/index.js'),
  nodeIntegration: false,
  contextIsolation: true,
  sandbox: true,
}
```

Expose exactly `auth`, `planner`, `tasks`, `browser`, `leads`, and `app` namespaces with `contextBridge.exposeInMainWorld`. Every method invokes a named channel from `ipc.ts`; no generic `send`, `invoke`, event-name parameter, filesystem path, or raw `webContents` capability crosses the bridge.

- [ ] **Step 5: Mirror the Aivoya visual tokens and render a browser-first skeleton**

Copy the semantic values for sand background, pine sidebar, amber action, radius, Sora/Noto Sans SC/IBM Plex Mono into desktop `index.css`. Render the static left icon rail, guided panel, browser placeholder, and bottom tray at 1280×800. Add a test that parses both CSS files and asserts the shared token values remain equal.

- [ ] **Step 6: Run unit/build checks and commit**

Run: `npm install && npm run typecheck --workspace @aivoya/desktop && npm exec vitest run apps/desktop/src/main/security.test.ts && npm run build --workspace @aivoya/desktop`

Expected: Electron main/preload and React renderer build; only `app://aivoya` receives the bridge.

```bash
git add package.json package-lock.json apps/desktop
git commit -m "feat(desktop): scaffold secure Electron shell"
```

---

### Task 7: Add encrypted desktop sessions and main-process API access

**Files:**
- Create: `apps/desktop/src/main/auth/credential-store.ts`
- Create: `apps/desktop/src/main/auth/desktop-session.ts`
- Create: `apps/desktop/src/main/auth/desktop-api.ts`
- Create: `apps/desktop/src/main/auth/credential-store.test.ts`
- Modify: `apps/desktop/src/main/ipc.ts`
- Modify: `apps/desktop/src/preload/index.ts`
- Create: `apps/desktop/src/renderer/features/auth/LoginPage.tsx`
- Create: `apps/desktop/src/renderer/features/auth/LoginPage.test.tsx`

**Interfaces:**
- Consumes: Task 3 desktop auth endpoints and Task 6 typed IPC.
- Produces: `DesktopSession.login`, `DesktopSession.ensureAccessToken`, `DesktopSession.logout`, and renderer auth state events without exposing tokens.

- [ ] **Step 1: Write a failing credential-store test with a fake safeStorage adapter**

```ts
it('encrypts only the refresh credential and removes it on logout', async () => {
  await store.save({ refreshToken: 'r'.repeat(64), refreshExpiresAt: future })
  expect(await fs.readFile(path, 'utf8')).not.toContain('rrrr')
  expect(await store.load()).toEqual({ refreshToken: 'r'.repeat(64), refreshExpiresAt: future })
  await store.clear()
  await expect(store.load()).resolves.toBeNull()
})
```

- [ ] **Step 2: Run the test and verify the auth classes are absent**

Run: `npm exec vitest run apps/desktop/src/main/auth/credential-store.test.ts`

Expected: FAIL on missing module.

- [ ] **Step 3: Implement encrypted persistence and memory-only access**

Use `safeStorage.encryptString`/`decryptString`. Write one mode-0600 JSON envelope in `app.getPath('userData')/credentials/desktop-session.json` containing base64 ciphertext and expiry, via temporary file plus atomic rename. If encryption is unavailable, keep the refresh token in memory for the process lifetime and show `secureStorageUnavailable: true`; never save plaintext.

Keep `accessToken` and `accessExpiresAt` in `DesktopSession` private fields. Refresh when fewer than 60 seconds remain. Coalesce concurrent refresh requests into one promise. On 401, refresh once and retry the original API call once; a second 401 signs out.

- [ ] **Step 4: Implement renderer-safe auth IPC and login UI**

The renderer receives only principal, expiry, signed-in state, and secure-storage warning. Login displays email, password, optional tenant slug after `AUTH_TENANT_REQUIRED`, remember-device choice, errors, and loading state. Clear the password field after every response. Never pass the password to logs or persistence.

- [ ] **Step 5: Run auth unit/UI tests and commit**

Run: `npm exec vitest run apps/desktop/src/main/auth/credential-store.test.ts apps/desktop/src/renderer/features/auth/LoginPage.test.tsx && npm run typecheck --workspace @aivoya/desktop`

Expected: encrypted file contains no token; access token is absent from IPC payload snapshots; login state tests pass.

```bash
git add apps/desktop/src/main/auth apps/desktop/src/main/ipc.ts apps/desktop/src/preload/index.ts apps/desktop/src/renderer/features/auth
git commit -m "feat(desktop): authenticate with encrypted Aivoya sessions"
```

---

### Task 8: Persist resumable tasks, candidates, evidence, and state transitions in SQLite

**Files:**
- Create: `apps/desktop/src/main/storage/database.ts`
- Create: `apps/desktop/src/main/storage/migrations.ts`
- Create: `apps/desktop/src/main/storage/task-repository.ts`
- Create: `apps/desktop/src/main/storage/candidate-repository.ts`
- Create: `apps/desktop/src/main/storage/task-repository.test.ts`
- Create: `apps/desktop/src/shared/models.ts`
- Modify: `apps/desktop/src/main/ipc.ts`

**Interfaces:**
- Consumes: Task 1 statuses/plans/candidates and Node 24 `node:sqlite`.
- Produces: `TaskRepository.createDraft`, `savePlan`, `transition`, `saveCheckpoint`, `recoverInterruptedTasks`, `CandidateRepository.upsertSourceCandidate`, `appendEvidence`, and `applyUserEdit`.

- [ ] **Step 1: Write failing tests for legal transitions and crash recovery**

```ts
it('rejects illegal transitions and recovers active tasks as paused', () => {
  const task = tasks.createDraft(draft)
  expect(() => tasks.transition(task.id, 'completed')).toThrow('TASK_TRANSITION_INVALID')
  tasks.savePlan(task.id, plan)
  tasks.transition(task.id, 'queued')
  tasks.transition(task.id, 'running')
  tasks.recoverInterruptedTasks(new Date('2026-08-12T08:00:00Z'))
  expect(tasks.get(task.id)?.status).toBe('paused')
})
```

- [ ] **Step 2: Run the repository test and verify it fails**

Run: `npm exec vitest run apps/desktop/src/main/storage/task-repository.test.ts`

Expected: FAIL because storage modules do not exist.

- [ ] **Step 3: Create numbered SQLite migrations and transaction helpers**

Use `DatabaseSync`; enable `journal_mode=WAL`, `foreign_keys=ON`, and `busy_timeout=5000`. Create tables for conversations, messages, tasks, search tasks, checkpoints, images, candidates, candidate contacts, candidate sources, candidate evidence, duplicate decisions, user edits, and import runs. Store timestamps as ISO UTC strings and validated JSON as text. Use a `schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)` table and `BEGIN IMMEDIATE` for transitions/import-result updates.

- [ ] **Step 4: Implement the explicit state machine**

```ts
export const allowedTransitions = {
  draft: ['ready', 'cancelled'], ready: ['queued', 'draft', 'cancelled'],
  queued: ['running', 'failed', 'cancelled'], running: ['paused', 'needs_user', 'completed', 'failed', 'cancelled'],
  paused: ['running', 'cancelled'], needs_user: ['user_controlled', 'queued', 'cancelled'],
  user_controlled: ['running', 'cancelled'], completed: [], cancelled: [], failed: [],
} as const satisfies Record<CollectionStatus, readonly CollectionStatus[]>
```

Write each transition plus checkpoint in one transaction. At startup convert `running` and `user_controlled` to `paused`, preserve the last URL/task/counters, and never auto-resume external navigation.

- [ ] **Step 5: Run repository tests and commit**

Run: `npm exec vitest run apps/desktop/src/main/storage/task-repository.test.ts && npm run typecheck --workspace @aivoya/desktop`

Expected: all valid transitions pass; invalid transitions fail; reopened temporary databases preserve evidence and recover active work as paused.

```bash
git add apps/desktop/src/main/storage apps/desktop/src/shared/models.ts apps/desktop/src/main/ipc.ts
git commit -m "feat(desktop): persist resumable lead collection tasks"
```

---

### Task 9: Build the guided Chatbox and editable plan-confirmation UI

**Files:**
- Create: `apps/desktop/src/renderer/features/planner/GuidedChat.tsx`
- Create: `apps/desktop/src/renderer/features/planner/ChoiceChips.tsx`
- Create: `apps/desktop/src/renderer/features/planner/LocationFields.tsx`
- Create: `apps/desktop/src/renderer/features/planner/countries.ts`
- Create: `apps/desktop/src/renderer/features/planner/ImagePicker.tsx`
- Create: `apps/desktop/src/main/images/image-assets.ts`
- Create: `apps/desktop/src/main/images/image-assets.test.ts`
- Create: `apps/desktop/src/renderer/features/planner/PlanEditor.tsx`
- Create: `apps/desktop/src/renderer/features/planner/guided-draft-reducer.ts`
- Create: `apps/desktop/src/renderer/features/planner/guided-draft-reducer.test.ts`
- Create: `apps/desktop/src/renderer/features/planner/GuidedChat.test.tsx`
- Modify: `apps/desktop/src/renderer/App.tsx`
- Modify: `apps/desktop/src/main/ipc.ts`
- Modify: `apps/desktop/src/preload/index.ts`

**Interfaces:**
- Consumes: Task 4 planner endpoints, Task 8 persistence, Task 6 shell.
- Produces: one unified `TaskDraft` reducer for clicks and text, `PlanEditor`, and a confirmed plan event.

- [ ] **Step 1: Write failing reducer tests for the user's exact example and channel gating**

```ts
it('guides 汽车冲压件 without assuming country or map radius', () => {
  const state = reduce(emptyState, { type: 'message_submitted', text: '汽车冲压件' })
  expect(state.draft.originalInput).toBe('汽车冲压件')
  expect(state.draft.location).toEqual({ mode: 'global' })
  expect(state.controls.mapRadiusEnabled).toBe(false)
  expect(state.controls.mapChannelsEnabled).toBe(false)
})

it('enables radius and maps after Stuttgart is selected as the map location', () => {
  const state = reduce(withProductAndRole, { type: 'location_resolved', country: 'Germany', city: 'Stuttgart', center: { latitude: 48.7758, longitude: 9.1829 } })
  expect(state.controls.mapRadiusEnabled).toBe(true)
  expect(state.controls.mapChannelsEnabled).toBe(true)
})
```

- [ ] **Step 2: Run the tests and verify the components are missing**

Run: `npm exec vitest run apps/desktop/src/renderer/features/planner/guided-draft-reducer.test.ts apps/desktop/src/renderer/features/planner/GuidedChat.test.tsx`

Expected: FAIL on missing modules.

- [ ] **Step 3: Implement a single draft reducer for chat and controls**

Click choices and natural-language messages dispatch to the same reducer. Render one primary question at a time in this order: company type, market, map center, radius, quantity, channels. Company roles are multiselect; provide `buyer`, `distributor`, `importer`, `manufacturer`, `all`. Quantity chips are 20/50/100/custom, with 50 visibly marked “推荐” but not applied until clicked or accepted through text.

The country combobox uses a complete, source-controlled ISO 3166-1 list in `countries.ts` with ISO code, Chinese name, and English name; region and city are searchable text comboboxes that preserve the user's literal value. Map radius chips are 10/25/50/custom km. Keep radius and Maps disabled until a city or map-selected center exists, and explain the dependency next to the disabled controls. Web search supports explicit global scope. A city selection may omit coordinates; the Maps adapter resolves the displayed map center during execution and stores it in the checkpoint.

- [ ] **Step 4: Implement image selection and confirmation**

Renderer calls a dedicated `images.pick` IPC method; main opens the native file dialog and accepts JPG/PNG/WebP. Main verifies magic bytes and rejects files over 10 MB or more than five files before copying them into `userData/task-assets/<taskId>/`, hashing them, and uploading through Aivoya's multipart upload API. Main performs the signed-part `PUT`s and returns only `{ localAssetId, uploadId, sha256, mimeType, size, thumbnailDataUrl }`; no original local path crosses IPC. The UI displays thumbnails, hash/upload progress, and AI-recognized product names/attributes for user confirmation. Deleting an image removes it from the draft, removes its local copy when no saved plan references it, and prevents visual tasks using its local asset ID.

- [ ] **Step 5: Implement editable plan confirmation**

Render 3–12 tasks with inline query edit, add, delete, enable/disable, channel select, drag/keyboard order controls, and per-task result limit. Re-parse the entire plan after every edit. Show `浏览器启动前不会访问 Google/Bing` and issue no browser IPC call until `确认并开始采集` is clicked.

- [ ] **Step 6: Run UI tests and commit Gate B**

Run: `npm exec vitest run apps/desktop/src/renderer/features/planner && npm run build --workspace @aivoya/desktop`

Expected: `汽车冲压件` shows clickable company roles first; Google Maps and radius remain disabled before a resolved center; plan edits remain schema-valid.

```bash
git add apps/desktop/src/renderer/features/planner apps/desktop/src/renderer/App.tsx apps/desktop/src/main/ipc.ts apps/desktop/src/preload/index.ts
git commit -m "feat(desktop): guide vague searches into editable plans"
```

---

### Task 10: Host the visible external browser with strict control and manual takeover

**Files:**
- Modify: `apps/desktop/src/main/window.ts`
- Modify: `apps/desktop/src/main/security.ts`
- Create: `apps/desktop/src/main/automation/browser-host.ts`
- Create: `apps/desktop/src/main/automation/automation-controller.ts`
- Create: `apps/desktop/src/main/automation/commands.ts`
- Create: `apps/desktop/src/main/automation/automation-controller.test.ts`
- Create: `apps/desktop/src/renderer/features/browser/BrowserPane.tsx`
- Create: `apps/desktop/src/renderer/features/browser/AutomationBar.tsx`
- Create: `apps/desktop/src/renderer/features/browser/use-browser-bounds.ts`
- Modify: `apps/desktop/src/main/ipc.ts`
- Modify: `apps/desktop/src/preload/index.ts`

**Interfaces:**
- Consumes: confirmed plans from Task 9 and checkpoints/state transitions from Task 8.
- Produces: `BrowserHost.navigate`, `setBounds`, `execute(AllowedBrowserCommand)`, `pause`, `takeOver`, `returnControl`, and immutable automation-state events.

- [ ] **Step 1: Write failing controller tests for pause, CAPTCHA, and takeover**

```ts
it('issues no commands while paused or user-controlled', async () => {
  controller.start(plan)
  controller.pause()
  await controller.tick()
  expect(browser.execute).not.toHaveBeenCalled()
  controller.takeOver()
  await controller.tick()
  expect(browser.execute).not.toHaveBeenCalled()
})

it('moves to needs_user when a recognizer reports verification', async () => {
  recognizer.inspect.mockResolvedValue({ kind: 'verification', reason: 'captcha' })
  await controller.tick()
  expect(tasks.get(taskId)?.status).toBe('needs_user')
})
```

- [ ] **Step 2: Run the test and verify automation modules are missing**

Run: `npm exec vitest run apps/desktop/src/main/automation/automation-controller.test.ts`

Expected: FAIL on missing modules.

- [ ] **Step 3: Compose the untrusted `WebContentsView`**

Create one `WebContentsView` with partition `persist:aivoya-public-search`, `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`, and no preload. Attach it to `BrowserWindow.contentView`. The trusted renderer uses `ResizeObserver` to report integer CSS-pixel bounds; main validates non-negative bounds inside the content area before calling `view.setBounds`.

The external view covers only the page rectangle. URL/navigation controls, Aivoya automation bar, pause/takeover buttons, and bottom results tray remain in the trusted renderer outside the native view bounds.

- [ ] **Step 4: Enforce navigation, popup, permission, and download policy**

Allow initial navigation only to exact HTTPS Google/Bing surface origins. After search results are read, allow HTTPS URLs that are explicitly placed into the active task's discovered-URL set. Deny `file:`, `javascript:`, `data:` navigation, HTTP, custom protocols, authentication dialogs, downloads, geolocation, camera, microphone, MIDI, USB, Bluetooth, notifications, clipboard read, and screen capture. Convert user-requested `打开外部浏览器` into `shell.openExternal` only after URL validation.

- [ ] **Step 5: Implement a finite allow-listed command union**

```ts
export const BrowserCommandSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('navigate'), url: z.string().url() }),
  z.object({ kind: z.literal('submit_query'), query: z.string().min(1).max(500) }),
  z.object({ kind: z.literal('click_recognized'), targetId: z.string().min(1).max(100) }),
  z.object({ kind: z.literal('scroll'), direction: z.enum(['down', 'up']), pixels: z.number().int().min(100).max(1200) }),
  z.object({ kind: z.literal('go_back') }),
  z.object({ kind: z.literal('upload_plan_image'), localAssetId: z.string().uuid() }),
])
```

Surface adapters return this union; no model-generated JavaScript or selector crosses into `BrowserHost`. `executeJavaScript` is used only for versioned source-controlled adapter functions with plain serializable input.

- [ ] **Step 6: Implement pause/needs-user/user-control UI and persistence**

Pause aborts the active command and writes the checkpoint. Verification detection sets `needs_user` and shows exactly three choices: `接管浏览器`, `跳过此任务`, `取消任务`. `接管浏览器` changes state before focusing the external view. `交还给 AI` is the only transition out of user control and causes a fresh recognizer inspection before another command.

- [ ] **Step 7: Run security/automation tests and commit**

Run: `npm exec vitest run apps/desktop/src/main/security.test.ts apps/desktop/src/main/automation/automation-controller.test.ts && npm run typecheck --workspace @aivoya/desktop`

Expected: denied permissions/downloads produce no system action; paused and user-controlled states produce zero commands; CAPTCHA produces `needs_user`.

```bash
git add apps/desktop/src/main/window.ts apps/desktop/src/main/security.ts apps/desktop/src/main/automation apps/desktop/src/renderer/features/browser apps/desktop/src/main/ipc.ts apps/desktop/src/preload/index.ts
git commit -m "feat(desktop): add visible controlled browser automation"
```

---

### Task 11: Implement versioned Google/Bing Search and Maps adapters

**Files:**
- Create: `apps/desktop/src/main/surfaces/surface-adapter.ts`
- Create: `apps/desktop/src/main/surfaces/surface-registry.ts`
- Create: `apps/desktop/src/main/surfaces/google-search-v1.ts`
- Create: `apps/desktop/src/main/surfaces/bing-search-v1.ts`
- Create: `apps/desktop/src/main/surfaces/google-maps-v1.ts`
- Create: `apps/desktop/src/main/surfaces/bing-maps-v1.ts`
- Create: `apps/desktop/src/main/surfaces/page-signals.ts`
- Create: `apps/desktop/src/main/surfaces/__fixtures__/*.html`
- Create: `apps/desktop/src/main/surfaces/surface-adapters.test.ts`
- Modify: `apps/desktop/src/main/automation/automation-controller.ts`

**Interfaces:**
- Consumes: Task 10 browser host/commands and Task 1 `SearchTask`.
- Produces: `SurfaceAdapter.startUrl`, `inspect`, `nextCommand`, and `extractCandidates` for four text/map surfaces.

- [ ] **Step 1: Save sanitized fixtures and write failing parser tests**

```ts
it.each([
  ['google_search', googleFixture, 'example.de'],
  ['bing_search', bingFixture, 'example.de'],
  ['google_maps', googleMapsFixture, 'ChIJ-example'],
  ['bing_maps', bingMapsFixture, 'example.de'],
])('extracts attributable candidates from %s', (surface, html, identity) => {
  const result = registry.get(surface).extractCandidates(fixtureSnapshot(html))
  expect(JSON.stringify(result)).toContain(identity)
  expect(result[0]?.provenance.surface).toBe(surface)
})
```

Fixtures must contain fabricated company/contact values and preserve only the DOM shapes needed by the recognizers.

- [ ] **Step 2: Run the fixture tests and verify adapters are absent**

Run: `npm exec vitest run apps/desktop/src/main/surfaces/surface-adapters.test.ts`

Expected: FAIL on missing registry/adapters.

- [ ] **Step 3: Define adapter inputs and outputs**

```ts
export interface SurfaceAdapter {
  readonly id: SearchSurface
  readonly version: string
  startUrl(task: SearchTask, plan: SearchPlan): URL
  inspect(snapshot: PageSnapshot): PageSignal
  nextCommand(snapshot: PageSnapshot, checkpoint: SearchCheckpoint): AllowedBrowserCommand | null
  extractCandidates(snapshot: PageSnapshot, task: SearchTask): readonly SourceCandidate[]
}
```

`PageSnapshot` contains current URL, title, bounded visible text, and a source-controlled projection of recognized elements; maximum serialized size is 1 MB. `PageSignal` is `ready | loading | consent | verification | exhausted | unrecognized`.

- [ ] **Step 4: Implement separate search tasks, limits, and pacing**

Build exact query URLs with `URLSearchParams`; map tasks include city/country text and radius in the query. Parse the displayed map center when coordinates were not supplied, persist center/radius in provenance, compute candidate distance with Haversine distance, and count only candidates whose public coordinates fall inside the selected radius. Preserve candidates with missing coordinates as `distance_unknown` for review, but do not count them toward the radius-qualified target. Process each English query separately. Stop at the task result limit, global unique target, three no-new-result iterations, 10 minutes, 50 navigations, verification, pause, or cancel. Default delays are 1.5–4 seconds between actions with deterministic jitter seeded by task ID for repeatable tests; retry transient load failure at most twice with 2s then 5s backoff.

- [ ] **Step 5: Detect known consent and verification states without bypass**

Recognize Google/Bing consent dialogs only when a versioned selector and expected visible label both match. Clicking `Reject all` or functionally equivalent non-personalized consent is allowed; otherwise return `consent` and request user control. Recognize CAPTCHA, unusual-traffic, and verification URL/text patterns and return `verification`; never click or solve them.

- [ ] **Step 6: Run fixture/controller tests and commit**

Run: `npm exec vitest run apps/desktop/src/main/surfaces/surface-adapters.test.ts apps/desktop/src/main/automation/automation-controller.test.ts`

Expected: all fixtures produce attributable candidates; map provenance carries center/radius; verification produces no next command.

```bash
git add apps/desktop/src/main/surfaces apps/desktop/src/main/automation/automation-controller.ts
git commit -m "feat(desktop): collect search and map company candidates"
```

---

### Task 12: Add image-search adapters and plan-bound image transfer

**Files:**
- Create: `apps/desktop/src/main/surfaces/google-lens-v1.ts`
- Create: `apps/desktop/src/main/surfaces/bing-visual-search-v1.ts`
- Create: `apps/desktop/src/main/automation/image-transfer.ts`
- Create: `apps/desktop/src/main/automation/image-transfer.test.ts`
- Create: `apps/desktop/src/main/surfaces/__fixtures__/google-lens-results.html`
- Create: `apps/desktop/src/main/surfaces/__fixtures__/bing-visual-results.html`
- Modify: `apps/desktop/src/main/surfaces/surface-registry.ts`
- Modify: `apps/desktop/src/main/automation/browser-host.ts`

**Interfaces:**
- Consumes: confirmed plan image upload IDs, local image metadata from Task 9, and Task 10 `upload_plan_image` command.
- Produces: two visual `SurfaceAdapter`s and `ImageTransfer.materializeForUpload(localAssetId)`.

- [ ] **Step 1: Write failing tests for image authorization and one-use temporary files**

```ts
it('materializes only a local image asset attached to the active confirmed plan', async () => {
  await expect(transfer.materializeForUpload(unattachedLocalAssetId)).rejects.toThrow('IMAGE_NOT_IN_ACTIVE_PLAN')
  const file = await transfer.materializeForUpload(attachedLocalAssetId)
  expect(file.mimeType).toBe('image/webp')
  await file.dispose()
  await expect(fs.access(file.path)).rejects.toThrow()
})
```

- [ ] **Step 2: Run the test and verify the modules are missing**

Run: `npm exec vitest run apps/desktop/src/main/automation/image-transfer.test.ts`

Expected: FAIL on missing module.

- [ ] **Step 3: Implement safe materialization and upload**

Resolve an image only through the active plan's `localAssetId`, then look up the app-owned copy in the main-process asset repository. Verify SHA-256, MIME magic bytes, and 10 MB limit again. Materialize to a newly created mode-0700 temp directory with a random filename and fixed extension derived from verified MIME. Use Electron's file-input upload API for a recognized upload control; delete the temp directory after upload, task completion, cancellation, or app exit.

- [ ] **Step 4: Implement Lens and Bing Visual Search adapters**

Each adapter recognizes its image entry point, requests exactly one `upload_plan_image` for a task-listed `localAssetId`, waits for the results URL, and extracts result source pages plus image context into `SourceCandidate`. Stop conditions, verification behavior, provenance, and pacing match Task 11. Never accept a renderer-provided filesystem path or upload an image not attached to the confirmed plan.

- [ ] **Step 5: Run visual fixture/security tests and commit**

Run: `npm exec vitest run apps/desktop/src/main/automation/image-transfer.test.ts apps/desktop/src/main/surfaces/surface-adapters.test.ts`

Expected: unattached/tampered images are rejected; temp files are removed; visual candidates identify their source `localAssetId` and Aivoya `uploadId`.

```bash
git add apps/desktop/src/main/surfaces apps/desktop/src/main/automation/image-transfer.ts apps/desktop/src/main/automation/image-transfer.test.ts apps/desktop/src/main/automation/browser-host.ts
git commit -m "feat(desktop): add plan-bound visual company search"
```

---

### Task 13: Extract official sites, public contacts, evidence, and duplicates

**Files:**
- Create: `apps/desktop/src/main/extraction/official-site-ranker.ts`
- Create: `apps/desktop/src/main/extraction/official-site-ranker.test.ts`
- Create: `apps/desktop/src/main/extraction/site-crawl-policy.ts`
- Create: `apps/desktop/src/main/extraction/contact-extractor.ts`
- Create: `apps/desktop/src/main/extraction/contact-extractor.test.ts`
- Create: `apps/desktop/src/main/extraction/evidence.ts`
- Create: `apps/desktop/src/main/extraction/deduplicator.ts`
- Create: `apps/desktop/src/main/extraction/deduplicator.test.ts`
- Create: `apps/desktop/src/main/extraction/__fixtures__/*.html`
- Modify: `apps/desktop/src/main/automation/automation-controller.ts`
- Modify: `apps/desktop/src/main/storage/candidate-repository.ts`

**Interfaces:**
- Consumes: search/map/visual `SourceCandidate`s, allowed browser navigation, and Task 8 repositories.
- Produces: scored official-site candidates, normalized contacts, field evidence, deterministic merge, and `possible_duplicate` groups.

- [ ] **Step 1: Write failing ranking/extraction/deduplication tests**

```ts
it('prefers a matching official domain over directories and social profiles', () => {
  const ranked = rankOfficialSites(sourceCandidate, urls)
  expect(ranked[0]).toMatchObject({ url: 'https://mueller-stamping.de/', classification: 'probable_official' })
})

it('extracts public contacts with field-level evidence', () => {
  const result = extractContacts(pageFixture)
  expect(result.contacts).toContainEqual(expect.objectContaining({ kind: 'email', value: 'sales@example.de' }))
  expect(result.evidence.find((item) => item.field === 'email')).toMatchObject({ sourceUrl: pageFixture.url, method: 'mailto' })
})

it('auto-merges exact domains but leaves weak name similarity for review', () => {
  expect(decideDuplicate(domainA, domainB).kind).toBe('auto_merge')
  expect(decideDuplicate(weakA, weakB).kind).toBe('possible_duplicate')
})
```

- [ ] **Step 2: Run tests and verify extractor modules are absent**

Run: `npm exec vitest run apps/desktop/src/main/extraction`

Expected: FAIL on missing modules.

- [ ] **Step 3: Implement bounded official-site ranking**

Score name/domain/page-identity agreement, map-listed website, Organization JSON-LD, matching public address/phone, and recognized company-profile links. Penalize marketplace, directory, social, news, document, and unrelated subdomain patterns. Visit at most the top two plausible official domains per candidate.

- [ ] **Step 4: Implement same-site crawl policy and extraction**

Allow HTTPS same-registrable-domain links only. Visit home plus at most four prioritized pages whose normalized link text/path matches Contact/Kontakt, About/Unternehmen, Locations/Standorte, Legal/Impressum; maximum 30 seconds per page and five minutes per candidate. Extract visible/structured public company names, addresses, coordinates, `tel:`, `mailto:`, contact pages, and supported social URLs. Do not submit contact forms.

Every accepted value creates evidence with source URL, page title, ISO collection time, fixed extraction method enum, and a whitespace-normalized excerpt capped at 500 characters. Hash full raw values where necessary; do not persist whole-page HTML in the production database.

- [ ] **Step 5: Implement deterministic-first deduplication**

Use exact normalized domain, provider place ID, phone plus compatible geography, then strong normalized name/address. These may auto-merge and preserve every source/evidence row. A probabilistic score alone can only create `possible_duplicate`; it never auto-merges. User edits win over official-site values, official-site values win over map values, and map values win over search snippets.

- [ ] **Step 6: Integrate per-candidate checkpoints and run tests**

Save every new source, evidence row, merge decision, URL queue, and candidate completion state transactionally. If a site times out, preserve its search source and mark `website_enrichment: timed_out`; continue to the next candidate.

Run: `npm exec vitest run apps/desktop/src/main/extraction apps/desktop/src/main/automation/automation-controller.test.ts`

Expected: fixture contacts have evidence; exact-domain duplicates collapse; weak matches remain reviewable; timeout leaves source data intact.

- [ ] **Step 7: Commit**

```bash
git add apps/desktop/src/main/extraction apps/desktop/src/main/automation/automation-controller.ts apps/desktop/src/main/storage/candidate-repository.ts
git commit -m "feat(desktop): extract evidenced public company contacts"
```

---

### Task 14: Build result review, conflict resolution, import, and Aivoya Web visibility

**Files:**
- Create: `apps/desktop/src/renderer/features/results/ResultsTray.tsx`
- Create: `apps/desktop/src/renderer/features/results/CandidateTable.tsx`
- Create: `apps/desktop/src/renderer/features/results/EvidenceDrawer.tsx`
- Create: `apps/desktop/src/renderer/features/results/DuplicateResolver.tsx`
- Create: `apps/desktop/src/renderer/features/results/ImportDialog.tsx`
- Create: `apps/desktop/src/renderer/features/results/results-filter.ts`
- Create: `apps/desktop/src/renderer/features/results/results-filter.test.ts`
- Modify: `apps/desktop/src/renderer/App.tsx`
- Modify: `apps/desktop/src/main/ipc.ts`
- Modify: `apps/desktop/src/preload/index.ts`
- Create: `apps/web/src/lib/leads/lead-api.ts`
- Create: `apps/web/src/lib/leads/lead-api.test.ts`
- Modify: `apps/web/src/pages/Leads.tsx`

**Interfaces:**
- Consumes: local candidates/evidence/duplicates, Task 5 import/list APIs, authenticated main-process client.
- Produces: selected import payloads, preview resolution UI, import summary, and Web deep link `${webOrigin}/leads?leadId=<uuid>`.

- [ ] **Step 1: Write failing filter and Web adapter tests**

```ts
it('filters unique candidates by evidence-backed contact coverage', () => {
  const visible = filterCandidates(candidates, { hasEmail: true, hasWebsite: true, duplicate: 'unique' })
  expect(visible.map((item) => item.id)).toEqual(['candidate-with-email-site'])
})

it('reads the leadId deep link and selects the imported lead', async () => {
  const state = await loadLeadPage(api, new URLSearchParams(`leadId=${leadId}`))
  expect(state.selectedLeadId).toBe(leadId)
})
```

- [ ] **Step 2: Run desktop/Web tests and verify modules are missing**

Run: `npm exec vitest run apps/desktop/src/renderer/features/results/results-filter.test.ts apps/web/src/lib/leads/lead-api.test.ts`

Expected: FAIL on missing modules.

- [ ] **Step 3: Implement review metrics, filters, edits, evidence, and duplicate decisions**

Show raw count, unique count, official-site count, email count, and phone count. Filter by email, phone, website confidence, company role, source, AI confidence, and duplicate state. Every field opens evidence; editable fields record a local user edit. Duplicate resolver supports merge, keep both, or exclude and persists the decision.

- [ ] **Step 4: Implement preview-first import**

Send selected normalized candidates plus all bounded sources/evidence. Show per-row `create`, `enrich`, `unchanged`, `conflict`, `invalid`, or `forbidden`. For conflicts default to `保留 Aivoya`; provide an explicit per-field choice for `使用本次值`. Commit only after a second confirm action. Generate one stable `clientBatchId` and one stable `Idempotency-Key` per local import run; retry only failed items and preserve successful results.

After commit show counts for created, enriched, unchanged, conflict, and failed. Each successful result has `在 Aivoya Web 打开`, validated against configured HTTPS `webOrigin` before calling `shell.openExternal`.

- [ ] **Step 5: Switch the Web Leads page to the official list/detail API**

Keep the current Aivoya sidebar, typography, colors, filters, and loading/error patterns. Replace only the demo lead data adapter. Load cursor pages through `LeadApi.listLeads`; when `leadId` exists, fetch/select that tenant-visible lead and open the existing detail area. A 404 or cross-tenant ID shows the normal not-found state without leaking tenancy.

- [ ] **Step 6: Run desktop/Web/API tests and commit Gate C**

Run: `npm exec vitest run apps/desktop/src/renderer/features/results apps/web/src/lib/leads && npm run build --workspace @aivoya/desktop && npm run build --workspace @aivoya/web && npm run test:integration --workspace @aivoya/api -- --run src/leads/leads.e2e.test.ts`

Expected: import requires preview and confirmation; retry is idempotent; Web deep link selects the imported lead.

```bash
git add apps/desktop/src/renderer/features/results apps/desktop/src/renderer/App.tsx apps/desktop/src/main/ipc.ts apps/desktop/src/preload/index.ts apps/web/src/lib/leads apps/web/src/pages/Leads.tsx
git commit -m "feat(leads): review and import desktop discoveries"
```

---

### Task 15: Add accessibility, observability, Electron e2e, and Windows/macOS release builds

**Files:**
- Create: `apps/desktop/tests/e2e/guided-workflow.spec.ts`
- Create: `apps/desktop/tests/e2e/security.spec.ts`
- Create: `apps/desktop/tests/e2e/recovery.spec.ts`
- Create: `apps/desktop/playwright.config.ts`
- Create: `apps/desktop/tests/fixtures/fake-surface-server.ts`
- Create: `apps/desktop/src/main/telemetry.ts`
- Create: `apps/desktop/src/renderer/features/settings/SettingsPage.tsx`
- Create: `apps/desktop/electron-builder.yml`
- Create: `apps/desktop/entitlements.mac.plist`
- Create: `.github/workflows/desktop-release.yml`
- Create: `docs/product/desktop-lead-collector/release-runbook.md`
- Modify: `apps/desktop/package.json`
- Modify: `package.json`

**Interfaces:**
- Consumes: the completed desktop/API/Web flow.
- Produces: deterministic acceptance suite, privacy-safe metrics, DMG/ZIP/NSIS artifacts, signing/notarization gates, and release runbook.

- [ ] **Step 1: Write the failing end-to-end acceptance scenario**

```ts
test('a vague Chinese term becomes a confirmed visible task and imported Web lead', async () => {
  const electronApp = await electron.launch({ args: [desktopMain], env: testEnv })
  const page = await electronApp.firstWindow()
  await page.getByLabel('邮箱').fill('owner@example.test')
  await page.getByLabel('密码').fill('correct-horse-battery-staple')
  await page.getByRole('button', { name: '登录' }).click()
  await page.getByPlaceholder('输入产品或客户方向').fill('汽车冲压件')
  await page.getByRole('button', { name: '发送' }).click()
  await expect(page.getByRole('button', { name: '潜在采购商' })).toBeVisible()
  await expect(page.getByRole('button', { name: '50 km' })).toBeDisabled()
  await completeGuidedChoices(page)
  await page.getByRole('button', { name: '确认并开始采集' }).click()
  await expect(page.getByText('浏览器运行中')).toBeVisible()
  await finishFakeSurfaceCollection(electronApp)
  await previewAndCommit(page)
  await expect(page.getByText('导入成功')).toBeVisible()
})
```

- [ ] **Step 2: Run e2e and verify the release harness is not configured**

Run: `npm run test:e2e --workspace @aivoya/desktop`

Expected: FAIL because the Playwright Electron config/fixtures are missing.

- [ ] **Step 3: Build deterministic fake search/API services for e2e**

Use localhost HTTPS fixtures that reproduce Search, Maps, visual results, a CAPTCHA state, official company pages, timeouts, and duplicate identities with fabricated values. `playwright.config.ts` uses one worker, a 60-second per-test timeout, trace on first retry, and artifact directories below `test-results/`. In test builds only, map approved surface origins to the fixture server through a constructor-injected origin registry; production builds hard-code the real HTTPS origins and reject overrides.

- [ ] **Step 4: Add security, recovery, accessibility, and performance assertions**

Assert the external page cannot access `window.aivoyaDesktop`, request permissions, navigate to `file:`, open arbitrary popups, start downloads, or issue IPC. Assert CAPTCHA enters `needs_user`; no command is issued during takeover; app restart changes running work to paused and preserves results. Use keyboard-only navigation for login, guided choices, plan editing, pause/takeover, result selection, evidence, and import. Verify visible focus and accessible names; run axe against trusted renderer views with zero serious/critical violations. Measure renderer interactive time under 3 seconds on the CI fixture and memory under 700 MB during the 50-candidate fixture.

- [ ] **Step 5: Add privacy-safe telemetry and settings**

Record event name, task/channel/status, counts, duration, error code, and app version. Never record prompt text, keywords, URLs with query strings, company names, emails, phones, addresses, passwords, tokens, excerpts, or page HTML. Settings expose analytics opt-out, notification-sound toggle, locale, Web/API origins in development only, and local task-data deletion with an explicit confirmation.

- [ ] **Step 6: Configure packaging and release CI**

Electron Builder targets macOS `dmg` and `zip` for arm64/x64 and Windows `nsis` for x64. Use artifact name `Aivoya-Lead-Collector-${version}-${os}-${arch}.${ext}`. Enable hardened runtime, use the minimal entitlements file, notarize only when Apple secrets are present, and sign Windows only when certificate secrets are present. CI must fail release publication if signing/notarization is requested but fails. Development snapshot builds may remain unsigned and are labeled `UNSIGNED-DEV`.

The workflow runs lint, typecheck, unit, API integration, Electron e2e, production build, platform smoke launch, signature verification (`codesign --verify --deep --strict` / `Get-AuthenticodeSignature`), notarization check (`spctl --assess`) on release tags, and SHA-256 generation before publishing artifacts.

- [ ] **Step 7: Document operator checks and execute the full verification suite**

The runbook contains required environment variables, credential rotation, LLM/storage/API health checks, macOS notarization, Windows signing, update-channel rollback, data locations, log redaction check, CAPTCHA/manual-control acceptance, import idempotency drill, and artifact checksum verification.

Run: `npm run lint && npm run typecheck && npm run test && npm run test:integration && npm run test:e2e --workspace @aivoya/desktop && npm run build && npm run dist --workspace @aivoya/desktop`

Expected: all suites pass; platform artifact is created; unsigned local builds are clearly labeled; no secret or PII appears in captured test logs.

- [ ] **Step 8: Commit Gate D**

```bash
git add apps/desktop/tests apps/desktop/src/main/telemetry.ts apps/desktop/src/renderer/features/settings apps/desktop/electron-builder.yml apps/desktop/entitlements.mac.plist apps/desktop/package.json package.json package-lock.json .github/workflows/desktop-release.yml docs/product/desktop-lead-collector/release-runbook.md
git commit -m "build(desktop): verify and package lead collector"
```

---

## Final acceptance matrix

| PRD requirement | Implemented and verified by |
| --- | --- |
| Aivoya desktop login and tenant permissions | Tasks 3, 5, 7, 15 |
| Short input such as `汽车冲压件` | Tasks 1, 4, 9, 15 |
| Clickable guided fields and natural-language updates | Tasks 4, 9 |
| Country/region/city/radius/quantity/channel gates | Tasks 1, 9 |
| AI Chinese-to-English expansion with editable tasks | Tasks 4, 9 |
| Product image analysis and visual search | Tasks 4, 9, 12 |
| Visible Google/Bing Search and Maps browser | Tasks 10, 11 |
| Pause, skip, CAPTCHA stop, takeover, and return | Tasks 8, 10, 11, 15 |
| Official-site/contact extraction and field evidence | Task 13 |
| Local persistence and restart recovery | Tasks 8, 13, 15 |
| Deterministic merge and human duplicate resolution | Tasks 2, 13, 14 |
| Previewed, permission-checked, idempotent import | Tasks 2, 5, 14 |
| Existing manual Aivoya fields protected | Tasks 2, 5, 14 |
| Imported records visible in Aivoya Web | Tasks 5, 14 |
| Windows/macOS packages, accessibility, and security | Tasks 6, 10, 15 |

## Implementation references

- Electron `WebContentsView`: <https://www.electronjs.org/docs/latest/api/web-contents-view>
- Electron security checklist: <https://www.electronjs.org/docs/latest/tutorial/security>
- Electron context isolation: <https://www.electronjs.org/docs/latest/tutorial/context-isolation>
- Electron `safeStorage`: <https://www.electronjs.org/docs/latest/api/safe-storage>
- Electron Builder configuration: <https://www.electron.build/configuration.html>
- Product source of truth: `docs/product/desktop-lead-collector/prd.md`
- Approved design: `docs/superpowers/specs/2026-08-12-aivoya-desktop-lead-collector-design.md`
- Selected prototype: `docs/product/desktop-lead-collector/prototype/01-guided-setup.png`
