# Manual Customer Main Integration Implementation Plan

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已转发到26，不要按旧 PATH 强制切回24。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Port the completed tenant-owned manual company/contact lead workflow onto current `main`'s npm-workspace, NestJS, PostgreSQL/RLS, shared-contract, and authenticated-client architecture without importing the obsolete Vite/SQLite server or changing the established UI aesthetic.

**Architecture:** Add canonical lead contracts, six tenant-scoped PostgreSQL tables, and transaction-client stores in shared packages. Expose authenticated guarded Nest routes and a typed API client, then wire the existing Leads page to that durable API while retaining the current Vite-only search/import/verification routes until their backend migration is separately available. The completed branch `agent/native-whatsapp-worker` is behavioral reference only; never merge or cherry-pick its root-layout commits.

**Tech Stack:** Node 24, npm 11 workspaces, TypeScript, Zod, Prisma 7/PostgreSQL 16, NestJS, React 19, Vitest, Testing Library, Testcontainers.

## Global Constraints

- Work only in `/Users/winstonsu/aivoya-pro/.worktrees/manual-customer-main-integration` on `agent/manual-customer-main-integration`, based on `origin/main` commit `0d1a22b`.
- Do not modify `main`, the parent checkout's unresolved merge, or `agent/native-whatsapp-worker`.
- Preserve current `apps/web` layout, styles, navigation, table, filters, search/import/verify behavior, WhatsApp, email, Worker, provider, and campaign code.
- Use `lead.read` for reads and `lead.manage` for manual create/merge; derive tenant and actor only from authenticated request context.
- Every lead table carries `tenant_id`; every relationship and store mutation is tenant constrained; enable and force PostgreSQL RLS.
- Manual create is one atomic transaction covering source, company, contact, evidence, lead, initial history, idempotency, and audit.
- New records use UUIDs, stage `NEW`, verification `UNKNOWN`, confidence `58`, provider `manual`, operation `manual_customer_entry`, and license `Customer submitted business contact data; tenant-internal use only.`
- Structured input requires company name and primary contact full name. Keep strict temporary flat-body compatibility for the current Search/CSV workflow, with omitted contact normalized to `联系人待确认` and schemeless legacy websites normalized to HTTPS.
- Validation limits: company/contact names 160; title/category/country/state/city/phone 120; email 254; address 500; URL 2048. URLs allow only HTTP(S); email domains must use conservative DNS-compatible labels.
- Browser fields for tenant, actor, stage, scores, verification, source/evidence IDs, and persistence IDs are rejected by strict schemas.
- Company identity: domain when available, otherwise normalized name/country; missing country is compatible, conflicting non-empty countries are not. Contact identity: tenant-wide email when available, otherwise company/name/phone; missing phone is compatible, conflicting non-empty phones are not. Ambiguous bridges and cross-company email collisions return sanitized 409 and roll back.
- Duplicate saves merge only non-empty company/contact fields, append source/evidence, and preserve lead stage, verification, scores, original creator, and history.
- Concurrent equivalent or identifier-enrichment requests converge to one graph through transaction-level advisory locks, tenant-scoped candidate resolution, and database uniqueness.
- POST requires `Idempotency-Key`; exact replay is returned through `IdempotentCommandService`, while key reuse with different input fails using existing semantics.
- No external provider calls and no synthetic fixtures in configured development/production databases.
- The baseline root `npm test` has two pre-existing environment failures: Docker CLI unavailable and default historical `feat/phase-0-core-foundation` security ref absent. After `npm run build`, all workspace suites pass. Do not disguise these baseline facts.

---

### Task 1: Canonical contracts, PostgreSQL schema, and atomic lead stores

**Files:**
- Create: `packages/contracts/src/lead-intelligence.ts`
- Create: `packages/contracts/src/__tests__/lead-intelligence-contracts.test.ts`
- Modify: `packages/contracts/src/index.ts`
- Modify: `packages/database/prisma/schema.prisma`
- Create: `packages/database/prisma/migrations/20260804180000_manual_customer_leads/migration.sql`
- Create: `packages/database/src/leads/lead-types.ts`
- Create: `packages/database/src/leads/lead-directory-store.ts`
- Create: `packages/database/src/leads/lead-store.ts`
- Create: `packages/database/src/leads/lead-directory-store.integration.test.ts`
- Create: `packages/database/src/leads/lead-store.integration.test.ts`
- Create: `packages/database/src/manual-leads-schema.test.ts`
- Create: `packages/database/src/manual-leads-schema.integration.test.ts`
- Modify: `packages/database/src/index.ts`

**Interfaces:**
- Produce strict Zod schemas and inferred types:

```ts
manualCustomerCompanySchema
manualCustomerContactSchema
manualCustomerRequestSchema
legacyFlatLeadRequestSchema
leadCreateRequestSchema // union of the two strict shapes
leadStageSchema // NEW, CONTACTED, ENGAGED, QUALIFIED, CONVERTED, LOST
leadVerificationStatusSchema // UNKNOWN, PENDING, VERIFIED, RISKY, INVALID
leadCompanyViewSchema
leadContactViewSchema
leadEvidenceViewSchema
leadStageHistoryViewSchema
leadViewSchema
leadPageSchema
saveManualCustomerResponseSchema // { lead, duplicate }
```

- `leadViewSchema` contains `{ id, stage, verificationStatus, scores: { credibility, maturity, priority, reasons }, createdById, createdAt, updatedAt, company, contact, evidence, history }` with UUID IDs and ISO timestamps.
- Produce `LeadDirectoryStore` for candidate resolution and non-empty directory merges, and `LeadStore` for list/get/save within a caller-owned `Prisma.TransactionClient`.
- `LeadStore.saveManualCustomer(tx, context, input)` returns `{ lead, duplicate }` and never opens a nested Prisma client/transaction.

- [ ] **Step 1: Write strict contract tests**

Add literal tests proving the structured shape, flat compatibility shape, exact length boundaries, server-owned-field rejection, URL protocol rules, DNS email rules, enum/view parsing, and malformed response rejection.

- [ ] **Step 2: Run contract RED**

```bash
npm test --workspace @aivoya/contracts -- --run src/__tests__/lead-intelligence-contracts.test.ts
```

Expected: FAIL because the module and exports do not exist.

- [ ] **Step 3: Implement contracts and export them**

Use `z.strictObject`, normalize only through explicit transforms, retain full country names, and keep request input types distinct from canonical output DTOs.

- [ ] **Step 4: Write schema-shape and migration-policy RED tests**

Statically assert six models/tables, enums, composite tenant keys/FKs, unique/index definitions, confidence checks, `SET ROLE aivoya_owner`, runtime grants, forced RLS policies using `app_private.current_tenant_id()`, and append-only evidence/history triggers.

- [ ] **Step 5: Implement Prisma models and forward-only SQL migration**

Create `LeadCompany`, `LeadContact`, `Lead`, `LeadSource`, `LeadEvidence`, and `LeadStageHistory`. Store normalized domain/name/country/email/phone columns. Add tenant/domain and tenant/email unique indexes, fallback identity indexes using PostgreSQL `NULLS NOT DISTINCT`, and active lead company/contact uniqueness. Add composite foreign keys so contact/lead/evidence/history cannot cross tenants or mismatch company/contact ownership.

- [ ] **Step 6: Write store RED integration tests**

Using the existing PostgreSQL 16 fixture, cover one five-record-plus-history graph, rollback, restart durability, forced RLS, cross-tenant invisibility and FK rejection, forward/reverse missing domain/country/email/phone transitions, non-merge for conflicting populated country/phone, manual-versus-preseeded compatible graph convergence, ambiguous bridge rollback, cross-company email conflict, state/provenance preservation, concurrency convergence, and tenant-scoped mutations.

- [ ] **Step 7: Implement normalized identity helpers and stores**

Acquire transaction advisory locks in stable company-then-contact order, resolve all compatible tenant candidates, fail when more than one candidate remains, update candidates with tenant predicates and affected-row assertions, create append-only source/evidence rows on every successful command, and create stage history only for a new lead.

Use the completed deterministic score formula:

```ts
credibility = clamp(30 + website*15 + companyPhone*10 + contactEmail*15 + verifiedEmail*15 + min(15, evidenceCount*5))
maturity = clamp(35 + category*15 + procurementRoleTitle*20)
priority = round(credibility*0.55 + maturity*0.45)
```

- [ ] **Step 8: Verify and commit Task 1**

```bash
npm test --workspace @aivoya/contracts -- --run src/__tests__/lead-intelligence-contracts.test.ts
npm test --workspace @aivoya/database -- --run src/manual-leads-schema.test.ts
npm run db:generate
npm run db:validate
npm run typecheck --workspace @aivoya/contracts
npm run typecheck --workspace @aivoya/database
npm run lint --workspace @aivoya/contracts
npm run lint --workspace @aivoya/database
git diff --check
```

When Docker is available, also run the three new database integration files. Commit `feat(leads): add tenant-scoped manual lead storage`.

---

### Task 2: Guarded Nest lead API and typed authenticated client

**Files:**
- Create: `packages/api-client/src/lead-intelligence.ts`
- Create: `packages/api-client/src/lead-intelligence.test.ts`
- Modify: `packages/api-client/src/index.ts`
- Create: `apps/api/src/lead-intelligence/lead-intelligence.module.ts`
- Create: `apps/api/src/lead-intelligence/leads.controller.ts`
- Create: `apps/api/src/lead-intelligence/leads.service.ts`
- Create: `apps/api/src/lead-intelligence/leads.errors.ts`
- Create: `apps/api/src/lead-intelligence/leads.controller.test.ts`
- Create: `apps/api/src/lead-intelligence/leads.e2e.test.ts`
- Modify: `apps/api/src/app.module.ts`
- Modify: `apps/api/src/app.module.test.ts`

**Interfaces:**

```ts
interface LeadIntelligenceClient {
  list(query?: { cursor?: string; limit?: number }, options?: RequestControlOptions): Promise<LeadPage>
  get(id: string, options?: RequestControlOptions): Promise<LeadView>
  saveManual(body: LeadCreateRequest, options: CommandOptions): Promise<SaveManualCustomerResponse>
}
```

- Routes use the global `/api/v1` prefix: `GET /leads`, `GET /leads/:id`, `POST /leads`.
- The controller guard chain is `SessionAuthGuard`, `AuthenticatedRequestContextGuard`, `TenantGuard`, `PermissionGuard`; reads require `lead.read`, POST requires `lead.manage`.

- [ ] **Step 1: Write typed client RED tests**

Assert authenticated package-client calls, cursor query encoding, UUID path encoding, exact structured/flat bodies, required idempotency key, signal forwarding, and response schema rejection.

- [ ] **Step 2: Implement and export `createLeadIntelligenceClient`**

Build only on `ApiClient`, `appendQuery`, and `requestWithBody`; do not duplicate fetch/error parsing.

- [ ] **Step 3: Write controller/module RED tests**

Assert route registration, exact guard order, permission metadata, strict 400 validation, UUID parsing, POST 201/200 status selection, idempotency replay header, sanitized 409 mapping, and `AppModule` production inclusion.

- [ ] **Step 4: Implement service/controller/module**

The service calls `withTenantTransaction` for reads and `IdempotentCommandService.execute` for POST. It derives `{tenantId, actorId, requestId}` from `AuthContext`, calls `LeadStore`, appends one audit event, and maps only known store errors to stable public errors.

- [ ] **Step 5: Write authenticated E2E RED tests**

Using repository E2E patterns, prove login/session, permission denial, actor spoof rejection, tenant separation, 201/200, replay/key reuse, restart durability, and no raw Prisma/database messages.

- [ ] **Step 6: Verify and commit Task 2**

```bash
npm test --workspace @aivoya/api-client -- --run src/lead-intelligence.test.ts
npm test --workspace @aivoya/api -- --run src/lead-intelligence/leads.controller.test.ts src/app.module.test.ts
npm run typecheck --workspace @aivoya/api-client
npm run typecheck --workspace @aivoya/api
npm run lint --workspace @aivoya/api-client
npm run lint --workspace @aivoya/api
git diff --check
```

When Docker is available, run `leads.e2e.test.ts`. Commit `feat(api): expose durable manual leads`.

---

### Task 3: Port the existing-style Leads Pool dialog onto the durable API

**Files:**
- Modify: `apps/web/package.json`
- Modify: `package-lock.json`
- Modify: `apps/web/src/lib/search-leads/client.ts`
- Modify: `apps/web/src/lib/search-leads/client.test.ts`
- Modify: `apps/web/src/components/pages/leads/leads-data.ts`
- Modify: `apps/web/src/components/pages/leads/task3-leads-adapter.ts`
- Modify: `apps/web/src/components/pages/leads/task3-leads-adapter.test.ts`
- Create: `apps/web/src/components/pages/leads/persisted-leads.ts`
- Create: `apps/web/src/components/pages/leads/persisted-leads.test.ts`
- Create: `apps/web/src/components/pages/leads/ManualCustomerDialog.tsx`
- Create: `apps/web/src/components/pages/leads/ManualCustomerDialog.test.tsx`
- Modify: `apps/web/src/pages/Leads.tsx`
- Create: `apps/web/src/pages/Leads.test.tsx`

**Interfaces:**
- Use `@aivoya/api-client` and `@aivoya/contracts` for durable `list` and `saveManual` calls with `credentials: include`.
- Retain `Task3ClientConfig`, search job, verify, batch, stage, and CSV/search flat helpers for the still-local Vite endpoints. Do not route durable list/manual saves through Vite middleware.
- Keep `mergePersistedLeads` and `upsertPersistedLead` pure.

- [ ] **Step 1: Add Testing Library dependencies only to the web workspace**

```bash
npm install -D -w @aivoya/web @testing-library/react@^16.3.2 jsdom@^28.1.0
```

Do not copy the old root package or lockfile.

- [ ] **Step 2: Write durable client/adapter/merge RED tests**

Assert configured API base normalization includes `/api/v1` exactly once, credentials/idempotency through the package client, abort forwarding, manual evidence mapping, search mapping preservation, immutable merge ordering, stale-local protection, saved upsert ordering, and live-country uniqueness.

- [ ] **Step 3: Implement the durable client seam and pure mapping helpers**

Keep the existing Search/CSV APIs unchanged. Manual evidence maps to source `手动添加`, stage `新发现`, pending verification tuple, activity `手动添加客户 · 刚刚`, and timeline `手动添加客户入池`.

- [ ] **Step 4: Write dialog and page RED tests**

Assert exactly one outlined `添加客户`/`UserPlus` action immediately before `导入 CSV`; exact approved fields/sections; no layout/navigation changes; validation; single-flight `保存中…`; failure preservation; new/duplicate toasts; close/unmount rejection fencing; one mount list; stale mount response protection; latest saved row pin/page-one reset/sort clear; and arbitrary persisted country filtering.

- [ ] **Step 5: Port the reviewed dialog and Leads integration**

Use the feature branch commits `81b4c42`, `644b685`, `89602e6`, `1c4bfa5`, and `1d24539` only as hunk-level reference. Preserve current main's CSV BOM literal `\uFEFF`. Do not replace current files wholesale.

- [ ] **Step 6: Verify and commit Task 3**

```bash
npm test --workspace @aivoya/web -- --run \
  src/lib/search-leads/client.test.ts \
  src/components/pages/leads/task3-leads-adapter.test.ts \
  src/components/pages/leads/persisted-leads.test.ts \
  src/components/pages/leads/ManualCustomerDialog.test.tsx \
  src/pages/Leads.test.tsx
npm test --workspace @aivoya/web -- --run \
  src/components/pages/leads/pagination.test.ts \
  src/components/pages/leads/voya-lead-library.test.ts
npm run typecheck --workspace @aivoya/web
npm run lint --workspace @aivoya/web
npm run build --workspace @aivoya/web
git diff --check
```

Commit `feat(web): add durable manual customers`.

---

### Task 4: Migration proof, complete regression, and production integration readiness

**Files:**
- Modify only files from Tasks 1–3 if verification proves a mismatch.
- Create: `.superpowers/sdd/2026-08-04-manual-customer-main-integration/task-4-report.md` (ignored evidence artifact).

- [ ] **Step 1: Run fresh and upgrade migration proofs on PostgreSQL 16**

With Docker/Testcontainers available, deploy all migrations to a fresh fixture and an existing pre-feature fixture. Confirm RLS/policies/grants/indexes/triggers through catalog queries without printing customer content.

- [ ] **Step 2: Run the complete feature integration suite**

Run database stores, API E2E, contracts, client, and web page/dialog suites. Prove process-restart durability and two-tenant isolation with synthetic records only.

- [ ] **Step 3: Run monorepo quality gates in dependency order**

```bash
npm run build
npm run test --workspaces --if-present
npm run lint
npm run typecheck
npm run db:validate
git diff --check
git status --short
```

Also run `npm test`; record the known Docker/default-security-ref baseline failures separately if they remain identical. Do not call a changed failure pre-existing.

- [ ] **Step 4: Review production configuration boundary**

Confirm `VITE_API_BASE_URL` targets the authenticated API base, no Vite middleware owns durable list/manual save calls, cookies are included, POST idempotency keys are generated per submission, no development actor fallback exists, and no provider is called.

- [ ] **Step 5: Commit verification evidence if tracked production fixes were needed**

Use `chore: verify manual customer main integration`. Otherwise leave evidence only in the ignored SDD report.
