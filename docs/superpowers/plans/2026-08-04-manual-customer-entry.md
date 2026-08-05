# Manual Customer Entry Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an existing-style `添加客户` flow that durably saves one tenant-visible company and one primary contact, deduplicates safely, and reloads the record into the Leads Pool after a runtime restart.

**Architecture:** Scope the existing Search/Leads repository per resolved request actor, add a complete Prisma implementation for durable search and lead records, and expose one atomic manual-customer persistence operation through the existing `POST /api/v1/leads` route. The Leads page loads persisted records on mount and uses a focused dialog that reuses current Aivoya UI primitives without changing the surrounding layout.

**Tech Stack:** TypeScript 5.9, React 19, Prisma 7 with SQLite, Vite 7, Vitest 4, Testing Library, existing shadcn/Radix UI primitives, Sonner.

## Global Constraints

- Preserve the current sidebar, Leads Pool page structure, table layout, filters, pagination, header styling, and existing actions.
- Add exactly one outlined `添加客户` header action beside `导入 CSV` and one matching dialog.
- The new structured manual-entry flow creates one company plus one primary contact; both names are required and all other approved fields are optional. The legacy flat lead-creation body retains its existing optional-contact behavior for compatibility.
- Persist Company, Contact, SearchSource, LeadEvidence, and Lead atomically in SQLite.
- Manual records are visible to all authorized users in the resolved tenant and never to another tenant.
- `createdByUserId` is server-derived audit data and does not restrict same-tenant visibility.
- Deduplicate companies by normalized domain, otherwise normalized name plus country; deduplicate contacts by normalized email, otherwise company plus normalized name and phone.
- A duplicate fills or replaces only non-empty submitted company/contact fields and never resets lead stage, verification, scores, campaign state, or history.
- New records use stage `new`, verification `unknown`, manual provenance, and the UI label `手动添加`.
- Existing flat lead creation, CSV import, search, verification, stage mutation, email, WhatsApp, Unibox, and campaigns must remain compatible.
- Production with `DATABASE_URL` uses Prisma persistence; in-memory persistence remains an explicit test/development fallback.
- Tests use fake actors, controlled HTTP, and temporary SQLite only. Never contact an enrichment provider, email provider, or WhatsApp.

---

### Task 1: Add tenant-scoped durable Leads persistence

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/20260804143000_manual_customer_audit/migration.sql`
- Create: `src/server/search-leads-prisma-repository.ts`
- Create: `src/server/search-leads-prisma-repository.test.ts`
- Modify: `src/server/search-leads-api.ts`
- Modify: `src/server/search-leads-runtime.ts`
- Modify: `src/server/search-leads-runtime.test.ts`
- Modify: `vite.config.ts`
- Modify: `vite.config.test.ts`

**Interfaces:**
- Extend `LeadRecord` with `createdByUserId?: string`.
- Add:

```ts
export interface SearchLeadsRepositoryFactory {
  forTenant(tenantId: string): SearchLeadsRepository
}

export function createInMemorySearchLeadsRepositoryFactory(): SearchLeadsRepositoryFactory

export function createPrismaSearchLeadsRepositoryFactory(
  client?: PrismaClient,
): SearchLeadsRepositoryFactory
```

- Extend `SearchLeadsServerContext` with `actor: RequestActor`.
- Extend `SearchLeadsRuntimeOptions` with:

```ts
actorResolver?: ActorResolver
repositoryFactory?: SearchLeadsRepositoryFactory
```

- Runtime resolution order: explicit `repositoryFactory`; otherwise Prisma when injected by Vite with `DATABASE_URL`; otherwise one stable in-memory factory.

- [ ] **Step 1: Write the failing migration and projection tests**

In `src/server/search-leads-prisma-repository.test.ts`, create a temporary SQLite database by applying all migrations. Seed a legacy Lead before the new migration in an upgrade-path fixture and assert after migration:

```ts
expect(await prisma.lead.findUniqueOrThrow({ where: { id: "legacy-lead" } })).toMatchObject({
  createdByUserId: null,
})
```

Also assert the schema contains `Lead_tenantId_createdByUserId_idx`.

- [ ] **Step 2: Run RED for the missing schema field**

Run:

```bash
npm test -- src/server/search-leads-prisma-repository.test.ts
```

Expected: FAIL because `createdByUserId` and its migration/index do not exist.

- [ ] **Step 3: Add the forward-only migration and generated type**

Add to `Lead`:

```prisma
createdByUserId String?

@@index([tenantId, createdByUserId])
```

The migration must contain only:

```sql
ALTER TABLE "Lead" ADD COLUMN "createdByUserId" TEXT;
CREATE INDEX "Lead_tenantId_createdByUserId_idx"
ON "Lead"("tenantId", "createdByUserId");
```

Run `npx prisma generate` and project the nullable value as `undefined` in `LeadRecord` when absent.

- [ ] **Step 4: Write failing tenant-factory repository tests**

Using one temporary database and one factory, prove:

```ts
const tenantA = factory.forTenant("tenant-a")
const tenantB = factory.forTenant("tenant-b")

await seedCompleteSearchAndLeadGraph(tenantA)

expect(await tenantA.listLeads()).toHaveLength(1)
expect(await tenantB.listLeads()).toEqual([])
expect(await tenantB.getLead("lead-a")).toBeNull()
expect(await tenantB.updateLeadStage("lead-a", "qualified", NOW)).toBeNull()
```

Cover every current repository family with a literal tenant-isolation assertion: jobs/idempotency/cache, sources, companies, contacts, leads/evidence, usage, verification, and stage history.

- [ ] **Step 5: Run RED for the missing Prisma factory**

Run the repository test file. Expected: FAIL because `createPrismaSearchLeadsRepositoryFactory` does not exist.

- [ ] **Step 6: Implement the complete Prisma repository factory**

Implement every existing `SearchLeadsRepository` method in `src/server/search-leads-prisma-repository.ts`. Bake `tenantId` into the repository returned by `forTenant()` and include it in every Prisma `where`, `create`, `updateMany`, and composite-unique input.

Use explicit row mappers:

```ts
function toLeadRecord(row: LeadRow): LeadRecord {
  return {
    id: row.id,
    companyId: row.companyId,
    contactId: row.contactId ?? undefined,
    stage: parseLeadStage(row.stage),
    sourceIds: stringArray(row.sourceIds),
    evidenceIds: stringArray(row.evidenceIds),
    scores: parseLeadScores(row.scores),
    verificationStatus: parseVerificationStatus(row.verificationStatus),
    createdByUserId: row.createdByUserId ?? undefined,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}
```

Never fetch a row by bare ID and then check tenant in application code. Tenant belongs in the database predicate.

- [ ] **Step 7: Add a stable in-memory tenant factory**

Refactor the current in-memory constructor so existing tests can still request one repository while runtime can request isolated tenant repositories:

```ts
export function createInMemorySearchLeadsRepositoryFactory(): SearchLeadsRepositoryFactory {
  const repositories = new Map<string, SearchLeadsRepository>()
  return {
    forTenant(tenantId) {
      const existing = repositories.get(tenantId)
      if (existing) return existing
      const created = createInMemorySearchLeadsRepository()
      repositories.set(tenantId, created)
      return created
    },
  }
}
```

Keep `createInMemorySearchLeadsRepository()` exported for focused API tests.

- [ ] **Step 8: Write failing actor/runtime tests**

In `search-leads-runtime.test.ts`, use two request actors and one repository factory. Assert two requests select different repositories and an actor-resolution rejection returns the existing sanitized server response without calling a repository.

In `vite.config.test.ts`, assert `DATABASE_URL` composition injects the Prisma factory and the existing development actor resolver; without `DATABASE_URL`, the runtime receives an in-memory factory.

- [ ] **Step 9: Implement actor-aware runtime composition**

Resolve actor before creating the request context:

```ts
async handle(request) {
  const actor = await actorResolver.resolve(request)
  return handleSearchLeadsApiRequest(request, createSearchLeadsServerContext({
    actor,
    env: options.env,
    fetch: options.fetch,
    now: options.now,
    repository: repositoryFactory.forTenant(actor.tenantId),
  }))
}
```

Vite creates the Prisma factory once, not once per request. Reuse the current `legacyActor`/development actor configuration instead of adding new environment variables.

- [ ] **Step 10: Verify and commit Task 1**

Run:

```bash
npx prisma generate
npm test -- src/server/search-leads-prisma-repository.test.ts src/server/search-leads-runtime.test.ts vite.config.test.ts src/server/search-leads-api.test.ts
npm run build
git diff --check
```

Commit:

```bash
git add prisma/schema.prisma prisma/migrations/20260804143000_manual_customer_audit/migration.sql src/server/search-leads-api.ts src/server/search-leads-prisma-repository.ts src/server/search-leads-prisma-repository.test.ts src/server/search-leads-runtime.ts src/server/search-leads-runtime.test.ts vite.config.ts vite.config.test.ts
git commit -m "feat: persist tenant leads with Prisma"
```

---

### Task 2: Create one manual company/contact/lead transaction

**Files:**
- Modify: `src/server/search-leads-api.ts`
- Modify: `src/server/search-leads-api.test.ts`
- Modify: `src/server/search-leads-prisma-repository.ts`
- Modify: `src/server/search-leads-prisma-repository.test.ts`

**Interfaces:**
- Add:

```ts
export interface ManualCustomerInput {
  company: {
    name: string
    website?: string
    category?: string
    country?: string
    state?: string
    city?: string
    address?: string
    phone?: string
  }
  contact: {
    fullName: string
    title?: string
    email?: string
    phone?: string
    linkedinUrl?: string
  }
}

export interface SaveManualCustomerInput {
  actor: RequestActor
  customer: ManualCustomerInput
  source: SearchSource
  evidence: Omit<LeadEvidence, "companyId" | "contactId" | "leadId">
  createdAt: string
}

export interface SaveManualCustomerResult {
  lead: LeadRecord & {
    company: CompanyRecord
    contact: ContactRecord
    evidence: LeadEvidence[]
  }
  duplicate: boolean
}
```

- Add `saveManualCustomer(input: SaveManualCustomerInput): Promise<SaveManualCustomerResult>` to `SearchLeadsRepository`.
- `POST /api/v1/leads` supports the structured input above and retains compatibility with the current flat `Task3LeadInput` by normalizing it into the same service input.

- [ ] **Step 1: Write failing validation/allowlist API tests**

Use literal structured bodies and assert:

- company name and contact full name are required after trimming;
- email must be a plausible business email;
- website and LinkedIn permit only `http:` and `https:`;
- name limit is 160 characters, title/category/country/state/city/phone limit is 120, email limit is 254, address limit is 500, and URL limit is 2,048;
- body fields `tenantId`, `createdByUserId`, `stage`, `scores`, `verificationStatus`, `sourceIds`, and `evidenceIds` do not affect persisted input;
- error response is `400`, category `validation_failed`, and contains no Prisma/provider detail;
- the current flat body remains accepted.

Example assertion:

```ts
expect(repository.saveManualCustomer).toHaveBeenCalledWith(expect.objectContaining({
  actor: { tenantId: "tenant-a", userId: "sales-a", role: "sales" },
  customer: {
    company: { name: "Nordwind Automotive GmbH", website: "https://nordwind.example" },
    contact: { fullName: "Jan Becker", email: "jan@nordwind.example" },
  },
}))
```

- [ ] **Step 2: Run RED for structured validation**

Run:

```bash
npm test -- src/server/search-leads-api.test.ts -t "manual customer"
```

Expected: FAIL because the handler currently accepts only the flat CSV-shaped body and has no actor-aware transaction.

- [ ] **Step 3: Implement one normalization/validation boundary**

Add pure helpers in `search-leads-api.ts`:

```ts
function parseManualCustomerBody(value: unknown): ManualCustomerInput
function normalizeOptionalUrl(value: unknown, field: string): string | undefined
function normalizeBusinessEmail(value: unknown): string | undefined
function boundedString(value: unknown, field: string, max: number, required?: boolean): string | undefined
```

Throw one internal `ManualCustomerValidationError(field, message)` and translate only that class into the sanitized 400 response. Do not catch repository failures as validation errors.

- [ ] **Step 4: Write failing atomic persistence and deduplication tests**

Against real temporary SQLite, prove:

1. one request creates exactly one source, company, contact, evidence, and lead;
2. `createdByUserId` equals the actor user ID;
3. the returned expanded record contains the committed company/contact/evidence;
4. a forced exception before the final Lead write rolls back every row;
5. equal normalized domains merge the company;
6. without domains, equal normalized company name plus country merges;
7. equal normalized emails merge the contact;
8. without email, company plus normalized name and phone merges;
9. duplicate merge keeps the original stage, verification status, scores, and creator while appending unique source/evidence IDs;
10. two concurrent equivalent requests converge to one company, contact, and lead;
11. tenant B receives independent records and cannot observe tenant A's duplicate.

- [ ] **Step 5: Run RED for the missing transaction**

Run:

```bash
npm test -- src/server/search-leads-prisma-repository.test.ts -t "manual customer"
```

Expected: FAIL because `saveManualCustomer` does not exist.

- [ ] **Step 6: Implement deterministic tenant-scoped keys**

Use these normalized keys inside the repository:

```ts
const companyKey = domain
  ? `domain:${domain}`
  : `name-country:${normalizeName(name)}:${normalizeName(country ?? "")}`

const contactKey = email
  ? `email:${email.toLowerCase()}`
  : `company-name-phone:${company.id}:${normalizeName(fullName)}:${normalizePhone(phone ?? "")}`

const leadKey = `company-contact:${company.id}:${contact.id}`
```

Every database unique lookup uses the existing tenant composite keys. Do not expose these keys in the response.

- [ ] **Step 7: Implement the Prisma transaction**

Run the complete operation inside one Prisma interactive transaction passed to `client.$transaction`:

- create a unique manual SearchSource using `crypto.randomUUID()`;
- find/upsert Company by tenant/dedupKey and update only submitted non-empty fields;
- find/upsert Contact by tenant/dedupKey and update only submitted non-empty fields;
- read an existing Lead before upsert to compute `duplicate` and preserve stateful fields;
- create LeadEvidence with provider `manual`, confidence `0.58`, and license `User provided business contact; tenant is responsible for source permission.`;
- create or update Lead with unique source/evidence ID arrays;
- on new Lead only, set stage `new`, verification `unknown`, scores from `scoreLeadCandidate`, and `createdByUserId` from the actor;
- return the expanded row from inside the transaction.

Handle SQLite/Prisma unique races by retrying the entire transaction once only for the known unique-write conflict code. All other errors propagate.

- [ ] **Step 8: Implement the in-memory transaction contract**

Make `createInMemorySearchLeadsRepository()` support the same method and return shape. Stage all changes in cloned maps and swap them into the repository only after the operation succeeds, so forced-test failure has atomic semantics.

- [ ] **Step 9: Route structured and legacy requests through the transaction**

`handleCreateLead` derives provenance:

```ts
const source: SearchSource = {
  id: `source-manual-${crypto.randomUUID()}`,
  providerId: "manual",
  operation: "manual_customer_entry",
  mode: "manual",
  status: "completed",
  capturedAt: context.now(),
  license: "User provided business contact; tenant is responsible for source permission.",
}
```

Return `201` for `duplicate: false` and `200` for `duplicate: true`. Preserve the existing response envelope.

- [ ] **Step 10: Verify and commit Task 2**

Run:

```bash
npm test -- src/server/search-leads-api.test.ts src/server/search-leads-prisma-repository.test.ts
npm test -- src/server/search-leads-runtime.test.ts src/server/search-leads-api.test.ts
npm run build
git diff --check
```

Commit:

```bash
git add src/server/search-leads-api.ts src/server/search-leads-api.test.ts src/server/search-leads-prisma-repository.ts src/server/search-leads-prisma-repository.test.ts
git commit -m "feat: save manual customers atomically"
```

---

### Task 3: Load and map durable manual leads without stale overwrites

**Files:**
- Modify: `src/lib/search-leads/client.ts`
- Modify: `src/lib/search-leads/client.test.ts`
- Modify: `src/components/pages/leads/leads-data.ts`
- Modify: `src/components/pages/leads/task3-leads-adapter.ts`
- Modify: `src/components/pages/leads/task3-leads-adapter.test.ts`
- Create: `src/components/pages/leads/persisted-leads.ts`
- Create: `src/components/pages/leads/persisted-leads.test.ts`
- Modify: `src/pages/Leads.tsx`

**Interfaces:**
- Add `"手动添加"` to `LeadSource` and `ALL_SOURCES`.
- Add client types matching Task 2:

```ts
export interface ManualCustomerInput {
  company: {
    name: string
    website?: string
    category?: string
    country?: string
    state?: string
    city?: string
    address?: string
    phone?: string
  }
  contact: {
    fullName: string
    title?: string
    email?: string
    phone?: string
    linkedinUrl?: string
  }
}

export async function createManualCustomer(
  input: ManualCustomerInput,
  config?: Task3ClientConfig,
): Promise<Task3ApiResponse<{ lead: unknown; duplicate: boolean }>>
```

- Add pure merge functions:

```ts
export function mergePersistedLeads(
  current: readonly Lead[],
  incoming: readonly Lead[],
  locallyMutatedIds: ReadonlySet<string>,
): Lead[]

export function upsertPersistedLead(current: readonly Lead[], saved: Lead): Lead[]
```

- [ ] **Step 1: Write failing client contract tests**

Assert `createManualCustomer` sends exactly the allowlisted nested body to `/api/v1/leads`, uses `Content-Type: application/json`, and preserves `duplicate`. Reject malformed success envelopes with the existing unavailable/malformed error behavior.

- [ ] **Step 2: Run RED and implement the client method**

Run:

```bash
npm test -- src/lib/search-leads/client.test.ts -t "manual customer"
```

Expected: FAIL because the method is missing. Add the minimal method using `requestTask3Api` and rerun to GREEN.

- [ ] **Step 3: Write failing adapter source tests**

Use one expanded record with evidence provider `manual` and assert:

```ts
expect(task3LeadToLead(record)).toMatchObject({
  source: "手动添加",
  stage: "新发现",
  verification: ["pending", "pending", "pending"],
  lastActivity: "手动添加客户 · 刚刚",
})
```

Keep the existing search record assertion as `source: "搜索"`.

- [ ] **Step 4: Implement manual source mapping**

Map to manual when any evidence item has `providerId === "manual"`; otherwise preserve the current mapping. Add `手动添加` to filter metadata without changing other source labels.

- [ ] **Step 5: Write failing deterministic merge tests**

Cover:

- incoming persisted rows appear before untouched demo rows;
- duplicate IDs occur once;
- normally the incoming server row refreshes an existing row;
- an ID in `locallyMutatedIds` keeps the local successful mutation when a stale load resolves;
- `upsertPersistedLead` puts a new/saved record first and replaces an existing matching ID;
- input arrays are not mutated.

- [ ] **Step 6: Implement focused merge helpers**

Do not embed merge logic inside `Leads.tsx`. Implement it in `persisted-leads.ts` using maps and literal stable-ID precedence.

- [ ] **Step 7: Write failing Leads mount-load tests**

Add a page-level test around mocked `listTask3Leads` proving:

- one automatic request on mount;
- success merges records without removing existing rows;
- failure leaves current rows visible and shows existing-style feedback;
- an unresolved mount request followed by a successful manual upsert cannot replace that saved record when the mount request later resolves.

- [ ] **Step 8: Implement mount loading**

In `Leads.tsx`, add one effect with an abort/ignore fence and a `locallyMutatedIdsRef`. Use functional `setLeads` plus `mergePersistedLeads`. Do not change the visible loading layout or remove `同步真实数据`.

- [ ] **Step 9: Verify and commit Task 3**

Run:

```bash
npm test -- src/lib/search-leads/client.test.ts src/components/pages/leads/task3-leads-adapter.test.ts src/components/pages/leads/persisted-leads.test.ts src/pages/Leads.test.tsx
npm test -- src/components/pages/leads/pagination.test.ts src/components/pages/leads/voya-lead-library.test.ts
npm run build
git diff --check
```

Create `src/pages/Leads.test.tsx` as part of this task and run it explicitly. Every named test file must pass; do not suppress a missing file or failing command.

Commit:

```bash
git add src/lib/search-leads/client.ts src/lib/search-leads/client.test.ts src/components/pages/leads/leads-data.ts src/components/pages/leads/task3-leads-adapter.ts src/components/pages/leads/task3-leads-adapter.test.ts src/components/pages/leads/persisted-leads.ts src/components/pages/leads/persisted-leads.test.ts src/pages/Leads.tsx src/pages/Leads.test.tsx
git commit -m "feat: load durable manual leads"
```

---

### Task 4: Add the existing-style manual customer dialog

**Files:**
- Create: `src/components/pages/leads/ManualCustomerDialog.tsx`
- Create: `src/components/pages/leads/ManualCustomerDialog.test.tsx`
- Modify: `src/pages/Leads.tsx`
- Modify: `src/pages/Leads.test.tsx`

**Interfaces:**
- Dialog contract:

```ts
interface ManualCustomerDialogProps {
  open: boolean
  onOpenChange(open: boolean): void
  onSaved(input: { lead: unknown; duplicate: boolean }): void
}
```

- Dialog imports and calls `createManualCustomer` directly, matching the existing `ImportCsvDialog` ownership pattern.

- [ ] **Step 1: Write failing render and layout-preservation tests**

Assert:

- the page has one outlined `添加客户` action beside `导入 CSV`;
- it opens a dialog titled `添加客户`;
- the dialog renders `公司信息` and `主要联系人` sections with the exact approved fields;
- the sidebar, existing header actions, filters, and table remain present;
- no new page-level section or navigation item is added.

- [ ] **Step 2: Run RED for the missing dialog**

Run:

```bash
npm test -- src/components/pages/leads/ManualCustomerDialog.test.tsx src/pages/Leads.test.tsx
```

Expected: FAIL because the component and button do not exist.

- [ ] **Step 3: Implement controlled form state and client validation**

Use existing `Dialog`, `Button`, `Input`, `Label`, and Sonner components. Keep form state local:

```ts
const EMPTY_FORM: ManualCustomerInput = {
  company: { name: "" },
  contact: { fullName: "" },
}
```

Client validation mirrors server field limits and URL/email rules but server errors remain authoritative. Render field-specific messages using current destructive/error text classes. Do not introduce a form library or new dependency.

- [ ] **Step 4: Write failing submission-state tests**

Prove:

- missing required fields do not call the API;
- save becomes disabled and shows `保存中…` during one request;
- a second click cannot create another request;
- validation/server failure preserves every entered field and keeps the dialog open;
- new success calls `onSaved`, closes, resets form, and shows `客户已添加`;
- duplicate success calls `onSaved`, closes, resets form, and shows `已更新现有客户`;
- closing/unmounting before resolution prevents late state changes and duplicate toasts.

- [ ] **Step 5: Implement submit lifecycle**

Guard submission with one in-flight ref/state. Normalize only for validation display; send the structured values to the client and let the server perform authoritative normalization. Catch client/API errors into the existing error region and toast pattern.

- [ ] **Step 6: Integrate the dialog into Leads**

Add a `UserPlus` icon action immediately before `导入 CSV`. On save:

```ts
const mapped = task3LeadToLead(result.lead)
locallyMutatedIdsRef.current.add(mapped.id)
setLeads(current => upsertPersistedLead(current, mapped))
```

Do not alter existing PageHeader classes, other action variants, or the table.

- [ ] **Step 7: Run dialog/page GREEN and regressions**

Run:

```bash
npm test -- src/components/pages/leads/ManualCustomerDialog.test.tsx src/pages/Leads.test.tsx src/components/pages/leads/persisted-leads.test.ts src/components/pages/leads/task3-leads-adapter.test.ts
npm test -- src/components/pages/leads/pagination.test.ts src/components/pages/leads/voya-lead-library.test.ts
npm run build
git diff --check
```

- [ ] **Step 8: Commit Task 4**

```bash
git add src/components/pages/leads/ManualCustomerDialog.tsx src/components/pages/leads/ManualCustomerDialog.test.tsx src/pages/Leads.tsx src/pages/Leads.test.tsx
git commit -m "feat: add customers from the lead pool"
```

---

### Task 5: Apply migration and verify the complete feature

**Files:**
- Modify only if verification reveals a documented mismatch in files already owned by Tasks 1-4.
- Record verification in the task report; do not add a new UI or feature.

**Interfaces:**
- No new production interfaces.

- [ ] **Step 1: Run the complete focused feature suite**

Run:

```bash
npm test -- \
  src/server/search-leads-prisma-repository.test.ts \
  src/server/search-leads-api.test.ts \
  src/server/search-leads-runtime.test.ts \
  src/lib/search-leads/client.test.ts \
  src/components/pages/leads/task3-leads-adapter.test.ts \
  src/components/pages/leads/persisted-leads.test.ts \
  src/components/pages/leads/ManualCustomerDialog.test.tsx \
  src/pages/Leads.test.tsx \
  vite.config.test.ts
```

Expected: all pass with no fake-timer leaks or unhandled rejections.

- [ ] **Step 2: Apply the migration non-destructively**

Resolve the configured local development database path, then run:

```bash
npx prisma migrate deploy
```

Confirm using schema/aggregate-only queries:

- `Lead.createdByUserId` exists;
- legacy lead count equals legacy leads with `createdByUserId IS NULL` before any synthetic test data;
- the new tenant/creator index exists.

Do not delete or recreate the database and do not print customer/contact contents.

- [ ] **Step 3: Run the tenant-persistence smoke test using fixtures**

Using the automated temporary-SQLite test or a non-production synthetic tenant only, create `Nordwind Test Company` and `Jan Test Contact`, recreate the runtime/repository, assert it reloads for that tenant, and assert another tenant receives zero matching rows. Do not create test records in production or contact any provider.

- [ ] **Step 4: Run full regression and compilation**

Run:

```bash
npm test
npm run build
npx eslint \
  src/server/search-leads-api.ts \
  src/server/search-leads-prisma-repository.ts \
  src/server/search-leads-runtime.ts \
  src/lib/search-leads/client.ts \
  src/components/pages/leads/task3-leads-adapter.ts \
  src/components/pages/leads/persisted-leads.ts \
  src/components/pages/leads/ManualCustomerDialog.tsx \
  src/pages/Leads.tsx
git diff --check
git status --short
```

Expected: tests/build/touched lint/diff pass. Status contains only intended task changes before their commits and is clean after final commit.

- [ ] **Step 5: Review security and compatibility invariants**

Manually confirm from tests/diff:

- no endpoint trusts a browser tenant or creator ID;
- no bare-ID Prisma mutation lacks tenant scope;
- duplicate merge does not reset stateful lead fields;
- page-load races cannot overwrite a successful local save;
- the dialog is the only visible UI addition;
- no network path reaches enrichment, email, or WhatsApp during manual creation;
- existing flat lead creation and CSV import remain tested.

- [ ] **Step 6: Commit any verification-only correction**

If and only if verification required a correction, rerun its covering RED/GREEN test and commit the narrow change:

```bash
git add src/server/search-leads-api.ts src/server/search-leads-api.test.ts src/server/search-leads-prisma-repository.ts src/server/search-leads-prisma-repository.test.ts src/server/search-leads-runtime.ts src/server/search-leads-runtime.test.ts src/lib/search-leads/client.ts src/lib/search-leads/client.test.ts src/components/pages/leads/leads-data.ts src/components/pages/leads/task3-leads-adapter.ts src/components/pages/leads/task3-leads-adapter.test.ts src/components/pages/leads/persisted-leads.ts src/components/pages/leads/persisted-leads.test.ts src/components/pages/leads/ManualCustomerDialog.tsx src/components/pages/leads/ManualCustomerDialog.test.tsx src/pages/Leads.tsx src/pages/Leads.test.tsx vite.config.ts vite.config.test.ts prisma/schema.prisma prisma/migrations/20260804143000_manual_customer_audit/migration.sql
git commit -m "fix: complete manual customer persistence"
```

If the worktree is already clean, do not create an empty commit.
