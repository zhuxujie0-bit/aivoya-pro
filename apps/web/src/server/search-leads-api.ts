import { createHash, randomUUID } from "node:crypto"

import { buyerSearchStrategySchema } from "@aivoya/contracts"
import type { ProviderErrorCategory } from "../lib/buyer-intelligence/contracts"
import { compileMarketSearchStrategy, MarketSearchStrategyCompileError } from "./market-search-strategy-compiler"
import type { MarketSearchStrategyRepository } from "./market-search-strategy-prisma-repository"
import type { RequestActor } from "./request-actor"
import {
  createSearchOrchestrationShadowService,
  type SearchOrchestrationShadowService,
} from "./search-orchestration-shadow-service"
import {
  createInMemorySearchJobProgressStore,
  type SearchJobProgressPhase,
  type SearchJobProgressProvider,
  type SearchJobProgressStore,
} from "./search-job-progress-store"

export interface SearchLeadsServerEnv {
  NODE_ENV?: string
  TRADE_DATA_PROVIDER?: string
  IMPORTYETI_API_KEY?: string
  IMPORTYETI_BASE_URL?: string
  IMPORTYETI_SEARCH_URL?: string
  IMPORTYETI_SEARCH_CREDIT_COST?: string
  LEAD_SEARCH_PROVIDER?: string
  OUTSCRAPER_API_KEY?: string
  OUTSCRAPER_EXPANSION_QUERY_LIMIT?: string
  OUTSCRAPER_EXPANSION_RESULT_LIMIT?: string
  OUTSCRAPER_COMPANY_VERIFICATION_LIMIT?: string
  LEAD_ENRICHMENT_PROVIDER?: string
  APOLLO_API_KEY?: string
  APOLLO_ENABLE_PERSON_ENRICHMENT?: string
  APOLLO_AUTO_ENRICH_LIMIT?: string
  EMAIL_VERIFICATION_PROVIDER?: string
  EMAIL_VERIFIER_API_KEY?: string
  ZEROBOUNCE_API_KEY?: string
  LEAD_INTELLIGENCE_PROVIDER?: string
  OPENAI_API_KEY?: string
  OPENAI_MODEL?: string
  OPENAI_BASE_URL?: string
  SEARCH_ORCHESTRATION_V2_SHADOW?: string
  SEARCH_ORCHESTRATION_V2_ALL_PROVIDERS?: string
  SEARCH_ORCHESTRATION_V2_TELEMETRY?: string
  SEARCH_ORCHESTRATION_V2_WORKER_URL?: string
  SEARCH_ORCHESTRATION_V2_WORKER_TOKEN?: string
  SEARCH_ORCHESTRATION_V2_LOCAL_RUNNER?: string
  SEARCH_ORCHESTRATION_V2_DATA_MODE?: string
}

export type SearchLeadsFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

// v5 invalidates cached result sets created before local discovery expanded
// beyond the strict qualified pool.
const SEARCH_CACHE_VERSION = "task3-provider-chain-v5"
const SHARED_SEARCH_CACHE_VERSION = "shared-search-v2"
const SHARED_SEARCH_CACHE_TTL_MS = 1000 * 60 * 60 * 24 * 30
const MANUAL_CUSTOMER_LICENSE = "User provided business contact; tenant is responsible for source permission."

export interface SearchLeadsServerContext {
  actor: RequestActor
  env: SearchLeadsServerEnv
  fetch?: SearchLeadsFetch
  now: () => string
  repository: SearchLeadsRepository
  /**
   * Internal provider-result cache, deliberately separate from tenant-owned
   * leads and CRM state. Runtime composition supplies one shared instance.
   */
  sharedSearchRepository?: SearchLeadsRepository
  marketSearchStrategyRepository?: MarketSearchStrategyRepository
  shadowService?: SearchOrchestrationShadowService
  shadowDiagnostics?: SearchOrchestrationShadowDiagnosticsReader
  progressStore?: SearchJobProgressStore
}

/**
 * Safe, tenant-scoped V2 diagnostic data intended for the read-only API.
 * This deliberately excludes credentials, authorization headers, request
 * envelopes, and all raw provider payloads.
 */
export interface SearchOrchestrationShadowDiagnostics {
  dataMode: "replay" | "live"
  phase: string
  providerCounts: readonly {
    providerId: string
    raw: number
    unique: number
    rejected: number
    enriched: number
    failed: number
  }[]
  tierCounts: Readonly<Record<string, number>>
  warnings: readonly string[]
  summary: {
    legacyResultCount: number
    v2ResultCount: number
  }
  results?: readonly Record<string, unknown>[]
}

/** Worker-owned diagnostics access is always keyed to the authenticated tenant and legacy job. */
export interface SearchOrchestrationShadowDiagnosticsReader {
  getShadowDiagnostics(input: { tenantId: string; jobId: string }): Promise<SearchOrchestrationShadowDiagnostics | null>
}

export type LeadStage = "new" | "verified" | "qualified" | "in_campaign" | "disqualified"
export type VerificationStatus = "verified" | "risky" | "undeliverable" | "unknown"
export type SourceMode = "mock" | "live" | "manual" | "cached"
export type SearchLeadDiscoveryTier = "qualified" | "expanded"

export interface SearchJobInput {
  query: string
  limit: number
  detailLevel?: "discovery"
  location?: string
  radiusMiles?: number
  country?: string
  buyerType?: string
}

type CompanyCandidate = Omit<CompanyRecord, "id" | "createdAt" | "updatedAt" | "sourceIds">

export interface SearchSource {
  id: string
  providerId: string
  operation: string
  mode: SourceMode
  status: "completed" | "failed"
  capturedAt: string
  requestId?: string
  license: string
  error?: ProviderErrorBody
}

export interface CompanyRecord {
  id: string
  name: string
  normalizedName: string
  importYetiSlug?: string
  domain?: string
  website?: string
  phone?: string
  address?: string
  country?: string
  state?: string
  city?: string
  category?: string
  rating?: number
  reviewCount?: number
  sourceIds: string[]
  createdAt: string
  updatedAt: string
}

export interface ContactRecord {
  id: string
  companyId: string
  fullName: string
  title?: string
  email?: string
  phone?: string
  linkedinUrl?: string
  verificationStatus: VerificationStatus
  sourceIds: string[]
  createdAt: string
  updatedAt: string
}

export interface LeadEvidence {
  id: string
  leadId?: string
  companyId: string
  contactId?: string
  providerId: string
  sourceId: string
  claim: string
  capturedAt: string
  observedAt?: string
  confidence: number
  license: string
}

export interface LeadScores {
  credibility: number
  maturity: number
  priority: number
  reasons: string[]
}

export interface LeadRecord {
  id: string
  companyId: string
  contactId?: string
  stage: LeadStage
  sourceIds: string[]
  evidenceIds: string[]
  scores: LeadScores
  verificationStatus: VerificationStatus
  createdByUserId?: string
  createdAt: string
  updatedAt: string
}

export interface SearchLeadResult {
  id: string
  discoveryTier: SearchLeadDiscoveryTier
  company: CompanyRecord
  contact?: ContactRecord
  lead?: LeadRecord
  scores: LeadScores
  evidence: LeadEvidence[]
  matchReasons: string[]
  intelligence: LeadIntelligence
  verification: {
    phone: VerificationStatus
    email: VerificationStatus
    reverseEvidence: VerificationStatus
  }
}

export interface LeadOutreachDrafts {
  email: string
  linkedin: string
  whatsapp: string
}

export interface LeadIntelligence {
  fitSummary: string
  buyingLikelihood: "高" | "中" | "低"
  whyMatches: string[]
  evidenceSummary: string[]
  whoToContact: string
  outreachAngle: string
  drafts: LeadOutreachDrafts
  dataSources: string[]
}

export interface SearchJobRecord {
  id: string
  query: SearchJobInput
  status: "completed" | "failed"
  cacheState: "miss" | "search_cache_hit" | "idempotency_hit"
  resultCount: number
  sourceIds: string[]
  error?: ProviderErrorBody
  createdAt: string
  completedAt?: string
}

export interface ProviderUsageEntry {
  id: string
  providerId: string
  operation: string
  credits: number
  totalCallCount: number
  cachedCallCount: number
  newCallCount: number
  status: "completed" | "failed" | "cached"
  requestId?: string
  searchJobId?: string
  recordedAt: string
}

export interface VerificationResult {
  id: string
  leadId: string
  providerId: string
  channel: "email" | "phone" | "reverse_evidence"
  status: VerificationStatus
  capturedAt: string
  sourceId: string
}

export interface LeadStageHistory {
  id: string
  leadId: string
  fromStage: LeadStage
  toStage: LeadStage
  reason: string
  changedAt: string
}

export interface LeadImportResult {
  id: string
  importedCount: number
  duplicateCount: number
  errorCount: number
  errors: Array<{ row: number; message: string }>
  createdAt: string
}

export interface ProviderErrorBody {
  providerId: string
  category: ProviderErrorCategory
  message: string
  retryable: boolean
  statusCode?: number
  requestId?: string
}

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

export class ManualCustomerConflictError extends Error {
  constructor() {
    super("Contact email is already assigned to another company.")
    this.name = "ManualCustomerConflictError"
  }
}

export class ManualCustomerIdentityAmbiguityError extends Error {
  constructor() {
    super("Manual customer identity is ambiguous")
    this.name = "ManualCustomerIdentityAmbiguityError"
  }
}

export interface SearchLeadsRepository {
  getJob(id: string): Promise<SearchJobRecord | null>
  saveJob(job: SearchJobRecord, results: SearchLeadResult[]): Promise<void>
  getResults(jobId: string): Promise<SearchLeadResult[]>
  getJobIdByIdempotencyKey(key: string): Promise<string | null>
  saveIdempotencyKey(key: string, jobId: string): Promise<void>
  getJobIdByCacheKey(key: string): Promise<string | null>
  saveCacheKey(key: string, jobId: string): Promise<void>
  appendSource(source: SearchSource): Promise<void>
  getSource(id: string): Promise<SearchSource | null>
  upsertCompany(input: Omit<CompanyRecord, "id" | "createdAt" | "updatedAt">): Promise<{ company: CompanyRecord; duplicate: boolean }>
  upsertContact(input: Omit<ContactRecord, "id" | "createdAt" | "updatedAt">): Promise<{ contact: ContactRecord; duplicate: boolean }>
  upsertLead(input: Omit<LeadRecord, "id" | "createdAt" | "updatedAt">): Promise<{ lead: LeadRecord; duplicate: boolean }>
  getLead(id: string): Promise<(LeadRecord & { company: CompanyRecord; contact?: ContactRecord; evidence: LeadEvidence[] }) | null>
  listLeads(): Promise<Array<LeadRecord & { company: CompanyRecord; contact?: ContactRecord; evidence: LeadEvidence[] }>>
  appendEvidence(evidence: LeadEvidence): Promise<void>
  appendUsage(entry: ProviderUsageEntry): Promise<void>
  listUsage(): Promise<ProviderUsageEntry[]>
  appendVerification(result: VerificationResult): Promise<void>
  appendStageHistory(entry: LeadStageHistory): Promise<void>
  listStageHistory(leadId: string): Promise<LeadStageHistory[]>
  updateLeadStage(leadId: string, stage: LeadStage, now: string): Promise<LeadRecord | null>
  saveManualCustomer(input: SaveManualCustomerInput): Promise<SaveManualCustomerResult>
}

export interface SearchLeadsRepositoryFactory {
  forTenant(tenantId: string): SearchLeadsRepository
}

export function createInMemorySearchLeadsRepository(): SearchLeadsRepository {
  const jobs = new Map<string, SearchJobRecord>()
  const resultsByJob = new Map<string, SearchLeadResult[]>()
  const idempotency = new Map<string, string>()
  const cache = new Map<string, string>()
  let sources = new Map<string, SearchSource>()
  let companies = new Map<string, CompanyRecord>()
  let companyKeys = new Map<string, string>()
  let contacts = new Map<string, ContactRecord>()
  let contactKeys = new Map<string, string>()
  let leads = new Map<string, LeadRecord>()
  let leadKeys = new Map<string, string>()
  let evidence = new Map<string, LeadEvidence>()
  const usage: ProviderUsageEntry[] = []
  const stageHistory: LeadStageHistory[] = []
  const verifications: VerificationResult[] = []

  return {
    async getJob(id) {
      return jobs.get(id) ?? null
    },
    async saveJob(job, results) {
      jobs.set(job.id, job)
      resultsByJob.set(job.id, results)
    },
    async getResults(jobId) {
      return resultsByJob.get(jobId) ?? []
    },
    async getJobIdByIdempotencyKey(key) {
      return idempotency.get(key) ?? null
    },
    async saveIdempotencyKey(key, jobId) {
      idempotency.set(key, jobId)
    },
    async getJobIdByCacheKey(key) {
      return cache.get(key) ?? null
    },
    async saveCacheKey(key, jobId) {
      cache.set(key, jobId)
    },
    async appendSource(source) {
      sources.set(source.id, source)
    },
    async getSource(id) {
      return sources.get(id) ?? null
    },
    async upsertCompany(input) {
      const key = companyDedupKey(input)
      const existingId = companyKeys.get(key)
      if (existingId) {
        const existing = companies.get(existingId)
        if (existing) {
          const merged = {
            ...existing,
            ...withoutEmpty(input),
            sourceIds: uniqueStrings([...existing.sourceIds, ...input.sourceIds]),
            updatedAt: currentIsoFallback(existing.updatedAt),
          }
          companies.set(existing.id, merged)
          return { company: merged, duplicate: true }
        }
      }
      const company = {
        ...input,
        id: `company-${stableHash(key)}`,
        createdAt: isoNow(),
        updatedAt: isoNow(),
      }
      companyKeys.set(key, company.id)
      companies.set(company.id, company)
      return { company, duplicate: false }
    },
    async upsertContact(input) {
      const key = contactDedupKey(input)
      const existingId = contactKeys.get(key)
      if (existingId) {
        const existing = contacts.get(existingId)
        if (existing) {
          const merged = {
            ...existing,
            ...withoutEmpty(input),
            sourceIds: uniqueStrings([...existing.sourceIds, ...input.sourceIds]),
            updatedAt: currentIsoFallback(existing.updatedAt),
          }
          contacts.set(existing.id, merged)
          return { contact: merged, duplicate: true }
        }
      }
      const contact = {
        ...input,
        id: `contact-${stableHash(key)}`,
        createdAt: isoNow(),
        updatedAt: isoNow(),
      }
      contactKeys.set(key, contact.id)
      contacts.set(contact.id, contact)
      return { contact, duplicate: false }
    },
    async upsertLead(input) {
      const key = leadDedupKey(input)
      const existingId = leadKeys.get(key)
      if (existingId) {
        const existing = leads.get(existingId)
        if (existing) {
          const merged = {
            ...existing,
            ...input,
            sourceIds: uniqueStrings([...existing.sourceIds, ...input.sourceIds]),
            evidenceIds: uniqueStrings([...existing.evidenceIds, ...input.evidenceIds]),
            updatedAt: isoNow(),
          }
          leads.set(existing.id, merged)
          return { lead: merged, duplicate: true }
        }
      }
      const lead = {
        ...input,
        id: `lead-${stableHash(key)}`,
        createdAt: isoNow(),
        updatedAt: isoNow(),
      }
      leadKeys.set(key, lead.id)
      leads.set(lead.id, lead)
      return { lead, duplicate: false }
    },
    async getLead(id) {
      const lead = leads.get(id)
      return lead ? expandLead(lead, companies, contacts, evidence) : null
    },
    async listLeads() {
      return Array.from(leads.values()).map((lead) => expandLead(lead, companies, contacts, evidence))
    },
    async appendEvidence(item) {
      evidence.set(item.id, item)
    },
    async appendUsage(entry) {
      usage.push(entry)
    },
    async listUsage() {
      return [...usage]
    },
    async appendVerification(result) {
      verifications.push(result)
    },
    async appendStageHistory(entry) {
      stageHistory.push(entry)
    },
    async listStageHistory(leadId) {
      return stageHistory.filter((entry) => entry.leadId === leadId)
    },
    async updateLeadStage(leadId, stage, now) {
      const lead = leads.get(leadId)
      if (!lead) return null
      const updated = { ...lead, stage, updatedAt: now }
      leads.set(leadId, updated)
      return updated
    },
    async saveManualCustomer(input) {
      const stagedSources = new Map(sources)
      const stagedCompanies = new Map(companies)
      const stagedCompanyKeys = new Map(companyKeys)
      const stagedContacts = new Map(contacts)
      const stagedContactKeys = new Map(contactKeys)
      const stagedLeads = new Map(leads)
      const stagedLeadKeys = new Map(leadKeys)
      const stagedEvidence = new Map(evidence)
      const companyInput = normalizeManualCompany(input.customer.company, input.source.id)
      const companyCandidates = Array.from(stagedCompanies.values()).filter((company) =>
        manualCompanyIdentityMatches(company, companyInput))
      const existingCompany = oneManualIdentityCandidate(companyCandidates)
      const company: CompanyRecord = existingCompany
        ? {
            ...existingCompany,
            ...nonEmptyManualFields(companyInput),
            sourceIds: uniqueStrings([...existingCompany.sourceIds, input.source.id]),
            updatedAt: input.createdAt,
          }
        : {
            ...companyInput,
            id: `company-${randomUUID()}`,
            createdAt: input.createdAt,
            updatedAt: input.createdAt,
          }
      stagedCompanies.set(company.id, company)
      stagedCompanyKeys.set(manualCompanyDedupKey(company), company.id)

      const contactInput = normalizeManualContact(input.customer.contact, company.id, input.source.id)
      const contactCandidates = Array.from(stagedContacts.values()).filter((contact) =>
        manualContactIdentityMatches(contact, contactInput))
      const existingContact = oneManualIdentityCandidate(contactCandidates)
      if (existingContact && contactInput.email && existingContact.companyId !== company.id) {
        throw new ManualCustomerConflictError()
      }
      const contact: ContactRecord = existingContact
        ? {
            ...existingContact,
            ...manualContactUpdateFields(contactInput),
            verificationStatus: existingContact.verificationStatus,
            sourceIds: uniqueStrings([...existingContact.sourceIds, input.source.id]),
            updatedAt: input.createdAt,
          }
        : {
            ...contactInput,
            id: `contact-${randomUUID()}`,
            verificationStatus: "unknown",
            createdAt: input.createdAt,
            updatedAt: input.createdAt,
          }
      stagedContacts.set(contact.id, contact)
      stagedContactKeys.set(manualContactDedupKey(contact), contact.id)

      const leadKey = manualLeadDedupKey(company.id, contact.id)
      const existingLead = oneManualIdentityCandidate(Array.from(stagedLeads.values()).filter((lead) =>
        lead.companyId === company.id && lead.contactId === contact.id))
      const leadId = existingLead?.id ?? `lead-${randomUUID()}`
      const manualEvidence: LeadEvidence = {
        ...input.evidence,
        leadId,
        companyId: company.id,
        contactId: contact.id,
        providerId: "manual",
        sourceId: input.source.id,
        confidence: 0.58,
        license: MANUAL_CUSTOMER_LICENSE,
      }
      stagedSources.set(input.source.id, {
        ...input.source,
        providerId: "manual",
        operation: "manual_customer_entry",
        mode: "manual",
        status: "completed",
        license: MANUAL_CUSTOMER_LICENSE,
      })
      stagedEvidence.set(manualEvidence.id, manualEvidence)
      const lead: LeadRecord = existingLead
        ? {
            ...existingLead,
            sourceIds: uniqueStrings([...existingLead.sourceIds, input.source.id]),
            evidenceIds: uniqueStrings([...existingLead.evidenceIds, manualEvidence.id]),
            updatedAt: input.createdAt,
          }
        : {
            id: leadId,
            companyId: company.id,
            contactId: contact.id,
            stage: "new",
            sourceIds: [input.source.id],
            evidenceIds: [manualEvidence.id],
            scores: scoreLeadCandidate({ company, contact, evidence: [manualEvidence] }),
            verificationStatus: "unknown",
            createdByUserId: input.actor.userId,
            createdAt: input.createdAt,
            updatedAt: input.createdAt,
          }
      stagedLeads.set(lead.id, lead)
      stagedLeadKeys.set(leadKey, lead.id)

      sources = stagedSources
      companies = stagedCompanies
      companyKeys = stagedCompanyKeys
      contacts = stagedContacts
      contactKeys = stagedContactKeys
      leads = stagedLeads
      leadKeys = stagedLeadKeys
      evidence = stagedEvidence
      return {
        duplicate: Boolean(existingLead),
        lead: {
          ...lead,
          company,
          contact,
          evidence: lead.evidenceIds.flatMap((id) => {
            const item = stagedEvidence.get(id)
            return item ? [item] : []
          }),
        },
      }
    },
  }
}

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

export function createSearchLeadsServerContext(input: {
  actor?: RequestActor
  env?: SearchLeadsServerEnv
  fetch?: SearchLeadsFetch
  now?: () => string
  repository?: SearchLeadsRepository
  sharedSearchRepository?: SearchLeadsRepository
  marketSearchStrategyRepository?: MarketSearchStrategyRepository
  shadowService?: SearchOrchestrationShadowService
  shadowDiagnostics?: SearchOrchestrationShadowDiagnosticsReader
  progressStore?: SearchJobProgressStore
} = {}): SearchLeadsServerContext {
  return {
    actor: input.actor ?? { tenantId: "default", userId: "development-user", role: "sales" },
    env: input.env ?? {},
    fetch: input.fetch ?? defaultFetch(),
    now: input.now ?? (() => new Date().toISOString()),
    repository: input.repository ?? createInMemorySearchLeadsRepository(),
    sharedSearchRepository: input.sharedSearchRepository,
    marketSearchStrategyRepository: input.marketSearchStrategyRepository,
    shadowService: input.shadowService ?? createSearchOrchestrationShadowService({ env: input.env ?? {} }),
    shadowDiagnostics: input.shadowDiagnostics,
    progressStore: input.progressStore ?? createInMemorySearchJobProgressStore(),
  }
}

export async function handleSearchLeadsApiRequest(
  request: Request,
  context: SearchLeadsServerContext = createSearchLeadsServerContext(),
): Promise<Response> {
  const url = new URL(request.url)
  const path = url.pathname

  if (request.method === "OPTIONS") return jsonResponse({}, 204)
  if (path === "/api/v1/provider-usage") {
    return requireMethod(request, "GET") ?? handleProviderUsage(context)
  }
  if (path === "/api/v1/search-jobs") {
    return requireMethod(request, "POST") ?? handleCreateSearchJob(request, context)
  }
  if (path === "/api/v1/search-jobs/strategy-handoff") {
    return requireMethod(request, "POST") ?? handleStrategyHandoff(request, context)
  }
  const shadowDiagnosticsMatch = path.match(/^\/api\/v1\/search-jobs\/([^/]+)\/v2-shadow$/)
  if (shadowDiagnosticsMatch) {
    return requireMethod(request, "GET") ?? handleShadowDiagnostics(shadowDiagnosticsMatch[1], context)
  }
  const searchProgressMatch = path.match(/^\/api\/v1\/search-jobs\/([^/]+)\/progress$/)
  if (searchProgressMatch) {
    return requireMethod(request, "GET") ?? handleSearchJobProgress(decodeURIComponent(searchProgressMatch[1]), context)
  }
  const searchLeadPoolMatch = path.match(/^\/api\/v1\/search-jobs\/([^/]+)\/lead-pool$/)
  if (searchLeadPoolMatch) {
    return requireMethod(request, "POST") ?? handleAddSearchResultsToLeadPool(decodeURIComponent(searchLeadPoolMatch[1]), request, context)
  }
  if (path === "/api/v1/search-contacts/reveal") {
    return requireMethod(request, "POST") ?? handleRevealSearchContact(request, context)
  }
  if (path === "/api/v1/leads") {
    if (request.method === "GET") return handleListLeads(context)
    if (request.method === "POST") return handleCreateLead(request, context)
    return methodNotAllowed(["GET", "POST"])
  }
  if (path === "/api/v1/leads/imports") {
    return requireMethod(request, "POST") ?? handleImportLeads(request, context)
  }

  const searchResultsMatch = path.match(/^\/api\/v1\/search-jobs\/([^/]+)\/results$/)
  if (searchResultsMatch) {
    return requireMethod(request, "GET") ?? handleSearchJobResults(decodeURIComponent(searchResultsMatch[1]), context)
  }

  const searchJobMatch = path.match(/^\/api\/v1\/search-jobs\/([^/]+)$/)
  if (searchJobMatch) {
    return requireMethod(request, "GET") ?? handleGetSearchJob(decodeURIComponent(searchJobMatch[1]), context)
  }

  const leadVerifyMatch = path.match(/^\/api\/v1\/leads\/([^/]+)\/verify$/)
  if (leadVerifyMatch) {
    return requireMethod(request, "POST") ?? handleVerifyLead(decodeURIComponent(leadVerifyMatch[1]), context)
  }

  if (path === "/api/v1/leads/batch-verify") {
    return requireMethod(request, "POST") ?? handleBatchVerifyLeads(request, context)
  }

  const leadStageMatch = path.match(/^\/api\/v1\/leads\/([^/]+)\/stage$/)
  if (leadStageMatch) {
    return requireMethod(request, "POST") ?? handleUpdateLeadStage(decodeURIComponent(leadStageMatch[1]), request, context)
  }

  const leadMatch = path.match(/^\/api\/v1\/leads\/([^/]+)$/)
  if (leadMatch) {
    return requireMethod(request, "GET") ?? handleGetLead(decodeURIComponent(leadMatch[1]), context)
  }

  return jsonResponse({
    ok: false,
    error: providerError("task3", "record_not_found", `No Task 3 route matches ${path}.`, false),
  }, 404)
}

async function handleShadowDiagnostics(jobId: string, context: SearchLeadsServerContext): Promise<Response> {
  if (!context.shadowDiagnostics) return jsonResponse({ ok: false, error: { code: "unavailable", message: "V2 diagnostics unavailable" } }, 503)
  try {
    const diagnostics = await context.shadowDiagnostics.getShadowDiagnostics({ tenantId: context.actor.tenantId, jobId })
    if (!diagnostics) return jsonResponse({ ok: false, error: { code: "not_found", message: "V2 diagnostics not found" } }, 404)
    return jsonResponse({ ok: true, data: diagnostics })
  } catch {
    return jsonResponse({ ok: false, error: { code: "unavailable", message: "V2 diagnostics unavailable" } }, 503)
  }
}

async function handleStrategyHandoff(request: Request, context: SearchLeadsServerContext): Promise<Response> {
  if (!context.marketSearchStrategyRepository) return jsonResponse({ ok: false, error: providerError("task3", "missing_config", "Market search strategy persistence is required for strategy handoff.", false) }, 503)
  const body = recordValue(await readJsonBody(request))
  const productId = cleanString(body.productId)
  const strategyVersion = cleanString(body.strategyVersion)
  const strategyFingerprint = cleanString(body.strategyFingerprint)
  const productProfileVersion = cleanString(body.productProfileVersion)
  const productProfileFingerprint = cleanString(body.productProfileFingerprint)
  const marketBriefVersion = cleanString(body.marketBriefVersion)
  const marketBriefFingerprint = cleanString(body.marketBriefFingerprint)
  const asOf = cleanString(body.asOf)
  const discoveryRunId = cleanString(body.discoveryRunId)
  const estimatedProviderCalls = numberValue(body.estimatedProviderCalls)
  const evidence = arrayValue(body.evidence).flatMap((value) => {
    const item = recordValue(value)
    const id = cleanString(item.id)
    const type = cleanString(item.type)
    return id && type ? [{ id, type }] : []
  })
  if (!productId || !strategyVersion || !strategyFingerprint || !productProfileVersion || !productProfileFingerprint || !marketBriefVersion || !marketBriefFingerprint || !asOf || !discoveryRunId || estimatedProviderCalls === undefined) {
    return jsonResponse({ ok: false, error: providerError("task3", "validation_failed", "Strategy handoff requires exact artifact identities, asOf, evidence, provider estimate, and discoveryRunId.", false) }, 400)
  }
  const stored = await context.marketSearchStrategyRepository.getBuyerSearchStrategy({ tenantId: context.actor.tenantId, productId, version: strategyVersion, fingerprint: strategyFingerprint })
  if (!stored) return jsonResponse({ ok: false, error: providerError("task3", "record_not_found", "The requested buyer search strategy was not found for this tenant.", false) }, 404)
  const parsed = buyerSearchStrategySchema.safeParse(stored.canonicalJson)
  if (!parsed.success || parsed.data.fingerprint !== stored.fingerprint) return jsonResponse({ ok: false, error: providerError("task3", "validation_failed", "Stored buyer search strategy is not a valid immutable public contract.", false) }, 409)
  try {
    const handoff = compileMarketSearchStrategy({ strategy: parsed.data, tenantId: context.actor.tenantId, productId, productProfileVersion, productProfileFingerprint, marketBriefVersion, marketBriefFingerprint, asOf, evidence, estimatedProviderCalls })
    const binding = await context.marketSearchStrategyRepository.bindDiscovery({ id: `discovery-binding-${stableHash(`${context.actor.tenantId}:${discoveryRunId}`)}`, tenantId: context.actor.tenantId, discoveryRunId, productId, productProfileVersion, productProfileFingerprint, marketBriefVersion, marketBriefFingerprint, strategyVersion, strategyFingerprint })
    return jsonResponse({ ok: true, handoff, binding }, 200)
  } catch (error) {
    const message = error instanceof MarketSearchStrategyCompileError || error instanceof Error ? error.message : "Strategy handoff failed."
    return jsonResponse({ ok: false, error: providerError("task3", "validation_failed", message, false) }, 409)
  }
}

async function handleCreateSearchJob(request: Request, context: SearchLeadsServerContext): Promise<Response> {
  const parsed = await parseSearchJobInput(request)
  if (!parsed.ok) return jsonResponse({ ok: false, error: parsed.error }, 400)

  const idempotencyKey = cleanString(request.headers.get("Idempotency-Key")) || `search:${stableHash(JSON.stringify(parsed.input))}`
  const existingJobId = await context.repository.getJobIdByIdempotencyKey(idempotencyKey)
  if (existingJobId) {
    const existing = await context.repository.getJob(existingJobId)
    if (existing) {
      const results = await context.repository.getResults(existing.id)
      publishSearchProgress(context, existing.id, {
        phase: existing.status === "completed" ? "completed" : "failed",
        discovered: results.length,
        unique: results.length,
        processed: results.length,
        target: existing.query.limit,
      })
      return jsonResponse({ ok: true, job: { ...existing, cacheState: "idempotency_hit" }, results }, 200)
    }
  }

  const cacheKey = `search:${SEARCH_CACHE_VERSION}:${stableHash(JSON.stringify(canonicalSearchInput(parsed.input)))}`
  const cachedJobId = await context.repository.getJobIdByCacheKey(cacheKey)
  if (cachedJobId) {
    const cached = await context.repository.getJob(cachedJobId)
    if (cached) {
      await context.repository.saveIdempotencyKey(idempotencyKey, cached.id)
      const results = await context.repository.getResults(cached.id)
      publishSearchProgress(context, cached.id, {
        phase: "completed",
        discovered: results.length,
        unique: results.length,
        processed: results.length,
        target: cached.query.limit,
      })
      await context.repository.appendUsage(usageEntry({
        providerId: "search-cache",
        operation: "search_cache",
        status: "cached",
        cachedCallCount: 1,
        newCallCount: 0,
        requestId: idempotencyKey,
        searchJobId: cached.id,
        now: context.now(),
      }))
      return jsonResponse({ ok: true, job: { ...cached, cacheState: "search_cache_hit" }, results }, 200)
    }
  }

  const sharedCacheKey = sharedSearchCacheKey(parsed.input)
  const shared = await loadFreshSharedSearch(context, sharedCacheKey, parsed.input.limit)
  if (shared) {
    const jobId = `search-job-${stableHash(`${parsed.input.query}:${idempotencyKey}`)}`
    const job: SearchJobRecord = {
      id: jobId,
      query: parsed.input,
      status: "completed",
      cacheState: "search_cache_hit",
      resultCount: shared.results.length,
      sourceIds: shared.job.sourceIds,
      createdAt: context.now(),
      completedAt: context.now(),
    }
    await context.repository.saveJob(job, shared.results)
    await context.repository.saveCacheKey(cacheKey, job.id)
    await context.repository.saveIdempotencyKey(idempotencyKey, job.id)
    await context.repository.appendUsage(usageEntry({
      providerId: "shared-search-cache",
      operation: "reused_provider_results",
      status: "cached",
      cachedCallCount: 1,
      newCallCount: 0,
      requestId: idempotencyKey,
      searchJobId: job.id,
      now: context.now(),
    }))
    publishSearchProgress(context, job.id, {
      phase: "completed",
      discovered: shared.results.length,
      unique: shared.results.length,
      processed: shared.results.length,
      target: parsed.input.limit,
    })
    // Reusing V1 discovery must not suppress the per-job V2 comparison. The
    // cached V1 records are passed through unchanged, so this adds no V1
    // provider calls or cache mutation.
    scheduleSearchOrchestrationShadow(context, job, parsed.input, shared.results)
    return jsonResponse({ ok: true, job, results: shared.results }, 200)
  }

  const discoveryProvider = createCompanyDiscoveryProvider(context, parsed.input)
  const verificationProvider = createOutscraperProvider(context)
  const enrichmentProvider = createApolloProvider(context)
  const discoveryOnly = parsed.input.detailLevel === "discovery"
  const jobId = `search-job-${stableHash(`${parsed.input.query}:${idempotencyKey}`)}`
  const sourceIds: string[] = []
  let discoveredCandidates = 0
  let processedCandidates = 0
  let progressProviders: SearchJobProgressProvider[] = []
  const primaryDiscoveryProviderId = companyDiscoveryProviderId(context, parsed.input)

  publishSearchProgress(context, jobId, {
    phase: "planning",
    target: parsed.input.limit,
  })

  try {
    let discovery: Awaited<ReturnType<typeof discoveryProvider.search>>
    try {
      progressProviders = updateProgressProvider(progressProviders, primaryDiscoveryProviderId, "running", 0)
      publishSearchProgress(context, jobId, {
        phase: "discovering",
        target: parsed.input.limit,
        providers: progressProviders,
      })
      discovery = await discoveryProvider.search(parsed.input, jobId)
    } catch (error) {
      // When trade-data discovery is unavailable (credits exhausted, quota,
      // outage), fall back to Maps discovery instead of failing the search.
      if (!(error instanceof SearchLeadProviderError)
        || error.providerId === "outscraper"
        || normalizeProviderName(context.env.LEAD_SEARCH_PROVIDER, "mock") !== "outscraper") {
        throw error
      }
      progressProviders = updateProgressProvider(progressProviders, primaryDiscoveryProviderId, "failed", 0)
      progressProviders = updateProgressProvider(progressProviders, "outscraper", "running", 0)
      publishSearchProgress(context, jobId, {
        phase: "discovering",
        target: parsed.input.limit,
        providers: progressProviders,
      })
      discovery = await verificationProvider.search(parsed.input, jobId)
    }
    sourceIds.push(discovery.source.id)
    await context.repository.appendSource(discovery.source)
    await context.repository.appendUsage(discovery.usage)
    discoveredCandidates += discovery.companies.length
    progressProviders = updateProgressProvider(progressProviders, discovery.source.providerId, "completed", discovery.companies.length)

    const results: SearchLeadResult[] = []
    const processedCompanyIds = new Set<string>()
    type EnrichmentResult = Awaited<ReturnType<typeof enrichmentProvider.enrich>>
    let enrichmentAvailability: "unknown" | "available" | "unavailable" = "unknown"
    let enrichmentProbe: { companyId: string; promise: Promise<EnrichmentResult> } | undefined
    const automaticCompanyVerificationLimit = clampInt(numberValue(context.env.OUTSCRAPER_COMPANY_VERIFICATION_LIMIT) ?? 10, 0, 100)
    let automaticCompanyVerificationCount = 0
    const automaticEnrichmentLimit = clampInt(numberValue(context.env.APOLLO_AUTO_ENRICH_LIMIT) ?? 10, 0, 100)
    let automaticEnrichmentCount = 0
    const enrichmentIsUnavailable = () => enrichmentAvailability === "unavailable"
    const reserveAutomaticCompanyVerification = () => {
      if (automaticCompanyVerificationCount >= automaticCompanyVerificationLimit) return false
      automaticCompanyVerificationCount += 1
      return true
    }
    const reserveAutomaticEnrichment = () => {
      if (automaticEnrichmentCount >= automaticEnrichmentLimit) return false
      automaticEnrichmentCount += 1
      return true
    }
    const enrichCompany = async (company: CompanyRecord): Promise<EnrichmentResult> => {
      if (enrichmentAvailability === "unavailable") return {}

      const execute = async (): Promise<EnrichmentResult> => {
        try {
          if (normalizeProviderName(context.env.LEAD_ENRICHMENT_PROVIDER, "manual") === "apollo") {
            progressProviders = updateProgressProvider(progressProviders, "apollo", "running", 0)
            publishSearchProgress(context, jobId, {
              phase: "verifying",
              discovered: discoveredCandidates,
              unique: results.length,
              processed: processedCandidates,
              target: parsed.input.limit,
              providers: progressProviders,
            })
          }
          const enrichment = await enrichmentProvider.enrich(company, parsed.input, jobId)
          enrichmentAvailability = enrichment.source?.status === "failed" ? "unavailable" : "available"
          return enrichment
        } catch (error) {
          if (!(error instanceof SearchLeadProviderError)) throw error
          enrichmentAvailability = "unavailable"
          console.warn("[search-leads] optional contact enrichment failed; preserving company result", {
            providerId: error.providerId,
            category: error.category,
            statusCode: error.statusCode,
            requestId: error.requestId,
          })
          return {}
        }
      }

      if (enrichmentAvailability === "unknown") {
        if (!enrichmentProbe) {
          enrichmentProbe = { companyId: company.id, promise: execute() }
        }
        const probe = enrichmentProbe
        const result = await probe.promise
        if (probe.companyId === company.id) return result
        if (enrichmentIsUnavailable()) return {}
      }
      return execute()
    }
    const processCandidate = async (
      candidate: CompanyCandidate,
      currentDiscovery: typeof discovery,
      discoveryTier: SearchLeadDiscoveryTier,
    ): Promise<SearchLeadResult | undefined> => {
      {
        if (discoveryTier === "qualified" && shouldSkipCompanyCandidate(candidate, parsed.input)) return undefined
        if (discoveryTier === "expanded" && !isExpandedDiscoveryCandidate(candidate, parsed.input)) return undefined
        const resultSourceIds = [currentDiscovery.source.id]
        const verification = discoveryTier === "expanded"
          || discoveryOnly
          || currentDiscovery.source.providerId === "outscraper"
          || !reserveAutomaticCompanyVerification()
          ? {}
          : await verificationProvider.verifyCompany(candidate, parsed.input, jobId)
        if (verification.source) {
          sourceIds.push(verification.source.id)
          resultSourceIds.push(verification.source.id)
          await context.repository.appendSource(verification.source)
          progressProviders = updateProgressProvider(
            progressProviders,
            verification.source.providerId,
            verification.source.status === "failed" ? "failed" : "completed",
            1,
          )
        }
        if (verification.usage) {
          await context.repository.appendUsage(verification.usage)
        }
        const mergedCandidate = mergeCompanyCandidate(candidate, verification.company)
        if (discoveryTier === "qualified" && shouldSkipCompanyCandidate(mergedCandidate, parsed.input)) return undefined
        if (discoveryTier === "expanded" && !isExpandedDiscoveryCandidate(mergedCandidate, parsed.input)) return undefined
        const companyResult = await context.repository.upsertCompany({
          ...mergedCandidate,
          sourceIds: uniqueStrings(resultSourceIds),
        })
        if (processedCompanyIds.has(companyResult.company.id)) return undefined
        processedCompanyIds.add(companyResult.company.id)
        const enrichment = discoveryTier === "expanded" || discoveryOnly || !reserveAutomaticEnrichment()
          ? {}
          : await enrichCompany(companyResult.company)
        if (enrichment.source) {
          sourceIds.push(enrichment.source.id)
          resultSourceIds.push(enrichment.source.id)
          await context.repository.appendSource(enrichment.source)
          progressProviders = updateProgressProvider(
            progressProviders,
            enrichment.source.providerId,
            enrichment.source.status === "failed" ? "failed" : "completed",
            1,
          )
        }
        if (enrichment.usage) {
          await context.repository.appendUsage(enrichment.usage)
        }
        let contactResult = enrichment.contact
          ? await context.repository.upsertContact({
            ...enrichment.contact,
            companyId: companyResult.company.id,
            sourceIds: enrichment.source ? [enrichment.source.id] : [currentDiscovery.source.id],
          })
          : undefined
        let emailVerification: Awaited<ReturnType<typeof verifySearchContactEmail>>
        if (discoveryTier === "qualified" && !discoveryOnly && contactResult?.contact.email) {
          try {
            emailVerification = await verifySearchContactEmail({
              leadKey: `${jobId}:${companyResult.company.id}:${contactResult.contact.id}`,
              email: contactResult.contact.email,
              context,
            })
          } catch (error) {
            if (!(error instanceof SearchLeadProviderError)) throw error
            console.warn("[search-leads] optional email verification failed; preserving contact result", {
              providerId: error.providerId,
              category: error.category,
              statusCode: error.statusCode,
              requestId: error.requestId,
            })
          }
        }
        if (emailVerification?.source) {
          sourceIds.push(emailVerification.source.id)
          resultSourceIds.push(emailVerification.source.id)
          await context.repository.appendSource(emailVerification.source)
        }
        if (emailVerification?.usage) {
          await context.repository.appendUsage(emailVerification.usage)
        }
        if (emailVerification?.verification) {
          await context.repository.appendVerification(emailVerification.verification)
        }
        if (emailVerification?.status && contactResult?.contact) {
          contactResult = await context.repository.upsertContact({
            companyId: companyResult.company.id,
            fullName: contactResult.contact.fullName,
            title: contactResult.contact.title,
            email: contactResult.contact.email,
            phone: contactResult.contact.phone,
            linkedinUrl: contactResult.contact.linkedinUrl,
            verificationStatus: emailVerification.status,
            sourceIds: uniqueStrings([...contactResult.contact.sourceIds, ...(emailVerification.source ? [emailVerification.source.id] : [])]),
          })
        }
        const evidenceItems = buildSearchEvidence({
          company: companyResult.company,
          contact: contactResult?.contact,
          discoverySource: currentDiscovery.source,
          verificationSource: verification.source,
          enrichmentSource: enrichment.source,
          emailVerificationSource: emailVerification?.source,
          emailVerificationStatus: emailVerification?.status,
          now: context.now(),
        })
        for (const item of evidenceItems) await context.repository.appendEvidence(item)
        const scores = scoreLeadCandidate({
          company: companyResult.company,
          contact: contactResult?.contact,
          evidence: evidenceItems,
        })
        const intelligenceInput = {
          input: parsed.input,
          company: companyResult.company,
          contact: contactResult?.contact,
          scores,
          evidence: evidenceItems,
          sources: [currentDiscovery.source, verification.source, enrichment.source, emailVerification?.source].filter((source): source is SearchSource => Boolean(source)),
        }
        const intelligenceResult = discoveryTier === "expanded" || discoveryOnly
          ? { intelligence: buildLeadIntelligence(intelligenceInput) }
          : await resolveLeadIntelligence({ ...intelligenceInput, context, jobId })
        if (intelligenceResult.source) {
          sourceIds.push(intelligenceResult.source.id)
          resultSourceIds.push(intelligenceResult.source.id)
          await context.repository.appendSource(intelligenceResult.source)
        }
        if (intelligenceResult.usage) {
          await context.repository.appendUsage(intelligenceResult.usage)
        }
        return {
          id: `result-${stableHash(`${jobId}:${companyResult.company.id}:${contactResult?.contact.id ?? "company"}`)}`,
          discoveryTier,
          company: companyResult.company,
          contact: contactResult?.contact,
          scores,
          evidence: evidenceItems,
          matchReasons: scores.reasons,
          intelligence: intelligenceResult.intelligence,
          verification: {
            phone: companyResult.company.phone ? "risky" : "unknown",
            email: contactResult?.contact.verificationStatus ?? "unknown",
            reverseEvidence: currentDiscovery.source.providerId === "importyeti" ? "verified" : "risky",
          },
        }
      }
    }
    // Candidates are verified/enriched in parallel batches so large searches
    // finish inside the CDN's ~100s request ceiling instead of timing out.
    const SEARCH_CANDIDATE_CONCURRENCY = 6
    const processDiscovery = async (
      currentDiscovery: typeof discovery,
      discoveryTier: SearchLeadDiscoveryTier,
    ): Promise<void> => {
      const candidates = currentDiscovery.companies
      for (let index = 0; index < candidates.length && results.length < parsed.input.limit; index += SEARCH_CANDIDATE_CONCURRENCY) {
        const batch = candidates.slice(index, index + SEARCH_CANDIDATE_CONCURRENCY)
        const batchResults = await Promise.all(batch.map((candidate) => processCandidate(candidate, currentDiscovery, discoveryTier)))
        processedCandidates += batch.length
        for (const item of batchResults) {
          if (item) results.push(item)
        }
        publishSearchProgress(context, jobId, {
          phase: "verifying",
          discovered: discoveredCandidates,
          unique: results.length,
          processed: processedCandidates,
          target: parsed.input.limit,
          providers: progressProviders,
        })
      }
    }
    await processDiscovery(discovery, "qualified")
    if (results.length < parsed.input.limit
      && discovery.source.providerId === "outscraper"
      && shouldPreferLocalBusinessSearch(parsed.input)) {
      const expansionLimit = clampInt(numberValue(context.env.OUTSCRAPER_EXPANSION_QUERY_LIMIT) ?? 4, 1, 10)
      const expansionResultLimit = clampInt(numberValue(context.env.OUTSCRAPER_EXPANSION_RESULT_LIMIT) ?? 20, 1, 100)
      for (const expansionQuery of buildLocalBusinessExpansionQueries(parsed.input, expansionLimit)) {
        if (results.length >= parsed.input.limit) break
        const remainingSlots = parsed.input.limit - results.length
        try {
          const expandedDiscovery = await verificationProvider.search(
            { ...parsed.input, limit: Math.min(remainingSlots, expansionResultLimit) },
            jobId,
            expansionQuery,
          )
          sourceIds.push(expandedDiscovery.source.id)
          await context.repository.appendSource(expandedDiscovery.source)
          await context.repository.appendUsage(expandedDiscovery.usage)
          discoveredCandidates += expandedDiscovery.companies.length
          progressProviders = updateProgressProvider(
            progressProviders,
            expandedDiscovery.source.providerId,
            "completed",
            expandedDiscovery.companies.length,
          )
          await processDiscovery(expandedDiscovery, "expanded")
        } catch (error) {
          if (!(error instanceof SearchLeadProviderError)) throw error
          const source = failedSource(
            "outscraper",
            "google_maps_search",
            error.category,
            `${jobId}:${expansionQuery}`,
            context,
          )
          sourceIds.push(source.id)
          await context.repository.appendSource(source)
          console.warn("[search-leads] optional local discovery expansion failed; preserving prior results", {
            providerId: error.providerId,
            category: error.category,
            statusCode: error.statusCode,
            requestId: error.requestId,
          })
        }
      }
    }
    // Trade-verified buyers stay at the front of the list; when the search is
    // still short of the requested limit, top it up with location-aware Google
    // Maps discovery so narrow searches still return a full page of real leads.
    const remainingSlots = parsed.input.limit - results.length
    if (remainingSlots > 0 && discovery.source.providerId === "importyeti" && normalizeProviderName(context.env.LEAD_SEARCH_PROVIDER, "mock") === "outscraper") {
      const fallbackDiscovery = await verificationProvider.search({ ...parsed.input, limit: remainingSlots }, jobId)
      sourceIds.push(fallbackDiscovery.source.id)
      await context.repository.appendSource(fallbackDiscovery.source)
      await context.repository.appendUsage(fallbackDiscovery.usage)
      discoveredCandidates += fallbackDiscovery.companies.length
      progressProviders = updateProgressProvider(
        progressProviders,
        fallbackDiscovery.source.providerId,
        "completed",
        fallbackDiscovery.companies.length,
      )
      await processDiscovery(fallbackDiscovery, "qualified")
    }
    if (results.length > parsed.input.limit) results.length = parsed.input.limit

    publishSearchProgress(context, jobId, {
      phase: "deduplicating",
      discovered: discoveredCandidates,
      unique: results.length,
      processed: processedCandidates,
      target: parsed.input.limit,
      providers: progressProviders,
    })

    publishSearchProgress(context, jobId, {
      phase: "scoring",
      discovered: discoveredCandidates,
      unique: results.length,
      processed: processedCandidates,
      target: parsed.input.limit,
      providers: progressProviders,
    })

    const job: SearchJobRecord = {
      id: jobId,
      query: parsed.input,
      status: "completed",
      cacheState: "miss",
      resultCount: results.length,
      sourceIds: uniqueStrings(sourceIds),
      createdAt: context.now(),
      completedAt: context.now(),
    }
    await context.repository.saveJob(job, results)
    await context.repository.saveCacheKey(cacheKey, job.id)
    await context.repository.saveIdempotencyKey(idempotencyKey, job.id)
    await saveSharedSearch(context, sharedCacheKey, job, results)
    publishSearchProgress(context, jobId, {
      phase: "completed",
      discovered: discoveredCandidates,
      unique: results.length,
      processed: processedCandidates,
      target: parsed.input.limit,
      providers: progressProviders,
    })

    // V2 sees finalized legacy data only. Its background work is never awaited
    // and cannot modify the legacy response, cache, or persisted records.
    scheduleSearchOrchestrationShadow(context, job, parsed.input, results)

    return jsonResponse({ ok: true, job, results }, 201)
  } catch (error) {
    if (error instanceof SearchLeadProviderError) {
      const body = providerError(error.providerId, error.category, error.message, error.retryable, error.statusCode, error.requestId)
      const job: SearchJobRecord = {
        id: jobId,
        query: parsed.input,
        status: "failed",
        cacheState: "miss",
        resultCount: 0,
        sourceIds,
        error: body,
        createdAt: context.now(),
        completedAt: context.now(),
      }
      await context.repository.saveJob(job, [])
      publishSearchProgress(context, jobId, {
        phase: "failed",
        discovered: discoveredCandidates,
        unique: 0,
        processed: processedCandidates,
        target: parsed.input.limit,
        providers: progressProviders,
      })
      return jsonResponse({ ok: false, job, error: body }, statusCodeForCategory(error.category, error.statusCode))
    }
    const message = error instanceof Error
      ? `Search job failed: ${redact(error.message)}`
      : "Search job failed before a safe provider response was available."
    const body = providerError("task3", "unknown_provider_error", message, true)
    publishSearchProgress(context, jobId, {
      phase: "failed",
      discovered: discoveredCandidates,
      unique: 0,
      processed: processedCandidates,
      target: parsed.input.limit,
      providers: progressProviders,
    })
    return jsonResponse({ ok: false, error: body }, 502)
  }
}

function scheduleSearchOrchestrationShadow(
  context: SearchLeadsServerContext,
  job: SearchJobRecord,
  legacyInput: SearchJobInput,
  legacyResults: readonly SearchLeadResult[],
): void {
  try {
    context.shadowService?.schedule({ actor: context.actor, jobId: job.id, legacyInput, legacyResults })
  } catch {
    // Keep even a replacement/injected scheduler isolated from the route.
  }
}

async function handleGetSearchJob(jobId: string, context: SearchLeadsServerContext): Promise<Response> {
  const job = await context.repository.getJob(jobId)
  if (!job) return jsonResponse({ ok: false, error: providerError("task3", "record_not_found", `Search job ${jobId} was not found.`, false) }, 404)
  return jsonResponse({ ok: true, job })
}

async function handleSearchJobProgress(jobId: string, context: SearchLeadsServerContext): Promise<Response> {
  const inFlight = context.progressStore?.get({ tenantId: context.actor.tenantId, jobId })
  if (inFlight) return jsonResponse({ ok: true, progress: inFlight })

  // A restart may drop short-lived status while the persisted completed job is
  // still reusable. Return truthful terminal state instead of leaving the UI
  // waiting on a progress record that can no longer exist.
  const job = await context.repository.getJob(jobId)
  if (!job) {
    return jsonResponse({ ok: false, error: providerError("task3", "record_not_found", `Search progress ${jobId} was not found.`, false) }, 404)
  }
  const results = await context.repository.getResults(jobId)
  const progress = {
    phase: job.status === "completed" ? "completed" as const : "failed" as const,
    discovered: results.length,
    unique: results.length,
    processed: results.length,
    target: job.query.limit,
    estimatedRemainingSeconds: 0,
    updatedAt: context.now(),
    providers: [],
  }
  publishSearchProgress(context, jobId, progress)
  return jsonResponse({ ok: true, progress })
}

async function handleAddSearchResultsToLeadPool(
  jobId: string,
  request: Request,
  context: SearchLeadsServerContext,
): Promise<Response> {
  const body = recordValue(await readJsonBody(request))
  const resultIds = Array.isArray(body.resultIds)
    ? uniqueStrings(body.resultIds.filter((value): value is string => typeof value === "string"))
    : []
  if (resultIds.length === 0) {
    return jsonResponse({ ok: false, error: providerError("task3", "validation_failed", "resultIds must contain at least one saved search result.", false) }, 400)
  }
  const job = await context.repository.getJob(jobId)
  if (!job) return jsonResponse({ ok: false, error: providerError("task3", "record_not_found", `Search job ${jobId} was not found.`, false) }, 404)

  const resultsById = new Map((await context.repository.getResults(jobId)).map((result) => [result.id, result]))
  const selected = resultIds.map((id) => resultsById.get(id)).filter((result): result is SearchLeadResult => Boolean(result))
  if (selected.length !== resultIds.length) {
    return jsonResponse({ ok: false, error: providerError("task3", "record_not_found", "One or more search results are no longer available for this job.", false) }, 404)
  }

  let createdCount = 0
  let duplicateCount = 0
  const leadIds: string[] = []
  for (const result of selected) {
    const saved = await context.repository.upsertLead({
      companyId: result.company.id,
      contactId: result.contact?.id,
      stage: "new",
      sourceIds: uniqueStrings([...result.company.sourceIds, ...(result.contact?.sourceIds ?? [])]),
      evidenceIds: result.evidence.map((evidence) => evidence.id),
      scores: result.scores,
      verificationStatus: result.contact?.verificationStatus ?? result.verification.email,
      createdByUserId: context.actor.userId,
    })
    leadIds.push(saved.lead.id)
    if (saved.duplicate) duplicateCount += 1
    else createdCount += 1
  }
  return jsonResponse({ ok: true, leadIds, createdCount, duplicateCount }, createdCount > 0 ? 201 : 200)
}

function publishSearchProgress(
  context: SearchLeadsServerContext,
  jobId: string,
  input: {
    phase: SearchJobProgressPhase
    discovered?: number
    unique?: number
    processed?: number
    target?: number
    providers?: readonly SearchJobProgressProvider[]
  },
) {
  context.progressStore?.update({
    tenantId: context.actor.tenantId,
    jobId,
    ...input,
    updatedAt: context.now(),
  })
}

function updateProgressProvider(
  providers: readonly SearchJobProgressProvider[],
  providerId: string,
  status: SearchJobProgressProvider["status"],
  rawDelta: number,
): SearchJobProgressProvider[] {
  const existing = providers.find((provider) => provider.providerId === providerId)
  const next = {
    providerId,
    status,
    raw: Math.max(0, (existing?.raw ?? 0) + rawDelta),
    unique: existing?.unique ?? 0,
  }
  return [...providers.filter((provider) => provider.providerId !== providerId), next]
}

async function handleSearchJobResults(jobId: string, context: SearchLeadsServerContext): Promise<Response> {
  const job = await context.repository.getJob(jobId)
  if (!job) return jsonResponse({ ok: false, error: providerError("task3", "record_not_found", `Search job ${jobId} was not found.`, false) }, 404)
  return jsonResponse({ ok: true, job, results: await context.repository.getResults(jobId) })
}

async function handleListLeads(context: SearchLeadsServerContext): Promise<Response> {
  return jsonResponse({ ok: true, leads: await context.repository.listLeads() })
}

async function handleGetLead(leadId: string, context: SearchLeadsServerContext): Promise<Response> {
  const lead = await context.repository.getLead(leadId)
  if (!lead) return jsonResponse({ ok: false, error: providerError("task3", "record_not_found", `Lead ${leadId} was not found.`, false) }, 404)
  return jsonResponse({ ok: true, lead, history: await context.repository.listStageHistory(leadId) })
}

async function handleCreateLead(request: Request, context: SearchLeadsServerContext): Promise<Response> {
  const body = await readJsonBody(request)
  const row = recordValue(body)
  let customer: ManualCustomerInput
  try {
    customer = typeof row.company === "string"
      ? parseLegacyManualCustomerBody(row)
      : parseManualCustomerBody(body)
  } catch (error) {
    if (error instanceof ManualCustomerValidationError) {
      return jsonResponse({
        ok: false,
        error: providerError("task3", "validation_failed", `${error.field}: ${error.message}`, false),
      }, 400)
    }
    throw error
  }

  const createdAt = context.now()
  const license = "User provided business contact; tenant is responsible for source permission."
  const source: SearchSource = {
    id: `source-manual-${randomUUID()}`,
    providerId: "manual",
    operation: "manual_customer_entry",
    mode: "manual",
    status: "completed",
    capturedAt: createdAt,
    license,
  }
  const evidence: SaveManualCustomerInput["evidence"] = {
    id: `evidence-manual-${randomUUID()}`,
    providerId: "manual",
    sourceId: source.id,
    claim: "Customer and primary contact supplied manually by an authorized tenant user.",
    capturedAt: createdAt,
    confidence: 0.58,
    license,
  }
  let result: SaveManualCustomerResult
  try {
    result = await context.repository.saveManualCustomer({
      actor: context.actor,
      customer,
      source,
      evidence,
      createdAt,
    })
  } catch (error) {
    if (error instanceof ManualCustomerConflictError) {
      return jsonResponse({
        ok: false,
        error: providerError("task3", "duplicate_request", "Contact email is already assigned to another company.", false),
      }, 409)
    }
    if (error instanceof ManualCustomerIdentityAmbiguityError) {
      return jsonResponse({
        ok: false,
        error: providerError("task3", "duplicate_request", "Manual customer matches multiple existing records.", false),
      }, 409)
    }
    throw error
  }
  return jsonResponse({ ok: true, lead: result.lead, duplicate: result.duplicate }, result.duplicate ? 200 : 201)
}

/** On-demand Apollo email reveal. Spends Apollo credits only when the user asks for one contact. */
async function handleRevealSearchContact(request: Request, context: SearchLeadsServerContext): Promise<Response> {
  const body = recordValue(await readJsonBody(request))
  const companyName = firstString(body, ["companyName", "company"])
  const companyDomain = normalizeDomain(firstString(body, ["companyDomain", "domain", "website"]))
  const contactName = firstString(body, ["contactName", "name"])
  const title = firstString(body, ["title"])
  const linkedinUrl = firstString(body, ["linkedinUrl"])
  if (!companyName && !companyDomain && !linkedinUrl) {
    return jsonResponse({ ok: false, error: providerError("apollo", "validation_failed", "companyName, companyDomain, or linkedinUrl is required to reveal a contact.", false) }, 400)
  }
  const apiKey = cleanString(context.env.APOLLO_API_KEY)
  if (!apiKey) {
    return jsonResponse({ ok: false, error: providerError("apollo", "missing_config", "Apollo API key is required to reveal contact emails.", false) }, 503)
  }
  const jobId = `reveal-${stableHash(`${companyName}:${companyDomain}:${contactName}:${linkedinUrl}`)}`
  const company = {
    id: jobId,
    name: companyName,
    domain: companyDomain,
  } as CompanyRecord
  const contact = {
    fullName: contactName,
    title,
    email: "",
    phone: "",
    linkedinUrl,
    verificationStatus: "unknown",
  } as Omit<ContactRecord, "id" | "createdAt" | "updatedAt" | "sourceIds" | "companyId">
  const result = await enrichApolloPerson({ apiKey, company, contact, person: undefined, jobId, context })
  if (!result || !result.contact.email) {
    return jsonResponse({ ok: false, error: providerError("apollo", "record_not_found", "Apollo did not return an unlocked email for this contact.", false, 404, result?.requestId) }, 404)
  }
  return jsonResponse({ ok: true, contact: result.contact, requestId: result.requestId })
}

async function handleImportLeads(request: Request, context: SearchLeadsServerContext): Promise<Response> {
  const text = await request.text()
  const rows = parseCsv(text)
  const errors: Array<{ row: number; message: string }> = []
  const leads: LeadRecord[] = []
  let duplicateCount = 0

  for (const [index, row] of rows.entries()) {
    const result = await persistImportedRow(row, index + 2, row.source || "csv", context)
    if (result.error) {
      errors.push({ row: index + 2, message: result.error })
    } else if (result.lead) {
      leads.push(result.lead)
      if (result.duplicate) duplicateCount += 1
    }
  }

  const importedCount = leads.length - duplicateCount
  const importSummary: LeadImportResult = {
    id: `lead-import-${stableHash(`${context.now()}:${text}`)}`,
    importedCount,
    duplicateCount,
    errorCount: errors.length,
    errors,
    createdAt: context.now(),
  }

  return jsonResponse({
    ok: true,
    import: importSummary,
    leads,
  }, 201)
}

async function persistImportedRow(
  row: CsvLeadRow,
  rowNumber: number,
  sourceLabel: string,
  context: SearchLeadsServerContext,
): Promise<{ lead?: LeadRecord; duplicate: boolean; error?: string }> {
  if (!row.company) return { duplicate: false, error: `Row ${rowNumber} is missing company.` }
  const source: SearchSource = {
    id: `source-${stableHash(`import:${sourceLabel}:${row.company}:${row.email}`)}`,
    providerId: sourceLabel.toLowerCase() === "csv" ? "csv" : sourceLabel,
    operation: "lead_import",
    mode: "manual",
    status: "completed",
    capturedAt: context.now(),
    license: "User provided import; user is responsible for source permission.",
  }
  await context.repository.appendSource(source)
  const companyResult = await context.repository.upsertCompany({
    name: row.company,
    normalizedName: normalizeName(row.company),
    importYetiSlug: cleanString(row.importYetiSlug),
    domain: normalizeDomain(row.website),
    website: normalizeUrl(row.website),
    phone: cleanString(row.phone),
    country: cleanString(row.country),
    state: cleanString(row.state),
    city: cleanString(row.city),
    sourceIds: [source.id],
  })
  const contactResult = row.contact || row.email
    ? await context.repository.upsertContact({
      companyId: companyResult.company.id,
      fullName: row.contact || "联系人待确认",
      title: cleanString(row.title),
      email: cleanString(row.email).toLowerCase(),
      phone: cleanString(row.phone),
      verificationStatus: "unknown",
      sourceIds: [source.id],
    })
    : undefined
  const evidenceItem: LeadEvidence = {
    id: `evidence-${stableHash(`${source.id}:${companyResult.company.id}:${contactResult?.contact.id ?? "company"}`)}`,
    companyId: companyResult.company.id,
    contactId: contactResult?.contact.id,
    providerId: source.providerId,
    sourceId: source.id,
    claim: `Lead imported from ${sourceLabel}.`,
    capturedAt: context.now(),
    confidence: 0.58,
    license: source.license,
  }
  await context.repository.appendEvidence(evidenceItem)
  const scores = scoreLeadCandidate({
    company: companyResult.company,
    contact: contactResult?.contact,
    evidence: [evidenceItem],
  })
  const leadResult = await context.repository.upsertLead({
    companyId: companyResult.company.id,
    contactId: contactResult?.contact.id,
    stage: "new",
    sourceIds: [source.id],
    evidenceIds: [evidenceItem.id],
    scores,
    verificationStatus: contactResult?.contact.verificationStatus ?? "unknown",
  })
  return { lead: leadResult.lead, duplicate: leadResult.duplicate }
}

async function handleVerifyLead(leadId: string, context: SearchLeadsServerContext): Promise<Response> {
  const lead = await context.repository.getLead(leadId)
  if (!lead) return jsonResponse({ ok: false, error: providerError("task3", "record_not_found", `Lead ${leadId} was not found.`, false) }, 404)
  if (!lead.contact?.email) return jsonResponse({ ok: false, error: providerError("email-verifier", "validation_failed", "Lead does not have an email address to verify.", false) }, 400)

  const verifier = createEmailVerifier(context)
  try {
    const result = await verifier.verify(lead.id, lead.contact.email)
    await context.repository.appendSource(result.source)
    await context.repository.appendVerification(result.verification)
    await context.repository.appendUsage(result.usage)
    return jsonResponse({ ok: true, verification: result.verification })
  } catch (error) {
    if (error instanceof SearchLeadProviderError) {
      return jsonResponse({
        ok: false,
        error: providerError(error.providerId, error.category, error.message, error.retryable, error.statusCode, error.requestId),
      }, statusCodeForCategory(error.category, error.statusCode))
    }
    return jsonResponse({ ok: false, error: providerError("email-verifier", "unknown_provider_error", "Email verification failed.", true) }, 502)
  }
}

async function handleBatchVerifyLeads(request: Request, context: SearchLeadsServerContext): Promise<Response> {
  const body = await readJsonBody(request)
  const ids = arrayOfStrings(recordValue(body).leadIds).slice(0, 100)
  const results: unknown[] = []
  for (const id of ids) {
    const response = await handleVerifyLead(id, context)
    results.push(await response.json())
  }
  return jsonResponse({ ok: true, results })
}

async function handleUpdateLeadStage(leadId: string, request: Request, context: SearchLeadsServerContext): Promise<Response> {
  const lead = await context.repository.getLead(leadId)
  if (!lead) return jsonResponse({ ok: false, error: providerError("task3", "record_not_found", `Lead ${leadId} was not found.`, false) }, 404)
  const body = recordValue(await readJsonBody(request))
  const nextStage = parseLeadStage(body.stage)
  if (!nextStage) return jsonResponse({ ok: false, error: providerError("task3", "validation_failed", "Invalid lead stage.", false) }, 400)
  const reason = cleanString(body.reason) || "Manual stage update."
  const updated = await context.repository.updateLeadStage(leadId, nextStage, context.now())
  const history: LeadStageHistory = {
    id: `stage-${stableHash(`${lead.id}:${lead.stage}:${nextStage}:${context.now()}`)}`,
    leadId,
    fromStage: lead.stage,
    toStage: nextStage,
    reason,
    changedAt: context.now(),
  }
  await context.repository.appendStageHistory(history)
  return jsonResponse({ ok: true, lead: updated, history: await context.repository.listStageHistory(leadId) })
}

function handleProviderUsage(context: SearchLeadsServerContext): Promise<Response> {
  return context.repository.listUsage().then((records) => jsonResponse({
    ok: true,
    records,
    summary: summarizeUsage(records),
  }))
}

class SearchLeadProviderError extends Error {
  providerId: string
  category: ProviderErrorCategory
  retryable: boolean
  statusCode?: number
  requestId?: string

  constructor(input: ProviderErrorBody) {
    super(input.message)
    this.name = "SearchLeadProviderError"
    this.providerId = input.providerId
    this.category = input.category
    this.retryable = input.retryable
    this.statusCode = input.statusCode
    this.requestId = input.requestId
  }
}

function createCompanyDiscoveryProvider(context: SearchLeadsServerContext, input: SearchJobInput) {
  if (companyDiscoveryProviderId(context, input) === "importyeti") {
    return createImportYetiCompanyProvider(context)
  }
  return createOutscraperProvider(context)
}

function companyDiscoveryProviderId(context: SearchLeadsServerContext, input: SearchJobInput): "importyeti" | "outscraper" {
  const leadProvider = normalizeProviderName(context.env.LEAD_SEARCH_PROVIDER, "mock")
  if (shouldPreferLocalBusinessSearch(input) && leadProvider === "outscraper") return "outscraper"
  const provider = normalizeProviderName(context.env.TRADE_DATA_PROVIDER, "")
  if (provider === "importyeti" || (!provider && cleanString(context.env.IMPORTYETI_API_KEY))) return "importyeti"
  return "outscraper"
}

function shouldPreferLocalBusinessSearch(input: SearchJobInput): boolean {
  const country = normalizeName(input.country ?? "")
  if (country && !countriesMatch(country, "united states")) return true
  const searchText = normalizeName([input.query, input.buyerType, input.location].filter(Boolean).join(" "))
  return /\b(laundromat|laundromats|laundry|restaurant|restaurants|contractor|contractors|clinic|clinics|salon|salons|retailer|retailers|store|stores|shop|shops|local|nearby|owners?|under\s+\d+\s+employees?)\b/.test(searchText)
}

function createImportYetiCompanyProvider(context: SearchLeadsServerContext) {
  return {
    async search(input: SearchJobInput, jobId: string): Promise<{
      companies: CompanyCandidate[]
      source: SearchSource
      usage: ProviderUsageEntry
    }> {
      const apiKey = cleanString(context.env.IMPORTYETI_API_KEY)
      if (!apiKey) throw new SearchLeadProviderError(providerError("importyeti", "missing_config", "ImportYeti API key is required for trade-data buyer discovery.", false))
      if (!context.fetch) throw new SearchLeadProviderError(providerError("importyeti", "provider_unavailable", "No server-side fetch implementation is available.", true))

      const baseUrl = cleanString(context.env.IMPORTYETI_BASE_URL) || "https://data.importyeti.com"
      const url = new URL(cleanString(context.env.IMPORTYETI_SEARCH_URL) || `${baseUrl.replace(/\/+$/, "")}/v1.0/powerquery/us-import/companies`)
      // The product-level target owns pagination. A configured endpoint may
      // retain an old demo `page_size` or non-zero `offset`; preserving either
      // silently limits a 100-company search to that smaller page.
      url.searchParams.set("page_size", String(clampInt(input.limit, 1, 100)))
      url.searchParams.set("offset", "0")
      setSearchParamIfMissing(url, "product_description", buildTradeProductQuery(input))
      setSearchParamIfMissing(url, "supplier_country", "China")

      const response = await context.fetch(url, {
        method: "GET",
        headers: {
          "Accept": "application/json",
          "IYApiKey": apiKey,
        },
      })
      const payload = await safeJson(response)
      const requestId = requestIdFromPayload(payload) ?? readRequestId(response) ?? `importyeti-${stableHash(`${jobId}:${input.query}`)}`
      if (!response.ok) throw new SearchLeadProviderError(providerError("importyeti", categoryForStatus(response.status), `ImportYeti buyer search returned HTTP ${response.status}.`, retryableStatus(response.status), response.status, requestId))

      const source: SearchSource = {
        id: `source-${stableHash(`${jobId}:importyeti:${requestId}`)}`,
        providerId: "importyeti",
        operation: "trade_buyer_discovery",
        mode: "live",
        status: "completed",
        capturedAt: context.now(),
        requestId,
        license: "ImportYeti trade-data response; retain normalized buyer evidence according to provider agreement.",
      }
      const creditCost = numberValue(context.env.IMPORTYETI_SEARCH_CREDIT_COST) ?? 1
      return {
        companies: normalizeImportYetiCompanies(payload, input).slice(0, input.limit),
        source,
        usage: usageEntry({
          providerId: "importyeti",
          operation: "trade_buyer_discovery",
          status: "completed",
          totalCallCount: 1,
          newCallCount: 1,
          cachedCallCount: 0,
          credits: Math.max(creditCost, Math.ceil(input.limit / 10) * creditCost),
          requestId,
          searchJobId: jobId,
          now: context.now(),
        }),
      }
    },
  }
}

function createOutscraperProvider(context: SearchLeadsServerContext) {
  return {
    async search(input: SearchJobInput, jobId: string, queryOverride?: string): Promise<{
      companies: Array<Omit<CompanyRecord, "id" | "createdAt" | "updatedAt" | "sourceIds">>
      source: SearchSource
      usage: ProviderUsageEntry
    }> {
      const provider = normalizeProviderName(context.env.LEAD_SEARCH_PROVIDER, "mock")
      if (provider !== "outscraper") {
        throw new SearchLeadProviderError(providerError("outscraper", "missing_config", "Live customer search requires LEAD_SEARCH_PROVIDER=outscraper and OUTSCRAPER_API_KEY.", false))
      }
      const apiKey = cleanString(context.env.OUTSCRAPER_API_KEY)
      if (!apiKey) throw new SearchLeadProviderError(providerError("outscraper", "missing_config", "Outscraper API key is required for live Customer Search.", false))
      if (!context.fetch) throw new SearchLeadProviderError(providerError("outscraper", "provider_unavailable", "No server-side fetch implementation is available.", true))

      const url = new URL("https://api.outscraper.cloud/google-maps-search")
      url.searchParams.set("query", queryOverride ?? buildMapsQuery(input))
      url.searchParams.set("async", "false")
      url.searchParams.set("limit", String(clampInt(input.limit, 1, 100)))
      const region = outscraperRegion(input.country)
      if (region) url.searchParams.set("region", region)
      url.searchParams.set("fields", "place_id,name,full_address,city,state,country,site,phone,type,rating,reviews")

      const response = await context.fetch(url, { headers: { "X-API-KEY": apiKey } })
      const payload = await safeJson(response)
      const requestId = requestIdFromPayload(payload) ?? readRequestId(response) ?? `maps-${stableHash(`${jobId}:${queryOverride ?? input.query}`)}`
      if (response.status === 202 || providerPayloadStatus(payload) === "pending") {
        throw new SearchLeadProviderError(providerError("outscraper", "provider_unavailable", "Outscraper Google Maps search is still pending. Retry after the provider finishes the job.", true, undefined, requestId))
      }
      if (response.status === 204 || providerPayloadStatus(payload) === "failure") {
        throw new SearchLeadProviderError(providerError("outscraper", "record_not_found", "Outscraper Google Maps search returned no completed results.", false, 404, requestId))
      }
      if (!response.ok) throw new SearchLeadProviderError(providerError("outscraper", categoryForStatus(response.status), `Outscraper Google Maps search returned HTTP ${response.status}.`, retryableStatus(response.status), response.status, requestId))

      const source: SearchSource = {
        id: `source-${stableHash(`${jobId}:outscraper:${requestId}`)}`,
        providerId: "outscraper",
        operation: "google_maps_search",
        mode: "live",
        status: "completed",
        capturedAt: context.now(),
        requestId,
        license: "Outscraper Google Maps API response; retain only normalized fields permitted by provider agreement.",
      }
      return {
        companies: normalizeOutscraperCompanies(payload),
        source,
        usage: usageEntry({
          providerId: "outscraper",
          operation: "google_maps_search",
          status: "completed",
          totalCallCount: 1,
          newCallCount: 1,
          cachedCallCount: 0,
          requestId,
          searchJobId: jobId,
          now: context.now(),
        }),
      }
    },
    async verifyCompany(
      company: CompanyCandidate,
      input: SearchJobInput,
      jobId: string,
    ): Promise<{
      company?: CompanyCandidate
      source?: SearchSource
      usage?: ProviderUsageEntry
    }> {
      const provider = normalizeProviderName(context.env.LEAD_SEARCH_PROVIDER, "mock")
      if (provider !== "outscraper") return {}
      const apiKey = cleanString(context.env.OUTSCRAPER_API_KEY)
      if (!apiKey) return { source: failedSource("outscraper", "business_verification", "missing_config", jobId, context) }
      if (!context.fetch) throw new SearchLeadProviderError(providerError("outscraper", "provider_unavailable", "No server-side fetch implementation is available.", true))

      const url = new URL("https://api.outscraper.cloud/google-maps-search")
      url.searchParams.set("query", buildCompanyVerificationQuery(company, input))
      url.searchParams.set("async", "false")
      url.searchParams.set("limit", "1")
      const region = outscraperRegion(company.country || input.country)
      if (region) url.searchParams.set("region", region)
      url.searchParams.set("fields", "place_id,name,full_address,city,state,country,site,phone,type,rating,reviews")

      const response = await context.fetch(url, { headers: { "X-API-KEY": apiKey } })
      const payload = await safeJson(response)
      const requestId = requestIdFromPayload(payload) ?? readRequestId(response) ?? `maps-verify-${stableHash(`${jobId}:${company.name}`)}`
      if (response.status === 202 || providerPayloadStatus(payload) === "pending") {
        throw new SearchLeadProviderError(providerError("outscraper", "provider_unavailable", "Outscraper company verification is still pending. Retry after the provider finishes the job.", true, undefined, requestId))
      }
      if (response.status === 204 || providerPayloadStatus(payload) === "failure") {
        return {
          source: failedSource("outscraper", "business_verification", "record_not_found", `${jobId}:${company.name}`, context),
        }
      }
      if (!response.ok) throw new SearchLeadProviderError(providerError("outscraper", categoryForStatus(response.status), `Outscraper company verification returned HTTP ${response.status}.`, retryableStatus(response.status), response.status, requestId))

      const source: SearchSource = {
        id: `source-${stableHash(`${jobId}:outscraper-verify:${requestId}:${company.name}`)}`,
        providerId: "outscraper",
        operation: "business_verification",
        mode: "live",
        status: "completed",
        capturedAt: context.now(),
        requestId,
        license: "Outscraper Google Maps API response; retain only normalized business verification fields permitted by provider agreement.",
      }
      return {
        company: normalizeOutscraperCompanies(payload)[0],
        source,
        usage: usageEntry({
          providerId: "outscraper",
          operation: "business_verification",
          status: "completed",
          totalCallCount: 1,
          newCallCount: 1,
          cachedCallCount: 0,
          requestId,
          searchJobId: jobId,
          now: context.now(),
        }),
      }
    },
  }
}

function normalizeImportYetiCompanies(payload: unknown, input: SearchJobInput): CompanyCandidate[] {
  return unwrapRows(payload).map((raw) => {
    const row = recordValue(raw)
    const name = firstString(row, [
      "title",
      "company_name",
      "consignee_name",
      "buyer_name",
      "importer_name",
      "name",
      "key",
    ])
    const website = firstString(row, ["company_website", "website", "site", "domain", "company_domain"])
    const address = firstString(row, ["company_address", "full_address", "address", "location"])
    const normalizedName = normalizeName(name)
    const importYetiSlug = resolveImportYetiSlug(row)
    return {
      name,
      normalizedName,
      importYetiSlug,
      domain: normalizeDomain(website),
      website: normalizeUrl(website),
      address,
      country: firstString(row, ["company_country", "country", "consignee_country"]) || input.country || "United States",
      state: firstString(row, ["company_state", "state", "region"]) || stateFromAddress(address),
      city: firstString(row, ["company_city", "city"]) || cityFromAddress(address),
      category: firstString(row, ["buyer_type", "category", "industry"]) || input.buyerType || "Importer / buyer",
    }
  }).filter((company) => company.name)
}

function createApolloProvider(context: SearchLeadsServerContext) {
  return {
    async enrich(company: CompanyRecord, _input: SearchJobInput, jobId: string): Promise<{
      contact?: Omit<ContactRecord, "id" | "createdAt" | "updatedAt" | "sourceIds" | "companyId">
      source?: SearchSource
      usage?: ProviderUsageEntry
    }> {
      const provider = normalizeProviderName(context.env.LEAD_ENRICHMENT_PROVIDER, "manual")
      if (provider !== "apollo") return {}
      const apiKey = cleanString(context.env.APOLLO_API_KEY)
      if (!apiKey) return { source: failedSource("apollo", "contact_enrichment", "missing_config", jobId, context) }
      if (!context.fetch) throw new SearchLeadProviderError(providerError("apollo", "provider_unavailable", "No server-side fetch implementation is available.", true))

      const url = new URL("https://api.apollo.io/api/v1/mixed_people/api_search")
      if (company.domain) {
        url.searchParams.append("q_organization_domains_list[]", company.domain)
      } else {
        url.searchParams.set("q_keywords", company.name)
      }
      for (const title of [
        "Purchasing Manager",
        "Procurement Manager",
        "Sourcing Manager",
        "Supply Chain Manager",
        "Import Manager",
        "Owner",
        "President",
      ]) {
        url.searchParams.append("person_titles[]", title)
      }
      url.searchParams.set("per_page", "5")
      url.searchParams.set("page", "1")
      const response = await context.fetch(url, {
        method: "POST",
        headers: {
          "Accept": "application/json",
          "x-api-key": apiKey,
        },
      })
      const requestId = readRequestId(response) ?? `apollo-${stableHash(`${jobId}:${company.id}`)}`
      const payload = await safeJson(response)
      if (!response.ok) throw new SearchLeadProviderError(providerError("apollo", categoryForStatus(response.status), `Apollo people search returned HTTP ${response.status}.`, retryableStatus(response.status), response.status, requestId))
      const selectedPerson = selectApolloPerson(payload, company)
      let contact = normalizeApolloContact(payload, company)
      let totalCallCount = 1
      let requestIds = requestId

      if (contact && shouldEnrichApolloPerson(context.env, contact)) {
        const enriched = await enrichApolloPerson({
          apiKey,
          company,
          contact,
          person: selectedPerson,
          jobId,
          context,
        })
        if (enriched) {
          contact = mergeApolloContact(contact, enriched.contact)
          totalCallCount += 1
          requestIds = `${requestIds},${enriched.requestId}`
        }
      }
      const source: SearchSource = {
        id: `source-${stableHash(`${jobId}:apollo:${requestIds}:${company.id}`)}`,
        providerId: "apollo",
        operation: "contact_enrichment",
        mode: "live",
        status: "completed",
        capturedAt: context.now(),
        requestId: requestIds,
        license: "Apollo contact enrichment response; use according to provider terms.",
      }
      return {
        source,
        contact,
        usage: usageEntry({
          providerId: "apollo",
          operation: "contact_enrichment",
          status: "completed",
          totalCallCount,
          newCallCount: totalCallCount,
          cachedCallCount: 0,
          credits: contact?.email ? 1 : 0,
          requestId: requestIds,
          searchJobId: jobId,
          now: context.now(),
        }),
      }
    },
  }
}

function createEmailVerifier(context: SearchLeadsServerContext) {
  return {
    async verify(leadId: string, email: string): Promise<{
      source: SearchSource
      verification: VerificationResult
      usage: ProviderUsageEntry
    }> {
      const provider = normalizeProviderName(context.env.EMAIL_VERIFICATION_PROVIDER, "manual")
      if (provider !== "zerobounce") {
        throw new SearchLeadProviderError(providerError("email-verifier", "missing_config", "No live email verification provider is configured.", false))
      }
      const apiKey = cleanString(context.env.ZEROBOUNCE_API_KEY) || cleanString(context.env.EMAIL_VERIFIER_API_KEY)
      if (!apiKey) throw new SearchLeadProviderError(providerError("zerobounce", "missing_config", "ZeroBounce API key is required for email verification.", false))
      if (!context.fetch) throw new SearchLeadProviderError(providerError("zerobounce", "provider_unavailable", "No server-side fetch implementation is available.", true))

      const url = new URL("https://api.zerobounce.net/v2/validate")
      url.searchParams.set("api_key", apiKey)
      url.searchParams.set("email", email)
      const response = await context.fetch(url)
      const requestId = readRequestId(response) ?? `verify-${stableHash(`${leadId}:${email}`)}`
      const payload = recordValue(await safeJson(response))
      if (!response.ok) throw new SearchLeadProviderError(providerError("zerobounce", categoryForStatus(response.status), `Email verifier returned HTTP ${response.status}.`, retryableStatus(response.status), response.status, requestId))
      const providerMessage = cleanString(payload.error)
      if (providerMessage) {
        throw new SearchLeadProviderError(providerError("zerobounce", zeroBounceErrorCategory(providerMessage), providerMessage, false, undefined, requestId))
      }
      const source: SearchSource = {
        id: `source-${stableHash(`${leadId}:zerobounce:${requestId}`)}`,
        providerId: "zerobounce",
        operation: "email_verification",
        mode: "live",
        status: "completed",
        capturedAt: context.now(),
        requestId,
        license: "Email verification result from configured verifier.",
      }
      const verification: VerificationResult = {
        id: `verification-${stableHash(`${leadId}:${email}:${requestId}`)}`,
        leadId,
        providerId: "zerobounce",
        channel: "email",
        status: zeroBounceStatus(cleanString(payload.status)),
        capturedAt: context.now(),
        sourceId: source.id,
      }
      return {
        source,
        verification,
        usage: usageEntry({
          providerId: "zerobounce",
          operation: "email_verification",
          status: "completed",
          totalCallCount: 1,
          newCallCount: 1,
          cachedCallCount: 0,
          requestId,
          now: context.now(),
        }),
      }
    },
  }
}

async function verifySearchContactEmail(input: {
  leadKey: string
  email: string
  context: SearchLeadsServerContext
}): Promise<{
  source?: SearchSource
  verification?: VerificationResult
  usage?: ProviderUsageEntry
  status?: VerificationStatus
} | undefined> {
  const provider = normalizeProviderName(input.context.env.EMAIL_VERIFICATION_PROVIDER, "manual")
  if (provider !== "zerobounce") return undefined
  const verifier = createEmailVerifier(input.context)
  const result = await verifier.verify(`search-result-${stableHash(input.leadKey)}`, input.email)
  return {
    source: result.source,
    verification: result.verification,
    usage: result.usage,
    status: result.verification.status,
  }
}

function normalizeOutscraperCompanies(payload: unknown): Array<Omit<CompanyRecord, "id" | "createdAt" | "updatedAt" | "sourceIds">> {
  return unwrapRows(payload).map((raw) => {
    const row = recordValue(raw)
    const name = firstString(row, ["name", "company_name", "business_name", "title", "display_name"])
    const website = firstString(row, ["site", "website", "domain", "company_domain"])
    const normalizedName = normalizeName(name)
    return {
      name,
      normalizedName,
      domain: normalizeDomain(website),
      website: normalizeUrl(website),
      phone: firstString(row, ["phone", "phone_1", "business_phone"]),
      address: firstString(row, ["full_address", "address"]),
      country: firstString(row, ["country"]),
      state: firstString(row, ["state", "region"]),
      city: firstString(row, ["city"]),
      category: firstString(row, ["type", "category", "subtypes"]),
      rating: numberValue(row.rating),
      reviewCount: numberValue(row.reviews) ?? numberValue(row.review_count),
    }
  }).filter((company) => company.name)
}

function normalizeApolloContact(payload: unknown, company: CompanyRecord): Omit<ContactRecord, "id" | "createdAt" | "updatedAt" | "sourceIds" | "companyId"> | undefined {
  const first = selectApolloPerson(payload, company)
  if (!first) return undefined
  const org = recordValue(first.organization)
  const rawEmail = firstString(first, ["email"])
  const email = /email_not_unlocked|not_unlocked/i.test(rawEmail) ? "" : rawEmail
  return {
    fullName: firstString(first, ["name"]) || [firstString(first, ["first_name"]), firstString(first, ["last_name"])].filter(Boolean).join(" "),
    title: firstString(first, ["title"]),
    email,
    phone: firstString(first, ["phone", "mobile_phone", "sanitized_phone"]) || firstString(org, ["phone", "primary_phone"]),
    linkedinUrl: firstString(first, ["linkedin_url"]),
    verificationStatus: apolloVerificationStatus(firstString(first, ["email_status"]), email),
  }
}

function selectApolloPerson(payload: unknown, company: CompanyRecord): Record<string, unknown> | undefined {
  const people = arrayValue(recordValue(payload).people)
  return people.map(recordValue).find((person) => {
    const org = recordValue(person.organization)
    const domain = normalizeDomain(firstString(org, ["primary_domain", "domain", "website_url"]))
    return !company.domain || !domain || domain === company.domain
  })
}

function shouldEnrichApolloPerson(
  env: SearchLeadsServerEnv,
  contact: Omit<ContactRecord, "id" | "createdAt" | "updatedAt" | "sourceIds" | "companyId">,
): boolean {
  if (normalizeProviderName(env.APOLLO_ENABLE_PERSON_ENRICHMENT, "") !== "true") return false
  return !contact.email
}

async function enrichApolloPerson(input: {
  apiKey: string
  company: CompanyRecord
  contact: Omit<ContactRecord, "id" | "createdAt" | "updatedAt" | "sourceIds" | "companyId">
  person: Record<string, unknown> | undefined
  jobId: string
  context: SearchLeadsServerContext
}): Promise<{
  contact: Omit<ContactRecord, "id" | "createdAt" | "updatedAt" | "sourceIds" | "companyId">
  requestId: string
} | undefined> {
  if (!input.context.fetch) return undefined
  const url = new URL("https://api.apollo.io/api/v1/people/match")
  const personId = firstString(recordValue(input.person), ["id"])
  if (personId) url.searchParams.set("id", personId)
  if (input.company.domain) url.searchParams.set("domain", input.company.domain)
  if (input.company.name) url.searchParams.set("organization_name", input.company.name)
  if (input.contact.fullName) url.searchParams.set("name", input.contact.fullName)
  if (input.contact.linkedinUrl) url.searchParams.set("linkedin_url", input.contact.linkedinUrl)
  url.searchParams.set("reveal_personal_emails", "false")
  url.searchParams.set("reveal_phone_number", "false")

  const response = await input.context.fetch(url, {
    method: "POST",
    headers: {
      "Accept": "application/json",
      "x-api-key": input.apiKey,
    },
  })
  const payload = await safeJson(response)
  const requestId = readRequestId(response) ?? firstString(recordValue(payload), ["id"]) ?? `apollo-match-${stableHash(`${input.jobId}:${input.company.id}:${input.contact.fullName}`)}`
  if (!response.ok) return undefined
  const enriched = normalizeApolloMatchedContact(payload)
  if (!enriched) return { contact: input.contact, requestId }
  return { contact: enriched, requestId }
}

function normalizeApolloMatchedContact(payload: unknown): Omit<ContactRecord, "id" | "createdAt" | "updatedAt" | "sourceIds" | "companyId"> | undefined {
  const root = recordValue(payload)
  const person = recordValue(root.person)
  const rawEmail = firstString(person, ["email"])
  const email = /email_not_unlocked|not_unlocked/i.test(rawEmail) ? "" : rawEmail
  const fullName = firstString(person, ["name"]) || [firstString(person, ["first_name"]), firstString(person, ["last_name"])].filter(Boolean).join(" ")
  if (!fullName && !email) return undefined
  return {
    fullName,
    title: firstString(person, ["title"]),
    email,
    phone: firstString(person, ["phone", "mobile_phone", "sanitized_phone"]),
    linkedinUrl: firstString(person, ["linkedin_url"]),
    verificationStatus: apolloVerificationStatus(firstString(person, ["email_status"]), email),
  }
}

function mergeApolloContact(
  base: Omit<ContactRecord, "id" | "createdAt" | "updatedAt" | "sourceIds" | "companyId">,
  enriched: Omit<ContactRecord, "id" | "createdAt" | "updatedAt" | "sourceIds" | "companyId">,
): Omit<ContactRecord, "id" | "createdAt" | "updatedAt" | "sourceIds" | "companyId"> {
  return {
    fullName: enriched.fullName || base.fullName,
    title: enriched.title || base.title,
    email: enriched.email || base.email,
    phone: enriched.phone || base.phone,
    linkedinUrl: enriched.linkedinUrl || base.linkedinUrl,
    verificationStatus: enriched.email ? enriched.verificationStatus : base.verificationStatus,
  }
}

function buildSearchEvidence(input: {
  company: CompanyRecord
  contact?: ContactRecord
  discoverySource: SearchSource
  verificationSource?: SearchSource
  enrichmentSource?: SearchSource
  emailVerificationSource?: SearchSource
  emailVerificationStatus?: VerificationStatus
  now: string
}): LeadEvidence[] {
  const VERIFICATION_STATUS_LABELS: Record<string, string> = {
    verified: "已验证",
    risky: "存在风险",
    undeliverable: "不可送达",
    unknown: "待确认",
  }
  const items: LeadEvidence[] = [{
    id: `evidence-${stableHash(`${input.company.id}:${input.discoverySource.id}:discovery`)}`,
    companyId: input.company.id,
    providerId: input.discoverySource.providerId,
    sourceId: input.discoverySource.id,
    claim: input.discoverySource.providerId === "importyeti"
      ? `${input.company.name} 出现在目标品类的贸易数据买家发现结果中。`
      : `${input.company.name} 在目标地区与品类的公开商家检索中被发现。`,
    capturedAt: input.now,
    confidence: input.discoverySource.providerId === "importyeti" ? 0.82 : 0.72,
    license: input.discoverySource.license,
  }]
  if (input.verificationSource && input.verificationSource.status === "completed") {
    items.push({
      id: `evidence-${stableHash(`${input.company.id}:${input.verificationSource.id}:business-verification`)}`,
      companyId: input.company.id,
      providerId: input.verificationSource.providerId,
      sourceId: input.verificationSource.id,
      claim: [
        `${input.company.name} 已匹配到公开商家资料。`,
        input.company.website ? "官网/域名已确认或补全。" : "",
        input.company.phone ? "已找到公开电话。" : "",
        [input.company.city, input.company.state, input.company.country].filter(Boolean).length ? `定位为 ${[input.company.city, input.company.state, input.company.country].filter(Boolean).join(", ")}。` : "",
      ].filter(Boolean).join(" "),
      capturedAt: input.now,
      confidence: 0.78,
      license: input.verificationSource.license,
    })
  }
  if (input.contact && input.enrichmentSource) {
    items.push({
      id: `evidence-${stableHash(`${input.contact.id}:${input.enrichmentSource.id}:apollo`)}`,
      companyId: input.company.id,
      contactId: input.contact.id,
      providerId: input.enrichmentSource.providerId,
      sourceId: input.enrichmentSource.id,
      claim: `${input.contact.fullName} 是 ${input.company.name} 的 ${input.contact.title || "联系人"}。`,
      capturedAt: input.now,
      confidence: input.contact.email ? 0.78 : 0.62,
      license: input.enrichmentSource.license,
    })
  }
  if (input.contact && input.emailVerificationSource && input.emailVerificationStatus) {
    items.push({
      id: `evidence-${stableHash(`${input.contact.id}:${input.emailVerificationSource.id}:email-verification`)}`,
      companyId: input.company.id,
      contactId: input.contact.id,
      providerId: input.emailVerificationSource.providerId,
      sourceId: input.emailVerificationSource.id,
      claim: `${input.contact.email || "联系人邮箱"} 核验状态：${VERIFICATION_STATUS_LABELS[input.emailVerificationStatus] ?? input.emailVerificationStatus}。`,
      capturedAt: input.now,
      confidence: input.emailVerificationStatus === "verified" ? 0.86 : 0.58,
      license: input.emailVerificationSource.license,
    })
  }
  return items
}

export function scoreLeadCandidate(input: {
  company: CompanyRecord
  contact?: ContactRecord
  evidence: LeadEvidence[]
}): LeadScores {
  const credibility = clampScore(
    30 +
    (input.company.website ? 15 : 0) +
    (input.company.phone ? 10 : 0) +
    (input.contact?.email ? 15 : 0) +
    (input.contact?.verificationStatus === "verified" ? 15 : 0) +
    Math.min(15, input.evidence.length * 5),
  )
  const maturity = clampScore(
    35 +
    (input.company.rating && input.company.rating >= 4 ? 15 : 0) +
    (input.company.reviewCount && input.company.reviewCount >= 20 ? 15 : 0) +
    (input.company.category ? 15 : 0) +
    (input.contact?.title && /procurement|purchasing|sourcing|owner|president|supply/i.test(input.contact.title) ? 20 : 0),
  )
  const priority = clampScore(Math.round(credibility * 0.55 + maturity * 0.45))
  const reasons = [
    input.company.website ? "官网/域名已找到" : "",
    input.company.phone ? "公开电话可用于电话或 WhatsApp 复核" : "",
    input.contact?.email ? "已找到采购相关联系人邮箱" : "",
    input.contact?.title ? `${input.contact.title} 符合采购/负责人角色` : "",
  ].filter(Boolean)
  return { credibility, maturity, priority, reasons }
}

async function resolveLeadIntelligence(input: {
  input: SearchJobInput
  company: CompanyRecord
  contact?: ContactRecord
  scores: LeadScores
  evidence: LeadEvidence[]
  sources: SearchSource[]
  context: SearchLeadsServerContext
  jobId: string
}): Promise<{
  intelligence: LeadIntelligence
  source?: SearchSource
  usage?: ProviderUsageEntry
}> {
  const fallback = buildLeadIntelligence(input)
  const provider = normalizeProviderName(
    input.context.env.LEAD_INTELLIGENCE_PROVIDER,
    cleanString(input.context.env.OPENAI_API_KEY) ? "openai" : "manual",
  )
  if (provider !== "openai") return { intelligence: fallback }
  const apiKey = cleanString(input.context.env.OPENAI_API_KEY)
  if (!apiKey || !input.context.fetch) return { intelligence: fallback }

  const baseUrl = cleanString(input.context.env.OPENAI_BASE_URL) || "https://api.openai.com"
  const url = new URL(`${baseUrl.replace(/\/+$/, "")}/v1/responses`)
  const response = await input.context.fetch(url, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: cleanString(input.context.env.OPENAI_MODEL) || "gpt-4.1-mini",
      input: [
        {
          role: "system",
          content: [
            "You interpret buyer intelligence for Chinese factory export sales teams.",
            "Use only the supplied evidence. Do not invent emails, purchase intent, budgets, or supplier problems.",
            "Return valid JSON only with keys: fitSummary, buyingLikelihood, whyMatches, evidenceSummary, whoToContact, outreachAngle, drafts.",
            "buyingLikelihood must be one of 高, 中, 低. All generated narrative, explanations, outreachAngle, and drafts.email/linkedin/whatsapp must be Simplified Chinese. Keep company names, URLs, product terms, and role titles in their original language only when needed.",
          ].join(" "),
        },
        {
          role: "user",
          content: JSON.stringify({
            search: input.input,
            company: input.company,
            contact: input.contact,
            scores: input.scores,
            evidence: input.evidence.map((item) => ({
              providerId: item.providerId,
              claim: item.claim,
              confidence: item.confidence,
              capturedAt: item.capturedAt,
            })),
          }),
        },
      ],
    }),
  })
  const payload = await safeJson(response)
  const requestId = readRequestId(response) ?? firstString(recordValue(payload), ["id"]) ?? `openai-${stableHash(`${input.jobId}:${input.company.id}`)}`
  const source: SearchSource = {
    id: `source-${stableHash(`${input.jobId}:openai:${requestId}:${input.company.id}`)}`,
    providerId: "openai",
    operation: "lead_intelligence_interpretation",
    mode: "live",
    status: response.ok ? "completed" : "failed",
    capturedAt: input.context.now(),
    requestId,
    license: "OpenAI-generated interpretation from normalized provider evidence; not an independent factual source.",
    ...(response.ok ? {} : { error: providerError("openai", categoryForStatus(response.status), `OpenAI interpretation returned HTTP ${response.status}.`, retryableStatus(response.status), response.status, requestId) }),
  }
  const usage = usageEntry({
    providerId: "openai",
    operation: "lead_intelligence_interpretation",
    status: response.ok ? "completed" : "failed",
    totalCallCount: 1,
    newCallCount: 1,
    cachedCallCount: 0,
    requestId,
    searchJobId: input.jobId,
    now: input.context.now(),
  })
  if (!response.ok) return { intelligence: fallback, source, usage }

  const interpreted = parseOpenAiLeadIntelligence(payload, fallback, [...input.sources, source])
  return { intelligence: interpreted, source, usage }
}

function buildLeadIntelligence(input: {
  input: SearchJobInput
  company: CompanyRecord
  contact?: ContactRecord
  scores: LeadScores
  evidence: LeadEvidence[]
  sources: SearchSource[]
}): LeadIntelligence {
  const productNeed = input.input.query
  const contactName = input.contact?.fullName || "采购负责人"
  const contactTitle = input.contact?.title || recommendedFallbackTitle(input.input)
  const firstName = firstToken(contactName)
  const evidenceSummary = input.evidence.map((item) => item.claim).filter(Boolean).slice(0, 4)
  const whyMatches = uniqueStrings([
    ...input.scores.reasons,
    input.company.category ? `${input.company.category} 与目标客户类型相符` : "",
    input.company.country ? `目标市场位置：${[input.company.city, input.company.state, input.company.country].filter(Boolean).join(", ")}` : "",
  ]).slice(0, 4)
  const buyingLikelihood = input.scores.priority >= 80 ? "高" : input.scores.priority >= 60 ? "中" : "低"
  const outreachAngle = buildOutreachAngle(input.company, input.contact, productNeed)
  const emailIntro = input.contact
    ? `${firstName} 您好，`
    : `${input.company.name} 团队您好，`

  return {
    fitSummary: `${input.company.name} 匹配“${productNeed}”：系统已把贸易发现、公开商家资料和联系人线索合并为同一家公司。`,
    buyingLikelihood,
    whyMatches,
    evidenceSummary,
    whoToContact: input.contact
      ? `${contactName} · ${contactTitle}`
      : `${contactTitle} 或 企业主 / 总裁`,
    outreachAngle,
    drafts: {
      email: [
        `主题：给 ${input.company.name} 的供应商备选方案`,
        "",
        `${emailIntro}`,
        `我们注意到 ${input.company.name} 与「${productNeed}」相关。我们是中国制造企业，可以配合贵司做供应商对比、样品确认、MOQ、交期和稳定供货方案。`,
        "如果方便，我可以先发一份简短目录和报价范围给您内部评估。",
      ].join("\n"),
      linkedin: `${firstName}，您好。我这边对接中国制造工厂，想给 ${input.company.name} 提供一个「${productNeed}」相关的供应商备选方案。方便连接后发您一份简短产品资料吗？`,
      whatsapp: `${firstName}，您好。我们可以为 ${input.company.name} 提供「${productNeed}」相关的出口目录、样品、MOQ、交期和报价范围，方便您做供应商对比。需要我先发一份简短资料吗？`,
    },
    dataSources: uniqueStrings(input.sources.map((source) => source.providerId)),
  }
}

function parseOpenAiLeadIntelligence(
  payload: unknown,
  fallback: LeadIntelligence,
  sources: SearchSource[],
): LeadIntelligence {
  const text = extractOpenAiOutputText(payload)
  const parsed = recordValue(parseJsonText(text))
  const drafts = recordValue(parsed.drafts)
  const buyingLikelihood = cleanString(parsed.buyingLikelihood)
  const next: LeadIntelligence = {
    fitSummary: preferChinese(cleanString(parsed.fitSummary), fallback.fitSummary),
    buyingLikelihood: ["高", "中", "低"].includes(buyingLikelihood)
      ? buyingLikelihood as LeadIntelligence["buyingLikelihood"]
      : fallback.buyingLikelihood,
    whyMatches: preferChineseList(arrayOfStrings(parsed.whyMatches), fallback.whyMatches).slice(0, 5),
    evidenceSummary: arrayOfStrings(parsed.evidenceSummary).length ? arrayOfStrings(parsed.evidenceSummary).slice(0, 5) : fallback.evidenceSummary,
    whoToContact: cleanString(parsed.whoToContact) || fallback.whoToContact,
    outreachAngle: preferChinese(cleanString(parsed.outreachAngle), fallback.outreachAngle),
    drafts: {
      email: preferChinese(cleanString(drafts.email), fallback.drafts.email),
      linkedin: preferChinese(cleanString(drafts.linkedin), fallback.drafts.linkedin),
      whatsapp: preferChinese(cleanString(drafts.whatsapp), fallback.drafts.whatsapp),
    },
    dataSources: uniqueStrings(sources.map((source) => source.providerId)),
  }
  return next
}

function preferChinese(value: string, fallback: string): string {
  if (!value) return fallback
  return hasChinese(value) ? value : fallback
}

function preferChineseList(values: readonly string[], fallback: readonly string[]): string[] {
  const chineseValues = values.filter(hasChinese)
  return chineseValues.length > 0 ? chineseValues : [...fallback]
}

function hasChinese(value: string): boolean {
  return /[\u4e00-\u9fff]/.test(value)
}

function extractOpenAiOutputText(payload: unknown): string {
  const root = recordValue(payload)
  const direct = cleanString(root.output_text)
  if (direct) return direct
  for (const output of arrayValue(root.output)) {
    for (const content of arrayValue(recordValue(output).content)) {
      const row = recordValue(content)
      const text = firstString(row, ["text", "output_text"])
      if (text) return text
    }
  }
  return ""
}

function parseJsonText(text: string): unknown {
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    const match = text.match(/\{[\s\S]*\}/)
    if (!match) return {}
    try {
      return JSON.parse(match[0])
    } catch {
      return {}
    }
  }
}

function recommendedFallbackTitle(input: SearchJobInput): string {
  const buyerType = normalizeName(input.buyerType ?? "")
  if (/retail|brand|private label/.test(buyerType)) return "采购买手 / 品类经理"
  if (/small|owner|distributor/.test(buyerType)) return "企业主 / 采购负责人"
  return "采购 / 寻源经理"
}

function buildOutreachAngle(company: CompanyRecord, contact: ContactRecord | undefined, productNeed: string): string {
  const role = contact?.title ? `${contact.title} 角色` : "采购团队"
  const proof = company.phone || company.website
    ? "先用已验证的官网/电话做轻量触达"
    : "先用贸易匹配证据做低压介绍"
  return `${role}适合收到关于 ${productNeed} 的供应商备选方案；${proof}，重点讲样品、交期、MOQ 和稳定供货。`
}

function firstToken(value: string): string {
  return value.trim().split(/\s+/)[0] || value
}

function parseCsv(text: string): CsvLeadRow[] {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  if (lines.length < 2) return []
  const headers = splitCsvLine(lines[0]).map((value) => value.toLowerCase().trim())
  return lines.slice(1).map((line) => {
    const values = splitCsvLine(line)
    const row: Record<string, string> = {}
    headers.forEach((header, index) => {
      row[header] = values[index]?.trim() ?? ""
    })
    return csvRowFromRecord(row)
  })
}

interface CsvLeadRow {
  company: string
  website: string
  importYetiSlug: string
  contact: string
  email: string
  title: string
  phone: string
  country: string
  city: string
  state: string
  source: string
}

function csvRowFromRecord(row: Record<string, unknown>): CsvLeadRow {
  return {
    company: firstString(row, ["company", "company_name", "公司"]),
    website: firstString(row, ["website", "domain", "site", "官网"]),
    importYetiSlug: firstString(row, ["importYetiSlug", "import_yeti_slug", "company_slug", "slug"]),
    contact: firstString(row, ["contact", "name", "full_name", "联系人"]),
    email: firstString(row, ["email", "邮箱"]),
    title: firstString(row, ["title", "position", "职位"]),
    phone: firstString(row, ["phone", "电话"]),
    country: firstString(row, ["country", "国家"]),
    city: firstString(row, ["city", "城市"]),
    state: firstString(row, ["state", "region", "州"]),
    source: firstString(row, ["source", "来源"]) || "csv",
  }
}

function splitCsvLine(line: string): string[] {
  const values: string[] = []
  let current = ""
  let quoted = false
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]
    if (char === '"') {
      quoted = !quoted
      continue
    }
    if (char === "," && !quoted) {
      values.push(current)
      current = ""
      continue
    }
    current += char
  }
  values.push(current)
  return values
}

function parseSearchJobInputResult(value: unknown): { ok: true; input: SearchJobInput } | { ok: false; error: ProviderErrorBody } {
  const body = recordValue(value)
  const query = cleanString(body.query)
  if (!query) return { ok: false, error: providerError("task3", "validation_failed", "Search query is required.", false) }
  if (/(?:^|\s|\|)(?:include|exclude|not):/i.test(query)) {
    return { ok: false, error: providerError("task3", "validation_failed", "Structured search controls are not supported inside the free-text query; use downstream screening or manual review.", false) }
  }
  return {
    ok: true,
    input: {
      query,
      limit: clampInt(numberValue(body.limit) ?? 20, 1, 100),
      detailLevel: cleanString(body.detailLevel) === "discovery" ? "discovery" : undefined,
      location: cleanString(body.location),
      radiusMiles: numberValue(body.radiusMiles),
      country: cleanString(body.country),
      buyerType: cleanString(body.buyerType),
    },
  }
}

async function parseSearchJobInput(request: Request): Promise<{ ok: true; input: SearchJobInput } | { ok: false; error: ProviderErrorBody }> {
  return parseSearchJobInputResult(await readJsonBody(request))
}

function canonicalSearchInput(input: SearchJobInput): SearchJobInput {
  return {
    query: normalizeName(input.query),
    limit: input.limit,
    detailLevel: input.detailLevel,
    location: normalizeName(input.location ?? ""),
    radiusMiles: input.radiusMiles,
    country: normalizeName(input.country ?? ""),
    buyerType: normalizeName(input.buyerType ?? ""),
  }
}

const SEARCH_REUSE_FILLER_WORDS = new Set([
  "a", "an", "and", "are", "business", "businesses", "company", "companies",
  "for", "from", "in", "located", "near", "of", "the", "to", "with",
])

const SEARCH_REUSE_BUYER_ROLES = new Set([
  "brand", "dealer", "distributor", "importer", "manufacturer", "retailer",
  "supplier", "wholesaler",
])

const SEARCH_REUSE_ROLE_VARIANTS: Readonly<Record<string, string>> = {
  distribution: "distributor",
  importing: "importer",
  importation: "importer",
  manufacturing: "manufacturer",
  retail: "retailer",
  supply: "supplier",
  wholesale: "wholesaler",
}

export function sharedSearchCacheKey(input: SearchJobInput): string {
  const tokens = normalizeName(input.query)
    .split(/[^a-z0-9]+/)
    .map(normalizeSearchReuseToken)
    .filter(Boolean)
  const buyerRoles = uniqueStrings(tokens.filter((token) => SEARCH_REUSE_BUYER_ROLES.has(token))).sort()
  const terms = uniqueStrings(tokens.filter((token) =>
    !SEARCH_REUSE_FILLER_WORDS.has(token) && !SEARCH_REUSE_BUYER_ROLES.has(token),
  )).sort()
  return `search:${SHARED_SEARCH_CACHE_VERSION}:${sha256Hex(JSON.stringify({
    terms,
    buyerRoles,
    detailLevel: input.detailLevel ?? "",
    location: normalizeName(input.location ?? ""),
    radiusMiles: input.radiusMiles ?? null,
    country: normalizeName(input.country ?? ""),
    buyerType: normalizeName(input.buyerType ?? ""),
  }))}`
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex")
}

function normalizeSearchReuseToken(token: string): string {
  const singular = token.endsWith("ies") && token.length > 4
    ? `${token.slice(0, -3)}y`
    : token.endsWith("s") && !token.endsWith("ss") && token.length > 3
      ? token.slice(0, -1)
      : token
  return SEARCH_REUSE_ROLE_VARIANTS[singular] ?? singular
}

async function loadFreshSharedSearch(
  context: SearchLeadsServerContext,
  cacheKey: string,
  requestedLimit: number,
): Promise<{ job: SearchJobRecord; results: SearchLeadResult[] } | null> {
  const repository = context.sharedSearchRepository
  if (!repository) return null
  const jobId = await repository.getJobIdByCacheKey(cacheKey)
  if (!jobId) return null
  const job = await repository.getJob(jobId)
  if (!job || job.status !== "completed" || !isFreshSharedSearch(job, context.now())) return null
  const results = await repository.getResults(job.id)
  if (results.length < requestedLimit) return null
  return { job, results: results.slice(0, requestedLimit) }
}

function isFreshSharedSearch(job: SearchJobRecord, now: string): boolean {
  const savedAt = Date.parse(job.completedAt ?? job.createdAt)
  const current = Date.parse(now)
  return Number.isFinite(savedAt)
    && Number.isFinite(current)
    && current >= savedAt
    && current - savedAt <= SHARED_SEARCH_CACHE_TTL_MS
}

async function saveSharedSearch(
  context: SearchLeadsServerContext,
  cacheKey: string,
  sourceJob: SearchJobRecord,
  results: SearchLeadResult[],
): Promise<void> {
  const repository = context.sharedSearchRepository
  if (!repository || results.length === 0) return
  const job: SearchJobRecord = {
    ...sourceJob,
    id: `shared-search-job-${stableHash(cacheKey)}`,
  }
  await repository.saveJob(job, results)
  await repository.saveCacheKey(cacheKey, job.id)
}

function buildMapsQuery(input: SearchJobInput): string {
  return [input.query, input.location, input.country].map(cleanString).filter(Boolean).join(" ")
}

function buildLocalBusinessExpansionQueries(input: SearchJobInput, totalQueryLimit: number): string[] {
  if (totalQueryLimit <= 1) return []
  const query = cleanString(input.query)
  const normalized = normalizeName(query)
  const variants = /restaurant.*equipment|equipment.*restaurant|foodservice|commercial kitchen/.test(normalized)
    ? [
        "commercial kitchen equipment suppliers",
        "foodservice equipment wholesalers",
        "restaurant supply distributors",
        "commercial refrigeration equipment distributors",
      ]
    : [
        `${query} suppliers`,
        `${query} wholesalers`,
        `${query} dealers`,
      ]
  return uniqueStrings(variants
    .map((variant) => [variant, input.location, input.country].map(cleanString).filter(Boolean).join(" "))
    .filter((variant) => normalizeName(variant) !== normalizeName(buildMapsQuery(input))))
    .slice(0, totalQueryLimit - 1)
}

function buildTradeProductQuery(input: SearchJobInput): string {
  const raw = cleanString(input.query)
  const normalized = normalizeName(raw)
  if (/hvac|air conditioner|air conditioning|a\/c|heating ventilation/.test(normalized)) return "HVAC air conditioning equipment"
  if (/auto|automotive|car part|vehicle|chassis|suspension|brake|control arm/.test(normalized)) return "automotive replacement parts"
  if (/bearing|bearings/.test(normalized)) return "industrial bearings"
  if (/fastener|screw|bolt|nut|hardware/.test(normalized)) return "industrial fasteners hardware"
  if (/led|lighting|light fixture|lamp/.test(normalized)) return "LED lighting products"
  if (/storage|organizer|organiser|container|box|rack/.test(normalized)) return "storage organizer products"

  const locationWords = [
    input.location,
    input.country,
    "united states",
    "usa",
    "us",
    "america",
    "arkansas",
    "california",
    "texas",
    "florida",
    "ohio",
    "michigan",
    "illinois",
    "pennsylvania",
    "connecticut",
    "new york",
    "little rock",
    "los angeles",
    "dallas",
    "houston",
    "chicago",
    "miami",
    "detroit",
    "philadelphia",
  ].map(cleanString).filter(Boolean)
  let cleaned = raw
  for (const location of locationWords) {
    cleaned = cleaned.replace(new RegExp(escapeRegExp(location), "gi"), " ")
  }
  cleaned = cleaned
    .replace(/\b(distributors?|importers?|buyers?|wholesalers?|manufacturers?|companies?|suppliers?|need|looking|search|find|with|near|around|in|for|and|or|the|to|of)\b/gi, " ")
    .replace(/[^a-zA-Z0-9\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  return cleaned.split(/\s+/).slice(0, 6).join(" ") || raw
}

function buildCompanyVerificationQuery(company: CompanyCandidate, input: SearchJobInput): string {
  return [
    company.name,
    company.city || input.location,
    company.state,
    company.country || input.country,
    company.domain,
  ].map(cleanString).filter(Boolean).join(" ")
}

function setSearchParamIfMissing(url: URL, key: string, value: string): void {
  if (!url.searchParams.has(key)) url.searchParams.set(key, value)
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function mergeCompanyCandidate(primary: CompanyCandidate, verification: CompanyCandidate | undefined): CompanyCandidate {
  if (!verification || !isCompanyVerificationMatch(primary, verification)) return primary
  const merged: CompanyCandidate = {
    ...primary,
    importYetiSlug: primary.importYetiSlug || verification.importYetiSlug,
    domain: verification.domain || primary.domain,
    website: verification.website || primary.website,
    phone: verification.phone || primary.phone,
    address: verification.address || primary.address,
    country: verification.country || primary.country,
    state: verification.state || primary.state,
    city: verification.city || primary.city,
    category: verification.category || primary.category,
    rating: verification.rating ?? primary.rating,
    reviewCount: verification.reviewCount ?? primary.reviewCount,
  }
  return {
    ...merged,
    name: primary.name || verification.name,
    normalizedName: normalizeName(primary.name || verification.name),
  }
}

function resolveImportYetiSlug(row: Record<string, unknown>): string | undefined {
  return normalizeImportYetiSlug(
    firstString(row, ["importYetiSlug", "import_yeti_slug", "company_slug", "slug", "key", "company_key"]) ||
    firstString(row, ["company_link", "company_url", "url", "link", "href"]),
  )
}

function normalizeImportYetiSlug(value: string | undefined): string | undefined {
  const clean = cleanString(value)
  if (!clean) return undefined
  const withoutQuery = clean.split(/[?#]/)[0]?.replace(/\/+$/, "") || clean
  const companyPathMatch = withoutQuery.match(/(?:^|\/)company\/([^/]+)$/i)
  const candidate = companyPathMatch?.[1] || (withoutQuery.includes("/") ? withoutQuery.split("/").filter(Boolean).pop() : withoutQuery)
  const slug = cleanString(candidate).toLowerCase()
  return /^[a-z0-9][a-z0-9-]*$/.test(slug) && /[a-z]/.test(slug) ? slug : undefined
}

function isCompanyVerificationMatch(primary: CompanyCandidate, verification: CompanyCandidate): boolean {
  const primaryDomain = normalizeDomain(primary.domain || primary.website)
  const verificationDomain = normalizeDomain(verification.domain || verification.website)
  if (primaryDomain && verificationDomain && primaryDomain === verificationDomain) return true
  const primaryName = normalizeName(primary.name)
  const verificationName = normalizeName(verification.name)
  if (!primaryName || !verificationName) return false
  if (primaryName === verificationName) return true
  const primaryTokens = significantNameTokens(primaryName)
  const verificationTokens = significantNameTokens(verificationName)
  if (!primaryTokens.length || !verificationTokens.length) return false
  const overlap = primaryTokens.filter((token) => verificationTokens.includes(token)).length
  return overlap >= Math.min(2, primaryTokens.length, verificationTokens.length)
}

function significantNameTokens(value: string): string[] {
  const stop = new Set(["inc", "llc", "ltd", "co", "company", "corp", "corporation", "the", "usa", "us"])
  return value
    .split(/\s+/)
    .map((token) => token.replace(/[^a-z0-9]/g, ""))
    .filter((token) => token.length > 2 && !stop.has(token))
}

function shouldSkipCompanyCandidate(company: CompanyCandidate, input: SearchJobInput): boolean {
  const searchText = normalizeName([input.query, input.buyerType].filter(Boolean).join(" "))
  const companyText = normalizeName([company.name, company.category].filter(Boolean).join(" "))
  const logisticsAllowed = /logistics|freight|shipping|carrier|transport|forwarder|warehouse/.test(searchText)
  if (!logisticsAllowed && /freight|shipping|logistics|carrier|transport|trucking|forwarder|customs broker|brokerage/.test(companyText)) {
    return true
  }
  const retailAllowed = /retail|retailer|big box|supermarket|marketplace|amazon|walmart|wal mart|target|costco|home depot|lowe/.test(searchText)
  if (!retailAllowed && /retailer|supermarket|department store|big box|marketplace|\bwal\s*mart\b|\bwalmart\b|\bamazon\b|\btarget\b|\bcostco\b|\bdollar general\b|\bhome depot\b|\blowes\b|\blowe's\b/.test(companyText)) {
    return true
  }
  return !matchesRequestedLocation(company, input)
}

function isExpandedDiscoveryCandidate(company: CompanyCandidate, input: SearchJobInput): boolean {
  return Boolean(cleanString(company.name)) && matchesRequestedLocation(company, input)
}

function matchesRequestedLocation(company: CompanyCandidate, input: SearchJobInput): boolean {
  const requested = normalizeName([input.location, input.query].filter(Boolean).join(" "))
  if (!requested) return true
  const requestedCountry = normalizeName(input.country ?? "")
  const country = normalizeName(company.country ?? "")
  if (requestedCountry && country && !countriesMatch(country, requestedCountry)) return false
  const state = normalizeName(company.state ?? "")
  const city = normalizeName(company.city ?? "")
  const address = normalizeName(company.address ?? "")
  const targetStates = [
    ["arkansas", "ar"],
    ["california", "ca"],
    ["texas", "tx"],
    ["florida", "fl"],
    ["new york", "ny"],
    ["ohio", "oh"],
    ["michigan", "mi"],
    ["illinois", "il"],
    ["pennsylvania", "pa"],
    ["connecticut", "ct"],
    ["ontario", "on"],
    ["quebec", "qc"],
    ["british columbia", "bc"],
    ["alberta", "ab"],
  ]
  const requestedState = targetStates.find(([name, abbr]) => requested.includes(name) || requested.split(" ").includes(abbr))
  if (requestedState && !state && !address) return false
  if (requestedState && !requestedState.some((token) => state === token || state.includes(token) || address.includes(token))) {
    return false
  }
  const cityHints = ["little rock", "dallas", "los angeles", "chicago", "houston", "miami", "detroit", "philadelphia", "new york", "toronto", "vancouver", "montreal", "calgary", "ottawa"]
  const requestedCity = cityHints.find((hint) => requested.includes(hint))
  if (requestedCity && !city && !address) return false
  if (requestedCity && !city.includes(requestedCity) && !address.includes(requestedCity)) {
    return false
  }
  if (!requestedState && !requestedCity) {
    const explicitPlace = extractQueryLocality(input.query)
    if (explicitPlace) {
      const countryCanonical: Record<string, string> = {
        "united states": "united states",
        "usa": "united states",
        "us": "united states",
        "u s": "united states",
        "america": "united states",
        "canada": "canada",
        "mexico": "mexico",
      }
      const canonicalCountry = countryCanonical[explicitPlace]
      if (canonicalCountry) {
        if (country && !countriesMatch(country, canonicalCountry)) return false
      } else {
        const haystack = [city, state, address].filter(Boolean).join(" ")
        if (!haystack) return false
        if (!haystack.includes(explicitPlace)) return false
      }
    }
  }
  return true
}

/** Extract an "in/near <place>" locality from a free-text query so any city works, not just a hardcoded list. */
function extractQueryLocality(query: string): string {
  const match = /\b(?:in|near|around)\s+([A-Za-z][A-Za-z\s,.'-]{1,40})$/i.exec(query.trim())
  if (!match) return ""
  return normalizeName(match[1].replace(/^the\s+/i, ""))
}

function countriesMatch(candidate: string, requested: string): boolean {
  const aliases: Record<string, string[]> = {
    "united states": ["united states", "usa", "us", "u s", "u s a"],
    "canada": ["canada", "ca"],
    "mexico": ["mexico", "mx"],
  }
  const requestedAliases = aliases[requested] ?? [requested]
  return requestedAliases.some((alias) => candidate === alias || candidate.includes(alias))
}

function outscraperRegion(country: string | undefined): string | undefined {
  const normalized = normalizeName(country ?? "")
  if (!normalized) return undefined
  if (normalized === "united states" || normalized === "usa" || normalized === "us") return "us"
  if (normalized === "canada") return "ca"
  if (normalized === "mexico") return "mx"
  return undefined
}

function providerError(
  providerId: string,
  category: ProviderErrorCategory,
  message: string,
  retryable: boolean,
  statusCode?: number,
  requestId?: string,
): ProviderErrorBody {
  return {
    providerId,
    category,
    message: redact(message),
    retryable,
    ...(statusCode === undefined ? {} : { statusCode }),
    ...(requestId ? { requestId } : {}),
  }
}

function failedSource(
  providerId: string,
  operation: string,
  category: ProviderErrorCategory,
  jobId: string,
  context: SearchLeadsServerContext,
): SearchSource {
  return {
    id: `source-${stableHash(`${jobId}:${providerId}:${operation}:${category}`)}`,
    providerId,
    operation,
    mode: "manual",
    status: "failed",
    capturedAt: context.now(),
    license: "Provider was not configured; no external call was made.",
    error: providerError(providerId, category, `${providerId} is not configured.`, false),
  }
}

function usageEntry(input: {
  providerId: string
  operation: string
  status: "completed" | "failed" | "cached"
  now: string
  totalCallCount?: number
  cachedCallCount?: number
  newCallCount?: number
  credits?: number
  requestId?: string
  searchJobId?: string
}): ProviderUsageEntry {
  return {
    id: `usage-${stableHash(`${input.providerId}:${input.operation}:${input.requestId ?? ""}:${input.now}`)}`,
    providerId: input.providerId,
    operation: input.operation,
    credits: input.credits ?? 0,
    totalCallCount: input.totalCallCount ?? ((input.cachedCallCount ?? 0) + (input.newCallCount ?? 0)),
    cachedCallCount: input.cachedCallCount ?? 0,
    newCallCount: input.newCallCount ?? 0,
    status: input.status,
    ...(input.requestId ? { requestId: input.requestId } : {}),
    ...(input.searchJobId ? { searchJobId: input.searchJobId } : {}),
    recordedAt: input.now,
  }
}

function summarizeUsage(records: ProviderUsageEntry[]) {
  return records.reduce((total, entry) => ({
    credits: total.credits + entry.credits,
    totalCallCount: total.totalCallCount + entry.totalCallCount,
    cachedCallCount: total.cachedCallCount + entry.cachedCallCount,
    newCallCount: total.newCallCount + entry.newCallCount,
  }), {
    credits: 0,
    totalCallCount: 0,
    cachedCallCount: 0,
    newCallCount: 0,
  })
}

function expandLead(
  lead: LeadRecord,
  companies: Map<string, CompanyRecord>,
  contacts: Map<string, ContactRecord>,
  evidence: Map<string, LeadEvidence>,
): LeadRecord & { company: CompanyRecord; contact?: ContactRecord; evidence: LeadEvidence[] } {
  const company = companies.get(lead.companyId)
  const contact = lead.contactId ? contacts.get(lead.contactId) : undefined
  return {
    ...lead,
    company: company ?? emptyCompany(lead.companyId),
    ...(contact ? { contact } : {}),
    evidence: lead.evidenceIds.map((id) => evidence.get(id)).filter((item): item is LeadEvidence => Boolean(item)),
  }
}

function emptyCompany(id: string): CompanyRecord {
  return {
    id,
    name: "Unknown company",
    normalizedName: "unknown company",
    sourceIds: [],
    createdAt: isoNow(),
    updatedAt: isoNow(),
  }
}

function normalizeManualCompany(
  input: ManualCustomerInput["company"],
  sourceId: string,
): Omit<CompanyRecord, "id" | "createdAt" | "updatedAt"> {
  const name = cleanString(input.name)
  const website = cleanString(input.website) || undefined
  return {
    name,
    normalizedName: normalizeName(name),
    domain: normalizeDomain(website),
    website,
    category: cleanString(input.category) || undefined,
    country: cleanString(input.country) || undefined,
    state: cleanString(input.state) || undefined,
    city: cleanString(input.city) || undefined,
    address: cleanString(input.address) || undefined,
    phone: cleanString(input.phone) || undefined,
    sourceIds: [sourceId],
  }
}

function normalizeManualContact(
  input: ManualCustomerInput["contact"],
  companyId: string,
  sourceId: string,
): Omit<ContactRecord, "id" | "createdAt" | "updatedAt"> {
  return {
    companyId,
    fullName: cleanString(input.fullName),
    title: cleanString(input.title) || undefined,
    email: cleanString(input.email).toLowerCase() || undefined,
    phone: cleanString(input.phone) || undefined,
    linkedinUrl: cleanString(input.linkedinUrl) || undefined,
    verificationStatus: "unknown",
    sourceIds: [sourceId],
  }
}

function manualContactUpdateFields(
  input: Omit<ContactRecord, "id" | "createdAt" | "updatedAt">,
): Partial<Pick<ContactRecord, "fullName" | "title" | "email" | "phone" | "linkedinUrl">> {
  return nonEmptyManualFields({
    fullName: input.fullName,
    title: input.title,
    email: input.email,
    phone: input.phone,
    linkedinUrl: input.linkedinUrl,
  })
}

function manualCompanyDedupKey(input: Pick<CompanyRecord, "domain" | "name" | "country">): string {
  return input.domain
    ? `domain:${input.domain}`
    : `name-country:${normalizeName(input.name)}:${normalizeName(input.country ?? "")}`
}

function manualContactDedupKey(input: Pick<ContactRecord, "companyId" | "fullName" | "email" | "phone">): string {
  return input.email
    ? `email:${input.email.toLowerCase()}`
    : `company-name-phone:${input.companyId}:${normalizeName(input.fullName)}:${normalizePhone(input.phone ?? "")}`
}

function manualLeadDedupKey(companyId: string, contactId: string): string {
  return `company-contact:${companyId}:${contactId}`
}

function manualCompanyIdentityMatches(
  candidate: Pick<CompanyRecord, "domain" | "name" | "country">,
  input: Pick<CompanyRecord, "domain" | "name" | "country">,
): boolean {
  const domainMatches = Boolean(input.domain && candidate.domain?.toLowerCase() === input.domain.toLowerCase())
  const candidateCountry = normalizeName(candidate.country ?? "")
  const inputCountry = normalizeName(input.country ?? "")
  const fallbackMatches = normalizeName(candidate.name) === normalizeName(input.name)
    && (!candidateCountry || !inputCountry || candidateCountry === inputCountry)
  return domainMatches || fallbackMatches
}

function manualContactIdentityMatches(
  candidate: Pick<ContactRecord, "companyId" | "fullName" | "email" | "phone">,
  input: Pick<ContactRecord, "companyId" | "fullName" | "email" | "phone">,
): boolean {
  const emailMatches = Boolean(input.email && candidate.email?.toLowerCase() === input.email.toLowerCase())
  const candidatePhone = normalizePhone(candidate.phone ?? "")
  const inputPhone = normalizePhone(input.phone ?? "")
  const fallbackMatches = candidate.companyId === input.companyId
    && normalizeName(candidate.fullName) === normalizeName(input.fullName)
    && (!candidatePhone || !inputPhone || candidatePhone === inputPhone)
  return emailMatches || fallbackMatches
}

function oneManualIdentityCandidate<T>(candidates: T[]): T | undefined {
  if (candidates.length > 1) throw new ManualCustomerIdentityAmbiguityError()
  return candidates[0]
}

function normalizePhone(value: string): string {
  return value.replace(/\D/g, "")
}

function nonEmptyManualFields<T extends Record<string, unknown>>(input: T): Partial<T> {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => {
    if (typeof value === "string") return value.length > 0
    if (Array.isArray(value)) return value.length > 0
    return value !== undefined && value !== null
  })) as Partial<T>
}

export function companyDedupKey(input: Pick<CompanyRecord, "domain" | "name" | "address" | "phone">): string {
  if (input.domain) return `domain:${normalizeDomain(input.domain)}`
  if (input.phone) return `phone:${digits(input.phone)}`
  return `name-address:${normalizeName(input.name)}:${normalizeName(input.address ?? "")}`
}

export function contactDedupKey(input: Pick<ContactRecord, "companyId" | "fullName" | "email" | "linkedinUrl" | "phone">): string {
  if (input.email) return `email:${input.email.toLowerCase()}`
  if (input.linkedinUrl) return `linkedin:${input.linkedinUrl.toLowerCase()}`
  if (input.phone) return `phone:${digits(input.phone)}`
  return `company-name:${input.companyId}:${normalizeName(input.fullName)}`
}

export function leadDedupKey(input: Pick<LeadRecord, "companyId" | "contactId">): string {
  return `${input.companyId}:${input.contactId ?? "company"}`
}

function statusCodeForCategory(category: ProviderErrorCategory, statusCode?: number): number {
  if (statusCode) return statusCode
  if (category === "missing_config") return 409
  if (category === "authentication_failed") return 401
  if (category === "authorization_failed") return 403
  if (category === "validation_failed") return 400
  if (category === "record_not_found") return 404
  if (category === "credit_exhausted") return 402
  if (category === "rate_limited") return 429
  return 502
}

function categoryForStatus(status: number): ProviderErrorCategory {
  if (status === 400 || status === 422) return "validation_failed"
  if (status === 401) return "authentication_failed"
  if (status === 403) return "authorization_failed"
  if (status === 404) return "record_not_found"
  if (status === 409) return "duplicate_request"
  if (status === 402) return "credit_exhausted"
  if (status === 429) return "rate_limited"
  if (status >= 500) return "provider_unavailable"
  return "unknown_provider_error"
}

function retryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500
}

function zeroBounceStatus(status: string): VerificationStatus {
  const normalized = status.toLowerCase()
  if (["valid"].includes(normalized)) return "verified"
  if (["catch-all", "unknown"].includes(normalized)) return "risky"
  if (["invalid", "do_not_mail", "spamtrap", "abuse"].includes(normalized)) return "undeliverable"
  return "unknown"
}

function zeroBounceErrorCategory(message: string): ProviderErrorCategory {
  return /api\s*key|invalid\s*key|disabled|account/i.test(message)
    ? "authentication_failed"
    : "validation_failed"
}

function apolloVerificationStatus(status: string, email: string): VerificationStatus {
  if (!email) return "unknown"
  const normalized = status.toLowerCase()
  if (normalized === "verified") return "verified"
  if (normalized === "likely to engage" || normalized === "likely_to_engage") return "risky"
  return "unknown"
}

function parseLeadStage(value: unknown): LeadStage | undefined {
  const stage = cleanString(value)
  return ["new", "verified", "qualified", "in_campaign", "disqualified"].includes(stage)
    ? stage as LeadStage
    : undefined
}

function normalizeProviderName(value: string | undefined, fallback: string): string {
  return value?.trim().toLowerCase() || fallback
}

function normalizeName(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\s+/g, " ").trim()
}

class ManualCustomerValidationError extends Error {
  readonly field: string

  constructor(field: string, message: string) {
    super(message)
    this.name = "ManualCustomerValidationError"
    this.field = field
  }
}

function parseManualCustomerBody(value: unknown): ManualCustomerInput {
  const body = recordValue(value)
  const company = recordValue(body.company)
  const contact = recordValue(body.contact)
  return {
    company: withoutUndefined({
      name: boundedString(company.name, "company.name", 160, true)!,
      website: normalizeOptionalUrl(company.website, "company.website"),
      category: boundedString(company.category, "company.category", 120),
      country: boundedString(company.country, "company.country", 120),
      state: boundedString(company.state, "company.state", 120),
      city: boundedString(company.city, "company.city", 120),
      address: boundedString(company.address, "company.address", 500),
      phone: boundedString(company.phone, "company.phone", 120),
    }),
    contact: withoutUndefined({
      fullName: boundedString(contact.fullName, "contact.fullName", 160, true)!,
      title: boundedString(contact.title, "contact.title", 120),
      email: normalizeBusinessEmail(contact.email),
      phone: boundedString(contact.phone, "contact.phone", 120),
      linkedinUrl: normalizeOptionalUrl(contact.linkedinUrl, "contact.linkedinUrl"),
    }),
  }
}

function parseLegacyManualCustomerBody(body: Record<string, unknown>): ManualCustomerInput {
  return parseManualCustomerBody({
    company: {
      name: body.company,
      website: normalizeLegacyWebsite(body.website),
      country: body.country,
      state: body.state,
      city: body.city,
      phone: body.phone,
    },
    contact: {
      fullName: cleanString(body.contact) || "联系人待确认",
      title: body.title,
      email: body.email,
      phone: body.phone,
    },
  })
}

function normalizeLegacyWebsite(value: unknown): string | undefined {
  const normalized = boundedString(value, "company.website", 2_048)
  if (!normalized) return undefined
  if (/^https?:\/\//i.test(normalized)) {
    return normalizeOptionalUrl(normalized, "company.website")
  }
  if (/^[a-z][a-z\d+.-]*:/i.test(normalized)) {
    throw new ManualCustomerValidationError("company.website", "must use http or https.")
  }
  return normalizeOptionalUrl(`https://${normalized}`, "company.website")
}

function normalizeOptionalUrl(value: unknown, field: string): string | undefined {
  const normalized = boundedString(value, field, 2_048)
  if (!normalized) return undefined
  let url: URL
  try {
    url = new URL(normalized)
  } catch {
    throw new ManualCustomerValidationError(field, "must be a valid http or https URL.")
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ManualCustomerValidationError(field, "must use http or https.")
  }
  return normalized
}

function normalizeBusinessEmail(value: unknown): string | undefined {
  const normalized = boundedString(value, "contact.email", 254)?.toLowerCase()
  if (!normalized) return undefined
  const separator = normalized.lastIndexOf("@")
  const local = normalized.slice(0, separator)
  const domain = normalized.slice(separator + 1)
  const localIsPlausible = /^[^\s@.]+(?:\.[^\s@.]+)*$/u.test(local)
  const labels = domain.split(".")
  const domainIsPlausible = domain.length <= 253 &&
    labels.length >= 2 &&
    labels.every((label) => label.length >= 1 &&
      label.length <= 63 &&
      /^[a-z\d-]+$/.test(label) &&
      !label.startsWith("-") &&
      !label.endsWith("-")) &&
    /[a-z]/.test(labels.at(-1) ?? "")
  if (separator <= 0 || !localIsPlausible || !domainIsPlausible) {
    throw new ManualCustomerValidationError("contact.email", "must be a valid business email address.")
  }
  return normalized
}

function boundedString(
  value: unknown,
  field: string,
  max: number,
  required = false,
): string | undefined {
  if (value === undefined || value === null || value === "") {
    if (required) throw new ManualCustomerValidationError(field, "is required.")
    return undefined
  }
  if (typeof value !== "string") {
    throw new ManualCustomerValidationError(field, "must be a string.")
  }
  const normalized = value.trim().replace(/\s+/g, " ")
  if (!normalized) {
    if (required) throw new ManualCustomerValidationError(field, "is required.")
    return undefined
  }
  if (normalized.length > max) {
    throw new ManualCustomerValidationError(field, `must be ${max} characters or fewer.`)
  }
  return normalized
}

function withoutUndefined<T extends Record<string, unknown>>(input: T): T {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)) as T
}

function normalizeUrl(value: string | undefined): string | undefined {
  const clean = cleanString(value)
  if (!clean) return undefined
  return /^https?:\/\//i.test(clean) ? clean : `https://${clean}`
}

function normalizeDomain(value: string | undefined): string | undefined {
  const url = normalizeUrl(value)
  if (!url) return undefined
  try {
    return new URL(url).hostname.replace(/^www\./i, "").toLowerCase()
  } catch {
    return cleanString(value).replace(/^https?:\/\//i, "").replace(/^www\./i, "").split("/")[0]?.toLowerCase()
  }
}

function cityFromAddress(value: string): string {
  const parts = value.split(",").map((part) => part.trim()).filter(Boolean)
  return parts.length >= 3 ? parts[parts.length - 3] : ""
}

function stateFromAddress(value: string): string {
  const parts = value.split(",").map((part) => part.trim()).filter(Boolean)
  return parts.length >= 2 ? parts[parts.length - 2] : ""
}

function unwrapRows(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload.flatMap((item) => Array.isArray(item) ? item : [item])
  if (!payload || typeof payload !== "object") return []
  const row = recordValue(payload)
  for (const key of ["data", "results", "items", "businesses", "records", "rows"]) {
    const values = unwrapRows(row[key])
    if (values.length) return values
  }
  return []
}

function recordValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function arrayValue(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function arrayOfStrings(value: unknown): string[] {
  return Array.isArray(value) ? value.map(cleanString).filter(Boolean) : []
}

function firstString(row: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = row[key]
    if (Array.isArray(value)) {
      const first = value.map(cleanString).find(Boolean)
      if (first) return first
    }
    const clean = cleanString(value)
    if (clean) return clean
  }
  return ""
}

function cleanString(value: unknown): string {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : ""
}

function numberValue(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value)
  return undefined
}

export function uniqueStrings(values: string[]): string[] {
  return Array.from(new Set(values.map(cleanString).filter(Boolean)))
}

export function withoutEmpty<T extends Record<string, unknown>>(input: T): Partial<T> {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => {
    if (typeof value === "string") return value.trim().length > 0
    if (Array.isArray(value)) return value.length > 0
    return value !== undefined && value !== null
  })) as Partial<T>
}

function digits(value: string): string {
  return value.replace(/\D/g, "")
}

export function stableHash(value: string): string {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

function clampInt(value: number | undefined, min: number, max: number): number {
  const parsed = Number.isFinite(value) ? Math.round(value ?? min) : min
  return Math.min(max, Math.max(min, parsed))
}

function clampScore(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value)))
}

function currentIsoFallback(value: string): string {
  return value || isoNow()
}

function isoNow(): string {
  return new Date().toISOString()
}

async function readJsonBody(request: Request): Promise<unknown> {
  const text = await request.text()
  if (!text.trim()) return {}
  try {
    return JSON.parse(text)
  } catch {
    return {}
  }
}

async function safeJson(response: Response): Promise<unknown> {
  const text = await response.text().catch(() => "")
  if (!text.trim()) return {}
  try {
    return JSON.parse(text)
  } catch {
    return {}
  }
}

function readRequestId(response: Response): string | undefined {
  return response.headers.get("x-request-id") ?? response.headers.get("x-correlation-id") ?? undefined
}

function requestIdFromPayload(payload: unknown): string | undefined {
  return firstString(recordValue(payload), ["id", "request_id", "requestId"])
}

function providerPayloadStatus(payload: unknown): string {
  return cleanString(recordValue(payload).status).toLowerCase()
}

function redact(message: string): string {
  return message
    .replace(/(api[_-]?key=)[^&\s]+/gi, "$1[redacted]")
    .replace(/(x-api-key[=:]\s*)[^\s,;]+/gi, "$1[redacted]")
    .replace(/(x-api-key"\s*:\s*")[^"]+/gi, "$1[redacted]")
    .replace(/(bearer\s+)[^\s,;]+/gi, "$1[redacted]")
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type,Idempotency-Key",
    },
  })
}

function requireMethod(request: Request, method: string): Response | undefined {
  if (request.method === method) return undefined
  return methodNotAllowed([method])
}

function methodNotAllowed(methods: string[]): Response {
  return jsonResponse({ ok: false, error: providerError("task3", "validation_failed", `Method not allowed. Use ${methods.join(", ")}.`, false) }, 405)
}

function defaultFetch(): SearchLeadsFetch | undefined {
  return typeof fetch === "function" ? fetch.bind(globalThis) : undefined
}
