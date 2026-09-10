# ImportYeti Durable Company Profile Implementation Plan

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已转发到26，不要按旧 PATH 强制切回24。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Persist each complete sanitized ImportYeti company-profile response once and expose every safe field through a structured customer-drawer experience without repeated credits.

**Architecture:** Add a tenant-scoped legacy Web Prisma snapshot table and a focused repository boundary. The search-leads detail service reads durable storage before the provider, sanitizes and stores the complete `data` object on a miss, derives backward-compatible summary fields plus complete profile sections, and reserves paid re-fetches for an explicit confirmed refresh route. A dedicated React profile component renders all known sections and a recursive additional-fields fallback.

**Tech Stack:** Node.js 24, npm 11, TypeScript strict, React 19, Vite 7, Prisma 7, PostgreSQL, Vitest, Testing Library, Tailwind/shadcn.

**Spec:** `docs/superpowers/specs/2026-09-01-importyeti-durable-company-profile-design.md`

## Global Constraints

- Run every repository Node/npm command through `AIVOYA_NODE24_BIN=/usr/local/bin scripts/use-node24`.
- Before execution, export task-specific `WEB_DATABASE_URL` (runtime URL) and `WEB_DATABASE_DIRECT_URL` (migration-authorized URL) for the same legacy Web PostgreSQL database; verify their host and database names match without printing credentials.
- Use npm workspaces; do not switch package managers.
- Follow red-green-refactor: each production behavior begins with a focused failing test whose failure is observed.
- Keep ImportYeti credentials header-only; never persist or return keys, authorization values, cookies, tokens, secrets, request headers, account balance, or unsanitized provider errors.
- Preserve ordinary company contact information supplied in the profile `data` object.
- Every database read/write must include the actor tenant; never fall back to a slug-only query.
- Preserve unknown provider fields and array order in durable storage, but return them only through a recursively sanitized frontend-safe value contract.
- Preserve explicit `0` and `false`; missing or malformed values remain unknown rather than inferred.
- A normal GET never refreshes due to age. Only a confirmed POST with an idempotency key may replace a snapshot.
- A failed refresh keeps the existing snapshot.
- Do not call the BOL endpoint, run a discovery search, alter qualification, or mutate campaign/CRM/outreach behavior.
- Keep the existing flat trade-detail fields for client compatibility.
- Create the additive migration through Prisma and deploy it with a migration-authorized database URL.
- Do not make the one-credit Yokohama request until automated tests, lint, typecheck, build, migration checks, and code review pass.

## File Structure

- Create `apps/web/src/server/importyeti-company-profile-repository.ts` — snapshot types, repository/factory contracts, and in-memory implementation.
- Create `apps/web/src/server/importyeti-company-profile-prisma-repository.ts` — tenant-bound Prisma implementation.
- Create `apps/web/src/server/importyeti-company-profile-repository.test.ts` — in-memory and Prisma-delegate tenant/preservation tests.
- Create `apps/web/src/server/importyeti-company-profile.ts` — recursive sanitization, complete profile normalization, typed sections, and derived summary.
- Create `apps/web/src/server/importyeti-company-profile.test.ts` — fixture-driven normalization/safety tests.
- Modify `apps/web/prisma/schema.prisma` — additive durable snapshot model.
- Create `apps/web/prisma/migrations/20260901180000_importyeti_company_profile/migration.sql` — Prisma-generated table/index migration.
- Modify `apps/web/src/server/search-leads-api.ts` — injected profile repository, durable GET, explicit refresh, usage semantics, and compatibility response.
- Modify `apps/web/src/server/search-leads-api.test.ts` — miss/hit/single-flight/refresh/error route tests.
- Modify `apps/web/src/server/search-leads-runtime.ts` — tenant-scoped profile repository factory injection.
- Modify `apps/web/vite.config.ts` — build both Prisma factories from the same Web database client.
- Modify `apps/web/src/server/search-leads-runtime.test.ts` and `apps/web/vite.config.test.ts` — runtime/factory wiring coverage.
- Modify `apps/web/src/lib/search-leads/client.ts` — complete DTO and explicit refresh client.
- Create `apps/web/src/components/pages/search/ImportYetiCompanyProfile.tsx` — structured complete-profile renderer.
- Create `apps/web/src/components/pages/search/ImportYetiCompanyProfile.test.tsx` — complete rendering and safe-recursion tests.
- Modify `apps/web/src/components/pages/search/CompanyDrawer.tsx` — renderer integration, cache provenance, and confirmed paid refresh control.
- Modify `apps/web/src/components/pages/search/CompanyDrawer.test.tsx` — no-automatic-refresh and explicit confirmation tests.
- Modify `apps/web/src/pages/Search.tsx` — inject normal-load and refresh clients into the drawer.
- Modify `docs/backend/task-3-real-data-loop.md` — durable cache and credit behavior runbook.

---

### Task 1: Durable Snapshot Schema and Tenant-Scoped Repository

**Files:**
- Create: `apps/web/src/server/importyeti-company-profile-repository.ts`
- Create: `apps/web/src/server/importyeti-company-profile-prisma-repository.ts`
- Create: `apps/web/src/server/importyeti-company-profile-repository.test.ts`
- Modify: `apps/web/prisma/schema.prisma`
- Create: `apps/web/prisma/migrations/20260901180000_importyeti_company_profile/migration.sql`

**Interfaces:**
- Consumes: Prisma `JsonValue`, Web `PrismaClient`, and a normalized lowercase slug supplied by the service layer.
- Produces:

```ts
export type SafeProviderValue = null | string | number | boolean | SafeProviderValue[] | { [key: string]: SafeProviderValue }

export interface ImportYetiCompanyProfileSnapshot {
  tenantId: string
  slug: string
  profileData: Record<string, SafeProviderValue>
  schemaVersion: string
  requestId?: string
  requestCost?: number
  executionTime?: string
  lastRefreshIdempotencyKey?: string
  fetchedAt: string
  createdAt: string
  updatedAt: string
}

export interface ImportYetiCompanyProfileRepository {
  getBySlug(slug: string): Promise<ImportYetiCompanyProfileSnapshot | null>
  upsertSuccessfulSnapshot(input: Omit<ImportYetiCompanyProfileSnapshot, "createdAt" | "updatedAt">): Promise<ImportYetiCompanyProfileSnapshot>
}

export interface ImportYetiCompanyProfileRepositoryFactory {
  forTenant(tenantId: string): ImportYetiCompanyProfileRepository
}
```

- [ ] **Step 1: Write failing repository tests**

Create tests that define the intended API before the model or repository exists:

```ts
it("preserves nested profile fields, array order, zero, and false", async () => {
  const factory = createInMemoryImportYetiCompanyProfileRepositoryFactory()
  const repository = factory.forTenant("tenant-a")
  await repository.upsertSuccessfulSnapshot({
    tenantId: "tenant-a",
    slug: "yokohama-off-highway-tires-america",
    profileData: {
      total_shipments: 0,
      suppliers_table: [{ supplier_name: "A", is_new_supplier: false }, { supplier_name: "B" }],
    },
    schemaVersion: "importyeti-company-profile-v1",
    requestCost: 1,
    fetchedAt: "2026-09-01T09:40:00.000Z",
  })

  expect(await repository.getBySlug("yokohama-off-highway-tires-america")).toMatchObject({
    tenantId: "tenant-a",
    profileData: {
      total_shipments: 0,
      suppliers_table: [{ supplier_name: "A", is_new_supplier: false }, { supplier_name: "B" }],
    },
  })
})

it("does not expose another tenant's snapshot", async () => {
  const factory = createInMemoryImportYetiCompanyProfileRepositoryFactory()
  await factory.forTenant("tenant-a").upsertSuccessfulSnapshot(snapshot("tenant-a"))
  expect(await factory.forTenant("tenant-b").getBySlug("yokohama-off-highway-tires-america")).toBeNull()
})
```

Add a Prisma-delegate test that asserts `findUnique` uses the compound `tenantId_slug` selector and `upsert` writes the bound tenant even when caller data is adversarial.

- [ ] **Step 2: Run the repository test and observe the expected failure**

Run:

```bash
AIVOYA_NODE24_BIN=/usr/local/bin DATABASE_URL="$WEB_DATABASE_URL" scripts/use-node24 npm test --workspace @aivoya/web -- --run src/server/importyeti-company-profile-repository.test.ts
```

Expected: FAIL because the repository modules and exports do not exist.

- [ ] **Step 3: Add the Prisma model**

Append this additive model to `apps/web/prisma/schema.prisma`:

```prisma
model ImportYetiCompanyProfile {
  id                        String   @id @default(cuid())
  tenantId                  String
  slug                      String
  profileDataJson           Json
  schemaVersion             String
  requestId                 String?
  requestCost               Float?
  executionTime             String?
  lastRefreshIdempotencyKey String?
  fetchedAt                 DateTime
  createdAt                 DateTime @default(now())
  updatedAt                 DateTime @updatedAt

  @@unique([tenantId, slug])
  @@index([tenantId, fetchedAt])
}
```

- [ ] **Step 4: Generate the additive migration and Prisma client**

Use the Web database migrator URL, never the least-privilege runtime URL. Generate without applying, resolve the single generated directory, and rename it to the reviewed deterministic path:

```bash
AIVOYA_NODE24_BIN=/usr/local/bin DATABASE_URL="$WEB_DATABASE_DIRECT_URL" scripts/use-node24 npm exec --workspace @aivoya/web -- prisma migrate dev --create-only --name importyeti_company_profile
profile_migration_dir=$(find apps/web/prisma/migrations -maxdepth 1 -type d -name '*_importyeti_company_profile' | sort | tail -1)
test -n "$profile_migration_dir"
test "$profile_migration_dir" = "apps/web/prisma/migrations/20260901180000_importyeti_company_profile" || mv "$profile_migration_dir" apps/web/prisma/migrations/20260901180000_importyeti_company_profile
AIVOYA_NODE24_BIN=/usr/local/bin DATABASE_URL="$WEB_DATABASE_URL" scripts/use-node24 npm run db:generate --workspace @aivoya/web
```

Inspect the generated SQL. It must contain only `CREATE TABLE`, the compound unique index, and the tenant/fetched-time index; it must not alter or drop an existing table or column.

- [ ] **Step 5: Implement the in-memory and Prisma repositories**

Bind the tenant in the factory closure, reject a mismatched `input.tenantId`, clone JSON values at the in-memory boundary, and use the compound selector in Prisma:

```ts
return {
  async getBySlug(slug) {
    const row = await prisma.importYetiCompanyProfile.findUnique({
      where: { tenantId_slug: { tenantId, slug } },
    })
    return row ? snapshotFromRow(row) : null
  },
  async upsertSuccessfulSnapshot(input) {
    if (input.tenantId !== tenantId) throw new Error("ImportYeti profile tenant mismatch")
    const row = await prisma.importYetiCompanyProfile.upsert({
      where: { tenantId_slug: { tenantId, slug: input.slug } },
      create: rowInput(tenantId, input),
      update: rowInput(tenantId, input),
    })
    return snapshotFromRow(row)
  },
}
```

- [ ] **Step 6: Run repository tests and schema checks**

Run:

```bash
AIVOYA_NODE24_BIN=/usr/local/bin DATABASE_URL="$WEB_DATABASE_URL" scripts/use-node24 npm test --workspace @aivoya/web -- --run src/server/importyeti-company-profile-repository.test.ts
AIVOYA_NODE24_BIN=/usr/local/bin DATABASE_URL="$WEB_DATABASE_URL" scripts/use-node24 npm exec --workspace @aivoya/web -- prisma validate
git diff --check
```

Expected: repository tests PASS, schema valid, no whitespace errors.

- [ ] **Step 7: Commit the persistence slice**

```bash
git add apps/web/prisma apps/web/src/server/importyeti-company-profile-repository.ts apps/web/src/server/importyeti-company-profile-prisma-repository.ts apps/web/src/server/importyeti-company-profile-repository.test.ts
git commit -m "feat(web): persist ImportYeti company profiles"
```

---

### Task 2: Complete Sanitization and Profile Normalization

**Files:**
- Create: `apps/web/src/server/importyeti-company-profile.ts`
- Create: `apps/web/src/server/importyeti-company-profile.test.ts`
- Modify: `apps/web/src/server/search-leads-api.ts` (remove the old private normalizer only after tests pass)

**Interfaces:**
- Consumes: unknown successful response JSON, a normalized slug, and a caller-supplied observation time.
- Produces:

```ts
export const IMPORTYETI_PROFILE_SCHEMA_VERSION = "importyeti-company-profile-v1"

export interface TradeSupplier {
  name: string
  country?: string
  shipments12m?: number
  businessLength?: string
  isNew?: boolean
  additionalFields: Record<string, SafeProviderValue>
}

export interface CompleteImportYetiCompanyProfile {
  identity?: { title?: string; aliases: string[]; country?: string; countryCode?: string }
  contacts?: {
    address?: string
    addressPlain?: string
    website?: string
    phoneNumber?: string
    otherWebsites: Array<{ website?: string; frequency?: number; additionalFields: Record<string, SafeProviderValue> }>
    otherAddresses: Array<Record<string, SafeProviderValue>>
    contactInfo?: SafeProviderValue
  }
  shipmentSummary: {
    firstShipmentDate?: string
    lastShipmentDate?: string
    totalShipments?: number
    monthlyTeuRecent?: number
    monthlyTeuPrior?: number
    activeYears?: number
    monthsSinceLastShipment?: number
    trend?: "increasing" | "declining" | "steady"
    chinaShipmentSharePct?: number
  }
  hsCodes: ImportYetiHsCodeNode[]
  suppliers: ImportYetiProfileRow[]
  tradingPartners: ImportYetiProfileRow[]
  logistics: Record<string, SafeProviderValue>
  additionalFields: Record<string, SafeProviderValue>
}

export interface CompanyTradeDetail {
  slug: string
  firstShipmentDate?: string
  lastShipmentDate?: string
  activeYears?: number
  monthsSinceLastShipment?: number
  trend?: "increasing" | "declining" | "steady"
  monthlyTeuRecent?: number
  monthlyTeuPrior?: number
  totalShipments?: number
  chinaShipmentSharePct?: number
  suppliers?: TradeSupplier[]
  newSupplierSignal?: boolean
  profile: CompleteImportYetiCompanyProfile
}

export function sanitizeImportYetiProfileData(value: unknown): Record<string, SafeProviderValue> | null
export function normalizeCompleteImportYetiProfile(input: { slug: string; profileData: Record<string, SafeProviderValue>; now: string }): CompanyTradeDetail
```

Move `TradeSupplier` and `CompanyTradeDetail` out of `search-leads-api.ts` into this focused module and re-export their types from `search-leads-api.ts` for compatibility. The new normalizer must not import runtime values from the large API module.

- [ ] **Step 1: Write a failing complete-profile fixture test**

The fixture must include aliases, contacts, alternate addresses/websites, complete suppliers, recursive HS codes, carrier/country data, a provider-added unknown object, zero, false, and credential-like keys:

```ts
const raw = {
  title: "Yokohama Off Highway Tires America",
  also_known_names: ["Yokohama OHT"],
  address: "Charlotte, NC, US",
  website: "yokohama-oht.com",
  phone_number: "+1 555 0100",
  total_shipments: 69664,
  avg_teu_per_month: { "12m": 3366, "12_24m": 3544 },
  hs_codes: [{
    hs_code: "40",
    shipments: 10,
    shipments_12m: 0,
    weight: 1234,
    teu: 9,
    description: "Rubber",
    children: [{ hs_code: "4011", shipments: 8, is_active: false }],
  }],
  suppliers_table: Array.from({ length: 8 }, (_, index) => ({
    supplier_name: `Supplier ${index + 1}`,
    shipments_12m: index,
    is_new_supplier: index === 0,
  })),
  carriers_per_country: { China: [{ carrier: "Carrier A", shipments: 12 }] },
  future_provider_fact: { score: 0, enabled: false },
  apiKey: "must-not-survive",
  nested: { authorization: "must-not-survive", ordinary_email: "buyer@example.com" },
}
```

Assert that all eight suppliers and nested HS codes survive in order, known fields are absent from `additionalFields`, `future_provider_fact` appears there unchanged, company contact data remains, and credential-like fields are recursively absent.

- [ ] **Step 2: Run the normalizer test and observe the expected failure**

```bash
AIVOYA_NODE24_BIN=/usr/local/bin DATABASE_URL="$WEB_DATABASE_URL" scripts/use-node24 npm test --workspace @aivoya/web -- --run src/server/importyeti-company-profile.test.ts
```

Expected: FAIL because the complete normalizer does not exist.

- [ ] **Step 3: Implement recursive sanitization**

Use a denylist that matches normalized key names, does not redact ordinary company-contact keys, rejects non-JSON values, and preserves array order:

```ts
const SECRET_KEY = /^(?:api[-_]?key|authorization|cookie|set[-_]?cookie|token|access[-_]?token|refresh[-_]?token|secret|password|request[-_]?headers)$/i

function sanitizeValue(value: unknown): SafeProviderValue | undefined {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined
  if (Array.isArray(value)) return value.map(sanitizeValue).filter((item): item is SafeProviderValue => item !== undefined)
  if (!isPlainRecord(value)) return undefined
  return Object.fromEntries(Object.entries(value).flatMap(([key, item]) => {
    if (SECRET_KEY.test(key)) return []
    const safe = sanitizeValue(item)
    return safe === undefined ? [] : [[key, safe]]
  }))
}
```

- [ ] **Step 4: Implement lossless typed extraction and additional-fields subtraction**

Normalize known display fields without deleting their unknown sibling properties. Recursive HS nodes and supplier/trading-partner rows include `additionalFields`. Build the current flat `CompanyTradeDetail` properties from the new `shipmentSummary` so legacy clients retain identical values.

```ts
return {
  slug: input.slug,
  firstShipmentDate: shipmentSummary.firstShipmentDate,
  lastShipmentDate: shipmentSummary.lastShipmentDate,
  activeYears: shipmentSummary.activeYears,
  monthsSinceLastShipment: shipmentSummary.monthsSinceLastShipment,
  trend: shipmentSummary.trend,
  monthlyTeuRecent: shipmentSummary.monthlyTeuRecent,
  monthlyTeuPrior: shipmentSummary.monthlyTeuPrior,
  totalShipments: shipmentSummary.totalShipments,
  chinaShipmentSharePct: shipmentSummary.chinaShipmentSharePct,
  suppliers: profile.suppliers.map(toLegacySupplier),
  newSupplierSignal: profile.suppliers.some((supplier) => supplier.isNew === true),
  profile,
}
```

- [ ] **Step 5: Run normalizer and existing API tests**

```bash
AIVOYA_NODE24_BIN=/usr/local/bin DATABASE_URL="$WEB_DATABASE_URL" scripts/use-node24 npm test --workspace @aivoya/web -- --run src/server/importyeti-company-profile.test.ts src/server/search-leads-api.test.ts
```

Expected: both files PASS and the existing flat detail assertions remain unchanged.

- [ ] **Step 6: Commit the normalization slice**

```bash
git add apps/web/src/server/importyeti-company-profile.ts apps/web/src/server/importyeti-company-profile.test.ts apps/web/src/server/search-leads-api.ts apps/web/src/server/search-leads-api.test.ts
git commit -m "feat(web): normalize complete ImportYeti profiles"
```

---

### Task 3: Durable Detail GET, Single-Flight Miss, and Confirmed Refresh

**Files:**
- Modify: `apps/web/src/server/search-leads-api.ts`
- Modify: `apps/web/src/server/search-leads-api.test.ts`
- Modify: `apps/web/src/server/search-leads-runtime.ts`
- Modify: `apps/web/src/server/search-leads-runtime.test.ts`
- Modify: `apps/web/vite.config.ts`
- Modify: `apps/web/vite.config.test.ts`

**Interfaces:**
- Consumes: `ImportYetiCompanyProfileRepositoryFactory`, the Task 2 sanitizer/normalizer, actor tenant, and existing ImportYeti environment/fetch boundary.
- Produces:

```ts
GET  /api/v1/companies/:slug/trade-detail
POST /api/v1/companies/:slug/trade-detail/refresh

type TradeDetailCacheState = "miss" | "durable_hit" | "idempotency_hit"

interface CompanyTradeDetailResponse {
  ok: true
  detail: CompanyTradeDetail
  cacheState: TradeDetailCacheState
  fetchedAt: string
  requestCost?: number
  schemaVersion: string
}
```

- [ ] **Step 1: Write failing durable-hit and restart tests**

Inject one shared in-memory profile repository factory into two separately created API contexts. The first request uses a fake provider and stores the complete profile; the second context uses a fetch spy that throws if called:

```ts
expect(first.status).toBe(200)
expect(firstBody.cacheState).toBe("miss")
expect(providerFetch).toHaveBeenCalledTimes(1)

expect(second.status).toBe(200)
expect(secondBody.cacheState).toBe("durable_hit")
expect(noFetch).not.toHaveBeenCalled()
expect(secondBody.detail.profile.additionalFields.future_provider_fact).toEqual({ enabled: false })
```

Also assert usage records report one paid miss with `credits: 1` and one cached read with `credits: 0`.

- [ ] **Step 2: Write failing single-flight and refresh tests**

Add tests proving:

```ts
await Promise.all([
  handleSearchLeadsApiRequest(detailRequest, context),
  handleSearchLeadsApiRequest(detailRequest, context),
])
expect(providerFetch).toHaveBeenCalledTimes(1)
```

For refresh, assert missing confirmation returns 409 without fetch; confirmed refresh requires `Idempotency-Key`, performs one call, updates the snapshot, and repeating the same key returns `idempotency_hit` without another call. Make the next refresh return HTTP 500 and assert the prior durable profile still loads.

- [ ] **Step 3: Run route tests and observe expected failures**

```bash
AIVOYA_NODE24_BIN=/usr/local/bin DATABASE_URL="$WEB_DATABASE_URL" scripts/use-node24 npm test --workspace @aivoya/web -- --run src/server/search-leads-api.test.ts
```

Expected: new assertions fail because GET bypasses durable storage and the refresh route is absent.

- [ ] **Step 4: Inject the profile repository through context and runtime**

Extend context/runtime options with exact factories:

```ts
export interface SearchLeadsServerContext {
  // existing fields
  importYetiProfileRepository: ImportYetiCompanyProfileRepository
}

export interface SearchLeadsRuntimeOptions {
  // existing fields
  importYetiProfileRepositoryFactory?: ImportYetiCompanyProfileRepositoryFactory
}
```

`createSearchLeadsRuntime` resolves both factories by `actor.tenantId`. `createSearchLeadsRuntimeOptions` creates the search and profile Prisma factories from the same `webDatabaseUrl` client. Tests inject memory factories and assert tenant A/B isolation.

- [ ] **Step 5: Implement cache-first GET and in-process single flight**

Use a module-level map keyed by `${tenantId}:${slug}`. Always check durable storage before entering the promise, check it again inside the promise, and remove the promise in `finally`:

```ts
const detailFlights = new Map<string, Promise<StoredTradeDetailResult>>()

async function loadOrFetchTradeDetail(slug: string, context: SearchLeadsServerContext) {
  const cached = await context.importYetiProfileRepository.getBySlug(slug)
  if (cached) return fromSnapshot(cached, "durable_hit")
  const key = `${context.actor.tenantId}:${slug}`
  const existing = detailFlights.get(key)
  if (existing) return existing
  const flight = fetchSanitizePersistAndNormalize(slug, context).finally(() => detailFlights.delete(key))
  detailFlights.set(key, flight)
  return flight
}
```

Persist only after a successful response has a valid sanitized `data` object. Normalize from the persisted snapshot rather than the transient raw object.

- [ ] **Step 6: Implement confirmed idempotent refresh**

Require `confirmPaidRefresh === true` and a non-empty `Idempotency-Key`. If the stored `lastRefreshIdempotencyKey` matches, return the snapshot with `idempotency_hit`. Otherwise fetch once, and only a successful sanitized response replaces the snapshot and records the new key.

```ts
if (body.confirmPaidRefresh !== true) {
  return jsonResponse({ ok: false, error: providerError("importyeti", "validation_failed", "确认后将消耗 1 credit。", false) }, 409)
}
if (!idempotencyKey) {
  return jsonResponse({ ok: false, error: providerError("importyeti", "validation_failed", "Idempotency-Key is required for paid refresh.", false) }, 400)
}
```

- [ ] **Step 7: Run API/runtime/Vite tests**

```bash
AIVOYA_NODE24_BIN=/usr/local/bin DATABASE_URL="$WEB_DATABASE_URL" scripts/use-node24 npm test --workspace @aivoya/web -- --run src/server/search-leads-api.test.ts src/server/search-leads-runtime.test.ts vite.config.test.ts
```

Expected: PASS with no paid fetch on durable or idempotency hits.

- [ ] **Step 8: Commit the durable API slice**

```bash
git add apps/web/src/server/search-leads-api.ts apps/web/src/server/search-leads-api.test.ts apps/web/src/server/search-leads-runtime.ts apps/web/src/server/search-leads-runtime.test.ts apps/web/vite.config.ts apps/web/vite.config.test.ts
git commit -m "feat(web): cache ImportYeti detail durably"
```

---

### Task 4: Complete Profile DTO and Structured Renderer

**Files:**
- Modify: `apps/web/src/lib/search-leads/client.ts`
- Create: `apps/web/src/components/pages/search/ImportYetiCompanyProfile.tsx`
- Create: `apps/web/src/components/pages/search/ImportYetiCompanyProfile.test.tsx`

**Interfaces:**
- Consumes: `CompanyTradeDetailDto` with the existing flat summary and the complete `profile`/provenance fields.
- Produces:

```ts
export interface CompanyTradeDetailEnvelopeDto {
  detail?: CompanyTradeDetailDto
  cacheState?: "miss" | "durable_hit" | "idempotency_hit"
  fetchedAt?: string
  requestCost?: number
  schemaVersion?: string
}

export interface ImportYetiCompanyProfileProps {
  detail: CompanyTradeDetailDto
  cacheState?: CompanyTradeDetailEnvelopeDto["cacheState"]
  fetchedAt?: string
  requestCost?: number
}
```

- [ ] **Step 1: Write a failing renderer test with every section**

Render a DTO containing overview metrics, aliases/contact data, eight suppliers, nested HS codes, logistics, unknown additional fields, and explicit zero/false values. Assert the user can reach:

```ts
expect(screen.getByText("69,664")).toBeVisible()
expect(screen.getByText("3,544 TEU")).toBeVisible()
expect(screen.getByText("Yokohama OHT")).toBeVisible()
expect(screen.getByText("4011")).toBeVisible()
expect(screen.getByText("Supplier 8")).toBeVisible()
expect(screen.getByText("近12月 0 票")).toBeVisible()
expect(screen.getByText("future_provider_fact")).toBeVisible()
expect(screen.getByText(/缓存读取不消耗 credits/)).toBeVisible()
```

Use `userEvent` to expand collapsed HS-code, supplier, and additional-field sections. Assert no callback representing refresh/BOL is invoked by expansion.

- [ ] **Step 2: Run the renderer test and observe expected failure**

```bash
AIVOYA_NODE24_BIN=/usr/local/bin DATABASE_URL="$WEB_DATABASE_URL" scripts/use-node24 npm test --workspace @aivoya/web -- --run src/components/pages/search/ImportYetiCompanyProfile.test.tsx
```

Expected: FAIL because the component and complete DTO do not exist.

- [ ] **Step 3: Add complete DTOs to the client**

Mirror the server-safe contract exactly. Use recursive JSON-safe types rather than `unknown` or `any`. Change `fetchTask3CompanyTradeDetail` to return the full envelope so cache provenance is not discarded:

```ts
export async function fetchTask3CompanyTradeDetail(
  slug: string,
  config: Task3ClientConfig = {},
): Promise<Task3ApiResponse<CompanyTradeDetailEnvelopeDto>> {
  return requestTask3Api(`/api/v1/companies/${encodeURIComponent(slug)}/trade-detail`, { method: "GET" }, config)
}
```

- [ ] **Step 4: Implement the focused renderer**

Create small internal renderers in the same file for recursive safe values and HS-code nodes. Use semantic buttons for collapsible sections, stable provider keys plus array index only where duplicate rows are possible, and text rendering only.

```tsx
function SafeValueTree({ value }: { value: SafeProviderValueDto }) {
  if (value === null) return <span>未知</span>
  if (typeof value !== "object") return <span>{String(value)}</span>
  if (Array.isArray(value)) return <ol>{value.map((item, index) => <li key={index}><SafeValueTree value={item} /></li>)}</ol>
  return <dl>{Object.entries(value).map(([key, item]) => <div key={key}><dt>{key}</dt><dd><SafeValueTree value={item} /></dd></div>)}</dl>
}
```

Do not use `dangerouslySetInnerHTML`. Use `Intl.NumberFormat` for numeric display while preserving the underlying exact number.

- [ ] **Step 5: Run renderer tests, lint, and typecheck**

```bash
AIVOYA_NODE24_BIN=/usr/local/bin DATABASE_URL="$WEB_DATABASE_URL" scripts/use-node24 npm test --workspace @aivoya/web -- --run src/components/pages/search/ImportYetiCompanyProfile.test.tsx
AIVOYA_NODE24_BIN=/usr/local/bin scripts/use-node24 npm exec --workspace @aivoya/web -- eslint src/lib/search-leads/client.ts src/components/pages/search/ImportYetiCompanyProfile.tsx src/components/pages/search/ImportYetiCompanyProfile.test.tsx
AIVOYA_NODE24_BIN=/usr/local/bin scripts/use-node24 npm run typecheck --workspace @aivoya/web
```

Expected: tests, changed-file lint, and typecheck PASS.

- [ ] **Step 6: Commit the complete renderer**

```bash
git add apps/web/src/lib/search-leads/client.ts apps/web/src/components/pages/search/ImportYetiCompanyProfile.tsx apps/web/src/components/pages/search/ImportYetiCompanyProfile.test.tsx
git commit -m "feat(web): display complete ImportYeti profiles"
```

---

### Task 5: Drawer Integration and Explicit Paid Refresh

**Files:**
- Modify: `apps/web/src/lib/search-leads/client.ts`
- Modify: `apps/web/src/components/pages/search/CompanyDrawer.tsx`
- Modify: `apps/web/src/components/pages/search/CompanyDrawer.test.tsx`
- Modify: `apps/web/src/pages/Search.tsx`

**Interfaces:**
- Consumes: the complete renderer and API refresh route.
- Produces:

```ts
export async function refreshTask3CompanyTradeDetail(
  slug: string,
  idempotencyKey: string,
  config?: Task3ClientConfig,
): Promise<Task3ApiResponse<CompanyTradeDetailEnvelopeDto>>

interface CompanyDrawerProps {
  // existing props
  loadTradeDetail?: (slug: string) => Promise<CompanyTradeDetailEnvelopeDto | null>
  refreshTradeDetail?: (slug: string, idempotencyKey: string) => Promise<CompanyTradeDetailEnvelopeDto | null>
}
```

- [ ] **Step 1: Write failing drawer behavior tests**

Add one test proving opening the drawer invokes only `loadTradeDetail` and renders the complete profile. Add another test that clicks “刷新 ImportYeti 数据”, rejects the confirmation, and proves `refreshTradeDetail` is not called; then accept confirmation and prove it is called exactly once with a non-empty idempotency key.

```ts
expect(loadTradeDetail).toHaveBeenCalledTimes(1)
expect(refreshTradeDetail).not.toHaveBeenCalled()
await user.click(screen.getByRole("button", { name: "刷新 ImportYeti 数据" }))
await user.click(screen.getByRole("button", { name: "确认消耗 1 credit 并刷新" }))
expect(refreshTradeDetail).toHaveBeenCalledTimes(1)
expect(refreshTradeDetail.mock.calls[0]?.[1]).toMatch(/^importyeti-refresh-/)
```

- [ ] **Step 2: Run drawer tests and observe expected failure**

```bash
AIVOYA_NODE24_BIN=/usr/local/bin DATABASE_URL="$WEB_DATABASE_URL" scripts/use-node24 npm test --workspace @aivoya/web -- --run src/components/pages/search/CompanyDrawer.test.tsx
```

Expected: FAIL because the complete envelope and refresh flow are not wired.

- [ ] **Step 3: Implement the refresh client**

```ts
return requestTask3Api(`/api/v1/companies/${encodeURIComponent(slug)}/trade-detail/refresh`, {
  method: "POST",
  headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
  body: JSON.stringify({ confirmPaidRefresh: true }),
}, config)
```

- [ ] **Step 4: Integrate the complete renderer and confirmation dialog**

Store the full envelope in drawer state. Replace the old compact ImportYeti markup with `ImportYetiCompanyProfile`. Use the existing shadcn `AlertDialog`; its copy must state that refresh spends one company-profile credit and that cached reopening costs zero. Generate the idempotency key only after confirmation with `crypto.randomUUID()` and retain it while the request is in flight so repeated clicks cannot create multiple refreshes.

- [ ] **Step 5: Wire Search page callbacks**

Return the full envelope from `loadTradeDetail`, add a `refreshTradeDetail` callback that delegates to the client, and pass both to `CompanyDrawer`. Keep errors mapped to `null`/error state without provider names leaking into generic search errors.

- [ ] **Step 6: Run drawer, client, and page regressions**

```bash
AIVOYA_NODE24_BIN=/usr/local/bin DATABASE_URL="$WEB_DATABASE_URL" scripts/use-node24 npm test --workspace @aivoya/web -- --run src/components/pages/search/CompanyDrawer.test.tsx src/components/pages/search/ImportYetiCompanyProfile.test.tsx src/lib/search-leads/client.test.ts
AIVOYA_NODE24_BIN=/usr/local/bin scripts/use-node24 npm exec --workspace @aivoya/web -- eslint src/pages/Search.tsx src/lib/search-leads/client.ts src/components/pages/search/CompanyDrawer.tsx src/components/pages/search/CompanyDrawer.test.tsx src/components/pages/search/ImportYetiCompanyProfile.tsx src/components/pages/search/ImportYetiCompanyProfile.test.tsx
AIVOYA_NODE24_BIN=/usr/local/bin scripts/use-node24 npm run typecheck --workspace @aivoya/web
```

Expected: PASS; opening and section expansion perform no paid refresh.

- [ ] **Step 7: Commit the drawer integration**

```bash
git add apps/web/src/lib/search-leads/client.ts apps/web/src/components/pages/search/CompanyDrawer.tsx apps/web/src/components/pages/search/CompanyDrawer.test.tsx apps/web/src/pages/Search.tsx
git commit -m "feat(web): add complete ImportYeti drawer"
```

---

### Task 6: Runbook, Full Verification, Review, and One-Credit Yokohama Acceptance

**Files:**
- Modify: `docs/backend/task-3-real-data-loop.md`
- Verify: all files changed by Tasks 1–5

**Interfaces:**
- Consumes: completed durable profile feature and local ImportYeti configuration.
- Produces: documented operating behavior, reviewed commit range, a durably cached Yokohama profile, and evidence that the second load costs zero.

- [ ] **Step 1: Update the operator runbook**

Document these exact rules:

```markdown
### ImportYeti company-profile credits

- The first uncached company open calls `GET /v1.0/company/{slug}` and persists the complete sanitized `data` object.
- Reopening the company, including after a Web restart, reads PostgreSQL and consumes zero ImportYeti credits.
- Age never triggers an automatic refresh.
- “刷新 ImportYeti 数据” requires an explicit one-credit confirmation and an idempotency key.
- Company BOL records are a separate paid dataset and are not fetched by this flow.
```

- [ ] **Step 2: Run focused server/UI tests**

```bash
AIVOYA_NODE24_BIN=/usr/local/bin DATABASE_URL="$WEB_DATABASE_URL" scripts/use-node24 npm test --workspace @aivoya/web -- --run \
  src/server/importyeti-company-profile-repository.test.ts \
  src/server/importyeti-company-profile.test.ts \
  src/server/search-leads-api.test.ts \
  src/server/search-leads-runtime.test.ts \
  src/components/pages/search/ImportYetiCompanyProfile.test.tsx \
  src/components/pages/search/CompanyDrawer.test.tsx \
  src/lib/search-leads/client.test.ts \
  vite.config.test.ts
```

Expected: all focused files PASS.

- [ ] **Step 3: Validate migration, lint, typecheck, build, and diff**

```bash
AIVOYA_NODE24_BIN=/usr/local/bin DATABASE_URL="$WEB_DATABASE_URL" scripts/use-node24 npm exec --workspace @aivoya/web -- prisma validate
AIVOYA_NODE24_BIN=/usr/local/bin scripts/use-node24 npm exec --workspace @aivoya/web -- eslint \
  src/server/importyeti-company-profile-repository.ts \
  src/server/importyeti-company-profile-prisma-repository.ts \
  src/server/importyeti-company-profile.ts \
  src/server/search-leads-api.ts \
  src/server/search-leads-runtime.ts \
  src/lib/search-leads/client.ts \
  src/components/pages/search/ImportYetiCompanyProfile.tsx \
  src/components/pages/search/CompanyDrawer.tsx \
  src/pages/Search.tsx
AIVOYA_NODE24_BIN=/usr/local/bin scripts/use-node24 npm run typecheck --workspace @aivoya/web
AIVOYA_NODE24_BIN=/usr/local/bin DATABASE_URL="$WEB_DATABASE_URL" scripts/use-node24 npm run build --workspace @aivoya/web
git diff --check
git status --short --branch
```

Expected: all scoped checks PASS and only intended files are modified.

- [ ] **Step 4: Run repository-wide Web tests and lint**

```bash
AIVOYA_NODE24_BIN=/usr/local/bin DATABASE_URL="$WEB_DATABASE_URL" scripts/use-node24 npm test --workspace @aivoya/web
AIVOYA_NODE24_BIN=/usr/local/bin scripts/use-node24 npm run lint --workspace @aivoya/web
```

Record exact failures. Compare them with the known `origin/main` baseline; fix every regression introduced by this branch and report unrelated baseline failures honestly.

- [ ] **Step 5: Request read-only code review**

Dispatch one reviewer against the pre-feature base and current HEAD. Require review of tenant isolation, payload sanitization, cache/refresh credit semantics, migration safety, complete field preservation, UI accessibility, and tests. Resolve every Critical and Important finding with a new failing test before code changes.

- [ ] **Step 6: Commit runbook and review fixes**

```bash
git add docs/backend/task-3-real-data-loop.md apps/web
git commit -m "docs(web): document durable ImportYeti profiles"
```

If review fixes were committed separately, do not rewrite reviewed history.

- [ ] **Step 7: Deploy the additive migration to the local Web database**

Resolve and display only the target database host/name, never credentials. Then run:

```bash
AIVOYA_NODE24_BIN=/usr/local/bin DATABASE_URL="$WEB_DATABASE_DIRECT_URL" scripts/use-node24 npm exec --workspace @aivoya/web -- prisma migrate deploy
```

Verify `ImportYetiCompanyProfile` exists and the current tenant has zero Yokohama rows before the acceptance request.

- [ ] **Step 8: Restart the Web server with the fixed relative API base**

Keep the current local provider key server-side and launch with:

```bash
env AIVOYA_NODE24_BIN=/usr/local/bin \
  COMPANY_DISCOVERY_PROVIDER=importyeti \
  DATABASE_URL="$WEB_DATABASE_URL" \
  VITE_API_BASE_URL= \
  scripts/use-node24 npm run dev --workspace @aivoya/web -- --host 127.0.0.1 --port 5173
```

Do not run a search.

- [ ] **Step 9: Perform the authorized one-credit Yokohama fetch**

Read the existing provider balance without `refresh=true`. Confirm the durable table still has no Yokohama row. Make exactly one request:

```bash
curl --fail-with-body http://127.0.0.1:5173/api/v1/companies/yokohama-off-highway-tires-america/trade-detail > /tmp/yokohama-importyeti-profile.json
```

Verify `cacheState` is `miss`, `requestCost` is `1` when provider-reported, the durable row exists, and every safe top-level `data` field is represented in a typed section or `additionalFields`. Never print secrets or account balance into logs.

- [ ] **Step 10: Prove restart durability and zero additional credits**

Restart Vite, replace provider fetch with normal live configuration, and issue the same GET once. Verify `cacheState` is `durable_hit`, usage credits are `0`, and no ImportYeti HTTP request was recorded. Compare the provider balance to the post-first-fetch captured balance without forcing a paid balance refresh.

- [ ] **Step 11: Verify Yokohama visually**

Open the existing cached `tire distributor` search, select Yokohama, and verify all populated sections, complete suppliers, recursive HS codes, additional fields, cache/freshness messaging, and explicit refresh confirmation. Do not click paid refresh or any BOL action.

- [ ] **Step 12: Final branch state check**

```bash
git status --short --branch
git log --oneline origin/main..HEAD
git diff --check origin/main..HEAD
```

Expected: clean branch, reviewed commits only, no `.env`, local database, generated assets, session files, or secrets tracked.
