# Task 3 Domain and Persistence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the canonical browser-safe Task 3 contracts and a tenant-isolated PostgreSQL persistence layer that later API and Worker plans can use.

**Architecture:** `packages/contracts` owns strict public DTOs and durable job discriminators. Prisma owns canonical Task 3 rows, while focused `packages/database` stores accept an existing tenant transaction and never infer tenant identity from request data. PostgreSQL RLS and tenant-constrained foreign keys are mandatory for every new business table.

**Tech Stack:** TypeScript 5.9, Zod, Prisma 7, PostgreSQL 16, Vitest, npm workspaces.

## Global Constraints

- PostgreSQL is the only Task 3 source of truth; do not add SQLite, browser storage persistence, or another job table.
- Every Task 3 business table contains `tenant_id` and uses `ENABLE ROW LEVEL SECURITY` plus `FORCE ROW LEVEL SECURITY`.
- Provider keys and authorization material are forbidden from public contracts and persisted JSON.
- Public IDs are UUIDs; public timestamps are ISO UTC strings.
- Task 3 job types are `lead.search.v1`, `lead.verify.v1`, `lead.trade-profile.v1`, `lead.enrich.v1`, `lead.outreach.v1`, and `lead.provider-diagnostic.v1`.
- Commands use the existing shared idempotency, quota, audit, Outbox, and event primitives.
- Follow TDD for every task and make one focused commit per task.

---

## File Structure

- `packages/contracts/src/lead-intelligence.ts`: canonical Task 3 request, response, page, provider, action, and compatibility DTOs.
- `packages/contracts/src/jobs.ts`: Task 3 job input/result discriminators.
- `packages/contracts/src/events.ts`: Task 3 public event names and aggregate types.
- `packages/contracts/src/__tests__/lead-intelligence-contracts.test.ts`: strict contract and browser-boundary tests.
- `packages/database/prisma/schema.prisma`: Prisma enums, relations, and Task 3 models.
- `packages/database/prisma/migrations/20260724100000_task3_lead_intelligence/migration.sql`: PostgreSQL schema, constraints, indexes, grants, triggers, and RLS.
- `packages/database/src/leads/lead-search-store.ts`: search lifecycle, cache pointer, results, and search queries.
- `packages/database/src/leads/lead-directory-store.ts`: company/contact normalization and tenant-local upsert.
- `packages/database/src/leads/lead-store.ts`: lead save, list/detail, verification, evidence, and stage history.
- `packages/database/src/leads/provider-usage-store.ts`: provider attempt and cached usage records.
- `packages/database/src/leads/lead-action-store.ts`: durable actions and campaign handoffs.
- `packages/database/src/leads/lead-job-store.ts`: Task 3 domain request plus shared job/Outbox creation.
- `packages/database/src/leads/lead-types.ts`: store input types and stable pipeline constants.
- `packages/database/src/leads/*.integration.test.ts`: store concurrency, deduplication, and ownership tests.
- `packages/database/src/task3-schema.integration.test.ts`: migration, RLS, constraints, and runtime-role tests.
- `packages/database/src/index.ts`: public store exports.
- `packages/database/src/jobs/job-store.ts`: generic durable-job creation for registered Task 3 types.
- `packages/database/src/jobs/job-quota.ts`: Task 3 entitlement constants and period keys.
- `packages/database/prisma/seed.ts`: development entitlement definitions, plan grants, and quota buckets.

### Task 1: Canonical Lead Intelligence Contracts

**Files:**

- Create: `packages/contracts/src/lead-intelligence.ts`
- Create: `packages/contracts/src/__tests__/lead-intelligence-contracts.test.ts`
- Modify: `packages/contracts/src/index.ts`

**Interfaces:**

- Produces: `createLeadSearchRequestSchema`, `acceptedLeadSearchSchema`, `leadSearchViewSchema`, `leadSearchResultViewSchema`, `leadViewSchema`, `leadPageSchema`, `createLeadRequestSchema`, `changeLeadStageRequestSchema`, `providerReadinessSchema`, `providerUsagePageSchema`, `acceptedLeadActionSchema`, and the corresponding inferred TypeScript types.
- Consumes: existing `cursorPageSchema` from `packages/contracts/src/cursor.ts`.

- [ ] **Step 1: Write strict failing contract tests**

```ts
import { describe, expect, it } from 'vitest'
import {
  acceptedLeadSearchSchema,
  createLeadSearchRequestSchema,
  leadSearchResultViewSchema,
  leadViewSchema,
  providerReadinessSchema,
} from '../index.js'

const ID = '11111111-1111-4111-8111-111111111111'
const OTHER_ID = '22222222-2222-4222-8222-222222222222'
const NOW = '2026-07-24T08:00:00.000Z'

describe('lead intelligence contracts', () => {
  it('normalizes a bounded canonical search request and rejects unknown keys', () => {
    expect(createLeadSearchRequestSchema.parse({
      query: '  German seat-system buyers  ',
      limit: 20,
      country: 'DE',
    })).toEqual({ query: 'German seat-system buyers', limit: 20, country: 'DE' })
    expect(() => createLeadSearchRequestSchema.parse({
      query: 'buyers',
      limit: 20,
      providerKey: 'browser-controlled',
    })).toThrow()
  })

  it('accepts the durable search acknowledgement', () => {
    expect(acceptedLeadSearchSchema.parse({
      searchId: ID,
      jobId: OTHER_ID,
      status: 'ACCEPTED',
      cacheState: 'MISS',
    }).jobId).toBe(OTHER_ID)
  })

  it('requires evidence, scores, and safe intelligence on a search result', () => {
    expect(leadSearchResultViewSchema.parse({
      id: ID,
      searchId: OTHER_ID,
      ordinal: 0,
      company: {
        id: ID,
        name: 'Example GmbH',
        domain: 'example.de',
        country: 'DE',
        createdAt: NOW,
        updatedAt: NOW,
      },
      contact: null,
      scores: { credibility: 80, maturity: 70, priority: 75, reasons: ['Trade evidence'] },
      evidence: [],
      matchReasons: ['Trade evidence'],
      intelligence: {
        fitSummary: 'Matches the target product.',
        buyingLikelihood: 'HIGH',
        whyMatches: ['Trade evidence'],
        evidenceSummary: ['Import record'],
        whoToContact: 'Purchasing',
        outreachAngle: 'Lead with delivery reliability.',
        drafts: { email: 'Hello', linkedin: 'Hello', whatsapp: 'Hello' },
        dataSources: ['importyeti'],
      },
      verification: { phone: 'UNKNOWN', email: 'UNKNOWN', reverseEvidence: 'VERIFIED' },
      createdAt: NOW,
    }).ordinal).toBe(0)
  })

  it('keeps lead and provider readiness responses secret free', () => {
    const lead = leadViewSchema.parse({
      id: ID,
      companyId: OTHER_ID,
      contactId: null,
      stage: 'NEW',
      verificationStatus: 'UNKNOWN',
      scores: { credibility: 0, maturity: 0, priority: 0, reasons: [] },
      createdAt: NOW,
      updatedAt: NOW,
      version: 1,
    })
    const readiness = providerReadinessSchema.parse({
      checkedAt: NOW,
      providers: [{ key: 'importyeti', configured: true, mode: 'LIVE' }],
    })
    expect(JSON.stringify({ lead, readiness })).not.toMatch(/apiKey|authorization|secret/i)
  })
})
```

- [ ] **Step 2: Run the contract test and verify the missing-module failure**

Run:

```bash
npm test --workspace @aivoya/contracts -- --run src/__tests__/lead-intelligence-contracts.test.ts
```

Expected: FAIL because `lead-intelligence.ts` and its exports do not exist.

- [ ] **Step 3: Add the canonical schemas**

Create `packages/contracts/src/lead-intelligence.ts` with these exact public enums and base shapes, then compose the named schemas from them:

```ts
import { z } from 'zod'
import { cursorPageSchema } from './cursor.js'

const dateTimeSchema = z.string().datetime({ offset: true })
const uuidSchema = z.string().uuid()
const optionalText = (maximum: number) => z.string().trim().min(1).max(maximum).optional()

export const leadSearchStatusSchema = z.enum(['ACCEPTED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED'])
export const leadStageSchema = z.enum(['NEW', 'VERIFIED', 'QUALIFIED', 'IN_CAMPAIGN', 'DISQUALIFIED'])
export const verificationStatusSchema = z.enum(['VERIFIED', 'RISKY', 'UNDELIVERABLE', 'UNKNOWN'])
export const providerCallStatusSchema = z.enum(['SUCCEEDED', 'FAILED', 'CACHED'])
export const leadActionTypeSchema = z.enum(['VERIFY', 'TRADE_PROFILE', 'ENRICHMENT', 'OUTREACH'])

export const createLeadSearchRequestSchema = z.object({
  query: z.string().trim().min(2).max(1000),
  limit: z.number().int().min(1).max(100).default(20),
  location: optionalText(240),
  radiusMiles: z.number().int().min(1).max(500).optional(),
  country: optionalText(2),
  buyerType: optionalText(120),
}).strict()

export const scoreViewSchema = z.object({
  credibility: z.number().int().min(0).max(100),
  maturity: z.number().int().min(0).max(100),
  priority: z.number().int().min(0).max(100),
  reasons: z.array(z.string().min(1).max(240)).max(20),
}).strict()

export const companyViewSchema = z.object({
  id: uuidSchema,
  name: z.string().min(1).max(240),
  domain: z.string().max(253).nullable().optional(),
  website: z.string().url().max(2048).nullable().optional(),
  phone: z.string().max(64).nullable().optional(),
  address: z.string().max(500).nullable().optional(),
  country: z.string().max(2).nullable().optional(),
  state: z.string().max(160).nullable().optional(),
  city: z.string().max(160).nullable().optional(),
  category: z.string().max(240).nullable().optional(),
  rating: z.number().min(0).max(5).nullable().optional(),
  reviewCount: z.number().int().nonnegative().nullable().optional(),
  createdAt: dateTimeSchema,
  updatedAt: dateTimeSchema,
}).strict()

export const contactViewSchema = z.object({
  id: uuidSchema,
  companyId: uuidSchema,
  fullName: z.string().min(1).max(240),
  title: z.string().max(240).nullable(),
  email: z.string().email().max(320).nullable(),
  phone: z.string().max(64).nullable(),
  linkedinUrl: z.string().url().max(2048).nullable(),
  verificationStatus: verificationStatusSchema,
  createdAt: dateTimeSchema,
  updatedAt: dateTimeSchema,
}).strict()

export const leadIntelligenceViewSchema = z.object({
  fitSummary: z.string().min(1).max(2000),
  buyingLikelihood: z.enum(['HIGH', 'MEDIUM', 'LOW']),
  whyMatches: z.array(z.string().min(1).max(500)).max(20),
  evidenceSummary: z.array(z.string().min(1).max(500)).max(20),
  whoToContact: z.string().min(1).max(500),
  outreachAngle: z.string().min(1).max(1000),
  drafts: z.object({
    email: z.string().max(10000),
    linkedin: z.string().max(5000),
    whatsapp: z.string().max(5000),
  }).strict(),
  dataSources: z.array(z.string().min(1).max(64)).max(20),
}).strict()

export const evidenceViewSchema = z.object({
  id: uuidSchema,
  claim: z.string().min(1).max(2000),
  providerKey: z.string().min(1).max(64),
  capturedAt: dateTimeSchema,
  observedAt: dateTimeSchema.nullable(),
  confidence: z.number().int().min(0).max(100),
  license: z.string().min(1).max(160),
}).strict()

export const leadSearchResultViewSchema = z.object({
  id: uuidSchema,
  searchId: uuidSchema,
  ordinal: z.number().int().nonnegative(),
  company: companyViewSchema,
  contact: contactViewSchema.nullable(),
  scores: scoreViewSchema,
  evidence: z.array(evidenceViewSchema).max(100),
  matchReasons: z.array(z.string().min(1).max(500)).max(20),
  intelligence: leadIntelligenceViewSchema,
  verification: z.object({
    phone: verificationStatusSchema,
    email: verificationStatusSchema,
    reverseEvidence: verificationStatusSchema,
  }).strict(),
  createdAt: dateTimeSchema,
}).strict()

export const acceptedLeadSearchSchema = z.object({
  searchId: uuidSchema,
  jobId: uuidSchema,
  status: z.literal('ACCEPTED'),
  cacheState: z.enum(['MISS', 'IDEMPOTENCY_HIT', 'SEARCH_CACHE_HIT']),
}).strict()

export const leadSearchViewSchema = z.object({
  id: uuidSchema,
  jobId: uuidSchema,
  query: createLeadSearchRequestSchema,
  status: leadSearchStatusSchema,
  resultCount: z.number().int().nonnegative(),
  errorCode: z.string().max(100).nullable(),
  createdAt: dateTimeSchema,
  startedAt: dateTimeSchema.nullable(),
  completedAt: dateTimeSchema.nullable(),
}).strict()

export const leadViewSchema = z.object({
  id: uuidSchema,
  companyId: uuidSchema,
  contactId: uuidSchema.nullable(),
  stage: leadStageSchema,
  verificationStatus: verificationStatusSchema,
  scores: scoreViewSchema,
  createdAt: dateTimeSchema,
  updatedAt: dateTimeSchema,
  version: z.number().int().positive(),
}).strict()

export const createLeadRequestSchema = z.object({ searchResultId: uuidSchema }).strict()
export const changeLeadStageRequestSchema = z.object({
  version: z.number().int().positive(),
  stage: leadStageSchema,
  reason: z.string().trim().min(1).max(500),
}).strict()
export const leadPageSchema = cursorPageSchema(leadViewSchema)

export const providerReadinessSchema = z.object({
  checkedAt: dateTimeSchema,
  providers: z.array(z.object({
    key: z.string().min(1).max(64),
    configured: z.boolean(),
    mode: z.enum(['MOCK', 'LIVE', 'DISABLED']),
  }).strict()).max(20),
}).strict()

export const providerUsageViewSchema = z.object({
  id: uuidSchema,
  providerKey: z.string().min(1).max(64),
  operation: z.string().min(1).max(120),
  status: providerCallStatusSchema,
  credits: z.number().int().nonnegative(),
  totalCallCount: z.number().int().nonnegative(),
  cachedCallCount: z.number().int().nonnegative(),
  newCallCount: z.number().int().nonnegative(),
  recordedAt: dateTimeSchema,
}).strict()
export const providerUsagePageSchema = cursorPageSchema(providerUsageViewSchema)

export const acceptedLeadActionSchema = z.object({
  actionId: uuidSchema,
  jobId: uuidSchema,
  type: leadActionTypeSchema,
  status: z.literal('PENDING'),
}).strict()

export type CreateLeadSearchRequest = z.infer<typeof createLeadSearchRequestSchema>
export type AcceptedLeadSearch = z.infer<typeof acceptedLeadSearchSchema>
export type LeadSearchView = z.infer<typeof leadSearchViewSchema>
export type LeadSearchResultView = z.infer<typeof leadSearchResultViewSchema>
export type LeadView = z.infer<typeof leadViewSchema>
export type AcceptedLeadAction = z.infer<typeof acceptedLeadActionSchema>
```

Export the module from `packages/contracts/src/index.ts`:

```ts
export * from './lead-intelligence.js'
```

- [ ] **Step 4: Run contract tests**

Run:

```bash
npm test --workspace @aivoya/contracts -- --run src/__tests__/lead-intelligence-contracts.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/contracts/src/lead-intelligence.ts packages/contracts/src/index.ts packages/contracts/src/__tests__/lead-intelligence-contracts.test.ts
git commit -m "feat(contracts): define lead intelligence domain"
```

### Task 2: Durable Job and Event Discriminators

**Files:**

- Modify: `packages/contracts/src/jobs.ts`
- Modify: `packages/contracts/src/events.ts`
- Modify: `packages/contracts/src/__tests__/reliable-contracts.test.ts`

**Interfaces:**

- Produces: Task 3 job input/result schemas accepted by API, Worker, Outbox, and `GET /jobs/:id`.
- Consumes: UUID domain identifiers from Task 1.

- [ ] **Step 1: Add failing job and event cases**

```ts
it.each([
  ['lead.search.v1', { searchId: ID }, { searchId: ID, resultCount: 3 }],
  ['lead.verify.v1', { actionId: ID }, { actionId: ID, leadId: OTHER_ID }],
  ['lead.trade-profile.v1', { actionId: ID }, { actionId: ID, leadId: OTHER_ID }],
  ['lead.enrich.v1', { actionId: ID }, { actionId: ID, leadId: OTHER_ID }],
  ['lead.outreach.v1', { actionId: ID }, { actionId: ID, leadId: OTHER_ID }],
  ['lead.provider-diagnostic.v1', { providerKey: 'importyeti' }, { providerKey: 'importyeti', configured: true }],
] as const)('parses %s envelopes and job views', (type, input, result) => {
  expect(jobEnvelopeSchema.parse({
    jobId: ID,
    tenantId: OTHER_ID,
    generation: 0,
    type,
    schemaVersion: 1,
  }).type).toBe(type)
  expect(jobViewSchema.parse({
    id: ID,
    type,
    status: 'SUCCEEDED',
    generation: 0,
    attempts: 1,
    progress: 100,
    result,
    errorCode: null,
    createdAt: NOW,
    updatedAt: NOW,
  }).result).toEqual(result)
  expect(input).toBeDefined()
})

it('parses lead lifecycle public events', () => {
  expect(systemEventEnvelopeSchema.parse({
    streamId: '1',
    eventId: ID,
    name: 'lead_search.succeeded',
    schemaVersion: 1,
    aggregateType: 'lead_search',
    aggregateId: OTHER_ID,
    resourceVersion: 1,
    payload: { searchId: OTHER_ID, resultCount: 3 },
    occurredAt: NOW,
  }).name).toBe('lead_search.succeeded')
})
```

- [ ] **Step 2: Run the focused test**

Run:

```bash
npm test --workspace @aivoya/contracts -- --run src/__tests__/reliable-contracts.test.ts
```

Expected: FAIL because Task 3 types and events are not in the discriminated unions.

- [ ] **Step 3: Extend exact discriminators**

Add these job types and payload schemas in `jobs.ts`:

```ts
export const leadSearchJobInputSchema = z.object({ searchId: z.string().uuid() }).strict()
export const leadActionJobInputSchema = z.object({ actionId: z.string().uuid() }).strict()
export const leadProviderDiagnosticJobInputSchema = z.object({ providerKey: z.string().min(1).max(64) }).strict()
export const leadSearchJobResultSchema = z.object({
  searchId: z.string().uuid(),
  resultCount: z.number().int().nonnegative(),
}).strict()
export const leadActionJobResultSchema = z.object({
  actionId: z.string().uuid(),
  leadId: z.string().uuid(),
}).strict()
export const leadProviderDiagnosticJobResultSchema = z.object({
  providerKey: z.string().min(1).max(64),
  configured: z.boolean(),
}).strict()
```

Extend `jobTypeSchema` with all six names. Extend `jobViewSchema` with six strict branches using the corresponding result schema. Extend `systemEventNameSchema` with:

```ts
'lead_search.accepted',
'lead_search.succeeded',
'lead_search.failed',
'lead.created',
'lead.updated',
'lead_action.accepted',
'lead_action.succeeded',
'lead_action.failed',
'campaign_handoff.created',
```

Extend `systemEventAggregateTypeSchema` with:

```ts
'lead_search',
'lead',
'lead_action',
'campaign_handoff',
```

Export the inferred type used by database and Worker registries:

```ts
export type JobType = z.infer<typeof jobTypeSchema>
```

- [ ] **Step 4: Run contracts test and typecheck**

Run:

```bash
npm test --workspace @aivoya/contracts -- --run src/__tests__/reliable-contracts.test.ts
npm run typecheck --workspace @aivoya/contracts
```

Expected: both commands PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/contracts/src/jobs.ts packages/contracts/src/events.ts packages/contracts/src/__tests__/reliable-contracts.test.ts
git commit -m "feat(contracts): register lead intelligence jobs"
```

### Task 3: Prisma Domain Schema and SQL Migration

**Files:**

- Modify: `packages/database/prisma/schema.prisma`
- Create: `packages/database/prisma/migrations/20260724100000_task3_lead_intelligence/migration.sql`
- Create: `packages/database/src/task3-schema.integration.test.ts`
- Modify: `packages/database/src/__tests__/migration-readiness.integration.test.ts`

**Interfaces:**

- Produces: Prisma delegates for `leadSearch`, `leadSearchCacheEntry`, `leadSearchResult`, `leadCompany`, `leadContact`, `lead`, `leadSource`, `leadEvidence`, `leadVerification`, `leadStageHistory`, `providerUsageRecord`, `leadAction`, and `campaignHandoff`.
- Consumes: existing `Tenant` and `BackgroundJob` models and runtime roles.

- [ ] **Step 1: Write failing schema assertions**

```ts
it('creates the complete Task 3 tenant schema with forced RLS', async () => {
  const tables = await owner.$queryRaw<Array<{ table_name: string }>>`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name = ANY(ARRAY[
        'lead_searches', 'lead_search_cache_entries', 'lead_search_results',
        'lead_companies', 'lead_contacts', 'leads', 'lead_sources',
        'lead_evidence', 'lead_verifications', 'lead_stage_history',
        'provider_usage_records', 'lead_actions', 'campaign_handoffs'
      ])
  `
  expect(tables).toHaveLength(13)

  const secured = await owner.$queryRaw<Array<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>>`
    SELECT relname, relrowsecurity, relforcerowsecurity
    FROM pg_class
    WHERE relname = ANY(ARRAY[
      'lead_searches', 'lead_search_cache_entries', 'lead_search_results',
      'lead_companies', 'lead_contacts', 'leads', 'lead_sources',
      'lead_evidence', 'lead_verifications', 'lead_stage_history',
      'provider_usage_records', 'lead_actions', 'campaign_handoffs'
    ])
  `
  expect(secured.every((row) => row.relrowsecurity && row.relforcerowsecurity)).toBe(true)
})
```

- [ ] **Step 2: Run migration integration test**

Run:

```bash
npm run test:integration --workspace @aivoya/database -- --run src/task3-schema.integration.test.ts
```

Expected: FAIL because the Task 3 tables do not exist.

- [ ] **Step 3: Add exact Prisma enums, relations, and models**

Add:

```prisma
enum LeadSearchStatus {
  ACCEPTED
  RUNNING
  SUCCEEDED
  FAILED
  CANCELLED
}

enum LeadStage {
  NEW
  VERIFIED
  QUALIFIED
  IN_CAMPAIGN
  DISQUALIFIED
}

enum VerificationStatus {
  VERIFIED
  RISKY
  UNDELIVERABLE
  UNKNOWN
}

enum ProviderCallStatus {
  SUCCEEDED
  FAILED
  CACHED
}

enum LeadActionType {
  VERIFY
  TRADE_PROFILE
  ENRICHMENT
  OUTREACH
}

enum LeadActionStatus {
  PENDING
  RUNNING
  SUCCEEDED
  FAILED
}
```

Add these collections to `Tenant`:

```prisma
leadSearches         LeadSearch[]
leadCompanies        LeadCompany[]
leadContacts         LeadContact[]
leads                Lead[]
leadSources          LeadSource[]
providerUsageRecords ProviderUsageRecord[]
leadActions          LeadAction[]
campaignHandoffs     CampaignHandoff[]
```

Add these relations to `BackgroundJob`:

```prisma
leadSearch           LeadSearch?
leadAction           LeadAction?
providerUsageRecords ProviderUsageRecord[]
```

Add the models:

```prisma
model LeadSearch {
  id                  String           @id @default(uuid()) @db.Uuid
  tenantId            String           @map("tenant_id") @db.Uuid
  backgroundJobId     String           @map("background_job_id") @db.Uuid
  requestSnapshot     Json             @map("request_snapshot")
  requestHash         String           @map("request_hash") @db.Char(64)
  cacheKey            String           @map("cache_key") @db.Char(64)
  pipelineVersion     String           @map("pipeline_version") @db.VarChar(64)
  status              LeadSearchStatus @default(ACCEPTED)
  resultCount         Int              @default(0) @map("result_count")
  errorCode           String?          @map("error_code") @db.VarChar(100)
  requestedById       String           @map("requested_by_id") @db.Uuid
  startedAt           DateTime?        @map("started_at") @db.Timestamptz(6)
  completedAt         DateTime?        @map("completed_at") @db.Timestamptz(6)
  createdAt           DateTime         @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt           DateTime         @updatedAt @map("updated_at") @db.Timestamptz(6)
  tenant              Tenant           @relation(fields: [tenantId], references: [id], onDelete: Restrict)
  backgroundJob       BackgroundJob    @relation(fields: [tenantId, backgroundJobId], references: [tenantId, id], onDelete: Restrict)
  cacheEntries        LeadSearchCacheEntry[]
  results             LeadSearchResult[]
  sources             LeadSource[]
  providerUsageRecords ProviderUsageRecord[]

  @@unique([tenantId, id])
  @@unique([tenantId, backgroundJobId])
  @@index([tenantId, cacheKey, pipelineVersion, completedAt(sort: Desc)])
  @@index([tenantId, status, createdAt(sort: Desc)])
  @@map("lead_searches")
}

model LeadSearchCacheEntry {
  id                    String     @id @default(uuid()) @db.Uuid
  tenantId              String     @map("tenant_id") @db.Uuid
  cacheKey              String     @map("cache_key") @db.Char(64)
  pipelineVersion       String     @map("pipeline_version") @db.VarChar(64)
  providerFingerprint   String     @map("provider_fingerprint") @db.Char(64)
  searchId              String     @map("search_id") @db.Uuid
  createdAt             DateTime   @default(now()) @map("created_at") @db.Timestamptz(6)
  expiresAt             DateTime   @map("expires_at") @db.Timestamptz(6)
  search                LeadSearch @relation(fields: [tenantId, searchId], references: [tenantId, id], onDelete: Restrict)

  @@unique([tenantId, id])
  @@unique([tenantId, cacheKey, pipelineVersion])
  @@index([tenantId, expiresAt])
  @@map("lead_search_cache_entries")
}

model LeadSearchResult {
  id                  String             @id @default(uuid()) @db.Uuid
  tenantId            String             @map("tenant_id") @db.Uuid
  searchId            String             @map("search_id") @db.Uuid
  companyId           String             @map("company_id") @db.Uuid
  contactId           String?            @map("contact_id") @db.Uuid
  ordinal             Int
  credibilityScore    Int                @map("credibility_score")
  maturityScore       Int                @map("maturity_score")
  priorityScore       Int                @map("priority_score")
  scoreReasons        Json               @map("score_reasons")
  matchReasons        Json               @map("match_reasons")
  intelligence        Json
  phoneVerification   VerificationStatus @map("phone_verification")
  emailVerification   VerificationStatus @map("email_verification")
  reverseVerification VerificationStatus @map("reverse_verification")
  createdAt           DateTime           @default(now()) @map("created_at") @db.Timestamptz(6)
  search              LeadSearch         @relation(fields: [tenantId, searchId], references: [tenantId, id], onDelete: Restrict)
  company             LeadCompany        @relation(fields: [tenantId, companyId], references: [tenantId, id], onDelete: Restrict)
  contact             LeadContact?       @relation(fields: [tenantId, contactId], references: [tenantId, id], onDelete: Restrict)

  @@unique([tenantId, id])
  @@unique([tenantId, searchId, ordinal])
  @@index([tenantId, companyId])
  @@map("lead_search_results")
}

model LeadCompany {
  id             String             @id @default(uuid()) @db.Uuid
  tenantId       String             @map("tenant_id") @db.Uuid
  name           String             @db.VarChar(240)
  normalizedName String             @map("normalized_name") @db.VarChar(240)
  domain         String?            @db.VarChar(253)
  identityKey    String             @map("identity_key") @db.Char(64)
  website        String?            @db.VarChar(2048)
  phone          String?            @db.VarChar(64)
  address        String?            @db.VarChar(500)
  country        String?            @db.Char(2)
  state          String?            @db.VarChar(160)
  city           String?            @db.VarChar(160)
  category       String?            @db.VarChar(240)
  rating         Decimal?           @db.Decimal(3, 2)
  reviewCount    Int?               @map("review_count")
  createdAt      DateTime           @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt      DateTime           @updatedAt @map("updated_at") @db.Timestamptz(6)
  version        Int                @default(1)
  tenant         Tenant             @relation(fields: [tenantId], references: [id], onDelete: Restrict)
  contacts       LeadContact[]
  searchResults  LeadSearchResult[]
  leads          Lead[]
  evidence       LeadEvidence[]

  @@unique([tenantId, id])
  @@unique([tenantId, identityKey])
  @@index([tenantId, normalizedName])
  @@map("lead_companies")
}

model LeadContact {
  id                 String             @id @default(uuid()) @db.Uuid
  tenantId           String             @map("tenant_id") @db.Uuid
  companyId          String             @map("company_id") @db.Uuid
  identityKey        String             @map("identity_key") @db.Char(64)
  fullName           String             @map("full_name") @db.VarChar(240)
  normalizedFullName String             @map("normalized_full_name") @db.VarChar(240)
  title              String?            @db.VarChar(240)
  email              String?            @db.VarChar(320)
  normalizedEmail    String?            @map("normalized_email") @db.VarChar(320)
  phone              String?            @db.VarChar(64)
  linkedinUrl        String?            @map("linkedin_url") @db.VarChar(2048)
  verificationStatus VerificationStatus @default(UNKNOWN) @map("verification_status")
  createdAt          DateTime           @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt          DateTime           @updatedAt @map("updated_at") @db.Timestamptz(6)
  version            Int                @default(1)
  tenant             Tenant             @relation(fields: [tenantId], references: [id], onDelete: Restrict)
  company            LeadCompany        @relation(fields: [tenantId, companyId], references: [tenantId, id], onDelete: Restrict)
  searchResults      LeadSearchResult[]
  leads              Lead[]
  evidence           LeadEvidence[]

  @@unique([tenantId, id])
  @@unique([tenantId, companyId, identityKey])
  @@index([tenantId, normalizedEmail])
  @@map("lead_contacts")
}

model Lead {
  id                 String             @id @default(uuid()) @db.Uuid
  tenantId           String             @map("tenant_id") @db.Uuid
  companyId          String             @map("company_id") @db.Uuid
  contactId          String?            @map("contact_id") @db.Uuid
  stage              LeadStage          @default(NEW)
  verificationStatus VerificationStatus @default(UNKNOWN) @map("verification_status")
  credibilityScore   Int                @default(0) @map("credibility_score")
  maturityScore      Int                @default(0) @map("maturity_score")
  priorityScore      Int                @default(0) @map("priority_score")
  scoreReasons       Json               @map("score_reasons")
  createdById        String             @map("created_by_id") @db.Uuid
  createdAt          DateTime           @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt          DateTime           @updatedAt @map("updated_at") @db.Timestamptz(6)
  deletedAt          DateTime?          @map("deleted_at") @db.Timestamptz(6)
  version            Int                @default(1)
  tenant             Tenant             @relation(fields: [tenantId], references: [id], onDelete: Restrict)
  company            LeadCompany        @relation(fields: [tenantId, companyId], references: [tenantId, id], onDelete: Restrict)
  contact            LeadContact?       @relation(fields: [tenantId, contactId], references: [tenantId, id], onDelete: Restrict)
  evidence           LeadEvidence[]
  verifications      LeadVerification[]
  stageHistory       LeadStageHistory[]
  actions            LeadAction[]
  campaignHandoffs   CampaignHandoff[]

  @@unique([tenantId, id])
  @@index([tenantId, stage, updatedAt(sort: Desc)])
  @@map("leads")
}

model LeadSource {
  id          String             @id @default(uuid()) @db.Uuid
  tenantId    String             @map("tenant_id") @db.Uuid
  searchId    String?            @map("search_id") @db.Uuid
  providerKey String             @map("provider_key") @db.VarChar(64)
  operation   String             @db.VarChar(120)
  mode        String             @db.VarChar(16)
  status      ProviderCallStatus
  requestId   String?            @map("request_id") @db.VarChar(160)
  license     String             @db.VarChar(160)
  errorCode   String?            @map("error_code") @db.VarChar(100)
  metadata    Json?
  capturedAt  DateTime           @map("captured_at") @db.Timestamptz(6)
  tenant      Tenant             @relation(fields: [tenantId], references: [id], onDelete: Restrict)
  search      LeadSearch?        @relation(fields: [tenantId, searchId], references: [tenantId, id], onDelete: Restrict)
  evidence    LeadEvidence[]
  verifications LeadVerification[]

  @@unique([tenantId, id])
  @@index([tenantId, searchId, capturedAt])
  @@map("lead_sources")
}

model LeadEvidence {
  id         String       @id @default(uuid()) @db.Uuid
  tenantId   String       @map("tenant_id") @db.Uuid
  sourceId   String       @map("source_id") @db.Uuid
  companyId  String       @map("company_id") @db.Uuid
  contactId  String?      @map("contact_id") @db.Uuid
  leadId     String?      @map("lead_id") @db.Uuid
  claim      String       @db.Text
  capturedAt DateTime     @map("captured_at") @db.Timestamptz(6)
  observedAt DateTime?    @map("observed_at") @db.Timestamptz(6)
  confidence Int
  license    String       @db.VarChar(160)
  source     LeadSource   @relation(fields: [tenantId, sourceId], references: [tenantId, id], onDelete: Restrict)
  company    LeadCompany  @relation(fields: [tenantId, companyId], references: [tenantId, id], onDelete: Restrict)
  contact    LeadContact? @relation(fields: [tenantId, contactId], references: [tenantId, id], onDelete: Restrict)
  lead       Lead?        @relation(fields: [tenantId, leadId], references: [tenantId, id], onDelete: Restrict)

  @@unique([tenantId, id])
  @@index([tenantId, leadId, capturedAt])
  @@map("lead_evidence")
}

model LeadVerification {
  id           String             @id @default(uuid()) @db.Uuid
  tenantId     String             @map("tenant_id") @db.Uuid
  leadId       String             @map("lead_id") @db.Uuid
  sourceId     String             @map("source_id") @db.Uuid
  channel      String             @db.VarChar(32)
  status       VerificationStatus
  operationKey String             @map("operation_key") @db.VarChar(255)
  capturedAt   DateTime           @map("captured_at") @db.Timestamptz(6)
  lead         Lead               @relation(fields: [tenantId, leadId], references: [tenantId, id], onDelete: Restrict)
  source       LeadSource         @relation(fields: [tenantId, sourceId], references: [tenantId, id], onDelete: Restrict)

  @@unique([tenantId, id])
  @@unique([tenantId, operationKey])
  @@index([tenantId, leadId, capturedAt])
  @@map("lead_verifications")
}

model LeadStageHistory {
  id        String    @id @default(uuid()) @db.Uuid
  tenantId  String    @map("tenant_id") @db.Uuid
  leadId    String    @map("lead_id") @db.Uuid
  fromStage LeadStage @map("from_stage")
  toStage   LeadStage @map("to_stage")
  reason    String    @db.VarChar(500)
  actorId   String    @map("actor_id") @db.Uuid
  changedAt DateTime  @default(now()) @map("changed_at") @db.Timestamptz(6)
  lead      Lead      @relation(fields: [tenantId, leadId], references: [tenantId, id], onDelete: Restrict)

  @@unique([tenantId, id])
  @@index([tenantId, leadId, changedAt])
  @@map("lead_stage_history")
}

model ProviderUsageRecord {
  id              String             @id @default(uuid()) @db.Uuid
  tenantId        String             @map("tenant_id") @db.Uuid
  backgroundJobId String?            @map("background_job_id") @db.Uuid
  searchId        String?            @map("search_id") @db.Uuid
  providerKey     String             @map("provider_key") @db.VarChar(64)
  operation       String             @db.VarChar(120)
  status          ProviderCallStatus
  credits         Int                @default(0)
  totalCallCount  Int                @default(0) @map("total_call_count")
  cachedCallCount Int                @default(0) @map("cached_call_count")
  newCallCount    Int                @default(0) @map("new_call_count")
  requestId       String?            @map("request_id") @db.VarChar(160)
  operationKey    String             @map("operation_key") @db.VarChar(255)
  recordedAt      DateTime           @default(now()) @map("recorded_at") @db.Timestamptz(6)
  tenant          Tenant             @relation(fields: [tenantId], references: [id], onDelete: Restrict)
  backgroundJob   BackgroundJob?     @relation(fields: [tenantId, backgroundJobId], references: [tenantId, id], onDelete: Restrict)
  search          LeadSearch?        @relation(fields: [tenantId, searchId], references: [tenantId, id], onDelete: Restrict)

  @@unique([tenantId, id])
  @@unique([tenantId, operationKey])
  @@index([tenantId, recordedAt(sort: Desc)])
  @@map("provider_usage_records")
}

model LeadAction {
  id              String           @id @default(uuid()) @db.Uuid
  tenantId        String           @map("tenant_id") @db.Uuid
  leadId          String           @map("lead_id") @db.Uuid
  backgroundJobId String           @map("background_job_id") @db.Uuid
  type            LeadActionType
  status          LeadActionStatus @default(PENDING)
  pipelineVersion String           @map("pipeline_version") @db.VarChar(64)
  requestHash     String           @map("request_hash") @db.Char(64)
  resultSnapshot  Json?            @map("result_snapshot")
  errorCode       String?          @map("error_code") @db.VarChar(100)
  createdById     String           @map("created_by_id") @db.Uuid
  startedAt       DateTime?        @map("started_at") @db.Timestamptz(6)
  completedAt     DateTime?        @map("completed_at") @db.Timestamptz(6)
  createdAt       DateTime         @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt       DateTime         @updatedAt @map("updated_at") @db.Timestamptz(6)
  tenant          Tenant           @relation(fields: [tenantId], references: [id], onDelete: Restrict)
  lead            Lead             @relation(fields: [tenantId, leadId], references: [tenantId, id], onDelete: Restrict)
  backgroundJob   BackgroundJob    @relation(fields: [tenantId, backgroundJobId], references: [tenantId, id], onDelete: Restrict)
  campaignHandoff CampaignHandoff?

  @@unique([tenantId, id])
  @@unique([tenantId, backgroundJobId])
  @@unique([tenantId, leadId, type, pipelineVersion])
  @@index([tenantId, status, createdAt(sort: Desc)])
  @@map("lead_actions")
}

model CampaignHandoff {
  id               String      @id @default(uuid()) @db.Uuid
  tenantId         String      @map("tenant_id") @db.Uuid
  leadId           String      @map("lead_id") @db.Uuid
  outreachActionId String?     @map("outreach_action_id") @db.Uuid
  payload          Json
  status           String      @default("DRAFT") @db.VarChar(16)
  createdById      String      @map("created_by_id") @db.Uuid
  updatedById      String      @map("updated_by_id") @db.Uuid
  createdAt        DateTime    @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt        DateTime    @updatedAt @map("updated_at") @db.Timestamptz(6)
  version          Int         @default(1)
  tenant           Tenant      @relation(fields: [tenantId], references: [id], onDelete: Restrict)
  lead             Lead        @relation(fields: [tenantId, leadId], references: [tenantId, id], onDelete: Restrict)
  outreachAction   LeadAction? @relation(fields: [tenantId, outreachActionId], references: [tenantId, id], onDelete: Restrict)

  @@unique([tenantId, id])
  @@unique([tenantId, outreachActionId])
  @@unique([tenantId, leadId, status])
  @@map("campaign_handoffs")
}
```

Keep raw SQL only for partial/null-safe indexes, immutable triggers, grants, and RLS.

- [ ] **Step 4: Create and harden the migration**

Generate the draft:

```bash
npm run db:migrate -- --create-only --name task3_lead_intelligence
```

Rename the generated directory to `20260724100000_task3_lead_intelligence` if Prisma used a different timestamp. Append SQL that:

```sql
ALTER TABLE lead_searches ENABLE ROW LEVEL SECURITY;
ALTER TABLE lead_searches FORCE ROW LEVEL SECURITY;
CREATE POLICY lead_searches_tenant_policy ON lead_searches
USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE UNIQUE INDEX lead_search_results_identity_uq
ON lead_search_results (tenant_id, search_id, company_id, contact_id) NULLS NOT DISTINCT;

CREATE UNIQUE INDEX leads_active_identity_uq
ON leads (tenant_id, company_id, contact_id) NULLS NOT DISTINCT
WHERE deleted_at IS NULL;

CREATE FUNCTION reject_task3_immutable_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'TASK3_IMMUTABLE_ROW';
END;
$$;

CREATE TRIGGER lead_evidence_immutable
BEFORE UPDATE OR DELETE ON lead_evidence
FOR EACH ROW EXECUTE FUNCTION reject_task3_immutable_update();

CREATE TRIGGER lead_stage_history_immutable
BEFORE UPDATE OR DELETE ON lead_stage_history
FOR EACH ROW EXECUTE FUNCTION reject_task3_immutable_update();
```

Apply RLS and runtime grants with the exact table set:

```sql
DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'lead_searches', 'lead_search_cache_entries', 'lead_search_results',
    'lead_companies', 'lead_contacts', 'leads', 'lead_sources',
    'lead_evidence', 'lead_verifications', 'lead_stage_history',
    'provider_usage_records', 'lead_actions', 'campaign_handoffs'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (tenant_id = current_setting(''app.tenant_id'', true)::uuid) WITH CHECK (tenant_id = current_setting(''app.tenant_id'', true)::uuid)',
      table_name || '_tenant_policy',
      table_name
    );
  END LOOP;
END;
$$;

GRANT SELECT, INSERT, UPDATE ON
  lead_searches, lead_search_cache_entries, lead_search_results,
  lead_companies, lead_contacts, leads, lead_sources, lead_evidence,
  lead_verifications, lead_stage_history, provider_usage_records,
  lead_actions, campaign_handoffs
TO aivoya_api, aivoya_worker;
```

The migration owner retains controlled delete capability. API and Worker roles do not receive delete grants for Task 3 immutable records.

- [ ] **Step 5: Generate, validate, and run integration tests**

Run:

```bash
npm run db:generate
npm run db:validate
npm run test:integration --workspace @aivoya/database -- --run src/task3-schema.integration.test.ts
npm run test:integration --workspace @aivoya/database -- --run src/__tests__/migration-readiness.integration.test.ts
```

Expected: all commands PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/database/prisma/schema.prisma packages/database/prisma/migrations/20260724100000_task3_lead_intelligence/migration.sql packages/database/src/task3-schema.integration.test.ts packages/database/src/__tests__/migration-readiness.integration.test.ts
git commit -m "feat(database): add tenant lead intelligence schema"
```

### Task 4: Search, Directory, and Result Stores

**Files:**

- Create: `packages/database/src/leads/lead-types.ts`
- Create: `packages/database/src/leads/lead-search-store.ts`
- Create: `packages/database/src/leads/lead-directory-store.ts`
- Create: `packages/database/src/leads/lead-search-store.integration.test.ts`
- Create: `packages/database/src/leads/lead-directory-store.integration.test.ts`
- Modify: `packages/database/src/index.ts`

**Interfaces:**

- Produces:
  - `LEAD_SEARCH_PIPELINE_VERSION = 'v1'`
  - `LeadSearchStore.create`, `get`, `getResults`, `complete`, `fail`, `findCache`, `replaceCache`
  - `LeadDirectoryStore.upsertCompany`, `upsertContact`
- Consumes: Prisma Task 3 delegates from Task 3 and existing tenant transactions.

- [ ] **Step 1: Write failing tenant-local deduplication and cache tests**

```ts
it('deduplicates companies within a tenant but not across tenants', async () => {
  const first = await withTenantTransaction(contextA, (tx) => directory.upsertCompany(tx, {
    name: ' Example GmbH ',
    domain: 'HTTPS://EXAMPLE.DE/',
    country: 'DE',
  }))
  const duplicate = await withTenantTransaction(contextA, (tx) => directory.upsertCompany(tx, {
    name: 'Example GmbH',
    domain: 'example.de',
    country: 'DE',
  }))
  const otherTenant = await withTenantTransaction(contextB, (tx) => directory.upsertCompany(tx, {
    name: 'Example GmbH',
    domain: 'example.de',
    country: 'DE',
  }))
  expect(duplicate.id).toBe(first.id)
  expect(otherTenant.id).not.toBe(first.id)
})

it('replaces an expired cache pointer without mutating the old search', async () => {
  await withTenantTransaction(contextA, async (tx) => {
    await searches.replaceCache(tx, {
      cacheKey: 'query-hash',
      pipelineVersion: 'v1',
      providerFingerprint: 'mock-v1',
      searchId: firstSearchId,
      expiresAt: new Date('2026-07-24T09:00:00Z'),
    })
    await searches.replaceCache(tx, {
      cacheKey: 'query-hash',
      pipelineVersion: 'v1',
      providerFingerprint: 'mock-v1',
      searchId: secondSearchId,
      expiresAt: new Date('2026-07-24T10:00:00Z'),
    })
    expect((await searches.findCache(tx, {
      cacheKey: 'query-hash',
      pipelineVersion: 'v1',
      providerFingerprint: 'mock-v1',
      now: new Date('2026-07-24T09:30:00Z'),
    }))?.id).toBe(secondSearchId)
  })
})
```

- [ ] **Step 2: Run focused integration tests**

Run:

```bash
npm run test:integration --workspace @aivoya/database -- --run src/leads/lead-directory-store.integration.test.ts src/leads/lead-search-store.integration.test.ts
```

Expected: FAIL because the stores do not exist.

- [ ] **Step 3: Implement normalization and stores**

Use these exact normalization signatures in `lead-types.ts`:

```ts
export const LEAD_SEARCH_PIPELINE_VERSION = 'v1'

export function normalizeCompanyName(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US')
}

export function normalizeDomain(value: string | null | undefined): string | null {
  if (!value) return null
  const clean = value.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0]
  return clean || null
}

export function normalizeEmail(value: string | null | undefined): string | null {
  const clean = value?.trim().toLowerCase()
  return clean || null
}
```

Implement all store methods with Prisma `upsert`, `findUnique`, and bounded transactions. `LeadSearchStore.complete` must:

- require the search to be `RUNNING`;
- upsert directory rows through `LeadDirectoryStore`;
- insert ordered results and evidence exactly once;
- set search `SUCCEEDED`, result count, and completion time;
- replace the cache pointer only after all result writes succeed.

`LeadSearchStore.fail` updates only `ACCEPTED` or `RUNNING` rows and records a stable error code.

- [ ] **Step 4: Run focused integration tests**

Run:

```bash
npm run test:integration --workspace @aivoya/database -- --run src/leads/lead-directory-store.integration.test.ts src/leads/lead-search-store.integration.test.ts
```

Expected: PASS.

- [ ] **Step 5: Export and typecheck**

Add explicit exports to `packages/database/src/index.ts`:

```ts
export * from './leads/lead-types.js'
export * from './leads/lead-search-store.js'
export * from './leads/lead-directory-store.js'
```

Run:

```bash
npm run typecheck --workspace @aivoya/database
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/database/src/leads/lead-types.ts packages/database/src/leads/lead-search-store.ts packages/database/src/leads/lead-directory-store.ts packages/database/src/leads/lead-search-store.integration.test.ts packages/database/src/leads/lead-directory-store.integration.test.ts packages/database/src/index.ts
git commit -m "feat(database): persist lead searches and directory"
```

### Task 5: Lead, Usage, Action, and Handoff Stores

**Files:**

- Create: `packages/database/src/leads/lead-store.ts`
- Create: `packages/database/src/leads/provider-usage-store.ts`
- Create: `packages/database/src/leads/lead-action-store.ts`
- Create: `packages/database/src/leads/lead-store.integration.test.ts`
- Create: `packages/database/src/leads/lead-action-store.integration.test.ts`
- Modify: `packages/database/src/index.ts`

**Interfaces:**

- Produces:
  - `LeadStore.saveSearchResult`, `list`, `get`, `changeStage`, `appendVerification`
  - `ProviderUsageStore.appendAttempt`, `appendCacheHit`, `list`
  - `LeadActionStore.create`, `complete`, `fail`, `get`, `createCampaignHandoff`
- Consumes: Task 4 directory/search rows and existing tenant transactions.

- [ ] **Step 1: Write failing ownership, version, and retry-usage tests**

```ts
it('saves one lead per active search result and appends immutable stage history', async () => {
  const first = await withTenantTransaction(contextA, (tx) => leads.saveSearchResult(tx, {
    searchResultId,
    actorId: contextA.actorId,
  }))
  const replay = await withTenantTransaction(contextA, (tx) => leads.saveSearchResult(tx, {
    searchResultId,
    actorId: contextA.actorId,
  }))
  expect(replay.id).toBe(first.id)
  expect(await withTenantTransaction(contextA, (tx) => tx.leadStageHistory.count({
    where: { leadId: first.id },
  }))).toBe(1)
})

it('rejects a stale stage version', async () => {
  await expect(withTenantTransaction(contextA, (tx) => leads.changeStage(tx, {
    leadId,
    version: 99,
    stage: 'QUALIFIED',
    reason: 'Verified buyer fit',
    actorId: contextA.actorId,
  }))).rejects.toMatchObject({ code: 'LEAD_VERSION_CONFLICT' })
})

it('records distinct provider attempts without duplicating one attempt replay', async () => {
  await withTenantTransaction(contextA, async (tx) => {
    await usage.appendAttempt(tx, usageInput({ attemptNumber: 1 }))
    await usage.appendAttempt(tx, usageInput({ attemptNumber: 1 }))
    await usage.appendAttempt(tx, usageInput({ attemptNumber: 2 }))
    expect(await tx.providerUsageRecord.count()).toBe(2)
  })
})
```

- [ ] **Step 2: Run focused tests**

Run:

```bash
npm run test:integration --workspace @aivoya/database -- --run src/leads/lead-store.integration.test.ts src/leads/lead-action-store.integration.test.ts
```

Expected: FAIL because the stores do not exist.

- [ ] **Step 3: Implement exact store invariants**

Implement:

```ts
export class LeadStoreError extends Error {
  constructor(readonly code: 'LEAD_NOT_FOUND' | 'LEAD_VERSION_CONFLICT' | 'SEARCH_RESULT_NOT_FOUND') {
    super(code)
    this.name = 'LeadStoreError'
  }
}
```

`saveSearchResult` locks the search-result identity, upserts an active lead, and inserts the initial `NEW → NEW` history only when the lead is created.

`changeStage` uses `updateMany({ where: { id, version } })`, increments version, and inserts one stage-history row in the same transaction.

`appendVerification` inserts a unique provider operation result and updates the lead verification summary without changing stage automatically.

`ProviderUsageStore.appendAttempt` uses operation key:

```ts
`${jobId}:${generation}:${step}:${attemptNumber}`
```

`appendCacheHit` records zero credits, one total call, one cached call, and zero new calls.

`LeadActionStore.create` enforces one action per tenant, lead, action type, and pipeline version. `complete` and `fail` use the background-job generation fence. `createCampaignHandoff` requires a successful outreach action and returns the existing active handoff on replay.

- [ ] **Step 4: Run focused tests**

Run:

```bash
npm run test:integration --workspace @aivoya/database -- --run src/leads/lead-store.integration.test.ts src/leads/lead-action-store.integration.test.ts
```

Expected: PASS.

- [ ] **Step 5: Export and run database test suite**

Add:

```ts
export * from './leads/lead-store.js'
export * from './leads/provider-usage-store.js'
export * from './leads/lead-action-store.js'
```

Run:

```bash
npm test --workspace @aivoya/database
npm run typecheck --workspace @aivoya/database
```

Expected: both commands PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/database/src/leads/lead-store.ts packages/database/src/leads/provider-usage-store.ts packages/database/src/leads/lead-action-store.ts packages/database/src/leads/lead-store.integration.test.ts packages/database/src/leads/lead-action-store.integration.test.ts packages/database/src/index.ts
git commit -m "feat(database): persist leads usage and actions"
```

### Task 6: Task 3 Durable Job Creation and Development Quotas

**Files:**

- Create: `packages/database/src/leads/lead-job-store.ts`
- Create: `packages/database/src/leads/lead-job-store.integration.test.ts`
- Modify: `packages/database/src/jobs/job-store.ts`
- Modify: `packages/database/src/jobs/job-quota.ts`
- Modify: `packages/database/prisma/seed.ts`
- Modify: `packages/database/prisma/seed.integration.test.ts`
- Modify: `packages/database/src/index.ts`

**Interfaces:**

- Produces:
  - `JobStore.createRegisteredJob`
  - `LeadJobStore.createSearch`, `createAction`, `createProviderDiagnostic`
  - entitlement constants `LEAD_SEARCH_ENTITLEMENT_KEY`, `LEAD_VERIFY_ENTITLEMENT_KEY`, `LEAD_ENRICH_ENTITLEMENT_KEY`, `LEAD_OUTREACH_ENTITLEMENT_KEY`
- Consumes: contracts from Tasks 1–2, schema/stores from Tasks 3–5, shared Outbox/Event stores.

- [ ] **Step 1: Write failing atomic job acceptance test**

```ts
it('creates search, job, outbox, and public acceptance event atomically', async () => {
  const accepted = await withTenantTransaction(contextA, (tx) => leadJobs.createSearch(tx, {
    tenantId: contextA.tenantId,
    actorId: contextA.actorId,
    requestId: contextA.requestId,
    searchId,
    jobId,
    correlationId,
    businessKey: `lead-search:${searchId}`,
    requestHash: 'a'.repeat(64),
    cacheKey: 'query-cache',
    pipelineVersion: 'v1',
    requestSnapshot: { query: 'German buyers', limit: 20 },
    maxAttempts: 5,
  }))
  expect(accepted.job.type).toBe('lead.search.v1')
  expect(await owner.outboxEvent.count({ where: { backgroundJobId: jobId } })).toBe(1)
  expect(await owner.systemEvent.count({
    where: { aggregateId: searchId, name: 'lead_search.accepted' },
  })).toBe(1)
})
```

- [ ] **Step 2: Run the focused test**

Run:

```bash
npm run test:integration --workspace @aivoya/database -- --run src/leads/lead-job-store.integration.test.ts
```

Expected: FAIL because `LeadJobStore` and generic Task 3 job creation do not exist.

- [ ] **Step 3: Generalize JobStore without weakening its type boundary**

Add:

```ts
import type { JobType } from '@aivoya/contracts'

export type RegisteredJobType = JobType

export type CreateRegisteredJobInput = Readonly<{
  jobId: string
  tenantId: string
  actorId: string
  requestId: string
  correlationId: string
  businessKey: string
  type: RegisteredJobType
  input: Prisma.InputJsonObject
  maxAttempts: number
}>
```

Expose `createRegisteredJob` and route existing specialized methods through it. Keep Outbox and `job.accepted` behavior unchanged.

Implement `LeadJobStore` so domain request and shared job creation occur in the caller transaction. Append `lead_search.accepted` or `lead_action.accepted` after shared job creation.

- [ ] **Step 4: Add quota constants and seed all four entitlements**

Add to `job-quota.ts`:

```ts
export const LEAD_SEARCH_ENTITLEMENT_KEY = 'lead.search'
export const LEAD_VERIFY_ENTITLEMENT_KEY = 'lead.verify'
export const LEAD_ENRICH_ENTITLEMENT_KEY = 'lead.enrich'
export const LEAD_OUTREACH_ENTITLEMENT_KEY = 'lead.outreach'
export const LEAD_JOB_QUOTA_AMOUNT = 1n
export const leadJobPeriodKey = () => 'development'
```

In `seed.ts`, upsert all four definitions, plan entitlements, and quota buckets with development limits of `1000n`. Grant `integration.read` and `usage.read` to `sales` so the Task 3 settings and usage screens work for the seeded sales account.

- [ ] **Step 5: Run database verification**

Run:

```bash
npm run test:integration --workspace @aivoya/database -- --run src/leads/lead-job-store.integration.test.ts prisma/seed.integration.test.ts
npm test --workspace @aivoya/database
npm run typecheck --workspace @aivoya/database
```

Expected: all commands PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/database/src/leads/lead-job-store.ts packages/database/src/leads/lead-job-store.integration.test.ts packages/database/src/jobs/job-store.ts packages/database/src/jobs/job-quota.ts packages/database/prisma/seed.ts packages/database/prisma/seed.integration.test.ts packages/database/src/index.ts
git commit -m "feat(database): accept durable lead intelligence jobs"
```

### Task 7: Domain Persistence Acceptance Gate

**Files:**

- Modify: `docs/superpowers/plans/2026-07-24-task3-domain-persistence.md`

**Interfaces:**

- Produces: a verified contracts/database foundation for the durable-runtime plan.
- Consumes: all previous tasks in this plan.

- [ ] **Step 1: Run package gates**

```bash
npm run lint --workspace @aivoya/contracts
npm run typecheck --workspace @aivoya/contracts
npm test --workspace @aivoya/contracts
npm run lint --workspace @aivoya/database
npm run typecheck --workspace @aivoya/database
npm test --workspace @aivoya/database
npm run test:integration --workspace @aivoya/database
npm run db:validate
```

Expected: every command exits `0`.

- [ ] **Step 2: Verify no secret-shaped columns or contract keys**

Run:

```bash
rg -n \"api[_-]?key|authorization|bearer|secret\" packages/contracts/src/lead-intelligence.ts packages/database/prisma/schema.prisma packages/database/src/leads
```

Expected: no Task 3 persisted field or public DTO carries secret values; references in defensive tests or comments are acceptable only when they assert rejection.

- [ ] **Step 3: Verify the focused commit range**

```bash
git status --short
git log --oneline --decorate -7
```

Expected: no uncommitted source changes and seven or fewer focused commits for this plan.

- [ ] **Step 4: Mark this plan complete**

Change every completed checkbox in this file from `[ ]` to `[x]`, then commit only the checklist update:

```bash
git add docs/superpowers/plans/2026-07-24-task3-domain-persistence.md
git commit -m "docs: complete task3 persistence plan"
```
